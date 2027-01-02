/**
 * H-608 · Orquestador de exportación, borrado de cuenta y retención
 * (privacidad.md §4–§7, §10; RN-80/RN-81). Script-safe (imports relativos, sin
 * `$lib` ni `$env`): lo usan la app (`auth/privacy.ts`), el worker y
 * `scripts/privacy-scan.ts`.
 *
 * Cada módulo borra/exporta sus propias tablas mediante sus helpers de
 * infrastructure (`modules/<módulo>/infrastructure/privacy.ts`; H-501 en
 * `comprehension.ts`). Este orquestador no consulta tablas de otro módulo: la
 * identidad y las solicitudes van por `identity/infrastructure/privacy.ts`.
 *
 * Flujos:
 * - Exportación (CU-24): el estudiante pide un ZIP desde MyData; el job
 *   `privacy.data-export` (cada 5 min, <1 h) lo genera y lo guarda privado en
 *   `identity.data_requests.payload`; descarga solo con sesión + owner, caduca
 *   a las 24 h y máximo 1/día local; el payload se borra al caducar.
 * - Borrado (CU-24a): escribir DELETE + re-autenticación con enlace mágico;
 *   la cuenta queda desactivada (sin sesiones) 7 días en gracia y solo puede
 *   entrar a MyData para cancelar; al vencer, cada módulo borra lo suyo, se
 *   borra identidad, se conserva consentimientos/auditoría sin PII y se anota
 *   `identity.erasure_log` (RN-81).
 * - Inactividad (§7): learner sin `identity.sign_in` en 3 meses (fallback
 *   `created_at`) se reclama sin aviso ni gracia y se borra por el mismo
 *   pipeline; nunca admins/tutores.
 */
import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { buildZip, type ZipEntry } from './zip';
import {
	exportComprehensionForLearner,
	eraseComprehensionForLearner
} from './comprehension-privacy';
import {
	exportReadingP8ForLearner,
	eraseReadingP8ForLearner
} from './reading-p8-privacy';
import {
	exportGeneratedExercisesForLearner,
	eraseGeneratedExercisesForLearner
} from './generated-exercises-privacy';
import { exportAssessmentPrivacy, eraseAssessmentPrivacy } from './modules/assessment/infrastructure/privacy';
import { exportCoachingPrivacy, eraseCoachingPrivacy } from './modules/coaching/infrastructure/privacy';
import { exportContentPrivacy, eraseContentPrivacy } from './modules/content/infrastructure/privacy';
import { exportLearnerPrivacy, eraseLearnerPrivacy, getLearnerTimezone } from './modules/learner/infrastructure/privacy';
import { eraseNotificationsPrivacy } from './modules/notifications/infrastructure/privacy';
import { exportPlanningPrivacy, erasePlanningPrivacy } from './modules/planning/infrastructure/privacy';
import { eraseSyncPrivacy } from './modules/sync/infrastructure/privacy';
import { eraseNotebookPrivacy, exportNotebookPrivacy } from './notebook';
import { anonymizeAiUsageLedger } from './modules/ai/infrastructure/privacy';
import {
	cancelDeletionTx,
	claimInactiveDeletionRequest,
	cleanupExpiredDeletionIntents,
	completeIdentityErasure,
	createDeletionIntent,
	createDeletionRequestTx,
	createExportRequest,
	deleteExportRequest,
	getActiveDeletionRequest,
	getExportForDownload,
	getLatestExportForUser,
	getPrivacyUser,
	getValidDeletionIntent,
	hasExportToday,
	hashDeletionToken,
	listConsentsForExport,
	listDueDeletions,
	listInactiveLearners,
	listRequestedExports,
	markDeletionFailed,
	markDeletionProcessing,
	markExportFailed,
	markExportReady,
	recordPrivacyAudit,
	takeExpiredExports
} from './modules/identity/infrastructure/privacy';
import { uuidv7 } from './modules/identity/infrastructure/ids';

export const DELETION_GRACE_DAYS = 7;
export const EXPORT_TTL_MS = 24 * 60 * 60 * 1000;
export const INACTIVITY_MONTHS = 3;
/** Margen sobre los 15 min del enlace mágico de Auth.js. */
export const DELETION_INTENT_TTL_MS = 20 * 60 * 1000;
export const DEFAULT_TIMEZONE = 'America/Bogota';

export const PRIVACY_EXPORT_QUEUE = 'privacy.data-export';
export const PRIVACY_EXPORT_CRON = '*/5 * * * *';
export const PRIVACY_RETENTION_QUEUE = 'privacy.retention';
export const PRIVACY_RETENTION_CRON = '0 4 * * *';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PrivacyActor {
	userId: string;
	role: string;
	email?: string;
}

export interface MyDataExportView {
	id: string;
	status: 'requested' | 'ready' | 'failed';
	requestedAt: string;
	expiresAt: string | null;
	downloadable: boolean;
	filename: string | null;
}

export interface MyDataDeletionView {
	status: 'grace' | 'processing';
	requestedAt: string;
	dueAt: string | null;
}

export interface MyDataState {
	user: { email: string; displayName: string };
	deletion: MyDataDeletionView | null;
	export: MyDataExportView | null;
	exportLimitReached: boolean;
}

export interface ExportJobSummary {
	expired: number;
	ready: number;
	failed: number;
}

export interface RetentionJobSummary {
	exportsExpired: number;
	inactivityClaims: number;
	deletions: number;
	deletionFailures: number;
	intentsCleaned: number;
}

export type ExportDownload =
	| { status: 'ok'; filename: string; mime: string; bytes: Buffer }
	| { status: 'not_found' | 'not_ready' | 'expired' };

export interface PrivacyService {
	getState(actor: PrivacyActor, now?: Date): Promise<MyDataState>;
	/** Crea una intención de borrado y devuelve el token en claro (para el enlace mágico). */
	createDeletionIntent(
		actor: PrivacyActor,
		now?: Date
	): Promise<{ status: 'ok'; token: string; expiresAt: Date } | { status: 'deletion_exists' | 'not_learner' }>;
	getDeletionIntent(
		actor: PrivacyActor,
		token: string,
		now?: Date
	): Promise<{ valid: boolean; expiresAt: Date | null }>;
	confirmDeletion(
		actor: PrivacyActor,
		token: string,
		now?: Date
	): Promise<
		| { status: 'scheduled'; dueAt: Date }
		| { status: 'invalid' | 'deletion_exists' | 'user_invalid' | 'not_learner' }
	>;
	cancelDeletion(actor: PrivacyActor, now?: Date): Promise<{ status: 'cancelled' | 'not_grace' }>;
	requestExport(
		actor: PrivacyActor,
		now?: Date
	): Promise<{ status: 'requested'; id: string } | { status: 'limit' | 'deletion_pending' | 'not_learner' }>;
	getExportDownload(actor: PrivacyActor, id: string, now?: Date): Promise<ExportDownload>;
	runExports(now?: Date): Promise<ExportJobSummary>;
	runRetention(now?: Date): Promise<RetentionJobSummary>;
}

function monthsAgo(date: Date, months: number): Date {
	const target = new Date(
		Date.UTC(
			date.getUTCFullYear(),
			date.getUTCMonth() - months,
			1,
			date.getUTCHours(),
			date.getUTCMinutes(),
			date.getUTCSeconds(),
			date.getUTCMilliseconds()
		)
	);
	const lastDay = new Date(
		Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
	).getUTCDate();
	target.setUTCDate(Math.min(date.getUTCDate(), lastDay));
	return target;
}

function iso(value: Date | null | undefined): string | null {
	return value ? value.toISOString() : null;
}

function audioExtension(mime: unknown): string {
	const value = typeof mime === 'string' ? mime.toLowerCase() : '';
	if (value.includes('wav')) return 'wav';
	if (value.includes('mpeg') || value.includes('mp3')) return 'mp3';
	if (value.includes('webm')) return 'webm';
	if (value.includes('ogg')) return 'ogg';
	if (value.includes('mp4') || value.includes('m4a')) return 'm4a';
	return 'bin';
}

/** `audio_data` se guarda en base64 (sin prefijo data:) en speech_assessments. */
function decodeAudioData(raw: unknown): Buffer | null {
	if (typeof raw !== 'string' || raw.length === 0) return null;
	const value = raw.startsWith('data:') ? raw.slice(raw.indexOf(',') + 1) : raw;
	try {
		const bytes = Buffer.from(value, 'base64');
		return bytes.length > 0 ? bytes : null;
	} catch {
		return null;
	}
}

const EXPORT_README = `C1 Advanced — export of my data
================================

This archive contains the personal data associated with your C1 Advanced
account, generated at your request from MyData. Dates are ISO 8601 (UTC).

Files:
- profile.json       Account identity (email, display name, role, created
                     date) and learner profile/goals.
- items.json         Repertoire and study state: learner items, contexts,
                     chapter finishes, pending first encounters and sentence
                     feedback.
- attempts.json      Attempts and review logs (append-only learning history).
- productions.json   Drafts, writing rewrites, upgrade passes/dismissals and
                     sentence-feedback records.
- evaluations.json   Writing/speaking evaluations, speech assessment
                     metadata (transcript, bands, timing) and challenges.
- estimates.json     Placement sessions, score observations and estimates.
- plan.json          Plan snapshots, adjustments, slot completions, practice
                     sessions and challenge/speech outbox records.
- tutor.json         Weekly reviews written by your AI tutor. There is no
                     human tutor in this app.
- consents.json      Privacy, LLM-transfer and voice consents (version,
                     granted/revoked dates).
- reading.json       Your private books, chapters and captures.
- notebook.json      Your recommendations notebook entries and occurrences (no tombstones).
- comprehension.json Chapter comprehension question sets and your answers.
 - reading_p8.json Reading Part 8 articles' question sets and your answers.
 - generated_exercises.json AI-generated practice and private audio metadata (audio in the archive).
- audio/             Audio recordings that still exist for your speaking
                     assessments (if any).

Not included: security audit logs, AI usage ledger (only aggregated totals
without your identifier are kept), session tokens, internal system state,
other people's data, and audio that has already been deleted by retention.

You can download this archive from MyData while signed in; the download link
is not public and expires 24 hours after it is generated. Deleting your
account removes this archive and your personal data; consents and anonymised
audit identifiers are retained as described in the privacy notice.

The contents of this archive are your data. Keep it safe.
`;

/**
 * Construye el ZIP de exportación leyendo cada módulo por su helper propio.
 * El audio de `assessment.speech_assessments.audio_data` se separa a `audio/`
 * y se quita del JSON de evaluaciones.
 */
export async function buildExportArchive(
	pool: pg.Pool,
	userId: string,
	at: Date
): Promise<{ buffer: Buffer; filename: string }> {
	const user = await getPrivacyUser(pool, userId);
	if (!user) throw new Error('user_not_found');
	const [consents, learner, assessment, planning, content, coaching, comprehension, notebook, readingP8, generatedExercises] =
		await Promise.all([
			listConsentsForExport(pool, userId),
			exportLearnerPrivacy(pool, userId),
			exportAssessmentPrivacy(pool, userId),
			exportPlanningPrivacy(pool, userId),
			exportContentPrivacy(pool, userId),
			exportCoachingPrivacy(pool, userId),
			exportComprehensionForLearner(pool, userId),
			exportNotebookPrivacy(pool, userId),
			exportReadingP8ForLearner(pool, userId),
			exportGeneratedExercisesForLearner(pool, userId)
		]);

	const speechRows = (assessment.speechAssessments ?? []) as Array<Record<string, unknown>>;
	const audio: ZipEntry[] = [];
	for (const row of speechRows) {
		const rawAudio = row.audio_data;
		delete row.audio_data;
		const bytes = decodeAudioData(rawAudio);
		if (bytes) {
			audio.push({
				name: `audio/speech-${String(row.id)}.${audioExtension(row.audio_mime)}`,
				data: bytes
			});
		}
	}

	const files: ZipEntry[] = [{ name: 'README.txt', data: EXPORT_README }];
	const addJson = (name: string, value: unknown): void => {
		files.push({ name, data: `${JSON.stringify(value, null, 2)}\n` });
	};
	addJson('profile.json', { user, profile: (learner.profile ?? [])[0] ?? null });
	addJson('items.json', {
		learnerItems: learner.learnerItems ?? [],
		contexts: learner.contexts ?? [],
		chapterFinishes: learner.chapterFinishes ?? [],
		firstEncounterPending: learner.firstEncounterPending ?? [],
		sentenceFeedback: learner.sentenceFeedback ?? []
	});
	addJson('attempts.json', {
		attempts: learner.attempts ?? [],
		reviewLogs: learner.reviewLogs ?? []
	});
	addJson('productions.json', {
		drafts: learner.drafts ?? [],
		upgradePasses: learner.upgradePasses ?? [],
		upgradeDismissals: learner.upgradeDismissals ?? [],
		writingRewrites: assessment.writingRewrites ?? [],
		sentenceFeedback: learner.sentenceFeedback ?? []
	});
	addJson('evaluations.json', {
		evaluations: assessment.evaluations ?? [],
		speechAssessments: speechRows,
		challenges: assessment.challenges ?? []
	});
	addJson('estimates.json', {
		placementSessions: assessment.placementSessions ?? [],
		estimates: assessment.estimates ?? [],
		scoreObservations: assessment.scoreObservations ?? []
	});
	addJson('plan.json', {
		planSnapshots: planning.planSnapshots ?? [],
		planAdjustments: planning.planAdjustments ?? [],
		slotCompletions: planning.slotCompletions ?? [],
		practiceSessions: planning.practiceSessions ?? [],
		challengeOutbox: assessment.challengeOutbox ?? [],
		speechOutbox: assessment.speechOutbox ?? []
	});
	addJson('tutor.json', {
		note: 'AI tutor (there is no human tutor). Weekly reviews written for this account.',
		weeklyReviews: coaching
	});
	addJson('consents.json', { consents });
	addJson('notebook.json', {
		notebookEntries: notebook.notebookEntries,
		notebookOccurrences: notebook.notebookOccurrences
	});
	addJson('reading.json', content);
	addJson('reading_positions.json', {
		readingPositions: learner.readingPositions ?? []
	});
	// Nota DEV 44 · intentos de Speaking P1: transcript/feedback (listas) sin
	// audio ni assessment completo (el audio/transcripción de H-412 se exporta
	// por su propio módulo; aquí solo la fuente de la Libreta).
	addJson('speaking_practice.json', {
		attempts: learner.speakingPracticeAttempts ?? []
	});
	// Nota DEV 48 · errores propuestos/confirmados de UoE/Writing (H-809); los
	// ítems privados, Attempts y ReviewLogs van en items.json/attempts.json.
	addJson('error_reviews.json', {
		errorReviews: learner.errorReviews ?? []
	});
	addJson('comprehension.json', comprehension);
	addJson('reading_p8.json', readingP8);
	addJson('generated_exercises.json', generatedExercises);
	// H-802 · dictogloss (60): intentos y targets del aprendiz; sin audio propio.
	addJson('dictogloss.json', {
		attempts: learner.dictoglossAttempts ?? [],
		targets: learner.dictoglossAttemptTargets ?? []
	});
	files.push(...audio);

	const buffer = buildZip(files, { mtime: at });
	const filename = `c1-my-data-${at.toISOString().slice(0, 10)}.zip`;
	return { buffer, filename };
}

export function createPrivacyFor(
	pool: pg.Pool,
	options: { timeZone?: string } = {}
): PrivacyService {
	const defaultTimeZone = options.timeZone ?? DEFAULT_TIMEZONE;

	async function timezoneFor(userId: string): Promise<string> {
		return (await getLearnerTimezone(pool, userId)) ?? defaultTimeZone;
	}

	async function getState(actor: PrivacyActor, now = new Date()): Promise<MyDataState> {
		const user = await getPrivacyUser(pool, actor.userId);
		if (!user) throw new Error('user_not_found');
		const deletion = await getActiveDeletionRequest(pool, actor.userId);
		const timeZone = await timezoneFor(actor.userId);
		let exportView: MyDataExportView | null = null;
		const latest = await getLatestExportForUser(pool, actor.userId);
		if (latest) {
			const expired =
				latest.expiresAt !== null && latest.expiresAt.getTime() <= now.getTime();
			if (expired) {
				await deleteExportRequest(pool, latest.id);
			} else {
				const ready = latest.status === 'ready' && latest.payload !== null;
				exportView = {
					id: latest.id,
					status:
						latest.status === 'ready'
							? 'ready'
							: latest.status === 'failed'
								? 'failed'
								: 'requested',
					requestedAt: latest.requestedAt.toISOString(),
					expiresAt: iso(latest.expiresAt),
					downloadable: ready,
					filename: ready ? (latest.payloadFilename ?? null) : null
				};
			}
		}
		return {
			user: { email: user.email, displayName: user.displayName },
			deletion: deletion
				? {
						status: deletion.status,
						requestedAt: deletion.requestedAt.toISOString(),
						dueAt: iso(deletion.dueAt)
					}
				: null,
			export: exportView,
			exportLimitReached: await hasExportToday(pool, actor.userId, now, timeZone)
		};
	}

	async function createIntent(
		actor: PrivacyActor,
		now = new Date()
	): Promise<{ status: 'ok'; token: string; expiresAt: Date } | { status: 'deletion_exists' | 'not_learner' }> {
		if (actor.role !== 'learner') return { status: 'not_learner' };
		const active = await getActiveDeletionRequest(pool, actor.userId);
		if (active) return { status: 'deletion_exists' };
		const token = randomBytes(32).toString('hex');
		const expiresAt = new Date(now.getTime() + DELETION_INTENT_TTL_MS);
		await createDeletionIntent(pool, {
			userId: actor.userId,
			tokenHash: hashDeletionToken(token),
			expiresAt,
			at: now
		});
		await recordPrivacyAudit(pool, {
			actorId: actor.userId,
			action: 'privacy.deletion_reauth_requested',
			subjectType: 'user',
			subjectId: actor.userId,
			details: { expires_at: expiresAt.toISOString() },
			at: now
		});
		return { status: 'ok', token, expiresAt };
	}

	async function getDeletionIntent(
		actor: PrivacyActor,
		token: string,
		now = new Date()
	): Promise<{ valid: boolean; expiresAt: Date | null }> {
		if (actor.role !== 'learner') return { valid: false, expiresAt: null };
		const intent = await getValidDeletionIntent(pool, {
			userId: actor.userId,
			tokenHash: hashDeletionToken(token),
			now
		});
		return intent
			? { valid: true, expiresAt: intent.expiresAt }
			: { valid: false, expiresAt: null };
	}

	async function confirmDeletion(
		actor: PrivacyActor,
		token: string,
		now = new Date()
	): Promise<
		| { status: 'scheduled'; dueAt: Date }
		| { status: 'invalid' | 'deletion_exists' | 'user_invalid' | 'not_learner' }
	> {
		if (actor.role !== 'learner') return { status: 'not_learner' };
		const intent = await getValidDeletionIntent(pool, {
			userId: actor.userId,
			tokenHash: hashDeletionToken(token),
			now
		});
		if (!intent) return { status: 'invalid' };
		const dueAt = new Date(now.getTime() + DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000);
		const created = await createDeletionRequestTx(pool, {
			intentId: intent.id,
			userId: actor.userId,
			at: now,
			dueAt,
			graceDays: DELETION_GRACE_DAYS
		});
		if ('error' in created) {
			if (created.error === 'deletion_exists') return { status: 'deletion_exists' };
			if (created.error === 'user_invalid') return { status: 'user_invalid' };
			return { status: 'invalid' };
		}
		return { status: 'scheduled', dueAt: created.dueAt };
	}

	async function cancelDeletion(
		actor: PrivacyActor,
		now = new Date()
	): Promise<{ status: 'cancelled' | 'not_grace' }> {
		if (actor.role !== 'learner') return { status: 'not_grace' };
		return cancelDeletionTx(pool, { userId: actor.userId, at: now });
	}

	async function requestExport(
		actor: PrivacyActor,
		now = new Date()
	): Promise<{ status: 'requested'; id: string } | { status: 'limit' | 'deletion_pending' | 'not_learner' }> {
		if (actor.role !== 'learner') return { status: 'not_learner' };
		const active = await getActiveDeletionRequest(pool, actor.userId);
		if (active) return { status: 'deletion_pending' };
		const timeZone = await timezoneFor(actor.userId);
		if (await hasExportToday(pool, actor.userId, now, timeZone)) return { status: 'limit' };
		const id = uuidv7();
		const expiresAt = new Date(now.getTime() + EXPORT_TTL_MS);
		await createExportRequest(pool, { id, userId: actor.userId, at: now, expiresAt });
		await recordPrivacyAudit(pool, {
			actorId: actor.userId,
			action: 'privacy.data_export_requested',
			subjectType: 'user',
			subjectId: actor.userId,
			details: { expires_at: expiresAt.toISOString() },
			at: now
		});
		return { status: 'requested', id };
	}

	async function getDownload(
		actor: PrivacyActor,
		id: string,
		now = new Date()
	): Promise<ExportDownload> {
		if (actor.role !== 'learner' || !UUID_RE.test(id)) return { status: 'not_found' };
		const request = await getExportForDownload(pool, { id, userId: actor.userId });
		if (!request) return { status: 'not_found' };
		const expired =
			request.expiresAt !== null && request.expiresAt.getTime() <= now.getTime();
		if (expired || request.status !== 'ready' || !request.payload) {
			if (expired) {
				await deleteExportRequest(pool, request.id);
				await recordPrivacyAudit(pool, {
					actorId: actor.userId,
					action: 'privacy.data_export_expired',
					subjectType: 'user',
					subjectId: actor.userId,
					details: {},
					at: now
				});
				return { status: 'expired' };
			}
			return { status: request.status === 'failed' ? 'not_found' : 'not_ready' };
		}
		await recordPrivacyAudit(pool, {
			actorId: actor.userId,
			action: 'privacy.data_export_downloaded',
			subjectType: 'user',
			subjectId: actor.userId,
			details: { request_id: request.id, size_bytes: request.payload.length },
			at: now
		});
		return {
			status: 'ok',
			filename: request.payloadFilename ?? `c1-my-data-${now.toISOString().slice(0, 10)}.zip`,
			mime: request.payloadMime ?? 'application/zip',
			bytes: request.payload
		};
	}

	async function runExports(now = new Date()): Promise<ExportJobSummary> {
		const expired = await takeExpiredExports(pool, now);
		for (const row of expired) {
			await recordPrivacyAudit(pool, {
				action: 'privacy.data_export_expired',
				subjectType: 'user',
				subjectId: row.userId,
				details: { request_id: row.id },
				at: now
			});
		}
		let ready = 0;
		let failed = 0;
		for (const request of await listRequestedExports(pool, 10)) {
			try {
				const archive = await buildExportArchive(pool, request.userId, now);
				await markExportReady(pool, {
					id: request.id,
					payload: archive.buffer,
					filename: archive.filename,
					mime: 'application/zip',
					size: archive.buffer.length,
					at: now
				});
				await recordPrivacyAudit(pool, {
					action: 'privacy.data_export_ready',
					subjectType: 'user',
					subjectId: request.userId,
					details: { request_id: request.id, size_bytes: archive.buffer.length },
					at: now
				});
				ready += 1;
			} catch {
				await markExportFailed(pool, {
					id: request.id,
					failureCode: 'export_failed',
					at: now
				});
				await recordPrivacyAudit(pool, {
					action: 'privacy.data_export_failed',
					subjectType: 'user',
					subjectId: request.userId,
					details: { request_id: request.id, failure_code: 'export_failed' },
					at: now
				});
				failed += 1;
			}
		}
		return { expired: expired.length, ready, failed };
	}

	async function runRetention(now = new Date()): Promise<RetentionJobSummary> {
		const expired = await takeExpiredExports(pool, now);
		for (const row of expired) {
			await recordPrivacyAudit(pool, {
				action: 'privacy.data_export_expired',
				subjectType: 'user',
				subjectId: row.userId,
				details: { request_id: row.id },
				at: now
			});
		}

		// 1) Inactividad: reclamar learners sin sign-in en 3 meses (sin aviso ni
		// gracia). La solicitud resultante entra en la cola de borrado vencido.
		let inactivityClaims = 0;
		const cutoff = monthsAgo(now, INACTIVITY_MONTHS);
		for (const candidate of await listInactiveLearners(pool, { cutoff, limit: 25 })) {
			try {
				const claimed = await claimInactiveDeletionRequest(pool, {
					userId: candidate.id,
					cutoff,
					at: now
				});
				if (claimed.status === 'claimed') inactivityClaims += 1;
			} catch {
				// Se reintenta en la siguiente pasada diaria; sin PII en logs.
			}
		}

		// 2) Borrados vencidos (solicitud del estudiante con gracia de 7 días o
		// inactividad reclamada). Cada módulo borra lo suyo; identidad al final.
		let deletions = 0;
		let deletionFailures = 0;
		for (const request of await listDueDeletions(pool, now, 25)) {
			const confirmed: string[] = [];
			const counts: Record<string, number> = {};
			await markDeletionProcessing(pool, request.id);
			try {
				const steps: Array<() => Promise<Record<string, number>>> = [
					() => eraseAssessmentPrivacy(pool, request.userId),
					() => eraseLearnerPrivacy(pool, request.userId),
					() => erasePlanningPrivacy(pool, request.userId),
					async () => ({
						...(await eraseContentPrivacy(pool, request.userId)),
						...(await eraseComprehensionForLearner(pool, request.userId)),
						...(await eraseReadingP8ForLearner(pool, request.userId)),
						...(await eraseGeneratedExercisesForLearner(pool, request.userId))
					}),
					() => eraseCoachingPrivacy(pool, request.userId),
					() => eraseSyncPrivacy(pool, request.userId),
					() => eraseNotebookPrivacy(pool, request.userId),
					() => eraseNotificationsPrivacy(pool, request.userId),
					() => anonymizeAiUsageLedger(pool, request.userId)
				];
				const names = [
					'assessment',
					'learner',
					'planning',
					'content',
					'coaching',
					'sync',
					'notebook',
					'notifications',
					'ai'
				];
				for (let index = 0; index < steps.length; index += 1) {
					const moduleCounts = await steps[index]();
					confirmed.push(names[index]);
					for (const [key, value] of Object.entries(moduleCounts)) {
						counts[key] = (counts[key] ?? 0) + value;
					}
				}
				await completeIdentityErasure(pool, {
					userId: request.userId,
					at: now,
					counts,
					modules: [...confirmed, 'identity'],
					reason: request.origin === 'inactivity' ? 'inactivity' : 'deletion'
				});
				deletions += 1;
			} catch {
				await markDeletionFailed(pool, {
					id: request.id,
					modulesConfirmed: confirmed,
					failureCode: 'erase_failed'
				});
				await recordPrivacyAudit(pool, {
					action: 'privacy.account_deletion_failed',
					subjectType: 'user',
					subjectId: request.userId,
					details: { modules: confirmed, origin: request.origin, failure_code: 'erase_failed' },
					at: now
				});
				deletionFailures += 1;
			}
		}

		const intentsCleaned = await cleanupExpiredDeletionIntents(pool, now);
		return {
			exportsExpired: expired.length,
			inactivityClaims,
			deletions,
			deletionFailures,
			intentsCleaned
		};
	}

	return {
		getState,
		createDeletionIntent: createIntent,
		getDeletionIntent,
		confirmDeletion,
		cancelDeletion,
		requestExport,
		getExportDownload: getDownload,
		runExports,
		runRetention
	};
}

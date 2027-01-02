/**
 * Nota DEV 44 · Speaking Parte 1 en la app (H-807/CU-62; `speaking-guiado.md`).
 *
 * App root: el aprendiz graba 1 min (H-403 patrón), sube el audio a H-412
 * (`context='speaking_eval'`, `scripted=false`, `attemptId` cliente), escucha,
 * recibe feedback de contenido (`speaking-practice-v1`, H-410) y puede repetir
 * una vez por tarea/día. Guarda una fila por intento en
 * `learner.speaking_practice_attempts` (transcript + feedback `{strengths,
 * nextSteps}` para la Libreta; sin audio; sin FK a H-412).
 *
 * Reglas duras:
 * - `voice_recording` obligatorio para subir; `llm_transfer` fail-closed para
 *   enviar la transcripción al LLM (sin permiso: 0 llamada/0 ledger, no se
 *   persiste transcript/feedback; Done sigue disponible).
 * - Presupuesto de voz: `budget.exceeded` (≥100 %) ⇒ 0 subida/0 `assess`;
 *   H-807 se pausa (`voice_budget`), no se toca H-412/H-403.
 * - Pronunciación solo desde métricas reales de H-412; nunca del texto/LLM.
 * - Sin nota/banda/CEFR/estimación; sin Attempts/FSRS; audio 90 d en H-412;
 *   H-807 no guarda audio.
 * - Una repetición por tarea/día (día UTC `practice_day`): round 1/2; la
 *   regrabación local antes de enviar no crea fila ni consume ronda.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { pool } from './db/client';
import { getPlanning, PlanningRuleError } from './planning';
import { getContent } from './content';
import { getIdentity } from './auth/identity';
import { recordAiUsage } from './ai';
import { loadAiConfig } from './modules/ai/domain/config';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import { LlmClientError } from './modules/ai/domain/errors';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import {
	SPEECH_MAX_AUDIO_BYTES,
	SpeechApiError,
	createSpeechAssessment,
	getSpeechAssessment,
	getSpeechCapabilities,
	getVoiceBudgetState,
	hasVoiceRecordingConsent,
	retrySpeechAssessment,
	type SpeechAssessmentView
} from './speech';
import {
	SPEAKING_PRACTICE_FAKE_PROFILES,
	type SpeakingPracticeFakeProfile,
	type SpeakingPracticeOutput
} from './modules/content/domain/speaking-practice';
import type { Actor } from './auth/identity';

export const SPEAKING_PRACTICE_TASK_ID = 'speak-01' as const;
export const SPEAKING_PRACTICE_MAX_ROUNDS = 2 as const;
export const SPEAKING_PRACTICE_QUESTION_FALLBACK =
	'What do you enjoy doing in your free time, and why?';
export const SPEAKING_PRACTICE_REFLECTION_MAX = 280;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SpeakingPracticeFailureCode =
	| 'timeout'
	| 'network'
	| 'invalid_output'
	| 'provider_error';

export interface SpeakingPracticeFeedback {
	strengths: string[];
	nextSteps: string[];
}

export interface SpeakingPracticePronunciation {
	accuracy: number | null;
	fluency: number | null;
	completeness: number | null;
	prosody: number | null;
	prosodyScored: boolean;
	prosodyNotice: string | null;
}

export interface SpeakingPracticeAttemptView {
	round: 1 | 2;
	attemptId: string | null;
	speechAssessmentId: string | null;
	transcript: string | null;
	feedback: SpeakingPracticeFeedback | null;
	status: 'pending' | 'feedback' | 'unavailable' | 'failed';
	pronunciation: SpeakingPracticePronunciation | null;
	createdAt: string;
	updatedAt: string;
}

export interface SpeakingPracticeTaskView {
	id: string;
	title: string;
	question: string;
	instructions: string;
	reflectionPrompt: string;
	reflection: string | null;
	done: boolean;
}

export interface SpeakingPracticeView {
	task: SpeakingPracticeTaskView;
	attempts: SpeakingPracticeAttemptView[];
	voiceConsent: boolean;
	llmConsent: boolean;
	budget: Awaited<ReturnType<typeof getVoiceBudgetState>>;
	practiceDay: string;
}

export type SpeakingPracticeResult<T> = { ok: true; value: T } | { ok: false; error: string };

interface AttemptRow {
	id: string;
	round: number;
	speech_assessment_id: string | null;
	speech_attempt_id: string | null;
	transcript: string | null;
	feedback: unknown;
	status: string;
	created_at: Date;
	updated_at: Date;
}

function practiceDayOf(now: Date = new Date()): string {
	return now.toISOString().slice(0, 10);
}

function parseFeedback(value: unknown): SpeakingPracticeFeedback | null {
	if (!value || typeof value !== 'object') return null;
	const record = value as { strengths?: unknown; nextSteps?: unknown };
	if (!Array.isArray(record.strengths) || !Array.isArray(record.nextSteps)) return null;
	const strengths = record.strengths.filter((item): item is string => typeof item === 'string');
	const nextSteps = record.nextSteps.filter((item): item is string => typeof item === 'string');
	if (strengths.length === 0 || nextSteps.length === 0) return null;
	return { strengths, nextSteps };
}

function pronunciationOf(view: SpeechAssessmentView | null): SpeakingPracticePronunciation | null {
	if (!view || view.status !== 'done') return null;
	const hasMetrics =
		view.accuracy !== null ||
		view.fluency !== null ||
		view.completeness !== null ||
		(view.prosodyScored && view.prosody !== null);
	if (!hasMetrics) return null;
	return {
		accuracy: view.accuracy,
		fluency: view.fluency,
		completeness: view.completeness,
		prosody: view.prosodyScored ? view.prosody : null,
		prosodyScored: view.prosodyScored,
		prosodyNotice: view.prosodyNotice
	};
}

/** Pregunta de la tarea guiada `speak-01` a partir de su instrucción. */
export function questionFromInstructions(instructions: string): string {
	const match = /answering:\s*(.+?)(?:\s+Listen back\b.*)?$/i.exec((instructions ?? '').trim());
	const found = match?.[1]?.trim();
	return found && found.length > 0 ? found : SPEAKING_PRACTICE_QUESTION_FALLBACK;
}

async function resolveTask(
	actor: Actor
): Promise<{ id: string; title: string; instructions: string; reflectionPrompt: string; reflection: string | null; done: boolean } | null> {
	try {
		const view = await getPlanning().getTodayView(actor);
		if (!view) return null;
		const task = view.tasks.find(
			(item) => item.skill === 'speaking' && item.guidedTaskId === SPEAKING_PRACTICE_TASK_ID
		);
		if (!task) return null;
		return {
			id: task.id,
			title: task.title,
			instructions: task.instructions,
			reflectionPrompt: task.reflectionPrompt,
			reflection: task.reflection ?? null,
			done: task.done
		};
	} catch {
		return null;
	}
}

/** `llm_transfer` vigente (API de identity; fail-closed). */
export async function hasSpeakingPracticeLlmConsent(userId: string): Promise<boolean> {
	const rows = await getIdentity().consents.list(userId);
	return rows.some((row) => row.kind === 'llm_transfer' && row.revokedAt === null);
}

/**
 * `/consent/voice` (H-807): activa `voice_recording` si no estaba activo.
 * Mismo kind/versión que H-403 (`voice-recording-v1`); idempotente; no toca
 * `llm_transfer` ni otros consentimientos. El texto de consentimiento lo
 * muestra `/consent/voice` antes de llamar aquí.
 */
export async function grantVoiceRecordingConsent(
	actor: Actor
): Promise<{ ok: true } | { ok: false; error: 'forbidden' }> {
	if (actor.role !== 'learner') return { ok: false, error: 'forbidden' };
	if (await hasVoiceRecordingConsent(actor.userId)) return { ok: true };
	await pool.query(
		`insert into identity.consents (id, user_id, kind, document_version, granted_at)
		 values ($1,$2,'voice_recording','voice-recording-v1',now())`,
		[randomUUID(), actor.userId]
	);
	return { ok: true };
}

async function loadDayRows(learnerId: string, day: string, round?: 1 | 2): Promise<AttemptRow[]> {
	const params: unknown[] = [learnerId, SPEAKING_PRACTICE_TASK_ID, day];
	let sql = `select id, round, speech_assessment_id, speech_attempt_id, transcript, feedback, status, created_at, updated_at
	           from learner.speaking_practice_attempts
	          where learner_id=$1 and task_ref=$2 and practice_day=$3::date`;
	if (round) {
		sql += ' and round=$4';
		params.push(round);
	}
	sql += ' order by round asc';
	const rows = await pool.query<AttemptRow>(sql, params);
	return rows.rows;
}

async function assessmentViewsForRows(
	learnerId: string,
	rows: readonly AttemptRow[]
): Promise<Map<string, SpeechAssessmentView | null>> {
	const out = new Map<string, SpeechAssessmentView | null>();
	for (const row of rows) {
		if (!row.speech_assessment_id) {
			out.set(row.id, null);
			continue;
		}
		try {
			out.set(row.id, await getSpeechAssessment(learnerId, row.speech_assessment_id));
		} catch {
			out.set(row.id, null);
		}
	}
	return out;
}

async function mapAttempts(learnerId: string, rows: readonly AttemptRow[]): Promise<SpeakingPracticeAttemptView[]> {
	const views = await assessmentViewsForRows(learnerId, rows);
	return rows.map((row) => {
		const view = views.get(row.id) ?? null;
		return {
			round: row.round === 2 ? 2 : 1,
			attemptId: row.speech_attempt_id,
			speechAssessmentId: row.speech_assessment_id,
			// Sin llm_transfer el transcript de H-412 no se persiste en H-807,
			// pero puede mostrarse al dueño (privado) si H-412 lo devolvió.
			transcript: row.transcript ?? (view?.status === 'done' ? view.transcript : null),
			feedback: parseFeedback(row.feedback),
			status:
				row.status === 'feedback'
					? 'feedback'
					: row.status === 'unavailable'
						? 'unavailable'
						: row.status === 'failed'
							? 'failed'
							: 'pending',
			pronunciation: pronunciationOf(view),
			createdAt: row.created_at.toISOString(),
			updatedAt: row.updated_at.toISOString()
		};
	});
}

/**
 * Load del lector de Speaking P1: solo si `speak-01` está en el Today real.
 * null ⇒ la ruta responde 404. Devuelve intentos del día (máx. 2), sin audio ni
 * palabras por palabra; pronunciación solo con métricas reales de H-412.
 */
export async function getSpeakingPracticeView(
	actor: Actor
): Promise<SpeakingPracticeView | null> {
	const task = await resolveTask(actor);
	if (!task) return null;
	const day = practiceDayOf();
	const [rows, voiceConsent, llmConsent, caps] = await Promise.all([
		loadDayRows(actor.userId, day),
		hasVoiceRecordingConsent(actor.userId),
		hasSpeakingPracticeLlmConsent(actor.userId),
		getSpeechCapabilities(actor.userId)
	]);
	return {
		task: {
			...task,
			question: questionFromInstructions(task.instructions)
		},
		attempts: await mapAttempts(actor.userId, rows),
		voiceConsent,
		llmConsent,
		budget: caps.budget,
		practiceDay: day
	};
}

/**
 * `?/submit`: valida consentimiento de voz, presupuesto (<100 %), ronda y
 * audio; sube a H-412 y crea la fila `pending` del intento. Idempotente por
 * `attemptId`; si la ronda ya está usada con otro intento → `round_used`.
 */
export async function submitSpeakingPracticeAudio(
	actor: Actor,
	input: {
		round: number;
		attemptId: string;
		audio: Buffer;
		mimeType: string;
	}
): Promise<SpeakingPracticeResult<{ assessmentId: string; round: 1 | 2; status: 'pending' }>> {
	const task = await resolveTask(actor);
	if (!task) return { ok: false, error: 'not_available' };
	if (!(await hasVoiceRecordingConsent(actor.userId))) {
		return { ok: false, error: 'voice_consent_required' };
	}
	const budget = await getVoiceBudgetState(actor.userId);
	if (budget.exceeded) return { ok: false, error: 'voice_budget' };
	const round = input.round === 2 ? 2 : input.round === 1 ? 1 : null;
	if (round === null) return { ok: false, error: 'invalid_round' };
	if (round === 2) {
		// Repetición estricta: primero debe existir el intento 1 del día.
		const first = await loadDayRows(actor.userId, practiceDayOf(), 1);
		if (!first[0]) return { ok: false, error: 'round_required' };
	}
	const attemptId = typeof input.attemptId === 'string' ? input.attemptId.trim() : '';
	if (!UUID_RE.test(attemptId)) return { ok: false, error: 'invalid_attempt_id' };
	if (!input.audio || input.audio.length === 0) return { ok: false, error: 'audio_required' };
	if (input.audio.length > SPEECH_MAX_AUDIO_BYTES) return { ok: false, error: 'audio_too_large' };
	if (!input.mimeType.startsWith('audio/')) return { ok: false, error: 'unsupported_audio' };
	const day = practiceDayOf();
	const existing = await loadDayRows(actor.userId, day, round);
	if (existing[0]) {
		if (existing[0].speech_attempt_id === attemptId && existing[0].speech_assessment_id) {
			return {
				ok: true,
				value: { assessmentId: existing[0].speech_assessment_id, round, status: 'pending' }
			};
		}
		return { ok: false, error: 'round_used' };
	}
	const byAttempt = await pool.query<{ id: string }>(
		`select id from learner.speaking_practice_attempts
		  where learner_id=$1 and task_ref=$2 and practice_day=$3::date and speech_attempt_id=$4 limit 1`,
		[actor.userId, SPEAKING_PRACTICE_TASK_ID, day, attemptId]
	);
	if (byAttempt.rows[0]) return { ok: false, error: 'attempt_conflict' };
	let assessment: SpeechAssessmentView;
	try {
		assessment = await createSpeechAssessment({
			learnerId: actor.userId,
			audio: input.audio,
			mimeType: input.mimeType,
			attemptId,
			context: 'speaking_eval',
			referenceText: null
		});
	} catch (caught) {
		if (caught instanceof SpeechApiError) return { ok: false, error: caught.code };
		return { ok: false, error: 'voice_failed' };
	}
	const id = randomUUID();
	const inserted = await pool.query<{ id: string }>(
		`insert into learner.speaking_practice_attempts
		   (id, learner_id, task_ref, practice_day, round, speech_assessment_id, speech_attempt_id, status, created_at, updated_at)
		 values ($1,$2,$3,$4::date,$5,$6,$7,'pending',now(),now())
		 on conflict (learner_id, task_ref, practice_day, round) do nothing
		 returning id`,
		[id, actor.userId, SPEAKING_PRACTICE_TASK_ID, day, round, assessment.id, attemptId]
	);
	if (!inserted.rows[0]) {
		const raced = await loadDayRows(actor.userId, day, round);
		if (raced[0]?.speech_attempt_id === attemptId && raced[0]?.speech_assessment_id) {
			return {
				ok: true,
				value: { assessmentId: raced[0].speech_assessment_id, round, status: 'pending' }
			};
		}
		return { ok: false, error: 'round_used' };
	}
	return { ok: true, value: { assessmentId: assessment.id, round, status: 'pending' } };
}

function fakeProfile(): SpeakingPracticeFakeProfile {
	const raw = (process.env.SPEAKING_PRACTICE_FAKE ?? '').trim().toLowerCase();
	return (SPEAKING_PRACTICE_FAKE_PROFILES as readonly string[]).includes(raw)
		? (raw as SpeakingPracticeFakeProfile)
		: 'ok';
}

function failureCodeFor(caught: unknown): SpeakingPracticeFailureCode {
	if (caught instanceof LlmClientError) {
		if (caught.code === 'timeout') return 'timeout';
		if (caught.code === 'network' || caught.code === 'rate_limit' || caught.code === 'http') {
			return 'network';
		}
		if (
			caught.code === 'invalid_json' ||
			caught.code === 'invalid_output' ||
			caught.code === 'invalid_response'
		) {
			return 'invalid_output';
		}
		return 'provider_error';
	}
	return 'provider_error';
}

async function recordUsage(params: {
	learnerId: string;
	provider: 'fake' | 'deepseek';
	model: string;
	promptVersion: string;
	promptTokens: number;
	completionTokens: number;
	totalTokens: number;
	latencyMs: number;
	attempts: number;
	status: 'ok' | 'error';
	errorCode: string | null;
	at: Date;
}): Promise<void> {
	await recordAiUsage({
		learnerId: params.learnerId,
		// H-410: purpose propio, sin texto/pregunta/transcripción en el ledger.
		purpose: 'speaking_practice',
		provider: params.provider,
		model: params.model,
		promptVersion: params.promptVersion,
		rubricVersion: null,
		promptTokens: params.promptTokens,
		completionTokens: params.completionTokens,
		totalTokens: params.totalTokens,
		costUsd: estimateLlmCostUsd({
			provider: params.provider,
			model: params.model,
			promptTokens: params.promptTokens,
			completionTokens: params.completionTokens,
			at: params.at
		}),
		latencyMs: params.latencyMs,
		attempts: params.attempts,
		status: params.status,
		errorCode: params.errorCode,
		at: params.at
	}).catch(() => undefined);
}

export type SpeakingPracticeFeedbackResult =
	| {
			state: 'feedback';
			feedback: SpeakingPracticeFeedback;
			promptVersion: string;
	  }
	| { state: 'consent' }
	| { state: 'failed'; failureCode: SpeakingPracticeFailureCode };

/**
 * Feedback de contenido (H-410) sobre pregunta + transcripción. `llm_transfer`
 * fail-closed: sin permiso no hay llamada ni ledger. 15 s y un reintento;
 * timeout agotado no reintenta. No persiste aquí (lo hace `applyFeedback`).
 */
export async function evaluateSpeakingPracticeFeedback(
	actor: Actor,
	input: { question: string; transcript: string }
): Promise<SpeakingPracticeFeedbackResult> {
	if (!(await hasSpeakingPracticeLlmConsent(actor.userId))) return { state: 'consent' };
	const content = getContent().speakingPractice;
	let request: Awaited<ReturnType<typeof content.request>>;
	try {
		request = await content.request({ question: input.question, transcript: input.transcript });
	} catch {
		return { state: 'failed', failureCode: 'provider_error' };
	}
	if (!request.ok) return { state: 'failed', failureCode: 'invalid_output' };
	const config = loadAiConfig();
	const fake = config.mode === 'fake' || config.provider === 'fake';
	const timeoutOverride = Number(process.env.SPEAKING_PRACTICE_TIMEOUT_MS ?? '');
	const budgetMs =
		Number.isFinite(timeoutOverride) && timeoutOverride > 0
			? Math.min(timeoutOverride, config.shortTimeoutMs)
			: config.shortTimeoutMs;
	let output: SpeakingPracticeOutput | null = null;
	let failure: SpeakingPracticeFailureCode | null = null;
	if (fake) {
		const profile = fakeProfile();
		const at = new Date();
		if (profile === 'error') failure = 'provider_error';
		else if (profile === 'timeout') failure = 'timeout';
		else {
			const raw = content.fakeOutput({ profile });
			const validated = content.validateOutput({ output: raw, transcript: input.transcript });
			if (validated.ok) output = validated.output;
			else failure = 'invalid_output';
		}
		await recordUsage({
			learnerId: actor.userId,
			provider: 'fake',
			model: config.model,
			promptVersion: request.promptVersion,
			promptTokens: 0,
			completionTokens: 0,
			totalTokens: 0,
			latencyMs: 0,
			attempts: 1,
			status: output ? 'ok' : 'error',
			errorCode: output ? null : (failure ?? 'provider_error'),
			at
		});
	} else {
		const deadline = Date.now() + budgetMs;
		const messages = [
			{ role: 'system' as const, content: request.systemPrompt },
			{ role: 'user' as const, content: request.userPrompt }
		];
		let client: ReturnType<typeof createDeepSeekClient> | null = null;
		try {
			client = createDeepSeekClient({ config });
		} catch {
			failure = 'provider_error';
		}
		if (failure === null && client) {
			for (let attempt = 0; attempt < 2; attempt += 1) {
				const remaining = deadline - Date.now();
				if (remaining <= 0) {
					failure = 'timeout';
					break;
				}
				const started = Date.now();
				try {
					const result = await client.completeJson<SpeakingPracticeOutput>({
						purpose: 'speaking_practice',
						messages,
						temperature: request.temperature,
						timeoutMs: remaining,
						maxRetries: 0,
						maxInvalidRetries: 0,
						validate: (data) => {
							const validated = content.validateOutput({
								output: data,
								transcript: input.transcript
							});
							return validated.ok
								? { ok: true, value: validated.output }
								: { ok: false, issues: validated.reasons };
						}
					});
					const at = new Date();
					await recordUsage({
						learnerId: actor.userId,
						provider: result.provider,
						model: result.model,
						promptVersion: request.promptVersion,
						promptTokens: result.usage.promptTokens,
						completionTokens: result.usage.completionTokens,
						totalTokens: result.usage.totalTokens,
						latencyMs: Math.max(0, Date.now() - started),
						attempts: result.attempts,
						status: 'ok',
						errorCode: null,
						at
					});
					output = result.data;
					failure = null;
					break;
				} catch (caught) {
					failure = failureCodeFor(caught);
					const at = new Date();
					await recordUsage({
						learnerId: actor.userId,
						provider: 'deepseek',
						model: config.model,
						promptVersion: request.promptVersion,
						promptTokens: 0,
						completionTokens: 0,
						totalTokens: 0,
						latencyMs: Math.max(0, Date.now() - started),
						attempts: caught instanceof LlmClientError ? caught.attempts : 1,
						status: 'error',
						errorCode: caught instanceof LlmClientError ? caught.code : 'llm_error',
						at
					});
					if (attempt === 0 && failure !== 'timeout' && Date.now() < deadline) continue;
					break;
				}
			}
		}
	}
	if (output) {
		return { state: 'feedback', feedback: output, promptVersion: request.promptVersion };
	}
	return { state: 'failed', failureCode: failure ?? 'provider_error' };
}

export type SpeakingPracticeFeedbackAction =
	| {
			state: 'feedback';
			round: 1 | 2;
			feedback: SpeakingPracticeFeedback;
			transcript: string;
			pronunciation: SpeakingPracticePronunciation | null;
	  }
	| { state: 'consent' }
	| { state: 'pending' }
	| { state: 'unavailable'; failureCode: string | null }
	| { state: 'failed'; failureCode: string; transcript: string | null }
	| { state: 'not_found' }
	| { state: 'not_available' };

/**
 * `?/feedback`: cierra el intento con el transcript de H-412 y el feedback de
 * contenido. Sin `llm_transfer` devuelve `consent` y **no** guarda transcript
 * ni feedback (0 llamada/0 ledger); si el assessment está pending/unavailable
 * no inventa nada. Con `done`: si ya hay feedback guardado lo devuelve
 * (idempotente); si falla la LLM guarda transcript + `failed` para reintentar.
 */
export async function applySpeakingPracticeFeedback(
	actor: Actor,
	input: { assessmentId: string; round: number }
): Promise<SpeakingPracticeFeedbackAction> {
	const task = await resolveTask(actor);
	if (!task) return { state: 'not_available' };
	const assessmentId = typeof input.assessmentId === 'string' ? input.assessmentId.trim() : '';
	if (!UUID_RE.test(assessmentId)) return { state: 'not_found' };
	const round = input.round === 2 ? 2 : input.round === 1 ? 1 : null;
	if (round === null) return { state: 'not_found' };
	const day = practiceDayOf();
	const assessment = await getSpeechAssessment(actor.userId, assessmentId);
	if (!assessment) return { state: 'not_found' };
	const rows = await loadDayRows(actor.userId, day, round);
	const row = rows[0];
	if (!row || row.speech_assessment_id !== assessmentId) return { state: 'not_found' };
	if (row.feedback) {
		const cached = parseFeedback(row.feedback);
		if (cached) {
			return {
				state: 'feedback',
				round,
				feedback: cached,
				transcript: row.transcript ?? assessment.transcript ?? '',
				pronunciation: pronunciationOf(assessment)
			};
		}
	}
	if (assessment.status === 'pending') return { state: 'pending' };
	if (assessment.status === 'unavailable') {
		await pool.query(
			`update learner.speaking_practice_attempts set status='unavailable', updated_at=now()
			  where id=$1 and learner_id=$2`,
			[row.id, actor.userId]
		);
		return { state: 'unavailable', failureCode: assessment.failureCode };
	}
	const transcript = (assessment.transcript ?? '').trim();
	if (!transcript) {
		await pool.query(
			`update learner.speaking_practice_attempts set status='failed', updated_at=now()
			  where id=$1 and learner_id=$2`,
			[row.id, actor.userId]
		);
		return { state: 'failed', failureCode: 'empty_transcript', transcript: null };
	}
	if (!(await hasSpeakingPracticeLlmConsent(actor.userId))) {
		// Fail-closed: sin permiso no se guarda transcript/feedback ni se llama.
		return { state: 'consent' };
	}
	const question = questionFromInstructions(task.instructions);
	const result = await evaluateSpeakingPracticeFeedback(actor, { question, transcript });
	if (result.state === 'consent') return { state: 'consent' };
	if (result.state === 'failed') {
		await pool.query(
			`update learner.speaking_practice_attempts
			    set transcript=$3, status='failed', updated_at=now()
			  where id=$1 and learner_id=$2`,
			[row.id, actor.userId, transcript]
		);
		return { state: 'failed', failureCode: result.failureCode, transcript };
	}
	await pool.query(
		`update learner.speaking_practice_attempts
		    set transcript=$3, feedback=$4::jsonb, status='feedback', updated_at=now()
		  where id=$1 and learner_id=$2`,
		[row.id, actor.userId, transcript, JSON.stringify(result.feedback)]
	);
	return {
		state: 'feedback',
		round,
		feedback: result.feedback,
		transcript,
		pronunciation: pronunciationOf(assessment)
	};
}

/** `?/retry`: reproceso del assessment por H-412 (mismo dueño; no duplica audio). */
export async function retrySpeakingPracticeAssessment(
	actor: Actor,
	assessmentId: string
): Promise<SpeakingPracticeResult<{ status: string }>> {
	if (!UUID_RE.test(assessmentId)) return { ok: false, error: 'not_found' };
	try {
		const view = await retrySpeechAssessment(assessmentId, actor.userId);
		return { ok: true, value: { status: view.status } };
	} catch (caught) {
		if (caught instanceof SpeechApiError) return { ok: false, error: caught.code };
		return { ok: false, error: 'unknown' };
	}
}

/** `?/done`: reflexión H-108 y tarea guiada Done; no bloquea por voz/IA. */
export async function completeSpeakingPractice(
	actor: Actor,
	reflectionRaw: string
): Promise<SpeakingPracticeResult<{ taskId: string }>> {
	const reflection = reflectionRaw.replace(/[\r\n]+/g, ' ').trim();
	if (reflection === '') return { ok: false, error: 'reflection_required' };
	if (reflection.length > SPEAKING_PRACTICE_REFLECTION_MAX) {
		return { ok: false, error: 'reflection_too_long' };
	}
	const task = await resolveTask(actor);
	if (!task) return { ok: false, error: 'not_available' };
	try {
		await getPlanning().completeGuidedTask(actor, { taskId: task.id, reflection });
		return { ok: true, value: { taskId: task.id } };
	} catch (caught) {
		if (caught instanceof PlanningRuleError) return { ok: false, error: caught.code };
		return { ok: false, error: 'unknown' };
	}
}

/** Intentos del día (para tests/integración); sin audio. */
export async function listSpeakingPracticeAttempts(
	learnerId: string,
	day: string = practiceDayOf()
): Promise<SpeakingPracticeAttemptView[]> {
	const rows = await loadDayRows(learnerId, day);
	return mapAttempts(learnerId, rows);
}

export { practiceDayOf };

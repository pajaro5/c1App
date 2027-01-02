/**
 * Servicio de aplicaciÃ³n de sync (H-205; sync.md Â§3.2ï¿½3.3, Â§4, Â§6;
 * api-eventos Â§2.1).
 *
 * - `push(learnerId, body)`: valida el sobre (ï¿½0ï¿½200) y cada mutaciÃ³n por tipo
 *   (Zod discriminado por `type`), en orden. Idempotencia: `mutation_id` en
 *   `sync.processed_mutations` (duplicate si ya estaba; `mutation_conflict` si
 *   es de otro aprendiz) e intento por `attempt_id` (learner). Cada mutaciÃ³n
 *   devuelve `accepted` | `duplicate` | `rejected` con motivo; un rechazo no
 *   se marca como procesado ni deja intentos/estados a medias.
 * - `pull(learnerId, cursor)`: Ã­tems, intentos, planes con `server_seq > cursor`
 *   (pÃ¡gina ï¿½0ï¿½500 filas totales), estimaciones actuales y versiÃ³n de contenido;
 *   devuelve el nuevo cursor y `hasMore`. Cursor exclusivo; el cliente itera.
 * - Clock skew Â§6: si `occurred_at` > received_at + 5 min, se aplica con
 *   `received_at` y se marca `clockSkew=true` (visible en `attempts` del pull).
 * - PR2 solo acepta `attempt.recorded` y `first_encounter.completed`; el resto
 *   se rechaza `unsupported_type` (PR3 aÃ±ade session/placement/profile/â¬¦).
 * - RetenciÃ³n: cada push poda `processed_mutations` con mÃ¡s de 30 dÃ­as.
 */
import { z } from 'zod';
import { SyncRuleError } from './errors';
import {
	SYNC_MAX_BATCH,
	SYNC_PAGE_SIZE,
	effectiveOccurredAt,
	isSupportedMutationType,
	processedRetentionCutoff,
	type SyncRejectReason
} from '../domain/sync';
import type {
	PendingEvaluator,
	PendingEvaluationCategory,
	PendingEvaluationVerdict,
	SyncApplyResult,
	SyncAttemptInput,
	SyncCaptureCreateInput,
	SyncCaptureFields,
	SyncCaptureGateway,
	SyncCaptureUpdateInput,
	SyncClock,
	SyncContentGateway,
	SyncEvaluateResult,
	SyncFirstEncounterInput,
	SyncLearnerGateway,
	SyncMutationResult,
	SyncPlanningGateway,
	SyncPullResult,
	SyncPushResult,
	SyncRepository,
	SyncSessionCompletedInput
} from '../../../ports/sync';

const EVALUATION_CATEGORIES: readonly PendingEvaluationCategory[] = [
	'blocking_error',
	'minor_error',
	'correct',
	'correct_with_variation'
];

function isPendingCategory(value: unknown): value is PendingEvaluationCategory {
	return typeof value === 'string' && (EVALUATION_CATEGORIES as readonly string[]).includes(value);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseIsoDate(value: unknown): Date | null {
	if (typeof value !== 'string' || !ISO_RE.test(value)) return null;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

const uuidSchema = z.string().regex(UUID_RE);
const isoDateSchema = z.string().regex(ISO_RE);

/** Hechos del intento (`result`); `null` se normaliza a omitido. */
const factsSchema = z.object({
	correct: z.boolean().optional(),
	latencyMs: z.number().finite().nonnegative().nullable().optional(),
	hintsUsed: z.number().int().nonnegative().nullable().optional(),
	secondAttempt: z.boolean().nullable().optional(),
	minorErrorAccepted: z.boolean().nullable().optional(),
	detected: z.boolean().nullable().optional(),
	alsoReviewReceptive: z.boolean().optional()
});

const attemptSchema = z.object({
	id: uuidSchema,
	learner_item_id: uuidSchema,
	activity_type: z.string().trim().min(1).max(120),
	family: z.enum(['recognition', 'cued_recall', 'production', 'free_production']),
	exam_part: z.string().trim().min(1).max(40),
	subskill_codes: z.array(z.string().trim().min(1)).min(1).max(50),
	response: z.unknown().refine((value) => value !== null && value !== undefined),
	result: factsSchema.nullable().optional(),
	occurred_at: isoDateSchema.optional(),
	verb: z.string().trim().min(1).max(60).optional()
});

const firstEncounterSchema = z.object({
	attempt_id: uuidSchema,
	learner_item_id: uuidSchema,
	now_you: z.string().trim().min(1).max(500),
	now_you_attempts: z.union([z.literal(1), z.literal(2), z.literal(3)]),
	copied: z.boolean(),
	personal_sentence: z.string().trim().max(280).nullable().optional(),
	latency_ms: z.number().finite().nonnegative().nullable().optional(),
	occurred_at: isoDateSchema.optional()
});

const sessionCompletedSchema = z.object({
	session_id: uuidSchema.nullable().optional(),
	started_at: isoDateSchema,
	ended_at: isoDateSchema,
	chunk_for_tomorrow: uuidSchema.nullable().optional()
});

// H-302 Â· capturas. LÃ­mites de primer-encuentro.md Â§3/Â§9: selecciÃ³n 1..200
// caracteres; frase privada â‰¤40 palabras y â‰¤500 caracteres (null si no hay).
const CAPTURE_SELECTION_MAX = 200;
const CAPTURE_SENTENCE_MAX_CHARS = 500;
const CAPTURE_SENTENCE_MAX_WORDS = 40;
const CAPTURE_PROPOSED_CHUNK_MAX = 200;
const CAPTURE_GLOSS_MAX = 500;
const CAPTURE_TRIAGE = ['high_value', 'low_frequency', 'book_only'] as const;

const captureCreatedSchema = z.object({
	capture: z
		.object({
			id: uuidSchema,
			chapter_id: uuidSchema.nullable().optional(),
			// H-808: captura de artículo privado (`reading_p8`).
			article_id: uuidSchema.nullable().optional(),
			origin: z.enum(['reading', 'reading_p8']).optional(),
			selection: z.string(),
			sentence: z.string().nullable().optional(),
			channel: z.enum(['manual', 'ocr', 'kindle']),
			// Encargo tanda 2 · glosa y acepción PHaVE elegidas (opcionales; retrocompatible).
			gloss: z.string().max(CAPTURE_GLOSS_MAX).nullable().optional(),
			sense_id: uuidSchema.nullable().optional(),
			// Puntos 51/55 · campos nuevos opcionales (capturas antiguas no los traen).
			review_choice: z.enum(['review', 'skip']).nullable().optional(),
			review_reason: z.enum(['looked_up', 'book_specific', 'rare_word', 'user']).nullable().optional(),
			meaning_status: z.enum(['verified', 'unverified']).nullable().optional(),
			meaning_checked_at: isoDateSchema.nullable().optional()
		})
		.strict()
});

const captureUpdateFieldsSchema = z
	.object({
		selection: z.string().optional(),
		sentence: z.string().nullable().optional(),
		triage_final: z.enum(CAPTURE_TRIAGE).nullable().optional(),
		chunk_accepted: z.boolean().nullable().optional(),
		proposed_chunk: z.string().nullable().optional(),
		// H-303: acepción elegida (UUID|null); content la guarda con LWW.
		sense_id: uuidSchema.nullable().optional()
	})
	.strict();

const captureUpdatedSchema = z.object({
	capture_id: uuidSchema,
	fields: captureUpdateFieldsSchema,
	updated_at: isoDateSchema.optional(),
	device_id: z.string().trim().min(1).max(64).optional()
});

/** Normaliza la selecciÃ³n: recorta; 1..200 caracteres o null (invÃ¡lida). */
function normalizeCaptureSelection(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > CAPTURE_SELECTION_MAX) return null;
	return trimmed;
}

/**
 * Normaliza la frase privada: `null` si vacÃ­a/ausente; recorta; â‰¤40 palabras y
 * â‰¤500 caracteres. Devuelve `undefined` si es invÃ¡lida.
 */
function normalizeCaptureSentence(value: unknown): string | null | undefined {
	if (value === null || value === undefined) return null;
	if (typeof value !== 'string') return undefined;
	const trimmed = value.trim();
	if (trimmed.length === 0) return null;
	if (trimmed.length > CAPTURE_SENTENCE_MAX_CHARS) return undefined;
	const words = trimmed.split(/\s+/).filter((word) => word.length > 0);
	if (words.length > CAPTURE_SENTENCE_MAX_WORDS) return undefined;
	return trimmed;
}

const envelopeSchema = z.object({ mutations: z.array(z.unknown()) });

type AttemptPayload = z.infer<typeof attemptSchema>;
type FirstEncounterPayload = z.infer<typeof firstEncounterSchema>;

interface NormalizedAttempt {
	clientOccurredAt: Date;
	input: Omit<SyncAttemptInput, 'occurredAt' | 'receivedAt' | 'clockSkew'>;
}

/**
 * Normaliza `attempt.recorded`: `result` ausente/null ï¿½! pending_evaluation
 * (solo production/free_production); si viene, exige `correct` (o `detected`
 * en free_production) y proyecta solo los hechos de H-201.
 */
function normalizeAttempt(payload: AttemptPayload, outerOccurredAt: Date): NormalizedAttempt | null {
	const occurred = payload.occurred_at ? parseIsoDate(payload.occurred_at) : outerOccurredAt;
	if (!occurred) return null;
	const family = payload.family;
	const raw = payload.result ?? null;
	const base: Omit<SyncAttemptInput, 'occurredAt' | 'receivedAt' | 'clockSkew'> = {
		attemptId: payload.id,
		learnerItemId: payload.learner_item_id,
		activityType: payload.activity_type,
		family,
		examPart: payload.exam_part,
		subskillCodes: [...payload.subskill_codes],
		...(payload.verb ? { verb: payload.verb } : {}),
		response: payload.response
	};
	if (raw === null) {
		if (family !== 'production' && family !== 'free_production') return null;
		return { clientOccurredAt: occurred, input: { ...base, pendingEvaluation: true } };
	}
	if (family === 'free_production') {
		if (typeof raw.detected !== 'boolean') return null;
	} else if (typeof raw.correct !== 'boolean') {
		return null;
	}
	const result: NonNullable<SyncAttemptInput['result']> = {};
	if (typeof raw.correct === 'boolean') result.correct = raw.correct;
	if (typeof raw.latencyMs === 'number') result.latencyMs = raw.latencyMs;
	if (typeof raw.hintsUsed === 'number') result.hintsUsed = raw.hintsUsed;
	if (typeof raw.secondAttempt === 'boolean') result.secondAttempt = raw.secondAttempt;
	if (typeof raw.minorErrorAccepted === 'boolean') {
		result.minorErrorAccepted = raw.minorErrorAccepted;
	}
	if (typeof raw.detected === 'boolean') result.detected = raw.detected;
	return {
		clientOccurredAt: occurred,
		input: {
			...base,
			result,
			...(typeof raw.alsoReviewReceptive === 'boolean'
				? { alsoReviewReceptive: raw.alsoReviewReceptive }
				: {})
		}
	};
}

export interface SyncServiceDeps {
	repository: SyncRepository;
	learner: SyncLearnerGateway;
	planning: SyncPlanningGateway;
	content: SyncContentGateway;
	/**
	 * H-205 PR3: evaluador de intentos pending. `null`/omitido = no se evalÃºa
	 * (los pending se conservan; es el default de `createSyncFor` para no
	 * cambiar PR2). La app (`getSync`) lo cablea con el fake si AI_MODEâ‰ real.
	 */
	evaluator?: PendingEvaluator | null;
	/**
	 * H-302: gateway de capturas (`getContent().captures`). `null`/omitido =
	 * capacidad no cableada: `capture.*` se rechaza `unsupported_type` (los
	 * dobles de tests anteriores a H-302 no cambian).
	 */
	captures?: SyncCaptureGateway | null;
	clock?: SyncClock;
}

export type SyncService = ReturnType<typeof createSyncService>;

export function createSyncService(deps: SyncServiceDeps) {
	const { repository, learner, planning, content } = deps;
	const evaluator = deps.evaluator ?? null;
	const captures = deps.captures ?? null;
	const clock: SyncClock = deps.clock ?? { now: () => new Date() };

	function rejected(mutationId: string, reason: SyncRejectReason): SyncMutationResult {
		return { mutation_id: mutationId, status: 'rejected', reason };
	}

	async function applyAndRecord(
		learnerId: string,
		mutationId: string,
		receivedAt: Date,
		apply: () => Promise<SyncApplyResult>
	): Promise<SyncMutationResult> {
		const applied = await apply();
		if (applied.status === 'rejected') {
			return rejected(mutationId, (applied.reason as SyncRejectReason) ?? 'unknown');
		}
		const marked = await repository.markProcessed({
			mutationId,
			learnerId,
			processedAt: receivedAt
		});
		if (!marked) {
			// Carrera: otra peticiÃ³n registrÃ³ la mutaciÃ³n; solo es conflicto si es de otro aprendiz.
			const existing = await repository.findProcessed(mutationId);
			if (existing && existing.learnerId !== learnerId) {
				return rejected(mutationId, 'mutation_conflict');
			}
		}
		return { mutation_id: mutationId, status: applied.status };
	}

	/**
	 * H-205 PR3: evalÃºa los intentos pending del aprendiz (en orden `occurred_at`,
	 * `id`) con el evaluador cableado. Si no hay evaluador, o falla/el replay es
	 * invÃ¡lido, el intento se queda pending sin tocar FSRS/estado (se reintenta
	 * en el siguiente sync). Nunca lanza: no debe tumbar push/pull.
	 */
	async function evaluatePending(learnerId: string): Promise<number> {
		if (!evaluator) return 0;
		let appliedCount = 0;
		try {
			const pending = await learner.listPendingAttempts(learnerId, { limit: 500 });
			for (const attempt of pending.attempts) {
				if (attempt.family !== 'production' && attempt.family !== 'free_production') continue;
				let verdict: PendingEvaluationVerdict;
				try {
					verdict = await evaluator.evaluate({
						attemptId: attempt.attemptId,
						family: attempt.family,
						activityType: attempt.activityType,
						response: attempt.response
					});
				} catch {
					continue;
				}
				if (!verdict || !isPendingCategory(verdict.category)) continue;
				if (attempt.family === 'free_production' && typeof verdict.detected !== 'boolean') {
					continue;
				}
				const normalized: PendingEvaluationVerdict = {
					category: verdict.category,
					...(typeof verdict.detected === 'boolean' ? { detected: verdict.detected } : {}),
					evaluator: verdict.evaluator || 'fake',
					version: verdict.version || 'eval-fake-v1'
				};
				let outcome: SyncEvaluateResult;
				try {
					outcome = await learner.applyEvaluatedAttempt(learnerId, {
						attemptId: attempt.attemptId,
						verdict: normalized
					});
				} catch {
					continue;
				}
				if (outcome === 'applied') appliedCount += 1;
			}
		} catch {
			// Sin datos personales en el log; el pending se conserva y se reintenta.
			return appliedCount;
		}
		return appliedCount;
	}

	async function processMutation(
		learnerId: string,
		entry: unknown,
		receivedAt: Date
	): Promise<SyncMutationResult> {
		if (!isRecord(entry)) return rejected('', 'invalid_payload');
		const rawId = entry.mutation_id;
		if (typeof rawId !== 'string' || !UUID_RE.test(rawId)) return rejected('', 'invalid_payload');
		const mutationId = rawId;
		const type = entry.type;
		const outerOccurredAt = parseIsoDate(entry.occurred_at);
		if (typeof type !== 'string' || !outerOccurredAt) {
			return rejected(mutationId, 'invalid_payload');
		}
		const prior = await repository.findProcessed(mutationId);
		if (prior) {
			return prior.learnerId === learnerId
				? { mutation_id: mutationId, status: 'duplicate' }
				: rejected(mutationId, 'mutation_conflict');
		}
		if (!isSupportedMutationType(type)) return rejected(mutationId, 'unsupported_type');
		if (!isRecord(entry.payload)) return rejected(mutationId, 'invalid_payload');

		if (type === 'attempt.recorded') {
			const parsed = attemptSchema.safeParse(entry.payload.attempt);
			if (!parsed.success) return rejected(mutationId, 'invalid_payload');
			const normalized = normalizeAttempt(parsed.data, outerOccurredAt);
			if (!normalized) return rejected(mutationId, 'invalid_payload');
			const effective = effectiveOccurredAt(normalized.clientOccurredAt, receivedAt);
			return applyAndRecord(learnerId, mutationId, receivedAt, () =>
				learner.applyAttempt(learnerId, {
					...normalized.input,
					occurredAt: effective.occurredAt,
					receivedAt,
					clockSkew: effective.clockSkew
				})
			);
		}

		if (type === 'session.completed') {
			const parsed = sessionCompletedSchema.safeParse(entry.payload);
			if (!parsed.success) return rejected(mutationId, 'invalid_payload');
			const started = parseIsoDate(parsed.data.started_at);
			const ended = parseIsoDate(parsed.data.ended_at);
			if (!started || !ended || ended.getTime() < started.getTime()) {
				return rejected(mutationId, 'invalid_payload');
			}
			// Clock skew Â§6: los timestamps > received_at + 5 min se clampan a received_at.
			let effectiveStarted = effectiveOccurredAt(started, receivedAt).occurredAt;
			const effectiveEnded = effectiveOccurredAt(ended, receivedAt).occurredAt;
			if (effectiveStarted.getTime() > effectiveEnded.getTime()) effectiveStarted = effectiveEnded;
			const input: SyncSessionCompletedInput = {
				sessionId: parsed.data.session_id ?? null,
				startedAt: effectiveStarted,
				endedAt: effectiveEnded,
				chunkForTomorrow: parsed.data.chunk_for_tomorrow ?? null
			};
			return applyAndRecord(learnerId, mutationId, receivedAt, async () => {
				const outcome = await planning.completeSession(learnerId, input);
				return outcome.status === 'accepted'
					? { status: 'accepted' }
					: { status: 'rejected', reason: outcome.reason };
			});
		}

		if (type === 'capture.created') {
			if (!captures) return rejected(mutationId, 'unsupported_type');
			const parsed = captureCreatedSchema.safeParse(entry.payload);
			if (!parsed.success) return rejected(mutationId, 'invalid_payload');
			const capture = parsed.data.capture;
			const selection = normalizeCaptureSelection(capture.selection);
			if (!selection) return rejected(mutationId, 'invalid_payload');
			const sentence = normalizeCaptureSentence(capture.sentence);
			if (sentence === undefined) return rejected(mutationId, 'invalid_payload');
			let gloss: string | null = null;
			if (capture.gloss !== undefined && capture.gloss !== null) {
				const trimmed = capture.gloss.trim();
				if (trimmed.length > CAPTURE_GLOSS_MAX) return rejected(mutationId, 'invalid_payload');
				gloss = trimmed.length > 0 ? trimmed : null;
			}
			const senseId = capture.sense_id ?? null;
			let meaningCheckedAt: Date | null = null;
			if (capture.meaning_checked_at !== undefined && capture.meaning_checked_at !== null) {
				const parsedDate = new Date(capture.meaning_checked_at);
				if (Number.isNaN(parsedDate.getTime())) return rejected(mutationId, 'invalid_payload');
				meaningCheckedAt = parsedDate;
			}
			// Clock skew Â§6: `occurred_at` > received_at + 5 min se clampÐ° a
			// received_at; content usa `occurredAt` como `created_at`.
			const effective = effectiveOccurredAt(outerOccurredAt, receivedAt);
			const input: SyncCaptureCreateInput = {
				captureId: capture.id,
				chapterId: capture.chapter_id ?? '',
				articleId: capture.article_id ?? null,
				selection,
				sentence,
				channel: capture.channel,
				gloss,
				senseId,
				meaningStatus: capture.meaning_status ?? undefined,
				meaningCheckedAt,
				reviewChoice: capture.review_choice ?? undefined,
				reviewReason: capture.review_reason ?? undefined,
				occurredAt: effective.occurredAt,
				receivedAt,
				clockSkew: effective.clockSkew
			};
			return applyAndRecord(learnerId, mutationId, receivedAt, () =>
				captures.applyCaptureCreated(learnerId, input)
			);
		}

		if (type === 'capture.updated') {
			if (!captures) return rejected(mutationId, 'unsupported_type');
			const parsed = captureUpdatedSchema.safeParse(entry.payload);
			if (!parsed.success) return rejected(mutationId, 'invalid_payload');
			const rawFields = parsed.data.fields;
			const fields: SyncCaptureFields = {};
			let fieldCount = 0;
			if (rawFields.selection !== undefined) {
				const selection = normalizeCaptureSelection(rawFields.selection);
				if (!selection) return rejected(mutationId, 'invalid_payload');
				fields.selection = selection;
				fieldCount += 1;
			}
			if (rawFields.sentence !== undefined) {
				const sentence = normalizeCaptureSentence(rawFields.sentence);
				if (sentence === undefined) return rejected(mutationId, 'invalid_payload');
				fields.sentence = sentence;
				fieldCount += 1;
			}
			if (rawFields.triage_final !== undefined) {
				fields.triageFinal = rawFields.triage_final;
				fieldCount += 1;
			}
			if (rawFields.chunk_accepted !== undefined) {
				fields.chunkAccepted = rawFields.chunk_accepted;
				fieldCount += 1;
			}
			if (rawFields.proposed_chunk !== undefined) {
				if (rawFields.proposed_chunk === null) {
					fields.proposedChunk = null;
				} else {
					const chunk = rawFields.proposed_chunk.trim();
					if (chunk.length === 0 || chunk.length > CAPTURE_PROPOSED_CHUNK_MAX) {
						return rejected(mutationId, 'invalid_payload');
					}
					fields.proposedChunk = chunk;
				}
				fieldCount += 1;
			}
			if (rawFields.sense_id !== undefined) {
				fields.senseId = rawFields.sense_id;
				fieldCount += 1;
			}
			if (fieldCount === 0) return rejected(mutationId, 'invalid_payload');
			// LWW: `updated_at` del cliente (o el occurred_at del sobre si falta),
			// clampado por clock skew; el empate lo resuelve content con deviceId.
			const updatedAt = parsed.data.updated_at
				? parseIsoDate(parsed.data.updated_at)
				: outerOccurredAt;
			if (!updatedAt) return rejected(mutationId, 'invalid_payload');
			const effective = effectiveOccurredAt(updatedAt, receivedAt);
			const input: SyncCaptureUpdateInput = {
				captureId: parsed.data.capture_id,
				fields,
				updatedAt: effective.occurredAt,
				deviceId: parsed.data.device_id ?? null,
				receivedAt,
				clockSkew: effective.clockSkew
			};
			return applyAndRecord(learnerId, mutationId, receivedAt, () =>
				captures.applyCaptureUpdated(learnerId, input)
			);
		}

		const parsed = firstEncounterSchema.safeParse(entry.payload);
		if (!parsed.success) return rejected(mutationId, 'invalid_payload');
		const payload: FirstEncounterPayload = parsed.data;
		const occurred = payload.occurred_at ? parseIsoDate(payload.occurred_at) : outerOccurredAt;
		if (!occurred) return rejected(mutationId, 'invalid_payload');
		const effective = effectiveOccurredAt(occurred, receivedAt);
		const input: SyncFirstEncounterInput = {
			attemptId: payload.attempt_id,
			learnerItemId: payload.learner_item_id,
			nowYou: payload.now_you,
			nowYouAttempts: payload.now_you_attempts,
			copied: payload.copied,
			...(payload.personal_sentence !== undefined
				? { personalSentence: payload.personal_sentence }
				: {}),
			...(payload.latency_ms !== undefined ? { latencyMs: payload.latency_ms } : {}),
			occurredAt: effective.occurredAt,
			receivedAt,
			clockSkew: effective.clockSkew
		};
		return applyAndRecord(learnerId, mutationId, receivedAt, () =>
			learner.applyFirstEncounter(learnerId, input)
		);
	}

	return {
		/**
		 * `POST /api/v1/sync/push` (lÃ³gica): `{mutations:[â¬¦]}` ï¿½0ï¿½200, en orden.
		 * Lanza `SyncRuleError('invalid_batch'|'batch_too_large')` para el sobre;
		 * los problemas de una mutaciÃ³n van en `results[].reason`.
		 */
		async push(learnerId: string, body: unknown): Promise<SyncPushResult> {
			const envelope = envelopeSchema.safeParse(body);
			if (!envelope.success) throw new SyncRuleError('invalid_batch');
			if (envelope.data.mutations.length > SYNC_MAX_BATCH) {
				throw new SyncRuleError('batch_too_large');
			}
			const receivedAt = clock.now();
			const results: SyncMutationResult[] = [];
			for (const entry of envelope.data.mutations) {
				results.push(await processMutation(learnerId, entry, receivedAt));
			}
			// H-205 PR3: tras aplicar el lote se evalÃºan los pending (fake AI en R1).
			await evaluatePending(learnerId);
			if (results.length > 0) {
				await repository.pruneProcessed(processedRetentionCutoff(receivedAt));
			}
			return { results, serverTime: receivedAt.toISOString() };
		},

		/**
		 * `GET /api/v1/sync/pull?cursor=<n>` (lÃ³gica): filas con `server_seq >
		 * cursor`, pÃ¡gina ï¿½0ï¿½500 totales, orden por `server_seq`; `cursor` nuevo y
		 * `hasMore`. `estimates`/`contentVersion` son el estado actual.
		 */
		async pull(learnerId: string, cursor: number): Promise<SyncPullResult> {
			if (!Number.isSafeInteger(cursor) || cursor < 0) {
				throw new SyncRuleError('invalid_cursor');
			}
			// H-205 PR3: se evalÃºan los pending antes de construir la pÃ¡gina; los
			// intentos/Ã­tems actualizados llevan `server_seq` nuevo y salen ya en
			// este pull (si el cursor es anterior).
			await evaluatePending(learnerId);
			const serverTime = clock.now().toISOString();
			const limit = SYNC_PAGE_SIZE;
			const options = { cursor, limit };
			const [
				itemsDelta,
				attemptsDelta,
				plansDelta,
				capturesDelta,
				contextsDelta,
				estimates,
				contentVersion
			] = await Promise.all([
				learner.listChangedItems(learnerId, options),
				learner.listChangedAttempts(learnerId, options),
				planning.listChangedSnapshots(learnerId, options),
				captures
					? captures.listChangedCaptures(learnerId, options)
					: Promise.resolve({ captures: [], hasMore: false }),
				// H-303: contextos propios (delta por cursor; `book` privado del dueño).
				learner.listChangedContexts(learnerId, options),
				planning.getEstimates(learnerId),
				content.getVersion()
			]);
			type Entry = {
				seq: number;
				order: number;
				kind: 'item' | 'attempt' | 'plan' | 'capture' | 'context';
				row: unknown;
			};
			const entries: Entry[] = [
				...itemsDelta.items.map((row) => ({ seq: row.serverSeq, order: 0, kind: 'item' as const, row })),
				...attemptsDelta.attempts.map((row) => ({
					seq: row.serverSeq,
					order: 1,
					kind: 'attempt' as const,
					row
				})),
				...plansDelta.plans.map((row) => ({ seq: row.serverSeq, order: 2, kind: 'plan' as const, row })),
				...capturesDelta.captures.map((row) => ({
					seq: row.serverSeq,
					order: 3,
					kind: 'capture' as const,
					row
				})),
				...contextsDelta.contexts.map((row) => ({
					seq: row.serverSeq,
					order: 4,
					kind: 'context' as const,
					row
				}))
			].sort((a, b) => (a.seq !== b.seq ? a.seq - b.seq : a.order - b.order));
			const page = entries.slice(0, limit);
			const nextCursor = page.length > 0 ? page[page.length - 1].seq : cursor;
			const hasMore =
				entries.length > limit ||
				itemsDelta.hasMore ||
				attemptsDelta.hasMore ||
				plansDelta.hasMore ||
				capturesDelta.hasMore ||
				contextsDelta.hasMore;
			return {
				cursor: nextCursor,
				hasMore,
				learnerItems: page.filter((e) => e.kind === 'item').map((e) => e.row),
				attempts: page.filter((e) => e.kind === 'attempt').map((e) => e.row),
				plans: page.filter((e) => e.kind === 'plan').map((e) => e.row),
				captures: page.filter((e) => e.kind === 'capture').map((e) => e.row),
				contexts: page.filter((e) => e.kind === 'context').map((e) => e.row),
				estimates,
				contentVersion,
				serverTime
			};
		}
	};
}



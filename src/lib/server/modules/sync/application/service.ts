/**
 * Servicio de aplicación de sync (H-205; sync.md §3.2�3.3, §4, §6;
 * api-eventos §2.1).
 *
 * - `push(learnerId, body)`: valida el sobre (�0�200) y cada mutación por tipo
 *   (Zod discriminado por `type`), en orden. Idempotencia: `mutation_id` en
 *   `sync.processed_mutations` (duplicate si ya estaba; `mutation_conflict` si
 *   es de otro aprendiz) e intento por `attempt_id` (learner). Cada mutación
 *   devuelve `accepted` | `duplicate` | `rejected` con motivo; un rechazo no
 *   se marca como procesado ni deja intentos/estados a medias.
 * - `pull(learnerId, cursor)`: ítems, intentos, planes con `server_seq > cursor`
 *   (página �0�500 filas totales), estimaciones actuales y versión de contenido;
 *   devuelve el nuevo cursor y `hasMore`. Cursor exclusivo; el cliente itera.
 * - Clock skew §6: si `occurred_at` > received_at + 5 min, se aplica con
 *   `received_at` y se marca `clockSkew=true` (visible en `attempts` del pull).
 * - PR2 solo acepta `attempt.recorded` y `first_encounter.completed`; el resto
 *   se rechaza `unsupported_type` (PR3 añade session/placement/profile/⬦).
 * - Retención: cada push poda `processed_mutations` con más de 30 días.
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

const envelopeSchema = z.object({ mutations: z.array(z.unknown()) });

type AttemptPayload = z.infer<typeof attemptSchema>;
type FirstEncounterPayload = z.infer<typeof firstEncounterSchema>;

interface NormalizedAttempt {
	clientOccurredAt: Date;
	input: Omit<SyncAttemptInput, 'occurredAt' | 'receivedAt' | 'clockSkew'>;
}

/**
 * Normaliza `attempt.recorded`: `result` ausente/null �! pending_evaluation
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
	 * H-205 PR3: evaluador de intentos pending. `null`/omitido = no se evalúa
	 * (los pending se conservan; es el default de `createSyncFor` para no
	 * cambiar PR2). La app (`getSync`) lo cablea con el fake si AI_MODE≠real.
	 */
	evaluator?: PendingEvaluator | null;
	clock?: SyncClock;
}

export type SyncService = ReturnType<typeof createSyncService>;

export function createSyncService(deps: SyncServiceDeps) {
	const { repository, learner, planning, content } = deps;
	const evaluator = deps.evaluator ?? null;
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
			// Carrera: otra petición registró la mutación; solo es conflicto si es de otro aprendiz.
			const existing = await repository.findProcessed(mutationId);
			if (existing && existing.learnerId !== learnerId) {
				return rejected(mutationId, 'mutation_conflict');
			}
		}
		return { mutation_id: mutationId, status: applied.status };
	}

	/**
	 * H-205 PR3: evalúa los intentos pending del aprendiz (en orden `occurred_at`,
	 * `id`) con el evaluador cableado. Si no hay evaluador, o falla/el replay es
	 * inválido, el intento se queda pending sin tocar FSRS/estado (se reintenta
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
			// Clock skew §6: los timestamps > received_at + 5 min se clampan a received_at.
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
		 * `POST /api/v1/sync/push` (lógica): `{mutations:[⬦]}` �0�200, en orden.
		 * Lanza `SyncRuleError('invalid_batch'|'batch_too_large')` para el sobre;
		 * los problemas de una mutación van en `results[].reason`.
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
			// H-205 PR3: tras aplicar el lote se evalúan los pending (fake AI en R1).
			await evaluatePending(learnerId);
			if (results.length > 0) {
				await repository.pruneProcessed(processedRetentionCutoff(receivedAt));
			}
			return { results, serverTime: receivedAt.toISOString() };
		},

		/**
		 * `GET /api/v1/sync/pull?cursor=<n>` (lógica): filas con `server_seq >
		 * cursor`, página �0�500 totales, orden por `server_seq`; `cursor` nuevo y
		 * `hasMore`. `estimates`/`contentVersion` son el estado actual.
		 */
		async pull(learnerId: string, cursor: number): Promise<SyncPullResult> {
			if (!Number.isSafeInteger(cursor) || cursor < 0) {
				throw new SyncRuleError('invalid_cursor');
			}
			// H-205 PR3: se evalúan los pending antes de construir la página; los
			// intentos/ítems actualizados llevan `server_seq` nuevo y salen ya en
			// este pull (si el cursor es anterior).
			await evaluatePending(learnerId);
			const serverTime = clock.now().toISOString();
			const limit = SYNC_PAGE_SIZE;
			const options = { cursor, limit };
			const [itemsDelta, attemptsDelta, plansDelta, estimates, contentVersion] =
				await Promise.all([
					learner.listChangedItems(learnerId, options),
					learner.listChangedAttempts(learnerId, options),
					planning.listChangedSnapshots(learnerId, options),
					planning.getEstimates(learnerId),
					content.getVersion()
				]);
			type Entry = { seq: number; order: number; kind: 'item' | 'attempt' | 'plan'; row: unknown };
			const entries: Entry[] = [
				...itemsDelta.items.map((row) => ({ seq: row.serverSeq, order: 0, kind: 'item' as const, row })),
				...attemptsDelta.attempts.map((row) => ({
					seq: row.serverSeq,
					order: 1,
					kind: 'attempt' as const,
					row
				})),
				...plansDelta.plans.map((row) => ({ seq: row.serverSeq, order: 2, kind: 'plan' as const, row }))
			].sort((a, b) => (a.seq !== b.seq ? a.seq - b.seq : a.order - b.order));
			const page = entries.slice(0, limit);
			const nextCursor = page.length > 0 ? page[page.length - 1].seq : cursor;
			const hasMore =
				entries.length > limit || itemsDelta.hasMore || attemptsDelta.hasMore || plansDelta.hasMore;
			return {
				cursor: nextCursor,
				hasMore,
				learnerItems: page.filter((e) => e.kind === 'item').map((e) => e.row),
				attempts: page.filter((e) => e.kind === 'attempt').map((e) => e.row),
				plans: page.filter((e) => e.kind === 'plan').map((e) => e.row),
				estimates,
				contentVersion,
				serverTime
			};
		}
	};
}

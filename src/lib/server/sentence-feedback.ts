/**
 * H-307/H-309 · app root de la corrección al momento de la frase propia
 * (RN-97/RN-99, `primer-encuentro.md` §5.5, `ajustes-pruebas-r2.md` §1–2):
 * llamada síncrona al LLM (H-410, 15 s totales, un reintento si falla dentro
 * del presupuesto), consentimiento `llm_transfer` fail-closed, ledger
 * `purpose='sentence_feedback'` sin texto, persistencia en
 * `learner.sentence_feedback` (sin la frase) y report para admin.
 *
 * H-309 añade:
 * - `sentence-feedback-v2` con `tip` (`null` o `{fragment, note}`); el tip se
 *   guarda en `tip_fragment`/`tip_note` y se muestra aparte.
 * - Hasta **2 reintentos** (`retry-sentence-feedback`): cada reintento crea un
 *   Attempt append-only `first_encounter_retry` (la frase vive aquí) y una fila
 *   de feedback con `retry_of`/`retry_index`; **no** toca FSRS, dominio, bandas
 *   ni plan (no es `first_encounter`, que planning cuenta como nuevo del día).
 * - El fracaso/consentimiento de un reintento también queda persistido y
 *   consume el reintento; solo `minor`/`incorrect` con hueco muestran Try again.
 *
 * - Fake / HTTP falso: `AI_MODE=fake` + `SENTENCE_FEEDBACK_FAKE`
 *   (`correct|minor|incorrect|tip|rewrite|invalid|error|timeout`) y
 *   `SENTENCE_FEEDBACK_FAKE_EXAMPLE=none|present`; `AI_MODE=real` con
 *   `DEEPSEEK_BASE_URL` apuntando a un HTTP falso para `correct|minor|incorrect`,
 *   `tip`, `example:null`, inválido/500/timeout.
 * - El texto de la frase solo se envía al LLM (redactado por content) y vive en
 *   `learner.attempts`; **nunca** se guarda en `sentence_feedback`, ledger,
 *   auditoría ni logs.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { pool } from './db/client';
import { getContent } from './content';
import { recordAiUsage } from './ai';
import { loadAiConfig } from './modules/ai/domain/config';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import { LlmClientError } from './modules/ai/domain/errors';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';

export type SentenceFeedbackVerdict = 'correct' | 'minor' | 'incorrect';
export type SentenceFeedbackFailureCode = 'timeout' | 'network' | 'invalid_output' | 'provider_error';
type RowStatus = 'done' | 'failed' | 'not_authorized';

const ACTIVE_PROMPT_VERSION = 'sentence-feedback-v2';
const MAX_RETRIES = 2;
const MAX_SENTENCE_CHARS = 300;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SentenceFeedbackTip {
	fragment: string;
	note: string;
}

export interface SentenceFeedbackData {
	status: 'result' | 'fallback' | 'consent';
	sentence: string;
	reported: boolean;
	/** Attempt de esta frase (inicial o reintento); sirve para reportar. */
	attemptId: string;
	/** 0 = intento inicial; 1/2 = reintentos. */
	retryCount: number;
	/** true solo si el veredicto es minor/incorrect y quedan reintentos. */
	canRetry: boolean;
	tip: SentenceFeedbackTip | null;
	verdict?: SentenceFeedbackVerdict;
	explanation?: string;
	example?: string | null;
	failureCode?: SentenceFeedbackFailureCode;
}

export class SentenceFeedbackError extends Error {
	readonly code:
		| 'too_long'
		| 'sentence_required'
		| 'not_found'
		| 'not_reportable'
		| 'invalid_attempt'
		| 'not_retryable'
		| 'no_more_retries';
	readonly status: number;
	constructor(code: SentenceFeedbackError['code'], status: number) {
		super(code);
		this.name = 'SentenceFeedbackError';
		this.code = code;
		this.status = status;
	}
}

interface FeedbackContext {
	chunk: string;
	sense: string;
	definition: string;
}

interface FeedbackRow {
	id: string;
	attempt_id: string;
	learner_id: string;
	learner_item_id: string | null;
	sense_id: string | null;
	status: RowStatus;
	verdict: SentenceFeedbackVerdict | null;
	explanation: string | null;
	example: string | null;
	tip_fragment: string | null;
	tip_note: string | null;
	context: FeedbackContext | null;
	retry_of: string | null;
	retry_index: number;
	failure_code: SentenceFeedbackFailureCode | null;
	prompt_version: string;
	reported: boolean;
	reported_at: Date | null;
}

interface ContentFeedbackApi {
	request(input: {
		chunk: string;
		sense: string;
		definition: string;
		sentence: string;
	}): Promise<
		| {
				ok: true;
				systemPrompt: string;
				userPrompt: string;
				promptVersion: string;
				outputSchema: string;
				temperature: number;
		  }
		| { ok: false; reason: 'invalid_input' | 'sentence_too_long' }
	>;
	validateOutput(input: {
		output: unknown;
		sentence: string;
		chunk: string;
	}):
		| {
				ok: true;
				output: {
					verdict: SentenceFeedbackVerdict;
					explanation: string;
					example: string | null;
					tip: SentenceFeedbackTip | null;
				};
		  }
		| { ok: false; reasons: string[] };
}

function feedbackApi(): ContentFeedbackApi | null {
	const content = getContent() as unknown as { sentenceFeedback?: ContentFeedbackApi };
	return content.sentenceFeedback && typeof content.sentenceFeedback.request === 'function' && typeof content.sentenceFeedback.validateOutput === 'function'
		? content.sentenceFeedback
		: null;
}

async function hasTransferConsent(learnerId: string): Promise<boolean> {
	const rows = await pool.query(
		`select 1 from identity.consents
		  where user_id = $1 and kind = 'llm_transfer' and revoked_at is null limit 1`,
		[learnerId]
	);
	return rows.rows.length > 0;
}

const FEEDBACK_COLUMNS = `id, attempt_id, learner_id, learner_item_id, sense_id, status, verdict,
		        explanation, example, tip_fragment, tip_note, context, retry_of, retry_index,
		        failure_code, prompt_version, reported, reported_at`;

async function findFeedback(learnerId: string, attemptId: string): Promise<FeedbackRow | null> {
	const rows = await pool.query<FeedbackRow>(
		`select ${FEEDBACK_COLUMNS}
		   from learner.sentence_feedback where learner_id=$1 and attempt_id=$2 limit 1`,
		[learnerId, attemptId]
	);
	return rows.rows[0] ?? null;
}

function tipOf(row: FeedbackRow): SentenceFeedbackTip | null {
	if (!row.tip_fragment || !row.tip_note) return null;
	return { fragment: row.tip_fragment, note: row.tip_note };
}

function canRetryOf(row: FeedbackRow): boolean {
	return (
		row.status === 'done' &&
		(row.verdict === 'minor' || row.verdict === 'incorrect') &&
		row.retry_index < MAX_RETRIES
	);
}

function dataOf(row: FeedbackRow, sentence: string): SentenceFeedbackData {
	const base = {
		sentence,
		attemptId: row.attempt_id,
		retryCount: row.retry_index,
		tip: row.status === 'done' ? tipOf(row) : null
	};
	if (row.status === 'done') {
		return {
			...base,
			status: 'result',
			reported: row.reported,
			canRetry: canRetryOf(row),
			verdict: row.verdict ?? undefined,
			explanation: row.explanation ?? '',
			example: row.example ?? null
		};
	}
	if (row.status === 'not_authorized') {
		return { ...base, status: 'consent', reported: false, canRetry: false };
	}
	return {
		...base,
		status: 'fallback',
		reported: false,
		canRetry: false,
		...(row.failure_code ? { failureCode: row.failure_code } : {})
	};
}

async function persist(input: {
	learnerId: string;
	attemptId: string;
	learnerItemId: string | null;
	senseId: string | null;
	context: FeedbackContext | null;
	retryOf: string | null;
	retryIndex: number;
	promptVersion: string;
	status: RowStatus;
	verdict?: SentenceFeedbackVerdict | null;
	explanation?: string | null;
	example?: string | null;
	tip?: SentenceFeedbackTip | null;
	failureCode?: SentenceFeedbackFailureCode | null;
}): Promise<FeedbackRow> {
	const now = new Date();
	await pool.query(
		`insert into learner.sentence_feedback
		 (id, learner_id, attempt_id, learner_item_id, sense_id, status, verdict, explanation, example,
		  tip_fragment, tip_note, context, retry_of, retry_index,
		  failure_code, prompt_version, reported, reported_at, created_at, updated_at)
		 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,false,null,$17,$17)
		 on conflict (attempt_id) do nothing`,
		[
			randomUUID(),
			input.learnerId,
			input.attemptId,
			input.learnerItemId,
			input.senseId,
			input.status,
			input.verdict ?? null,
			input.explanation ?? null,
			input.example ?? null,
			input.tip?.fragment ?? null,
			input.tip?.note ?? null,
			input.context ? JSON.stringify(input.context) : null,
			input.retryOf,
			input.retryIndex,
			input.failureCode ?? null,
			input.promptVersion,
			now
		]
	);
	const row = await findFeedback(input.learnerId, input.attemptId);
	if (!row) throw new SentenceFeedbackError('not_found', 500);
	return row;
}

function fakeProfile(): string {
	return (process.env.SENTENCE_FEEDBACK_FAKE ?? '').trim().toLowerCase() || 'correct';
}

function fakeExamplePresent(): boolean {
	return (process.env.SENTENCE_FEEDBACK_FAKE_EXAMPLE ?? '').trim().toLowerCase() === 'present';
}

function fakeOutput(
	chunk: string,
	sentence: string,
	profile: string
): {
	verdict: SentenceFeedbackVerdict;
	explanation: string;
	example: string | null;
	tip: SentenceFeedbackTip | null;
} {
	const example = fakeExamplePresent()
		? 'We should use this expression in a different situation next week.'
		: null;
	if (profile === 'minor') {
		return { verdict: 'minor', explanation: `${chunk} is used correctly here, but check one small detail in the sentence.`, example, tip: null };
	}
	if (profile === 'incorrect') {
		return { verdict: 'incorrect', explanation: `${chunk} does not have the right meaning in this sentence.`, example, tip: null };
	}
	if (profile === 'tip') {
		const fragment = sentence.trim().split(/\s+/).filter(Boolean).slice(0, 2).join(' ') || chunk;
		return {
			verdict: 'correct',
			explanation: `${chunk} is used correctly in your sentence.`,
			example,
			tip: { fragment, note: `Try a more natural word for "${fragment}".` }
		};
	}
	if (profile === 'rewrite') {
		const words = sentence.trim().split(/\s+/).slice(0, 6).join(' ');
		return { verdict: 'correct', explanation: `${chunk} is fine. ${words} works well here.`, example: null, tip: null };
	}
	if (profile === 'invalid') {
		return { verdict: 'unknown' as SentenceFeedbackVerdict, explanation: '', example: null, tip: null };
	}
	return { verdict: 'correct', explanation: `${chunk} is used correctly in your sentence.`, example, tip: null };
}

function failureCodeFor(caught: unknown): SentenceFeedbackFailureCode {
	if (caught instanceof LlmClientError) {
		if (caught.code === 'timeout') return 'timeout';
		if (caught.code === 'network' || caught.code === 'rate_limit' || caught.code === 'http') return 'network';
		if (caught.code === 'invalid_json' || caught.code === 'invalid_output' || caught.code === 'invalid_response') {
			return 'invalid_output';
		}
		return 'provider_error';
	}
	return 'provider_error';
}

/**
 * Evalúa la frase y persiste la corrección. Idempotente por `attemptId` (la
 * fila existente se devuelve sin nueva llamada); sin consentimiento →
 * `not_authorized` (0 LLM/0 ledger); el fallo se persiste (`failed`) y no se
 * reintenta en llamadas posteriores.
 */
async function evaluateFeedbackCore(input: {
	learnerId: string;
	attemptId: string;
	learnerItemId: string | null;
	senseId: string | null;
	sentence: string;
	chunk: string;
	sense: string;
	definition: string;
	context: FeedbackContext | null;
	retryOf: string | null;
	retryIndex: number;
}): Promise<SentenceFeedbackData> {
	const sentence = input.sentence.trim();
	if (sentence.length === 0) throw new SentenceFeedbackError('sentence_required', 400);
	if (sentence.length > MAX_SENTENCE_CHARS) throw new SentenceFeedbackError('too_long', 400);
	const existing = await findFeedback(input.learnerId, input.attemptId);
	if (existing) return dataOf(existing, sentence);
	const context = input.context ?? { chunk: input.chunk, sense: input.sense, definition: input.definition };

	if (!(await hasTransferConsent(input.learnerId))) {
		const row = await persist({
			learnerId: input.learnerId,
			attemptId: input.attemptId,
			learnerItemId: input.learnerItemId,
			senseId: input.senseId,
			context,
			retryOf: input.retryOf,
			retryIndex: input.retryIndex,
			promptVersion: ACTIVE_PROMPT_VERSION,
			status: 'not_authorized'
		});
		return dataOf(row, sentence);
	}

	const api = feedbackApi();
	if (!api) {
		const row = await persist({
			learnerId: input.learnerId,
			attemptId: input.attemptId,
			learnerItemId: input.learnerItemId,
			senseId: input.senseId,
			context,
			retryOf: input.retryOf,
			retryIndex: input.retryIndex,
			promptVersion: ACTIVE_PROMPT_VERSION,
			status: 'failed',
			failureCode: 'invalid_output'
		});
		return dataOf(row, sentence);
	}

	let request: Awaited<ReturnType<ContentFeedbackApi['request']>>;
	try {
		request = await api.request({
			chunk: input.chunk,
			sense: input.sense,
			definition: input.definition,
			sentence
		});
	} catch {
		request = { ok: false, reason: 'invalid_input' };
	}
	if (!request.ok) {
		const row = await persist({
			learnerId: input.learnerId,
			attemptId: input.attemptId,
			learnerItemId: input.learnerItemId,
			senseId: input.senseId,
			context,
			retryOf: input.retryOf,
			retryIndex: input.retryIndex,
			promptVersion: ACTIVE_PROMPT_VERSION,
			status: 'failed',
			failureCode: 'invalid_output'
		});
		return dataOf(row, sentence);
	}
	const promptVersion = request.promptVersion;
	const config = loadAiConfig();
	const fake = config.mode === 'fake' || config.provider === 'fake';
	const timeoutOverride = Number(process.env.SENTENCE_FEEDBACK_TIMEOUT_MS ?? '');
	const budgetMs =
		Number.isFinite(timeoutOverride) && timeoutOverride > 0
			? Math.min(timeoutOverride, config.shortTimeoutMs)
			: config.shortTimeoutMs;

	let output: {
		verdict: SentenceFeedbackVerdict;
		explanation: string;
		example: string | null;
		tip: SentenceFeedbackTip | null;
	} | null = null;
	let failure: SentenceFeedbackFailureCode | null = null;

	if (fake) {
		const profile = fakeProfile();
		if (profile === 'error') failure = 'provider_error';
		else if (profile === 'timeout') failure = 'timeout';
		else {
			const raw = fakeOutput(input.chunk, sentence, profile);
			const validated = api.validateOutput({ output: raw, sentence, chunk: input.chunk });
			if (validated.ok) output = validated.output;
			else failure = 'invalid_output';
		}
	} else {
		const client = createDeepSeekClient({ config });
		const deadline = Date.now() + budgetMs;
		const messages = [
			{ role: 'system' as const, content: request.systemPrompt },
			{ role: 'user' as const, content: request.userPrompt }
		];
		for (let attempt = 0; attempt < 2; attempt += 1) {
			const remaining = deadline - Date.now();
			if (remaining <= 0) {
				failure = 'timeout';
				break;
			}
			const started = Date.now();
			try {
				const result = await client.completeJson<{
					verdict: SentenceFeedbackVerdict;
					explanation: string;
					example: string | null;
					tip: SentenceFeedbackTip | null;
				}>({
					purpose: 'sentence_feedback',
					messages,
					temperature: request.temperature,
					timeoutMs: remaining,
					maxRetries: 0,
					maxInvalidRetries: 0,
					validate: (data) => {
						const validated = api.validateOutput({ output: data, sentence, chunk: input.chunk });
						return validated.ok
							? { ok: true, value: validated.output }
							: { ok: false, issues: validated.reasons };
					}
				});
				const at = new Date();
				await recordAiUsage({
					learnerId: input.learnerId,
					purpose: 'sentence_feedback',
					provider: result.provider,
					model: result.model,
					promptVersion,
					rubricVersion: null,
					promptTokens: result.usage.promptTokens,
					completionTokens: result.usage.completionTokens,
					totalTokens: result.usage.totalTokens,
					costUsd: estimateLlmCostUsd({
						provider: result.provider,
						model: result.model,
						promptTokens: result.usage.promptTokens,
						completionTokens: result.usage.completionTokens,
						at
					}),
					latencyMs: Math.max(0, Date.now() - started),
					attempts: result.attempts,
					status: 'ok',
					errorCode: null,
					at
				}).catch(() => undefined);
				output = result.data;
				failure = null;
				break;
			} catch (caught) {
				const code = failureCodeFor(caught);
				const at = new Date();
				await recordAiUsage({
					learnerId: input.learnerId,
					purpose: 'sentence_feedback',
					provider: 'deepseek',
					model: config.model,
					promptVersion,
					rubricVersion: null,
					promptTokens: 0,
					completionTokens: 0,
					totalTokens: 0,
					costUsd: 0,
					latencyMs: Math.max(0, Date.now() - started),
					attempts: caught instanceof LlmClientError ? caught.attempts : 1,
					status: 'error',
					errorCode: caught instanceof LlmClientError ? caught.code : 'llm_error',
					at
				}).catch(() => undefined);
				failure = code;
				// Un reintento solo si falla (inválido/red/5xx) y queda presupuesto;
				// timeout agotado no reintenta.
				if (attempt === 0 && code !== 'timeout' && Date.now() < deadline) continue;
				break;
			}
		}
	}

	let row: FeedbackRow;
	if (output) {
		row = await persist({
			learnerId: input.learnerId,
			attemptId: input.attemptId,
			learnerItemId: input.learnerItemId,
			senseId: input.senseId,
			context,
			retryOf: input.retryOf,
			retryIndex: input.retryIndex,
			promptVersion,
			status: 'done',
			verdict: output.verdict,
			explanation: output.explanation,
			example: output.example,
			tip: output.tip,
			failureCode: null
		});
	} else {
		row = await persist({
			learnerId: input.learnerId,
			attemptId: input.attemptId,
			learnerItemId: input.learnerItemId,
			senseId: input.senseId,
			context,
			retryOf: input.retryOf,
			retryIndex: input.retryIndex,
			promptVersion,
			status: 'failed',
			failureCode: failure ?? 'provider_error'
		});
	}
	return dataOf(row, sentence);
}

/** H-307/H-309 · evalúa la frase inicial (Attempt `first_encounter`). */
export async function evaluateSentenceFeedback(input: {
	learnerId: string;
	attemptId: string;
	learnerItemId: string | null;
	senseId: string | null;
	sentence: string;
	chunk: string;
	sense: string;
	definition: string;
}): Promise<SentenceFeedbackData> {
	return evaluateFeedbackCore({
		...input,
		context: { chunk: input.chunk, sense: input.sense, definition: input.definition },
		retryOf: null,
		retryIndex: 0
	});
}

/**
 * H-309 · reintento de la frase (máx. 2). Crea un Attempt append-only
 * `first_encounter_retry` (sin FSRS/dominio/bandas/plan) y una fila de
 * feedback ligada a `retry_of` (Attempt raíz) + `retry_index` (1|2).
 * Idempotente por `attemptId` (id del nuevo reintento). El padre debe estar
 * `done` con veredicto `minor`/`incorrect` y quedarle algún reintento.
 */
export async function retrySentenceFeedback(input: {
	learnerId: string;
	attemptId: string;
	parentAttemptId: string;
	sentence: string;
}): Promise<SentenceFeedbackData> {
	const sentence = typeof input.sentence === 'string' ? input.sentence.trim() : '';
	const attemptId = typeof input.attemptId === 'string' ? input.attemptId.trim() : '';
	const parentAttemptId = typeof input.parentAttemptId === 'string' ? input.parentAttemptId.trim() : '';
	if (!UUID_PATTERN.test(attemptId) || !UUID_PATTERN.test(parentAttemptId)) {
		throw new SentenceFeedbackError('invalid_attempt', 400);
	}
	if (sentence.length === 0) throw new SentenceFeedbackError('sentence_required', 400);
	if (sentence.length > MAX_SENTENCE_CHARS) throw new SentenceFeedbackError('too_long', 400);
	const existing = await findFeedback(input.learnerId, attemptId);
	if (existing) return dataOf(existing, sentence);
	const parent = await findFeedback(input.learnerId, parentAttemptId);
	if (!parent || parent.status !== 'done' || !parent.verdict || parent.verdict === 'correct') {
		throw new SentenceFeedbackError('not_retryable', 409);
	}
	const rootAttemptId = parent.retry_of ?? parent.attempt_id;
	let context = parent.context;
	if (!context && parent.retry_of) {
		const root = await findFeedback(input.learnerId, parent.retry_of);
		context = root?.context ?? null;
	}
	const countResult = await pool.query<{ n: number }>(
		`select count(*)::int as n from learner.sentence_feedback
		  where learner_id=$1 and retry_of=$2`,
		[input.learnerId, rootAttemptId]
	);
	const nextRetry = (countResult.rows[0]?.n ?? 0) + 1;
	if (nextRetry > MAX_RETRIES) throw new SentenceFeedbackError('no_more_retries', 409);
	const now = new Date();
	await pool.query(
		`insert into learner.attempts
		 (id, learner_id, learner_item_id, task_id, activity_type, track, exam_part,
		  subskill_codes, verb, response, result, occurred_at, received_at, exam_item_id,
		  family, clock_skew)
		 values ($1,$2,$3,null,'first_encounter_retry','productive','RUE1',
		         ARRAY['RUE1.PHRV'],'encountered',$4::jsonb,$5::jsonb,$6,$6,null,'production',false)
		 on conflict (id) do nothing`,
		[
			attemptId,
			input.learnerId,
			parent.learner_item_id,
			JSON.stringify({ personalSentence: sentence, retryOf: rootAttemptId, retryIndex: nextRetry }),
			JSON.stringify({
				firstEncounterRetry: true,
				retryOf: rootAttemptId,
				retryIndex: nextRetry,
				personalSentence: sentence,
				stateBefore: 'noticed',
				stateAfter: 'noticed',
				pendingEvaluation: false
			}),
			now
		]
	);
	try {
		return await evaluateFeedbackCore({
			learnerId: input.learnerId,
			attemptId,
			learnerItemId: parent.learner_item_id,
			senseId: parent.sense_id,
			sentence,
			chunk: context?.chunk ?? '',
			sense: context?.sense ?? '',
			definition: context?.definition ?? '',
			context,
			retryOf: rootAttemptId,
			retryIndex: nextRetry
		});
	} catch (caught) {
		if ((caught as { code?: string }).code === '23505') {
			const raced = await findFeedback(input.learnerId, attemptId);
			if (raced) return dataOf(raced, sentence);
			throw new SentenceFeedbackError('no_more_retries', 409);
		}
		throw caught;
	}
}

/**
 * H-307 · lectura idempotente para el reenvío del mismo `attemptId`: devuelve
 * la misma data (`result`/`fallback`/`consent`) sin llamar al LLM ni tocar
 * planning/learner (el ítem ya está `noticed`/`retried`). `null` si aún no hay
 * fila.
 */
export async function getExistingSentenceFeedback(
	learnerId: string,
	attemptId: string,
	sentence: string
): Promise<SentenceFeedbackData | null> {
	const text = typeof sentence === 'string' ? sentence.trim() : '';
	if (text.length === 0) return null;
	const row = await findFeedback(learnerId, attemptId);
	return row ? dataOf(row, text) : null;
}

/**
 * `?/report-sentence-feedback`: dueño, solo `done`, idempotente y audita
 * `sentence_feedback.reported` una sola vez (ids, sin frase/PII).
 */
export async function reportSentenceFeedback(
	actorId: string,
	learnerId: string,
	attemptId: string
): Promise<{ ok: true; reported: true }> {
	const existing = await findFeedback(learnerId, attemptId);
	// Solo dueño y solo `done`; cualquier otra cosa (inexistente, ajena,
	// fallback/consent) → 409 not_reportable (sin filtrar si existe o no).
	if (!existing || existing.status !== 'done') {
		throw new SentenceFeedbackError('not_reportable', 409);
	}
	if (existing.reported) return { ok: true, reported: true };
	const updated = await pool.query<{ id: string }>(
		`update learner.sentence_feedback
		    set reported=true, reported_at=now(), updated_at=now()
		  where learner_id=$1 and attempt_id=$2 and status='done' and reported=false
		  returning id`,
		[learnerId, attemptId]
	);
	if (updated.rows[0]) {
		await pool
			.query(
				`insert into public.audit_log (id, actor_id, action, subject_type, subject_id, details, at)
				 values ($1,$2,'sentence_feedback.reported','sentence_feedback',$3,$4::jsonb,now())`,
				[
					randomUUID(),
					actorId,
					updated.rows[0].id,
					JSON.stringify({
						attempt_id: attemptId,
						learner_id: learnerId,
						sense_id: existing.sense_id,
						learner_item_id: existing.learner_item_id
					})
				]
			)
			.catch(() => undefined);
	}
	return { ok: true, reported: true };
}

/** Admin: correcciones reportadas, sin frase/email/PII. */
export async function listReportedSentenceFeedback(): Promise<
	Array<{
		attemptId: string;
		senseId: string | null;
		verdict: string;
		explanation: string;
		example: string | null;
		reportedAt: Date;
	}>
> {
	const rows = await pool.query<{
		attempt_id: string;
		sense_id: string | null;
		verdict: string;
		explanation: string;
		example: string | null;
		reported_at: Date;
	}>(
		`select attempt_id, sense_id, verdict, explanation, example, reported_at
		   from learner.sentence_feedback
		  where reported=true and status='done'
		  order by reported_at desc nulls last, updated_at desc`
	);
	return rows.rows.map((row) => ({
		attemptId: row.attempt_id,
		senseId: row.sense_id,
		verdict: row.verdict,
		explanation: row.explanation,
		example: row.example,
		reportedAt: row.reported_at
	}));
}

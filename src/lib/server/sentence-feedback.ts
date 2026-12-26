/**
 * H-307 · app root de la corrección al momento de la frase propia (RN-97,
 * `primer-encuentro.md` §5.5): llamada síncrona al LLM (H-410, 15 s totales,
 * un reintento si falla dentro del presupuesto), consentimiento `llm_transfer`
 * fail-closed, ledger `purpose='sentence_feedback'` sin texto, persistencia en
 * `learner.sentence_feedback` (sin la frase) y report para admin.
 *
 * - Fake / HTTP falso: `AI_MODE=fake` + `SENTENCE_FEEDBACK_FAKE`
 *   (`correct|minor|incorrect|rewrite|invalid|error|timeout`) y
 *   `SENTENCE_FEEDBACK_FAKE_EXAMPLE=none|present`; `AI_MODE=real` con
 *   `DEEPSEEK_BASE_URL` apuntando a un HTTP falso para `correct|minor|incorrect`,
 *   `example:null`, inválido/500/timeout.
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

export interface SentenceFeedbackData {
	status: 'result' | 'fallback' | 'consent';
	sentence: string;
	reported: boolean;
	verdict?: SentenceFeedbackVerdict;
	explanation?: string;
	example?: string | null;
	failureCode?: SentenceFeedbackFailureCode;
}

export class SentenceFeedbackError extends Error {
	readonly code: 'too_long' | 'sentence_required' | 'not_found' | 'not_reportable';
	readonly status: number;
	constructor(code: SentenceFeedbackError['code'], status: number) {
		super(code);
		this.name = 'SentenceFeedbackError';
		this.code = code;
		this.status = status;
	}
}

interface FeedbackRow {
	id: string;
	attempt_id: string;
	learner_item_id: string | null;
	sense_id: string | null;
	status: RowStatus;
	verdict: SentenceFeedbackVerdict | null;
	explanation: string | null;
	example: string | null;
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
	}): { ok: true; output: { verdict: SentenceFeedbackVerdict; explanation: string; example: string | null } } | { ok: false; reasons: string[] };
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

async function findFeedback(learnerId: string, attemptId: string): Promise<FeedbackRow | null> {
	const rows = await pool.query<FeedbackRow>(
		`select id, attempt_id, learner_item_id, sense_id, status, verdict, explanation, example,
		        failure_code, prompt_version, reported, reported_at
		   from learner.sentence_feedback where learner_id=$1 and attempt_id=$2 limit 1`,
		[learnerId, attemptId]
	);
	return rows.rows[0] ?? null;
}

function dataOf(row: FeedbackRow, sentence: string): SentenceFeedbackData {
	if (row.status === 'done') {
		return {
			status: 'result',
			sentence,
			reported: row.reported,
			verdict: row.verdict ?? undefined,
			explanation: row.explanation ?? '',
			example: row.example ?? null
		};
	}
	if (row.status === 'not_authorized') return { status: 'consent', sentence, reported: false };
	return {
		status: 'fallback',
		sentence,
		reported: false,
		...(row.failure_code ? { failureCode: row.failure_code } : {})
	};
}

async function persist(
	input: {
		learnerId: string;
		attemptId: string;
		learnerItemId: string | null;
		senseId: string | null;
		promptVersion: string;
		status: RowStatus;
		verdict?: SentenceFeedbackVerdict | null;
		explanation?: string | null;
		example?: string | null;
		failureCode?: SentenceFeedbackFailureCode | null;
	}
): Promise<FeedbackRow> {
	const now = new Date();
	await pool.query(
		`insert into learner.sentence_feedback
		 (id, learner_id, attempt_id, learner_item_id, sense_id, status, verdict, explanation, example,
		  failure_code, prompt_version, reported, reported_at, created_at, updated_at)
		 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,false,null,$12,$12)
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
): { verdict: SentenceFeedbackVerdict; explanation: string; example: string | null } {
	const example = fakeExamplePresent()
		? 'We should use this expression in a different situation next week.'
		: null;
	if (profile === 'minor') {
		return { verdict: 'minor', explanation: `${chunk} is used correctly here, but check one small detail in the sentence.`, example };
	}
	if (profile === 'incorrect') {
		return { verdict: 'incorrect', explanation: `${chunk} does not have the right meaning in this sentence.`, example };
	}
	if (profile === 'rewrite') {
		const words = sentence.trim().split(/\s+/).slice(0, 6).join(' ');
		return { verdict: 'correct', explanation: `${chunk} is fine. ${words} works well here.`, example: null };
	}
	if (profile === 'invalid') {
		return { verdict: 'unknown' as SentenceFeedbackVerdict, explanation: '', example: null };
	}
	return { verdict: 'correct', explanation: `${chunk} is used correctly in your sentence.`, example };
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
 * Evalúa la frase (idempotente por attempt): devuelve la fila existente sin
 * nueva llamada; sin consentimiento → `not_authorized` (0 LLM/0 ledger); el
 * fallo se persiste (`failed`) y no se reintenta en llamadas posteriores.
 */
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
	const sentence = input.sentence.trim();
	if (sentence.length === 0) throw new SentenceFeedbackError('sentence_required', 400);
	if (sentence.length > 300) throw new SentenceFeedbackError('too_long', 400);
	const existing = await findFeedback(input.learnerId, input.attemptId);
	if (existing) return dataOf(existing, sentence);

	if (!(await hasTransferConsent(input.learnerId))) {
		const row = await persist({
			learnerId: input.learnerId,
			attemptId: input.attemptId,
			learnerItemId: input.learnerItemId,
			senseId: input.senseId,
			promptVersion: 'sentence-feedback-v1',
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
			promptVersion: 'sentence-feedback-v1',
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
			promptVersion: 'sentence-feedback-v1',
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

	let output: { verdict: SentenceFeedbackVerdict; explanation: string; example: string | null } | null = null;
	let failure: SentenceFeedbackFailureCode | null = null;

	if (fake) {
		const profile = fakeProfile();
		if (profile === 'error') failure = 'provider_error';
		else if (profile === 'timeout') failure = 'timeout';
		else {
			const raw = fakeOutput(input.chunk, sentence, profile);
			const validated = api.validateOutput({ output: raw, sentence, chunk: input.chunk });
			if (validated.ok) output = validated.output;
			else failure = profile === 'invalid' ? 'invalid_output' : 'invalid_output';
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
			promptVersion,
			status: 'done',
			verdict: output.verdict,
			explanation: output.explanation,
			example: output.example,
			failureCode: null
		});
	} else {
		row = await persist({
			learnerId: input.learnerId,
			attemptId: input.attemptId,
			learnerItemId: input.learnerItemId,
			senseId: input.senseId,
			promptVersion,
			status: 'failed',
			failureCode: failure ?? 'provider_error'
		});
	}
	return dataOf(row, sentence);
}

/**
 * H-307 · lectura idempotente para el reenvío del mismo `attemptId`: devuelve
 * la misma data (`result`/`fallback`/`consent`) sin llamar al LLM ni tocar
 * planning/learner (el ítem ya está `noticed`). `null` si aún no hay fila.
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

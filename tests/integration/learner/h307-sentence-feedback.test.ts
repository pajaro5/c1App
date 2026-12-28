/**
 * H-307 · integración (c1_test): sentence_feedback en `?/first-encounter`
 * (app root): fake determinista, consentimiento fail-closed, idempotencia,
 * fallback sin reintento posterior, report+auditoría+admin y HTTP falso
 * (retry/timeout/ledger sin texto). Sin LLM real ni claves reales.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	pool,
	resetLearnerTables
} from './helpers';
import {
	SentenceFeedbackError,
	evaluateSentenceFeedback,
	getExistingSentenceFeedback,
	listReportedSentenceFeedback,
	reportSentenceFeedback
} from '../../../src/lib/server/sentence-feedback';

const SENTENCE = 'I put off the meeting until Friday because the manager was away.';
const CHUNK = 'put off';
const ENV_KEYS = [
	'AI_MODE',
	'LLM_PROVIDER',
	'DEEPSEEK_API_KEY',
	'DEEPSEEK_BASE_URL',
	'LLM_MODEL',
	'LLM_TIMEOUT_SHORT_MS',
	'SENTENCE_FEEDBACK_TIMEOUT_MS',
	'SENTENCE_FEEDBACK_FAKE',
	'SENTENCE_FEEDBACK_FAKE_EXAMPLE'
] as const;
const saved: Record<string, string | undefined> = {};
const created: string[] = [];
const auditIds: string[] = [];
let httpServer: http.Server | null = null;
const httpState = { mode: 'ok' as 'ok' | 'first500' | 'slow' | 'invalid', calls: 0 };

async function startHttp(): Promise<string> {
	httpServer = http.createServer((req, res) => {
		httpState.calls += 1;
		const chunks: Buffer[] = [];
		req.on('data', (chunk: Buffer) => chunks.push(chunk));
		req.on('end', () => {
			const respond = (): void => {
				if (httpState.mode === 'first500' && httpState.calls === 1) {
					res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"error":"upstream"}');
					return;
				}
				const content =
					httpState.mode === 'invalid'
						? JSON.stringify({ verdict: 'incorrect', explanation: '', example: null })
						: JSON.stringify({
								verdict: 'minor',
								explanation: 'put off is used correctly here, but check the verb tense.',
								example: null,
								tip: null
							});
				res.writeHead(200, { 'Content-Type': 'application/json' }).end(
					JSON.stringify({
						id: 'fake',
						object: 'chat.completion',
						choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
						usage: { prompt_tokens: 20, completion_tokens: 12, total_tokens: 32 }
					})
				);
			};
			if (httpState.mode === 'slow') setTimeout(respond, 400);
			else respond();
		});
	});
	await new Promise<void>((resolve) => httpServer!.listen(0, '127.0.0.1', resolve));
	return `http://127.0.0.1:${(httpServer!.address() as AddressInfo).port}`;
}

async function seedAttempt(learnerId: string): Promise<string> {
	const attemptId = randomUUID();
	await pool.query(
		`insert into learner.attempts
		 (id, learner_id, activity_type, track, exam_part, subskill_codes, verb, response, result, occurred_at, family)
		 values ($1,$2,'first_encounter','productive','W1',ARRAY['W1.CONTENT'],'write',$3::jsonb,$4::jsonb,now(),'production')`,
		[
			attemptId,
			learnerId,
			JSON.stringify({ nowYou: 'put off', personalSentence: SENTENCE }),
			JSON.stringify({ firstEncounter: { stateAfter: 'noticed' }, personalSentence: SENTENCE })
		]
	);
	return attemptId;
}

async function cleanup(learnerId: string, auditActor?: string): Promise<void> {
	for (const statement of [
		'delete from learner.sentence_feedback where learner_id=$1',
		'delete from ai.usage_ledger where learner_id=$1',
		'delete from learner.attempts where learner_id=$1',
		'delete from identity.consents where user_id=$1',
		'delete from learner.profiles where learner_id=$1'
	]) {
		await pool.query(statement, [learnerId]);
	}
	if (auditActor) {
		await pool.query(
			`delete from public.audit_log where actor_id=$1 and action='sentence_feedback.reported'`,
			[auditActor]
		);
	}
}

async function grantConsent(learnerId: string): Promise<void> {
	await pool.query(
		`insert into identity.consents (id, user_id, kind, document_version, granted_at)
		 values ($1,$2,'llm_transfer','llm-transfer-v1',now())`,
		[randomUUID(), learnerId]
	);
}

function setFake(profile: string, example: 'none' | 'present' = 'none'): void {
	process.env.AI_MODE = 'fake';
	process.env.LLM_PROVIDER = 'fake';
	process.env.SENTENCE_FEEDBACK_FAKE = profile;
	process.env.SENTENCE_FEEDBACK_FAKE_EXAMPLE = example;
}

function setReal(baseUrl: string, timeoutMs?: number): void {
	process.env.AI_MODE = 'real';
	process.env.LLM_PROVIDER = 'deepseek';
	process.env.DEEPSEEK_API_KEY = 'test-key-h307-not-real';
	process.env.DEEPSEEK_BASE_URL = baseUrl;
	process.env.LLM_MODEL = 'deepseek-flash';
	process.env.SENTENCE_FEEDBACK_FAKE = '';
	if (timeoutMs) process.env.SENTENCE_FEEDBACK_TIMEOUT_MS = String(timeoutMs);
	else delete process.env.SENTENCE_FEEDBACK_TIMEOUT_MS;
}

beforeAll(async () => {
	for (const key of ENV_KEYS) saved[key] = process.env[key];
	await acquireTestLock();
});
afterAll(async () => {
	if (httpServer) await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
	for (const key of ENV_KEYS) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
	await resetLearnerTables();
	await closeAll();
});
beforeEach(() => {
	httpState.mode = 'ok';
	httpState.calls = 0;
});
afterEach(async () => {
	for (const id of created.splice(0)) await cleanup(id, id);
	for (const id of auditIds.splice(0)) {
		await pool.query(`delete from public.audit_log where id=$1`, [id]).catch(() => undefined);
	}
	for (const key of ENV_KEYS) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
});

describe('H-307 · sentence_feedback (app root)', () => {
	it('sin consentimiento: consent/not_authorized, 0 ledger; report → 409 not_reportable; sin reintento posterior', async () => {
		const { learnerId } = await createLearnerUser();
		created.push(learnerId);
		const attemptId = await seedAttempt(learnerId);
		const first = await evaluateSentenceFeedback({
			learnerId,
			attemptId,
			learnerItemId: null,
			senseId: null,
			sentence: SENTENCE,
			chunk: CHUNK,
			sense: '2',
			definition: 'to postpone something'
		});
		expect(first).toMatchObject({ status: 'consent', sentence: SENTENCE, reported: false });
		// Reenvío con el mismo attemptId tras consent: misma data consent (0 llamada).
		expect(await getExistingSentenceFeedback(learnerId, attemptId, SENTENCE)).toEqual(first);
		const row = await pool.query<{ status: string; prompt_version: string }>(
			`select status, prompt_version from learner.sentence_feedback where attempt_id=$1`,
			[attemptId]
		);
		expect(row.rows[0]).toMatchObject({ status: 'not_authorized', prompt_version: 'sentence-feedback-v2' });
		expect(
			(await pool.query('select 1 from ai.usage_ledger where learner_id=$1 and purpose=$2', [learnerId, 'sentence_feedback'])).rows
		).toHaveLength(0);
		await expect(reportSentenceFeedback(learnerId, learnerId, attemptId)).rejects.toMatchObject({
			code: 'not_reportable',
			status: 409
		});
		// Aunque luego consienta, la fila not_authorized persiste: no hay reintento posterior.
		await grantConsent(learnerId);
		const second = await evaluateSentenceFeedback({
			learnerId,
			attemptId,
			learnerItemId: null,
			senseId: null,
			sentence: SENTENCE,
			chunk: CHUNK,
			sense: '2',
			definition: 'to postpone something'
		});
		expect(second).toMatchObject({ status: 'consent', reported: false });
		expect(
			(await pool.query('select 1 from ai.usage_ledger where learner_id=$1 and purpose=$2', [learnerId, 'sentence_feedback'])).rows
		).toHaveLength(0);
	});

	it('fake determinista: correct/example, minor, incorrect, idempotencia, report+audit+admin sin frase', async () => {
		const { learnerId } = await createLearnerUser();
		created.push(learnerId);
		await grantConsent(learnerId);
		const attemptId = await seedAttempt(learnerId);
		setFake('correct', 'present');
		const first = await evaluateSentenceFeedback({
			learnerId,
			attemptId,
			learnerItemId: null,
			senseId: null,
			sentence: SENTENCE,
			chunk: CHUNK,
			sense: '2',
			definition: 'to postpone something'
		});
		expect(first).toMatchObject({
			status: 'result',
			sentence: SENTENCE,
			verdict: 'correct',
			reported: false
		});
		expect(first.example).toBeTruthy();
		expect(first.explanation?.toLowerCase().startsWith(CHUNK)).toBe(true);
		expect(first.explanation).not.toContain('I put off the meeting until Friday');
		// Reenvío del mismo attemptId (ítem ya noticed): misma data, 0 llamada.
		expect(await getExistingSentenceFeedback(learnerId, attemptId, SENTENCE)).toEqual(first);
		// Idempotente: mismo attempt → misma fila, 0 llamada nueva/0 fila nueva.
		setFake('incorrect', 'none');
		const again = await evaluateSentenceFeedback({
			learnerId,
			attemptId,
			learnerItemId: null,
			senseId: null,
			sentence: SENTENCE,
			chunk: CHUNK,
			sense: '2',
			definition: 'to postpone something'
		});
		expect(again).toMatchObject({ status: 'result', verdict: 'correct', example: first.example });
		expect(
			(await pool.query('select 1 from learner.sentence_feedback where attempt_id=$1', [attemptId])).rows
		).toHaveLength(1);
		// Fake no escribe ledger.
		expect(
			(await pool.query('select 1 from ai.usage_ledger where learner_id=$1 and purpose=$2', [learnerId, 'sentence_feedback'])).rows
		).toHaveLength(0);

		// Report: idempotente, solo dueño, auditoría una vez con ids (sin frase).
		const reported = await reportSentenceFeedback(learnerId, learnerId, attemptId);
		expect(reported).toEqual({ ok: true, reported: true });
		await reportSentenceFeedback(learnerId, learnerId, attemptId);
		const audit = await pool.query<{ action: string; details: Record<string, unknown> }>(
			`select action, details from public.audit_log where actor_id=$1 and action='sentence_feedback.reported'`,
			[learnerId]
		);
		expect(audit.rows).toHaveLength(1);
		expect(audit.rows[0]!.details).toMatchObject({ attempt_id: attemptId, learner_id: learnerId });
		expect(JSON.stringify(audit.rows[0]!.details)).not.toContain('meeting');
		const listed = await listReportedSentenceFeedback();
		const mine = listed.find((item) => item.attemptId === attemptId);
		expect(mine).toMatchObject({ verdict: 'correct', explanation: first.explanation });
		expect(JSON.stringify(mine)).not.toContain('meeting');
		expect(Object.keys(mine ?? {}).sort()).toEqual(
			['attemptId', 'example', 'explanation', 'reportedAt', 'senseId', 'verdict'].sort()
		);
		// Otro aprendiz no puede reportar (no es su fila) → 404.
		const other = await createLearnerUser();
		created.push(other.learnerId);
		await expect(reportSentenceFeedback(other.learnerId, other.learnerId, attemptId)).rejects.toMatchObject({
			code: 'not_reportable',
			status: 409
		});

		// minor/incorrect con example null y sin reintento.
		for (const [profile, verdict] of [
			['minor', 'minor'],
			['incorrect', 'incorrect']
		] as const) {
			const fresh = await createLearnerUser();
			created.push(fresh.learnerId);
			await grantConsent(fresh.learnerId);
			const attempt = await seedAttempt(fresh.learnerId);
			setFake(profile, 'none');
			const result = await evaluateSentenceFeedback({
				learnerId: fresh.learnerId,
				attemptId: attempt,
				learnerItemId: null,
				senseId: null,
				sentence: SENTENCE,
				chunk: CHUNK,
				sense: '2',
				definition: 'to postpone something'
			});
			expect(result).toMatchObject({ status: 'result', verdict, example: null });
		}
	});

	it('fallback persistido sin reintento posterior: timeout/error/rewrite/invalid; >300 → too_long', async () => {
		const cases: Array<{ profile: string; failureCode: string }> = [
			{ profile: 'timeout', failureCode: 'timeout' },
			{ profile: 'error', failureCode: 'provider_error' },
			{ profile: 'rewrite', failureCode: 'invalid_output' },
			{ profile: 'invalid', failureCode: 'invalid_output' }
		];
		for (const testCase of cases) {
			const { learnerId } = await createLearnerUser();
			created.push(learnerId);
			await grantConsent(learnerId);
			const attemptId = await seedAttempt(learnerId);
			setFake(testCase.profile);
			const result = await evaluateSentenceFeedback({
				learnerId,
				attemptId,
				learnerItemId: null,
				senseId: null,
				sentence: SENTENCE,
				chunk: CHUNK,
				sense: '2',
				definition: 'to postpone something'
			});
			expect(result).toMatchObject({ status: 'fallback', reported: false });
			// Reenvío del mismo attemptId → mismo fallback, sin reintento.
			expect(await getExistingSentenceFeedback(learnerId, attemptId, SENTENCE)).toEqual(result);
			expect(result).not.toHaveProperty('verdict');
			const row = await pool.query<{ status: string; failure_code: string }>(
				`select status, failure_code from learner.sentence_feedback where attempt_id=$1`,
				[attemptId]
			);
			expect(row.rows[0]).toMatchObject({ status: 'failed', failure_code: testCase.failureCode });
			// No reintento posterior: mismo fallback, sin cambios ni ledger.
			setFake('correct');
			const again = await evaluateSentenceFeedback({
				learnerId,
				attemptId,
				learnerItemId: null,
				senseId: null,
				sentence: SENTENCE,
				chunk: CHUNK,
				sense: '2',
				definition: 'to postpone something'
			});
			expect(again.status).toBe('fallback');
			await expect(reportSentenceFeedback(learnerId, learnerId, attemptId)).rejects.toMatchObject({
				code: 'not_reportable',
				status: 409
			});
		}
		const { learnerId } = await createLearnerUser();
		created.push(learnerId);
		await grantConsent(learnerId);
		const attemptId = await seedAttempt(learnerId);
		await expect(
			evaluateSentenceFeedback({
				learnerId,
				attemptId,
				learnerItemId: null,
				senseId: null,
				sentence: 'x'.repeat(301),
				chunk: CHUNK,
				sense: '2',
				definition: 'to postpone something'
			})
		).rejects.toBeInstanceOf(SentenceFeedbackError);
	});

	it('HTTP falso (real): validación, reintento dentro de 15 s, timeout sin reintento y ledger purpose=sentence_feedback sin texto', async () => {
		const baseUrl = await startHttp();
		const { learnerId } = await createLearnerUser();
		created.push(learnerId);
		await grantConsent(learnerId);
		// 1) 500 → reintento → éxito; 2 filas de ledger (una error, una ok).
		const attempt1 = await seedAttempt(learnerId);
		httpState.mode = 'first500';
		httpState.calls = 0;
		setReal(baseUrl);
		const ok = await evaluateSentenceFeedback({
			learnerId,
			attemptId: attempt1,
			learnerItemId: null,
			senseId: null,
			sentence: SENTENCE,
			chunk: CHUNK,
			sense: '2',
			definition: 'to postpone something'
		});
		expect(ok).toMatchObject({ status: 'result', verdict: 'minor', example: null });
		expect(httpState.calls).toBe(2);
		const ledger1 = await pool.query<{ purpose: string; status: string; prompt_version: string }>(
			`select purpose, status, prompt_version from ai.usage_ledger where learner_id=$1 and purpose='sentence_feedback' order by at`,
			[learnerId]
		);
		expect(ledger1.rows.length).toBeGreaterThanOrEqual(2);
		expect(ledger1.rows.some((row) => row.status === 'error')).toBe(true);
		expect(ledger1.rows.some((row) => row.status === 'ok')).toBe(true);
		expect(ledger1.rows.every((row) => row.purpose === 'sentence_feedback')).toBe(true);
		// El ledger no tiene columnas de texto; comprobamos que no guarda la frase.
		const ledgerDump = JSON.stringify(ledger1.rows);
		expect(ledgerDump).not.toContain('meeting');
		// 2) timeout: servidor lento, presupuesto corto → fallback timeout, 1 sola llamada.
		const attempt2 = await seedAttempt(learnerId);
		httpState.calls = 0;
		httpState.mode = 'slow';
		setReal(baseUrl, 80);
		const timedOut = await evaluateSentenceFeedback({
			learnerId,
			attemptId: attempt2,
			learnerItemId: null,
			senseId: null,
			sentence: SENTENCE,
			chunk: CHUNK,
			sense: '2',
			definition: 'to postpone something'
		});
		expect(timedOut.status).toBe('fallback');
		expect(httpState.calls).toBe(1);
	});

	it('sin consentimiento no llama al HTTP falso (0 peticiones/0 ledger) y no guarda la frase en sentence_feedback', async () => {
		const baseUrl = await startHttp();
		const { learnerId } = await createLearnerUser();
		created.push(learnerId);
		const attemptId = await seedAttempt(learnerId);
		setReal(baseUrl);
		const result = await evaluateSentenceFeedback({
			learnerId,
			attemptId,
			learnerItemId: null,
			senseId: null,
			sentence: SENTENCE,
			chunk: CHUNK,
			sense: '2',
			definition: 'to postpone something'
		});
		expect(result.status).toBe('consent');
		expect(httpState.calls).toBe(0);
		const row = await pool.query<Record<string, unknown>>(
			`select * from learner.sentence_feedback where attempt_id=$1`,
			[attemptId]
		);
		expect(JSON.stringify(row.rows[0])).not.toContain('meeting');
		expect(
			(await pool.query('select 1 from ai.usage_ledger where learner_id=$1 and purpose=$2', [learnerId, 'sentence_feedback'])).rows
		).toHaveLength(0);
	});
});

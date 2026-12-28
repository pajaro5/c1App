/**
 * H-309 · integración (c1_h309_test / base temporal con 0031): reintentos de la
 * frase propia (máx. 2), Attempt append-only `first_encounter_retry`, tip,
 * idempotencia, report del reintento, propiedad y sin FSRS/dominio/bandas/plan.
 * Sin LLM real ni claves reales (AI_MODE=fake).
 */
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
	listReportedSentenceFeedback,
	reportSentenceFeedback,
	retrySentenceFeedback
} from '../../../src/lib/server/sentence-feedback';

const SENTENCE = 'I put off the meeting until Friday because the manager was away.';
const RETRY_1 = 'I put off the meeting until Friday because the manager was away and I was very bussy.';
const RETRY_2 = 'I put off the meeting until Friday because the manager was away.';
const CHUNK = 'put off';
const ENV_KEYS = ['AI_MODE', 'LLM_PROVIDER', 'SENTENCE_FEEDBACK_FAKE'] as const;
const saved: Record<string, string | undefined> = {};
const created: string[] = [];

beforeAll(async () => {
	await acquireTestLock();
	for (const key of ENV_KEYS) saved[key] = process.env[key];
	process.env.AI_MODE = 'fake';
	process.env.LLM_PROVIDER = 'fake';
});

afterAll(async () => {
	for (const key of ENV_KEYS) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
	for (const learnerId of created) {
		await cleanup(learnerId);
	}
	await closeAll();
});

beforeEach(async () => {
	await resetLearnerTables();
	created.length = 0;
	process.env.SENTENCE_FEEDBACK_FAKE = 'minor';
});

afterEach(async () => {
	for (const learnerId of created) await cleanup(learnerId);
	created.length = 0;
	process.env.SENTENCE_FEEDBACK_FAKE = 'minor';
});

async function seedAttempt(learnerId: string): Promise<string> {
	const attemptId = randomUUID();
	await pool.query(
		`insert into learner.attempts
		 (id, learner_id, activity_type, track, exam_part, subskill_codes, verb, response, result, occurred_at, family)
		 values ($1,$2,'first_encounter','productive','RUE1',ARRAY['RUE1.PHRV'],'encountered',$3::jsonb,$4::jsonb,now(),'production')`,
		[
			attemptId,
			learnerId,
			JSON.stringify({ nowYou: 'put off', personalSentence: SENTENCE }),
			JSON.stringify({ firstEncounter: true, personalSentence: SENTENCE })
		]
	);
	return attemptId;
}

async function cleanup(learnerId: string): Promise<void> {
	for (const statement of [
		'delete from learner.sentence_feedback where learner_id=$1',
		'delete from ai.usage_ledger where learner_id=$1',
		'delete from learner.attempts where learner_id=$1',
		'delete from identity.consents where user_id=$1',
		'delete from learner.profiles where learner_id=$1'
	]) {
		await pool.query(statement, [learnerId]);
	}
}

async function grantConsent(learnerId: string): Promise<void> {
	await pool.query(
		`insert into identity.consents (id, user_id, kind, document_version, granted_at)
		 values ($1,$2,'llm_transfer','llm-transfer-v1',now())`,
		[randomUUID(), learnerId]
	);
}

async function newLearner(): Promise<{ learnerId: string; attemptId: string }> {
	const { learnerId } = await createLearnerUser();
	created.push(learnerId);
	await grantConsent(learnerId);
	return { learnerId, attemptId: await seedAttempt(learnerId) };
}

async function initial(
	learnerId: string,
	attemptId: string,
	sentence = SENTENCE
) {
	return evaluateSentenceFeedback({
		learnerId,
		attemptId,
		learnerItemId: null,
		senseId: null,
		sentence,
		chunk: CHUNK,
		sense: '2',
		definition: 'to postpone something'
	});
}

async function feedbackRows(learnerId: string) {
	const rows = await pool.query<{
		attempt_id: string;
		status: string;
		verdict: string | null;
		retry_of: string | null;
		retry_index: number;
		tip_fragment: string | null;
		tip_note: string | null;
		context: { chunk: string; sense: string; definition: string } | null;
		learner_item_id: string | null;
	}>(
		`select attempt_id, status, verdict, retry_of, retry_index, tip_fragment, tip_note, context, learner_item_id
		   from learner.sentence_feedback where learner_id=$1 order by retry_index, created_at`,
		[learnerId]
	);
	return rows.rows;
}

async function attemptRows(learnerId: string) {
	const rows = await pool.query<{
		id: string;
		activity_type: string;
		learner_item_id: string | null;
		response: Record<string, unknown>;
		result: Record<string, unknown>;
	}>(
		`select id, activity_type, learner_item_id, response, result
		   from learner.attempts where learner_id=$1 order by occurred_at, id`,
		[learnerId]
	);
	return rows.rows;
}

async function countRows(sql: string, params: unknown[] = []): Promise<number> {
	const result = await pool.query<{ n: number }>(sql, params);
	return result.rows[0]?.n ?? 0;
}

describe('H-309 · reintentos de la frase propia (app root)', () => {
	it('tip con veredicto correct: se persiste, no habilita reintento; contexto guardado; sin FSRS/plan/items', async () => {
		const { learnerId, attemptId } = await newLearner();
		process.env.SENTENCE_FEEDBACK_FAKE = 'tip';
		const before = {
			items: await countRows('select count(*)::int n from learner.learner_items where learner_id=$1', [learnerId]),
			reviews: await countRows(
				'select count(*)::int n from learner.review_logs rl join learner.learner_items li on li.id=rl.learner_item_id where li.learner_id=$1',
				[learnerId]
			),
			plans: await countRows('select count(*)::int n from planning.plan_snapshots')
		};
		const result = await initial(learnerId, attemptId);
		expect(result).toMatchObject({
			status: 'result',
			verdict: 'correct',
			attemptId,
			retryCount: 0,
			canRetry: false,
			reported: false
		});
		expect(result.tip).not.toBeNull();
		expect(result.tip?.fragment.length).toBeGreaterThan(0);
		expect(result.tip?.note.length).toBeGreaterThan(0);
		const rows = await feedbackRows(learnerId);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			attempt_id: attemptId,
			status: 'done',
			verdict: 'correct',
			retry_of: null,
			retry_index: 0,
			tip_fragment: result.tip?.fragment,
			tip_note: result.tip?.note,
			context: { chunk: CHUNK, sense: '2', definition: 'to postpone something' }
		});
		await expect(
			retrySentenceFeedback({ learnerId, attemptId: randomUUID(), parentAttemptId: attemptId, sentence: RETRY_1 })
		).rejects.toMatchObject({ code: 'not_retryable', status: 409 });
		expect(await attemptRows(learnerId)).toHaveLength(1);
		const after = {
			items: await countRows('select count(*)::int n from learner.learner_items where learner_id=$1', [learnerId]),
			reviews: await countRows(
				'select count(*)::int n from learner.review_logs rl join learner.learner_items li on li.id=rl.learner_item_id where li.learner_id=$1',
				[learnerId]
			),
			plans: await countRows('select count(*)::int n from planning.plan_snapshots')
		};
		expect(after).toEqual(before);
	});

	it('minor → reintento incorrect → reintento correct (Good use): 2 Attempts nuevos append-only, sin FSRS/plan; máx. 2 y 409 al tercero', async () => {
		const { learnerId, attemptId } = await newLearner();
		const plansBefore = await countRows('select count(*)::int n from planning.plan_snapshots');
		const first = await initial(learnerId, attemptId);
		expect(first).toMatchObject({
			status: 'result',
			verdict: 'minor',
			attemptId,
			retryCount: 0,
			canRetry: true,
			tip: null
		});
		const retry1Id = randomUUID();
		process.env.SENTENCE_FEEDBACK_FAKE = 'incorrect';
		const r1 = await retrySentenceFeedback({ learnerId, attemptId: retry1Id, parentAttemptId: attemptId, sentence: RETRY_1 });
		expect(r1).toMatchObject({
			status: 'result',
			verdict: 'incorrect',
			attemptId: retry1Id,
			retryCount: 1,
			canRetry: true
		});
		const retry2Id = randomUUID();
		process.env.SENTENCE_FEEDBACK_FAKE = 'correct';
		const r2 = await retrySentenceFeedback({
			learnerId,
			attemptId: retry2Id,
			parentAttemptId: retry1Id,
			sentence: RETRY_2
		});
		expect(r2).toMatchObject({
			status: 'result',
			verdict: 'correct',
			attemptId: retry2Id,
			retryCount: 2,
			canRetry: false
		});
		expect(r2.sentence).toBe(RETRY_2);
		const rows = await feedbackRows(learnerId);
		expect(rows.map((row) => row.retry_index)).toEqual([0, 1, 2]);
		expect(rows.map((row) => row.attempt_id)).toEqual([attemptId, retry1Id, retry2Id]);
		expect(rows[0]?.retry_of).toBeNull();
		expect(rows[1]?.retry_of).toBe(attemptId);
		expect(rows[2]?.retry_of).toBe(attemptId);
		expect(rows[2]?.context).toEqual({ chunk: CHUNK, sense: '2', definition: 'to postpone something' });
		const attempts = await attemptRows(learnerId);
		expect(attempts.map((attempt) => attempt.activity_type)).toEqual([
			'first_encounter',
			'first_encounter_retry',
			'first_encounter_retry'
		]);
		expect(attempts[1]?.response).toMatchObject({
			personalSentence: RETRY_1,
			retryOf: attemptId,
			retryIndex: 1
		});
		expect(attempts[2]?.response).toMatchObject({
			personalSentence: RETRY_2,
			retryOf: attemptId,
			retryIndex: 2
		});
		expect(attempts[2]?.result).toMatchObject({
			firstEncounterRetry: true,
			retryOf: attemptId,
			retryIndex: 2,
			personalSentence: RETRY_2
		});
		// Appendix-only: el Attempt inicial no cambia y no hay FSRS/ReviewLog/plan.
		expect(attempts[0]?.response).toMatchObject({ personalSentence: SENTENCE });
		expect(
			await countRows(
				'select count(*)::int n from learner.review_logs rl join learner.learner_items li on li.id=rl.learner_item_id where li.learner_id=$1',
				[learnerId]
			)
		).toBe(0);
		expect(await countRows('select count(*)::int n from planning.plan_snapshots')).toBe(plansBefore);
		// Tercero: rechazado y sin Attempt nuevo.
		process.env.SENTENCE_FEEDBACK_FAKE = 'minor';
		// El padre retry1 quedó `incorrect` (aunque ya hay 2 reintentos): no_more_retries.
		await expect(
			retrySentenceFeedback({ learnerId, attemptId: randomUUID(), parentAttemptId: retry1Id, sentence: RETRY_1 })
		).rejects.toMatchObject({ code: 'no_more_retries', status: 409 });
		expect((await attemptRows(learnerId)).length).toBe(3);
		expect((await feedbackRows(learnerId)).length).toBe(3);
		// Idempotencia: mismo attemptId del reintento no crea Attempt ni fila nuevos.
		const again = await retrySentenceFeedback({
			learnerId,
			attemptId: retry2Id,
			parentAttemptId: retry1Id,
			sentence: RETRY_2
		});
		expect(again).toMatchObject({ verdict: 'correct', retryCount: 2, canRetry: false });
		expect((await attemptRows(learnerId)).length).toBe(3);
		expect((await feedbackRows(learnerId)).length).toBe(3);
		// Report del reintento actualizable (el admin lo lista sin frase).
		await expect(reportSentenceFeedback(learnerId, learnerId, retry2Id)).resolves.toEqual({
			ok: true,
			reported: true
		});
		const reported = await listReportedSentenceFeedback();
		expect(reported.some((row) => row.attemptId === retry2Id)).toBe(true);
	});

	it('tip en reintento (profiles tip): Good use + tip; reintento 1 de 2; contexto y límites', async () => {
		const { learnerId, attemptId } = await newLearner();
		await initial(learnerId, attemptId);
		process.env.SENTENCE_FEEDBACK_FAKE = 'tip';
		const retryId = randomUUID();
		const result = await retrySentenceFeedback({
			learnerId,
			attemptId: retryId,
			parentAttemptId: attemptId,
			sentence: RETRY_1
		});
		expect(result).toMatchObject({
			status: 'result',
			verdict: 'correct',
			attemptId: retryId,
			retryCount: 1,
			canRetry: false
		});
		expect(result.tip).not.toBeNull();
		expect(result.tip?.fragment).toBeTruthy();
		const row = (await feedbackRows(learnerId))[1];
		expect(row).toMatchObject({
			attempt_id: retryId,
			retry_of: attemptId,
			retry_index: 1,
			tip_fragment: result.tip?.fragment,
			tip_note: result.tip?.note
		});
	});

	it('propiedad/errores: padre ajeno o inexistente → not_retryable; ids inválidos → invalid_attempt; vacío/largo → 400; fallback/consent no reintentables', async () => {
		const { learnerId, attemptId } = await newLearner();
		await initial(learnerId, attemptId);
		process.env.SENTENCE_FEEDBACK_FAKE = 'correct';
		const other = await newLearner();
		await initial(other.learnerId, other.attemptId);
		process.env.SENTENCE_FEEDBACK_FAKE = 'minor';
		await expect(
			retrySentenceFeedback({ learnerId, attemptId: randomUUID(), parentAttemptId: other.attemptId, sentence: RETRY_1 })
		).rejects.toMatchObject({ code: 'not_retryable', status: 409 });
		await expect(
			retrySentenceFeedback({ learnerId, attemptId: randomUUID(), parentAttemptId: randomUUID(), sentence: RETRY_1 })
		).rejects.toMatchObject({ code: 'not_retryable', status: 409 });
		await expect(
			retrySentenceFeedback({ learnerId, attemptId: 'no-uuid', parentAttemptId: attemptId, sentence: RETRY_1 })
		).rejects.toMatchObject({ code: 'invalid_attempt', status: 400 });
		await expect(
			retrySentenceFeedback({ learnerId, attemptId: randomUUID(), parentAttemptId: attemptId, sentence: '   ' })
		).rejects.toMatchObject({ code: 'sentence_required', status: 400 });
		await expect(
			retrySentenceFeedback({ learnerId, attemptId: randomUUID(), parentAttemptId: attemptId, sentence: 'x'.repeat(301) })
		).rejects.toMatchObject({ code: 'too_long', status: 400 });
		// Sin llm_transfer: el intento inicial es consent; no se puede reintentar.
		const other2 = await newLearner();
		await pool.query('delete from identity.consents where user_id=$1', [other2.learnerId]);
		const consent = await initial(other2.learnerId, other2.attemptId);
		expect(consent.status).toBe('consent');
		await expect(
			retrySentenceFeedback({
				learnerId: other2.learnerId,
				attemptId: randomUUID(),
				parentAttemptId: other2.attemptId,
				sentence: RETRY_1
			})
		).rejects.toMatchObject({ code: 'not_retryable', status: 409 });
		// El padre correcto de `other` tampoco es reintentable.
		await expect(
			retrySentenceFeedback({
				learnerId: other.learnerId,
				attemptId: randomUUID(),
				parentAttemptId: other.attemptId,
				sentence: RETRY_1
			})
		).rejects.toMatchObject({ code: 'not_retryable', status: 409 });
		expect((await feedbackRows(learnerId)).length).toBe(1);
		expect((await feedbackRows(other.learnerId)).length).toBe(1);
		expect((await attemptRows(learnerId)).length).toBe(1);
	});

	it('SentenceFeedbackError: códigos/estado estables', () => {
		expect(new SentenceFeedbackError('no_more_retries', 409)).toMatchObject({
			code: 'no_more_retries',
			status: 409
		});
		expect(new SentenceFeedbackError('not_retryable', 409).status).toBe(409);
	});
});

/** H-810 · integración real (c1_nota_47/fake): agotamiento→generar→validar→servir/cache, Attempt sin estimación, Report y topes. */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
	GeneratedExerciseError,
	getGeneratedExercise,
	getGenerationAvailability,
	isFixedPoolExhausted,
	reportGeneratedExercise,
	requestGeneratedExercise,
	submitGeneratedExercise
} from '../../../src/lib/server/generated-exercises';
import { loadUoeBank } from '../../../src/lib/server/modules/exam-practice/infrastructure/content-loader';
import { eraseGeneratedExercisesForLearner, exportGeneratedExercisesForLearner } from '../../../src/lib/server/generated-exercises-privacy';
import { pool as rootPool } from '../../../src/lib/server/db/client';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const users: string[] = [];
async function cleanup(id: string): Promise<void> {
	await pool.query('delete from planning.plan_snapshots where learner_id=$1', [id]);
	await pool.query('delete from learner.generated_exercises where learner_id=$1', [id]);
	await pool.query('delete from learner.attempts where learner_id=$1', [id]);
	await pool.query('delete from ai.usage_ledger where learner_id=$1', [id]);
	await pool.query('delete from identity.users where id=$1', [id]);
}
async function makeUser(): Promise<string> {
	const id = randomUUID();
	await pool.query('insert into identity.users (id, email, display_name) values ($1,$2,$3)', [id, `gen-${id.slice(0, 8)}@example.test`, 'Gen']);
	users.push(id);
	return id;
}
async function completeGuided(id: string, skill: 'listening' | 'speaking', guidedId: string, slotKey: string): Promise<void> {
	const snapshot = randomUUID();
	await pool.query(
		`insert into planning.plan_snapshots (id, learner_id, week_start, version, status, algorithm_version, inputs, allocation, slots, writing_genre, guards_applied, explanations)
		 values ($1,$2,'2027-01-02',$4,'provisional','plan-v1','{}'::jsonb,'{}'::jsonb,$3::jsonb,'essay','{}'::jsonb,'{}'::jsonb)`,
		[snapshot, id, JSON.stringify([{ slotKey, guidedTaskId: guidedId }]), Math.floor(Math.random() * 1_000_000_000) + 1]
	);
	await pool.query(
		`insert into planning.slot_completions (id, learner_id, plan_snapshot_id, slot_key, skill, kind, reflection)
		 values ($1,$2,$3,$4,$5,'self_reported','done')`,
		[randomUUID(), id, snapshot, slotKey, skill]
	);
}
async function exhaustUoe(id: string, part: 2 | 3 | 4): Promise<void> {
	const bank = loadUoeBank();
	const partBank = (bank.parts as Record<number, { tasks: Array<{ id: string }> }>)[part];
	for (const task of partBank.tasks) {
		await pool.query(
			`insert into learner.attempts (id, learner_id, activity_type, track, exam_part, subskill_codes, verb, response, result, occurred_at)
			 values ($1,$2,'uoe_practice','receptive',$3,array['RUE2.AUX'],'answer',$4::jsonb,$5::jsonb,now())`,
			[randomUUID(), id, `RUE${part}`, JSON.stringify({ taskId: task.id, part }), JSON.stringify({ uoePractice: { taskId: task.id, part, items: [], score: 1, maxScore: 1 } })]
		);
	}
}
beforeEach(async () => {
	delete process.env.GENERATED_FAKE_PROFILE;
	while (users.length) await cleanup(users.pop() as string);
});
afterAll(async () => {
	while (users.length) await cleanup(users.pop() as string);
	await pool.end();
});

describe('H-810 · agotamiento/generación/cache/Report', () => {
	it('Part 1 sin pool fijo: pool_unavailable; UoE P2: agotar→validar 10? →cache sin coste', async () => {
		const id = await makeUser();
		expect(await isFixedPoolExhausted(id, 'uoe', 1)).toEqual({ available: false, exhausted: false });
		expect(await isFixedPoolExhausted(id, 'uoe', 2)).toEqual({ available: true, exhausted: false });
		expect((await getGenerationAvailability(id, 'uoe', 2)).reason).toBe('pool_not_exhausted');
		await exhaustUoe(id, 2);
		expect(await isFixedPoolExhausted(id, 'uoe', 2)).toEqual({ available: true, exhausted: true });
		const availability = await getGenerationAvailability(id, 'uoe', 2);
		expect(availability.canGenerate).toBe(true);
		const first = await requestGeneratedExercise(id, 'uoe', 2);
		expect(first.exercise.status).toBe('validated');
		expect(first.cached).toBe(false);
		expect(first.exercise.payload).not.toBeNull();
		expect(first.exercise.aiGenerated).toBe(true);
		const count = await pool.query<{ n: number }>('select count(*)::int as n from learner.generated_exercises where learner_id=$1', [id]);
		expect(count.rows[0]?.n).toBe(1);
		// Cache: un validado sin servir se entrega sin nueva generación.
		await pool.query('update learner.generated_exercises set last_served_at=null where id=$1', [first.exercise.id]);
		const cached = await requestGeneratedExercise(id, 'uoe', 2);
		expect(cached.cached).toBe(true);
		expect(cached.exercise.id).toBe(first.exercise.id);
		expect((await pool.query<{ n: number }>('select count(*)::int as n from learner.generated_exercises where learner_id=$1', [id])).rows[0]?.n).toBe(1);
	});
	it('rechazo no se sirve y no queda payload; Report retira y borra audio', async () => {
		const id = await makeUser();
		await exhaustUoe(id, 3);
		process.env.GENERATED_FAKE_PROFILE = 'ambiguous';
		const rejected = await requestGeneratedExercise(id, 'uoe', 3);
		expect(rejected.exercise.status).toBe('rejected');
		expect(rejected.exercise.failureCode).toBe('ambiguous_answer');
		expect(rejected.exercise.payload).toBeNull();
		expect(await getGeneratedExercise(id, rejected.exercise.id, { includePayload: true })).toMatchObject({ status: 'rejected', payload: null });
		delete process.env.GENERATED_FAKE_PROFILE;
		const ok = await requestGeneratedExercise(id, 'uoe', 3);
		expect(ok.exercise.status).toBe('validated');
		expect(await reportGeneratedExercise(id, ok.exercise.id, 'not useful')).toBe(true);
		expect(await reportGeneratedExercise(id, ok.exercise.id)).toBe(true);
		expect(await getGeneratedExercise(id, ok.exercise.id, { includePayload: true })).toMatchObject({ status: 'reported', payload: null });
		expect((await pool.query('select 1 from learner.generated_exercise_audio where exercise_id=$1', [ok.exercise.id])).rowCount).toBe(0);
	});
});

describe('H-810 · agotamiento exacto de fijos Listening/Speaking', () => {
	it('repetir un fijo no agota; solo cuando están todas las tareas fijas de la parte', async () => {
		const id = await makeUser();
		// Listening P2 = listen-03; P1 = listen-02; P3 = listen-01.
		expect(await isFixedPoolExhausted(id, 'listening', 2)).toEqual({ available: true, exhausted: false });
		await completeGuided(id, 'listening', 'listen-03', 'l2-a');
		await completeGuided(id, 'listening', 'listen-03', 'l2-b');
		expect(await isFixedPoolExhausted(id, 'listening', 2)).toEqual({ available: true, exhausted: true });
		// Repetir listen-03 dos veces no agota P1 (listen-02) ni P3 (listen-01).
		expect(await isFixedPoolExhausted(id, 'listening', 1)).toEqual({ available: true, exhausted: false });
		expect(await isFixedPoolExhausted(id, 'listening', 3)).toEqual({ available: true, exhausted: false });
		await completeGuided(id, 'listening', 'listen-01', 'p3-a');
		expect(await isFixedPoolExhausted(id, 'listening', 3)).toEqual({ available: true, exhausted: true });
		expect(await isFixedPoolExhausted(id, 'listening', 1)).toEqual({ available: true, exhausted: false });
		await completeGuided(id, 'listening', 'listen-02', 'p1-a');
		expect(await isFixedPoolExhausted(id, 'listening', 1)).toEqual({ available: true, exhausted: true });
		// Speaking P1 = speak-01; repetir speak-02 no agota.
		await completeGuided(id, 'speaking', 'speak-02', 's2-a');
		await completeGuided(id, 'speaking', 'speak-02', 's2-b');
		expect(await isFixedPoolExhausted(id, 'speaking_question', 1)).toEqual({ available: true, exhausted: false });
		await completeGuided(id, 'speaking', 'speak-01', 's1-a');
		expect(await isFixedPoolExhausted(id, 'speaking_question', 1)).toEqual({ available: true, exhausted: true });
	});
});

describe('H-810 · Listening TTS fake, Speaking integración y H-608', () => {
	it('Listening P2 genera guion→TTS fake privado; Speaking P1 se valida y registra Attempt; export/erase', async () => {
		const id = await makeUser();
		// Listening P2 (listen-03) con TTS fake.
		await completeGuided(id, 'listening', 'listen-03', 'qa-l2');
		const listening = await requestGeneratedExercise(id, 'listening', 2);
		expect(listening.exercise.status).toBe('validated');
		expect(listening.exercise.audioAvailable).toBe(true);
		const audio = await pool.query('select chars, duration_ms, sha256 from learner.generated_exercise_audio where exercise_id=$1 and learner_id=$2', [listening.exercise.id, id]);
		expect(audio.rowCount).toBe(1);
		const listeningFeedback = await submitGeneratedExercise(id, listening.exercise.id, { answers: Array.from({ length: 8 }, () => 'ten'), attemptId: randomUUID() });
		expect(listeningFeedback.items).toHaveLength(8);
		const listeningAttempt = await pool.query<{ activity_type: string; exam_part: string }>("select activity_type, exam_part from learner.attempts where learner_id=$1 and response->>'generatedExerciseId'=$2", [id, listening.exercise.id]);
		expect(listeningAttempt.rows[0]).toMatchObject({ activity_type: 'listening_practice', exam_part: 'L2' });
		// Speaking P1 (speak-01) → pregunta generada, Attempt libre sin nota.
		await completeGuided(id, 'speaking', 'speak-01', 'qa-s1');
		const speaking = await requestGeneratedExercise(id, 'speaking_question', 1);
		expect(speaking.exercise.status).toBe('validated');
		const speakingFeedback = await submitGeneratedExercise(id, speaking.exercise.id, { answers: [''], attemptId: randomUUID(), reflection: 'I talked about learning to swim.' });
		expect(speakingFeedback.items[0]?.correct).toBeNull();
		const speakingAttempt = await pool.query<{ activity_type: string; exam_part: string; result: { countsForEstimate?: boolean } }>("select activity_type, exam_part, result from learner.attempts where learner_id=$1 and response->>'generatedExerciseId'=$2", [id, speaking.exercise.id]);
		expect(speakingAttempt.rows[0]).toMatchObject({ activity_type: 'speaking_practice', exam_part: 'S1' });
		expect(speakingAttempt.rows[0]?.result.countsForEstimate).toBe(false);
		// H-608: export incluye ejercicios/audio; erase los borra.
		const exported = await exportGeneratedExercisesForLearner(rootPool, id);
		expect(exported.exercises.length).toBe(2);
		expect(exported.audio.length).toBe(1);
		const erased = await eraseGeneratedExercisesForLearner(rootPool, id);
		expect(erased.generated_exercises).toBe(2);
		expect(erased.generated_exercise_audio).toBe(1);
		expect((await pool.query('select 1 from learner.generated_exercises where learner_id=$1', [id])).rowCount).toBe(0);
	});
});

describe('H-810 · Attempts sin estimación y topes', () => {
	it('responde UoE, registra Attempt countsForEstimate:false sin tocar estimates; topes diario/LLM', async () => {
		const id = await makeUser();
		await exhaustUoe(id, 4);
		const { exercise } = await requestGeneratedExercise(id, 'uoe', 4);
		const before = await pool.query<{ n: number }>('select count(*)::int as n from assessment.estimates where learner_id=$1', [id]);
		const feedback = await submitGeneratedExercise(id, exercise.id, { answers: ['opened'], attemptId: randomUUID() });
		expect(feedback.countsForEstimate).toBe(false);
		expect(feedback.items.length).toBeGreaterThan(0);
		const attempt = await pool.query<{ activity_type: string; exam_part: string; result: { countsForEstimate?: boolean; generated?: boolean }; response: { generatedExerciseId?: string } }>(
			'select activity_type, exam_part, result, response from learner.attempts where learner_id=$1 and response->>\'generatedExerciseId\'=$2',
			[id, exercise.id]
		);
		expect(attempt.rows[0]).toMatchObject({ activity_type: 'uoe_practice', exam_part: 'RUE4' });
		expect(attempt.rows[0]?.result).toMatchObject({ countsForEstimate: false, generated: true });
		expect(attempt.rows[0]?.response.generatedExerciseId).toBe(exercise.id);
		const after = await pool.query<{ n: number }>('select count(*)::int as n from assessment.estimates where learner_id=$1', [id]);
		expect(after.rows[0]?.n).toBe(before.rows[0]?.n);

		process.env.AI_GENERATION_MAX_PER_DAY = '1';
		expect((await getGenerationAvailability(id, 'uoe', 4)).reason).toBe('daily_limit');
		process.env.AI_GENERATION_MAX_PER_DAY = '3';
		await pool.query(`insert into ai.usage_ledger (id, learner_id, capability, purpose, provider, model, prompt_version, prompt_tokens, completion_tokens, total_tokens, cost_usd, latency_ms, attempts, status, at) values ($1,$2,'llm','exercise_generation','fake','fake','exercise-generation-v1',1,1,2,2,1,1,'ok',now())`, [randomUUID(), id]);
		expect((await getGenerationAvailability(id, 'uoe', 4)).reason).toBe('llm_budget');
		expect(await getGenerationAvailability(id, 'uoe', 1)).toMatchObject({ reason: 'pool_unavailable' });
	});
	it('valida kind/parte y ownership (otro aprendiz no ve ni reporta)', async () => {
		const a = await makeUser();
		const b = await makeUser();
		await exhaustUoe(a, 2);
		const { exercise } = await requestGeneratedExercise(a, 'uoe', 2);
		expect(await getGeneratedExercise(b, exercise.id, { includePayload: true })).toBeNull();
		expect(await reportGeneratedExercise(b, exercise.id)).toBe(false);
		await expect(requestGeneratedExercise(a, 'uoe', 1)).rejects.toMatchObject({ code: 'pool_unavailable' });
		await expect(requestGeneratedExercise(a, 'uoe', 9)).rejects.toMatchObject({ code: 'invalid_payload' });
		await expect(submitGeneratedExercise(b, exercise.id, { answers: ['x'], attemptId: randomUUID() })).rejects.toBeInstanceOf(GeneratedExerciseError);
	});
});

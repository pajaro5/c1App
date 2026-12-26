/**
 * H-402 · integración (c1_test): guards de bloque 3, timer/pausa/recarga,
 * borrador, ≥150/>180, Attempt+evaluation H-411 sin consentimiento
 * (`not_authorized`, 0 LLM/0 job), idempotencia por attemptId, retry con
 * consentimiento, bloque 3 `in_progress` y estructuras C-07 deterministas.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	pool,
	resetLearnerTables
} from '../learner/helpers';
import {
	PlacementWritingError,
	detectC1Structures,
	getPlacementWritingView,
	pausePlacementWriting,
	retryPlacementEvaluation,
	savePlacementDraft,
	submitPlacementWriting
} from '../../../src/lib/server/placement-writing';

const RELEASE = 'h402-placement-writing-test-release';
const TEXT =
	'Some people argue that cities should make public transport cheaper because it reduces traffic and helps families. ' +
	'I believe that cheaper buses and trains would persuade many drivers to leave their cars at home, especially for short journeys. ' +
	'However, lower fares alone are not enough: services must also be frequent and reliable, and safety at stations matters. ' +
	'Another option is to build safer cycle lanes. If people feel confident on their bikes, they may cycle to work instead of driving. ' +
	'In my view, cheaper public transport is the more effective method because it helps everyone, including older people and parents with children. ' +
	'It also reduces pollution and makes city centres quieter and more pleasant for residents and visitors. ' +
	'For these reasons, I believe that reducing fares is the best way to encourage people to use their cars less, provided that the money is spent wisely.';

async function releaseFixture(): Promise<void> {
	await pool.query(
		`insert into content.content_releases (id, commit_sha, imported_at, summary)
		 values ($1, 'h402-test', now(), '{"source":"h402-test"}'::jsonb)
		 on conflict (id) do nothing`,
		[RELEASE]
	);
}

async function seedLearner(level: 0 | 1 | 2 | 3 = 3): Promise<{
	learnerId: string;
	actor: Awaited<ReturnType<typeof createLearnerUser>>['actor'];
}> {
	await releaseFixture();
	const { learnerId, actor } = await createLearnerUser();
	const now = new Date();
	if (level >= 1) {
		await pool.query(
			`insert into assessment.placement_sessions
			 (id, learner_id, block, status, stage2_route, content_release_id, started_at, completed_at, result)
			 values ($1,$2,1,'completed','hard',$3,now(),now(),$4::jsonb)`,
			[
				randomUUID(),
				learnerId,
				RELEASE,
				JSON.stringify({
					version: 1,
					scoringVersion: 'placement-vocab-v1',
					wordAnswers: {},
					phaveAnswers: {},
					stage1: {
						answers: {},
						correct: 10,
						total: 12,
						route: 'hard',
						sections: {
							reading: { correctItems: 6, totalItems: 7, marksEarned: 9, marksPossible: 12 },
							use_of_english: { correctItems: 4, totalItems: 5, marksEarned: 6, marksPossible: 8 }
						},
						completedAt: now.toISOString()
					}
				})
			]
		);
	}
	if (level >= 2) {
		await pool.query(
			`insert into assessment.placement_sessions
			 (id, learner_id, block, status, stage2_route, content_release_id, started_at, completed_at, result)
			 values ($1,$2,2,'completed','hard',$3,now(),now(),$4::jsonb)`,
			[
				randomUUID(),
				learnerId,
				RELEASE,
				JSON.stringify({
					version: 1,
					scoringVersion: 'placement-block2-v1',
					stage2: { route: 'hard', currentPart: 5, answers: {}, submittedAt: now.toISOString() },
					listening: {
						plays: {},
						answers: {},
						submittedExtracts: level >= 3 ? ['LX1', 'LX3'] : ['LX1'],
						submittedAt: level >= 3 ? now.toISOString() : null
					}
				})
			]
		);
	}
	return { learnerId, actor };
}

async function cleanup(learnerId: string): Promise<void> {
	for (const statement of [
		'delete from assessment.evaluations where learner_id=$1',
		'delete from learner.attempts where learner_id=$1',
		'delete from identity.consents where user_id=$1',
		'delete from assessment.placement_sessions where learner_id=$1',
		'delete from learner.profiles where learner_id=$1'
	]) {
		await pool.query(statement, [learnerId]);
	}
}

const learners: string[] = [];
beforeAll(async () => {
	await acquireTestLock();
	await releaseFixture();
});
afterEach(async () => {
	for (const id of learners.splice(0)) await cleanup(id);
});
afterAll(async () => {
	await resetLearnerTables();
	await closeAll();
});

describe('H-402 · PlacementWriting (bloque 3)', () => {
	it('guards: sin bloque 1 → block1_incomplete; sin Stage 2 → stage2_incomplete; sin Listening → listening_incomplete', async () => {
		const l0 = await seedLearner(0);
		learners.push(l0.learnerId);
		await expect(getPlacementWritingView(l0.actor)).rejects.toMatchObject({
			code: 'block1_incomplete'
		});
		const l1 = await seedLearner(1);
		learners.push(l1.learnerId);
		await expect(getPlacementWritingView(l1.actor)).rejects.toMatchObject({
			code: 'stage2_incomplete'
		});
		const l2 = await seedLearner(2);
		learners.push(l2.learnerId);
		await expect(getPlacementWritingView(l2.actor)).rejects.toMatchObject({
			code: 'listening_incomplete'
		});
		const l3 = await seedLearner(3);
		learners.push(l3.learnerId);
		const view = await getPlacementWritingView(l3.actor);
		expect(view).toMatchObject({
			state: 'writing',
			draft: '',
			evaluation: null,
			continueHref: null,
			structuresUsed: [],
			structuresAvoided: []
		});
		expect(view.task).toMatchObject({ id: 'PW-1', minWords: 150, maxWords: 180, timeMinutes: 25 });
		expect(view.timer.remainingMs).toBeGreaterThan(24 * 60_000);
		expect(view.attemptId).toMatch(/^[0-9a-f-]{36}$/i);
	});

	it('timer/borrador/pausa/recarga: ?/save recalcula restante; ?/pause congela; reabrir reanuda; deadline vencido → 0; sin autoenvío', async () => {
		const { learnerId, actor } = await seedLearner(3);
		learners.push(learnerId);
		const first = await getPlacementWritingView(actor);
		expect(first.timer.remainingMs).toBeLessThanOrEqual(25 * 60_000);
		const saved = await savePlacementDraft(learnerId, 'Draft in progress');
		expect(saved.saved).toBe(true);
		expect(saved.timer.remainingMs).toBeGreaterThan(0);
		const afterSave = await getPlacementWritingView(actor);
		expect(afterSave.draft).toBe('Draft in progress');
		await pausePlacementWriting(learnerId, 'Paused draft');
		const paused = await pool.query<{ result: { writing: Record<string, unknown> } }>(
			`select result from assessment.placement_sessions where learner_id=$1 and block=3`,
			[learnerId]
		);
		const pausedWriting = paused.rows[0]!.result.writing;
		expect(pausedWriting.draft).toBe('Paused draft');
		expect(typeof pausedWriting.pausedAt).toBe('string');
		const resumed = await getPlacementWritingView(actor);
		expect(resumed.draft).toBe('Paused draft');
		expect(resumed.timer.remainingMs).toBeGreaterThan(0);
		// Tras reabrir, pausedAt se limpia y deadlineAt = ahora + restante.
		const resumedRow = await pool.query<{ result: { writing: Record<string, unknown> } }>(
			`select result from assessment.placement_sessions where learner_id=$1 and block=3`,
			[learnerId]
		);
		expect(resumedRow.rows[0]!.result.writing.pausedAt).toBeNull();
		// Forzar deadline vencido: restante 0, sin autoenvío ni cambio de estado.
		await pool.query(
			`update assessment.placement_sessions
			    set result = jsonb_set(result, '{writing,deadlineAt}', to_jsonb($2::text))
			  where learner_id=$1 and block=3`,
			[learnerId, new Date(Date.now() - 1000).toISOString()]
		);
		const expired = await getPlacementWritingView(actor);
		expect(expired.timer.remainingMs).toBe(0);
		expect(expired.state).toBe('writing');
		expect((await pool.query('select 1 from assessment.evaluations where learner_id=$1', [learnerId])).rows).toHaveLength(0);
	});

	it('submit: <150 → too_short sin Attempt; >180 permitido; sin consentimiento → not_authorized (Attempt+evaluation, 0 job); idempotente; estructuras y bloque 3', async () => {
		const { learnerId, actor } = await seedLearner(3);
		learners.push(learnerId);
		const view = await getPlacementWritingView(actor);
		const tooShort = TEXT.split(' ').slice(0, 20).join(' ');
		await expect(
			submitPlacementWriting(actor, { attemptId: view.attemptId, text: tooShort })
		).rejects.toMatchObject({ code: 'too_short' });
		expect((await pool.query('select 1 from learner.attempts where learner_id=$1', [learnerId])).rows).toHaveLength(0);
		expect((await pool.query('select 1 from assessment.evaluations where learner_id=$1', [learnerId])).rows).toHaveLength(0);

		const longText = `${TEXT} ${TEXT} ${TEXT}`; // >180: permitido
		expect(longText.trim().split(/\s+/).length).toBeGreaterThan(180);
		const first = await submitPlacementWriting(actor, { attemptId: view.attemptId, text: longText });
		expect(first.status).toBe('not_authorized');
		const attempt = await pool.query<{
			activity_type: string;
			family: string;
			exam_part: string;
			verb: string;
			subskill_codes: string[];
			response: Record<string, unknown>;
		}>(
			`select activity_type, family, exam_part, verb, subskill_codes, response
			   from learner.attempts where id=$1 and learner_id=$2`,
			[view.attemptId, learnerId]
		);
		expect(attempt.rows[0]).toMatchObject({
			activity_type: 'writing',
			family: 'free_production',
			exam_part: 'W1',
			verb: 'write',
			subskill_codes: ['W1.CONTENT', 'W1.CA', 'W1.ORG', 'W1.LANG']
		});
		expect(attempt.rows[0]?.response).toMatchObject({
			taskRef: 'PW-1',
			genre: 'essay',
			text: longText
		});
		const evaluation = await pool.query<{
			kind: string;
			task_ref: string;
			genre: string;
			status: string;
			self_assessment: unknown;
		}>(
			`select kind, task_ref, genre, status, self_assessment from assessment.evaluations where id=$1 and learner_id=$2`,
			[first.evaluationId, learnerId]
		);
		expect(evaluation.rows[0]).toMatchObject({
			kind: 'writing',
			task_ref: 'PW-1',
			genre: 'essay',
			status: 'not_authorized',
			self_assessment: null
		});

		// Estado: not_authorized, estructuras visibles, sin bandas, CTA Speaking.
		const afterSubmit = await getPlacementWritingView(actor);
		expect(afterSubmit.state).toBe('not_authorized');
		expect(afterSubmit.evaluation).toMatchObject({
			id: first.evaluationId,
			status: 'not_authorized',
			bands: null,
			lowConfidence: null,
			polling: false,
			canRetry: false
		});
		expect(afterSubmit.continueHref).toBe('/app/placement/speaking');
		expect(afterSubmit.draft).toBe(longText);
		expect(afterSubmit.structuresUsed.length + afterSubmit.structuresAvoided.length).toBeGreaterThanOrEqual(11);
		const allStructures = [...afterSubmit.structuresUsed, ...afterSubmit.structuresAvoided];
		expect(allStructures.length).toBeLessThanOrEqual(13);
		for (const structure of allStructures) {
			expect(typeof structure.code).toBe('string');
			expect(typeof structure.name).toBe('string');
			expect(typeof structure.seedOrder).toBe('number');
			expect(structure).toHaveProperty('group');
		}
		const block3 = await pool.query<{
			status: string;
			completed_at: Date | null;
			result: {
				version: number;
				scoringVersion: string;
				writing: {
					attemptId: string;
					evaluationId: string;
					draft: string;
					submittedAt: string;
					remainingMs: number;
					structuresUsed: unknown[];
					structuresAvoided: unknown[];
				};
			};
		}>(
			`select status, completed_at, result from assessment.placement_sessions where learner_id=$1 and block=3`,
			[learnerId]
		);
		expect(block3.rows[0]?.status).toBe('in_progress');
		expect(block3.rows[0]?.completed_at).toBeNull();
		expect(block3.rows[0]?.result).toMatchObject({
			version: 1,
			scoringVersion: 'placement-block3-v1',
			writing: {
				attemptId: view.attemptId,
				evaluationId: first.evaluationId,
				draft: longText
			}
		});
		expect(block3.rows[0]?.result.writing.submittedAt).toBeTruthy();
		expect(block3.rows[0]?.result.writing.structuresUsed).toEqual(afterSubmit.structuresUsed);
		expect(block3.rows[0]?.result.writing.structuresAvoided).toEqual(afterSubmit.structuresAvoided);
		expect(block3.rows[0]?.result.writing.remainingMs).toBeGreaterThanOrEqual(0);

		// Idempotencia: mismo attemptId → misma evaluation; 1 Attempt/evaluation.
		const again = await submitPlacementWriting(actor, { attemptId: view.attemptId, text: TEXT });
		expect(again.evaluationId).toBe(first.evaluationId);
		const counts = await pool.query<{ attempts: number; evaluations: number }>(
			`select (select count(*)::int from learner.attempts where learner_id=$1) attempts,
			        (select count(*)::int from assessment.evaluations where learner_id=$1) evaluations`,
			[learnerId]
		);
		expect(counts.rows[0]).toEqual({ attempts: 1, evaluations: 1 });
		// attemptId distinto → invalid_attempt (no crea nada).
		await expect(
			submitPlacementWriting(actor, { attemptId: randomUUID(), text: TEXT })
		).rejects.toMatchObject({ code: 'invalid_attempt' });
		// save/pause tras enviar → invalid_state.
		await expect(savePlacementDraft(learnerId, 'x')).rejects.toMatchObject({ code: 'invalid_state' });
		await expect(pausePlacementWriting(learnerId, 'x')).rejects.toMatchObject({ code: 'invalid_state' });

		// Retry sin consentimiento → consent_required; con llm_transfer → queued.
		await expect(retryPlacementEvaluation(actor)).rejects.toMatchObject({ code: 'consent_required' });
		await pool.query(
			`insert into identity.consents (id, user_id, kind, document_version, granted_at)
			 values ($1,$2,'llm_transfer','llm-transfer-v1',now())`,
			[randomUUID(), learnerId]
		);
		await retryPlacementEvaluation(actor);
		const requeued = await getPlacementWritingView(actor);
		expect(requeued.state).toBe('queued');
		expect(requeued.evaluation).toMatchObject({ status: 'queued', polling: true, bands: null });
		expect(requeued.evaluation?.canRetry).toBe(false);
		expect(requeued.structuresUsed.length + requeued.structuresAvoided.length).toBeGreaterThanOrEqual(11);
	});

	it('estructuras C-07 deterministas: texto vacío → used [] y avoided 11 W1 en orden de siembra', async () => {
		const empty = await detectC1Structures('');
		expect(empty.used).toEqual([]);
		expect(empty.avoided).toHaveLength(11);
		expect(empty.avoided.map((item) => item.seedOrder)).toEqual(
			[...empty.avoided.map((item) => item.seedOrder)].sort((a, b) => a - b)
		);
		expect(empty.avoided.every((item) => typeof item.code === 'string' && typeof item.name === 'string')).toBe(true);
		expect(JSON.stringify(empty)).not.toMatch(/regex|pattern|exam_target|also_in/i);
	});

	it('guards lógicos (PlacementWritingError) y sin bloque 3 para otros learners', async () => {
		const a = await seedLearner(3);
		const b = await seedLearner(3);
		learners.push(a.learnerId, b.learnerId);
		await getPlacementWritingView(a.actor);
		const b3 = await pool.query('select 1 from assessment.placement_sessions where learner_id=$1 and block=3', [b.learnerId]);
		expect(b3.rows).toHaveLength(0);
		await expect(savePlacementDraft(a.learnerId, 'ok')).resolves.toMatchObject({ saved: true });
		await expect(savePlacementDraft(a.learnerId, 'x')).resolves.toMatchObject({ saved: true });
		expect(new PlacementWritingError('block1_incomplete').status).toBe(409);
	});
});

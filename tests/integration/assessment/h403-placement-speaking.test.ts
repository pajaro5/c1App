/**
 * H-403 · integración (c1_test): consentimiento, 3 audios → 3 speech + 3
 * attempts + 1 evaluación speaking, worker speech fake + speaking fake,
 * feedback/bandas/hub, no-mic 5a (σ=25) y retry. Sin LLM/Azure reales.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { acquireTestLock, closeAll, createLearnerUser, pool, resetLearnerTables } from '../learner/helpers';
import {
	getPlacementSpeakingHubState,
	getPlacementSpeakingView,
	grantSpeakingConsent,
	skipSpeaking,
	submitSpeaking,
	runSpeakingEvaluationsOnce
} from '../../../src/lib/server/placement-speaking';
import { runSpeechAssessOnce } from '../../../src/lib/server/speech';

const RELEASE = 'h403-speaking-test-release';
const ENV: Record<string, string> = {
	AI_MODE: 'fake',
	LLM_PROVIDER: 'fake',
	SPEECH_PRIMARY: 'fake',
	SPEECH_FALLBACK: '',
	SPEECH_RETRY_BASE_MS: '0'
};
const saved: Record<string, string | undefined> = {};
const learners: string[] = [];

async function releaseFixture(): Promise<void> {
	await pool.query(
		`insert into content.content_releases (id, commit_sha, imported_at, summary)
		 values ($1,'h403-test',now(),'{"source":"h403-test"}'::jsonb)
		 on conflict (id) do nothing`,
		[RELEASE]
	);
}

async function seedLearner(): Promise<{ learnerId: string; actor: Awaited<ReturnType<typeof createLearnerUser>>['actor'] }> {
	await releaseFixture();
	const { learnerId, actor } = await createLearnerUser();
	const priors = {
		reading: { score: 180, sigma: 15 },
		use_of_english: { score: 180, sigma: 15 },
		writing: { score: 180, sigma: 15 },
		listening: { score: 180, sigma: 15 },
		speaking: { score: 172, sigma: 15 }
	};
	await pool.query(
		`insert into learner.profiles (learner_id, self_assessment, updated_at)
		 values ($1,$2::jsonb,now())
		 on conflict (learner_id) do update set self_assessment=excluded.self_assessment`,
		[
			learnerId,
			JSON.stringify({ instrumentVersion: 'test', answers: {}, priors, completedAt: '2026-03-01T10:00:00.000Z' })
		]
	);
	await pool.query(
		`insert into assessment.placement_sessions
		 (id, learner_id, block, status, stage2_route, content_release_id, started_at, result)
		 values ($1,$2,3,'in_progress',null,$3,now(),$4::jsonb)`,
		[
			randomUUID(),
			learnerId,
			RELEASE,
			JSON.stringify({
				version: 1,
				scoringVersion: 'placement-block3-v1',
				writing: {
					startedAt: '2026-03-01T10:00:00.000Z',
					deadlineAt: '2026-03-01T10:25:00.000Z',
					remainingMs: 0,
					draft: 'x',
					attemptId: randomUUID(),
					evaluationId: randomUUID(),
					submittedAt: '2026-03-01T10:20:00.000Z',
					structuresUsed: [],
					structuresAvoided: []
				}
			})
		]
	);
	return { learnerId, actor };
}

beforeAll(async () => {
	for (const key of Object.keys(ENV)) saved[key] = process.env[key];
	Object.assign(process.env, ENV);
	await acquireTestLock();
});
afterAll(async () => {
	for (const key of Object.keys(ENV)) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
	await resetLearnerTables();
	await closeAll();
});
beforeEach(async () => {
	Object.assign(process.env, ENV);
	await releaseFixture();
});

async function cleanup(learnerId: string): Promise<void> {
	for (const statement of [
		'delete from assessment.score_observations where learner_id=$1',
		'delete from assessment.estimates where learner_id=$1',
		'delete from assessment.evaluations where learner_id=$1',
		'delete from assessment.speech_assessments where learner_id=$1',
		'delete from learner.attempts where learner_id=$1',
		'delete from assessment.placement_sessions where learner_id=$1',
		'delete from identity.consents where user_id=$1',
		'delete from learner.profiles where learner_id=$1'
	]) {
		await pool.query(statement, [learnerId]);
	}
}

describe('H-403 · Placement Speaking', () => {
	it('consent → submit 3 audios → 3 speech + 3 attempts + 1 eval → workers fake → feedback/bandas/estimates/hub', async () => {
		const { learnerId } = await seedLearner();
		learners.push(learnerId);
		try {
			const before = await getPlacementSpeakingView(learnerId);
			expect(before.state).toBe('consent');
			expect(before.tasks.map((task) => task.key)).toEqual(['long_turn', 'part4_1', 'part4_2']);
			expect(before.tasks[0]!.pictures).toHaveLength(3);
			await expect(
				submitSpeaking(learnerId, {
					audios: ['long_turn', 'part4_1', 'part4_2'].map((key) => ({
						key: key as 'long_turn' | 'part4_1' | 'part4_2',
						attemptId: randomUUID(),
						bytes: Buffer.from('fake audio'),
						mimeType: 'audio/webm'
					})),
					attemptIds: { longTurn: randomUUID(), part4q1: randomUUID(), part4q2: randomUUID() }
				})
			).rejects.toMatchObject({ code: 'voice_consent_required' });
			await grantSpeakingConsent(learnerId);
			// `llm_transfer` para GR/LR/DM (voz ≠ llm_transfer); sin él → not_authorized.
			await pool.query(
				`insert into identity.consents (id, user_id, kind, document_version, granted_at)
				 values ($1,$2,'llm_transfer','llm-transfer-v1',now())`,
				[randomUUID(), learnerId]
			);
			const attemptIds = { longTurn: randomUUID(), part4q1: randomUUID(), part4q2: randomUUID() };
			await submitSpeaking(learnerId, {
				audios: ['long_turn', 'part4_1', 'part4_2'].map((key) => ({
					key: key as 'long_turn' | 'part4_1' | 'part4_2',
					attemptId: attemptIds[key === 'long_turn' ? 'longTurn' : key === 'part4_1' ? 'part4q1' : 'part4q2'],
					bytes: Buffer.from('fake audio'),
					mimeType: 'audio/webm'
				})),
				attemptIds
			});
			const mid = await getPlacementSpeakingView(learnerId);
			expect(mid.state).toBe('pending');
			expect(mid.block3Saved).toBe(true);
			expect(mid.evaluation?.polling).toBe(true);
			expect(mid.continueHref).toBe('/app/placement/result');
			// Idempotente: mismo attemptIds → sin nuevos assessments/attempts.
			await submitSpeaking(learnerId, {
				audios: ['long_turn', 'part4_1', 'part4_2'].map((key) => ({
					key: key as 'long_turn' | 'part4_1' | 'part4_2',
					attemptId: attemptIds[key === 'long_turn' ? 'longTurn' : key === 'part4_1' ? 'part4q1' : 'part4q2'],
					bytes: Buffer.from('fake audio'),
					mimeType: 'audio/webm'
				})),
				attemptIds
			});
			const counts = await pool.query<{ speech: number; attempts: number; evals: number }>(
				`select (select count(*)::int from assessment.speech_assessments where learner_id=$1) speech,
				        (select count(*)::int from learner.attempts where learner_id=$1 and activity_type='speaking') attempts,
				        (select count(*)::int from assessment.evaluations where learner_id=$1 and kind='speaking') evals`,
				[learnerId]
			);
			expect(counts.rows[0]).toEqual({ speech: 3, attempts: 3, evals: 1 });
			// Worker H-412 speech fake (3) + worker Speaking fake.
			await runSpeechAssessOnce();
			const speechRows = await pool.query<{ status: string; pron_score: string | null }>(
				`select status, pron_score from assessment.speech_assessments where learner_id=$1`,
				[learnerId]
			);
			expect(speechRows.rows).toHaveLength(3);
			expect(speechRows.rows.every((row) => row.status === 'done')).toBe(true);
			expect(speechRows.rows.every((row) => row.pron_score !== null)).toBe(true);
			const summary = await runSpeakingEvaluationsOnce();
			expect(summary.scanned).toBeGreaterThanOrEqual(1);
			const view = await getPlacementSpeakingView(learnerId);
			expect(view.state).toBe('feedback');
			expect(view.evaluation?.status).toBe('completed');
			expect(view.evaluation?.bands?.map((band) => band.criterion).sort()).toEqual([
				'S.DM',
				'S.GR',
				'S.LR',
				'S.PRON'
			]);
			expect(view.evaluation?.partial).toBe(false);
			expect(view.continueHref).toBe('/app/placement/result');
			const obs = await pool.query<{ n: number; sd: string }>(
				`select count(*)::int n, min(sd)::text sd from assessment.score_observations where learner_id=$1 and skill='speaking'`,
				[learnerId]
			);
			expect(obs.rows[0]?.n).toBe(1);
			expect(Number(obs.rows[0]?.sd)).toBe(10);
			const est = await pool.query<{ n: number }>(
				`select count(*)::int n from assessment.estimates where learner_id=$1 and skill='speaking'`,
				[learnerId]
			);
			expect(est.rows[0]?.n).toBe(1);
			expect(await getPlacementSpeakingHubState(learnerId)).toEqual({ completed: true, nextStep: 'result' });
		} finally {
			await cleanup(learnerId);
		}
	});

	it('no-mic 5a: ?/skip-speaking marca no_mic, prior C-01 σ=25, sin audio/attempts/evals/obs', async () => {
		const { learnerId } = await seedLearner();
		learners.push(learnerId);
		try {
			await skipSpeaking(learnerId);
			const view = await getPlacementSpeakingView(learnerId);
			expect(view.state).toBe('no_mic');
			expect(view.block3Saved).toBe(true);
			expect(view.continueHref).toBe('/app/placement/result');
			const counts = await pool.query<{ speech: number; attempts: number; evals: number; obs: number }>(
				`select (select count(*)::int from assessment.speech_assessments where learner_id=$1) speech,
				        (select count(*)::int from learner.attempts where learner_id=$1) attempts,
				        (select count(*)::int from assessment.evaluations where learner_id=$1) evals,
				        (select count(*)::int from assessment.score_observations where learner_id=$1 and skill='speaking') obs`,
				[learnerId]
			);
			expect(counts.rows[0]).toEqual({ speech: 0, attempts: 0, evals: 0, obs: 0 });
			const est = await pool.query<{ sd: string; provisional: boolean; mean: string }>(
				`select sd::text sd, provisional, mean::text mean from assessment.estimates
				  where learner_id=$1 and skill='speaking' order by computed_at desc limit 1`,
				[learnerId]
			);
			expect(Number(est.rows[0]?.sd)).toBe(25);
			expect(est.rows[0]?.provisional).toBe(true);
			expect(Number(est.rows[0]?.mean)).toBe(172);
			const row = await pool.query<{ status: string; result: { speaking: unknown; reviewSignal?: string } }>(
				`select status, result from assessment.placement_sessions where learner_id=$1 and block=3`,
				[learnerId]
			);
			expect(row.rows[0]?.status).toBe('completed');
			expect(row.rows[0]?.result.speaking).toMatchObject({ status: 'no_mic', noMic: true, sigma: 25 });
			expect(row.rows[0]?.result.reviewSignal).toBe('speaking_self_assessment_only');
			// Idempotente.
			await skipSpeaking(learnerId);
		} finally {
			await cleanup(learnerId);
		}
	});
});

/**
 * H-404 · integración (c1_test): discriminador block1/initial, 5 destrezas,
 * prior/pending/not_authorized/partial, Writing/Speaking idempotentes,
 * no-mic σ25, plan sin regenerar y revisión semanal inicial idempotente (0026).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const planSpy = { resultView: vi.fn(), ensure: vi.fn() };
vi.mock('../../../src/lib/server/planning', () => ({
	getPlanning: () => ({
		getPlacementResultView: async (...args: unknown[]) => {
			await planSpy.resultView(...args);
			return LEGACY;
		},
		ensureProvisionalPlan: async (...args: unknown[]) => {
			await planSpy.ensure(...args);
			return LEGACY.plan;
		}
	})
}));

import { acquireTestLock, closeAll, createLearnerUser, pool, resetLearnerTables } from '../learner/helpers';
import { getInitialPlacementResult } from '../../../src/lib/server/placement-result';
import type { Actor } from '../../../src/lib/server/auth/identity';

const RELEASE = 'h404-result-test-release';
const PRIORS = {
	reading: { score: 180, sigma: 15 },
	use_of_english: { score: 180, sigma: 15 },
	writing: { score: 180, sigma: 15 },
	listening: { score: 180, sigma: 15 },
	speaking: { score: 172, sigma: 15 }
};
const LEGACY = {
	plan: {
		status: 'provisional',
		algorithmVersion: 'plan-v1',
		weekStarts: ['2026-03-02', '2026-03-09'],
		allocation: {},
		slots: [],
		writingGenre: 'essay',
		explanations: [],
		newItemsPerDay: 5,
		newItemsLimit: 5,
		phaveBand: 3,
		sessionTargetMinutes: 20,
		sessionsPerWeek: 5,
		assignableMinutes: 100,
		writingTaskMinutes: 30,
		guardsApplied: []
	},
	goal: { target: 180, examDate: null, horizonMonths: 6 },
	estimates: [],
	vocabulary: null,
	phaveBand: 3,
	todayHref: '/app/today',
	accountHref: '/account'
};

async function releaseFixture(): Promise<void> {
	await pool.query(
		`insert into content.content_releases (id, commit_sha, imported_at, summary)
		 values ($1,'h404-test',now(),'{"source":"h404-test"}'::jsonb)
		 on conflict (id) do nothing`,
		[RELEASE]
	);
}

async function cleanup(learnerId: string): Promise<void> {
	for (const statement of [
		'delete from coaching.weekly_reviews where learner_id=$1',
		'delete from assessment.score_observations where learner_id=$1',
		'delete from assessment.estimates where learner_id=$1',
		'delete from assessment.evaluations where learner_id=$1',
		'delete from assessment.placement_sessions where learner_id=$1',
		'delete from identity.consents where user_id=$1',
		'delete from learner.profiles where learner_id=$1'
	]) {
		await pool.query(statement, [learnerId]);
	}
}

async function seedLearner(options: { block3?: 'completed' | 'in_progress'; speaking?: Record<string, unknown> } = {}) {
	await releaseFixture();
	const { learnerId, actor } = await createLearnerUser();
	const fullActor = { ...actor, displayName: 'Pablo Test' } as Actor;
	await pool.query(
		`insert into learner.profiles
		 (learner_id, self_assessment, timezone, updated_at)
		 values ($1,$2::jsonb,'America/Bogota',now())
		 on conflict (learner_id) do update set self_assessment=excluded.self_assessment, timezone='America/Bogota'`,
		[learnerId, JSON.stringify({ instrumentVersion: 'h404', answers: {}, priors: PRIORS, completedAt: '2026-03-01T10:00:00.000Z' })]
	);
	for (const skill of ['use_of_english', 'reading', 'listening', 'writing', 'speaking'] as const) {
		await pool.query(
			`insert into assessment.estimates
			 (id, learner_id, skill, mean, lo, hi, sd, provisional, source, model_version,
			  evidence_count, computed_at, conversion_version)
			 values ($1,$2,$3,$4,$5,$6,15,true,'self_assessment','estimate-v1',0,now(),'conversion-v1')`,
			[randomUUID(), learnerId, skill, skill === 'speaking' ? 172 : 180, skill === 'speaking' ? 142 : 160, skill === 'speaking' ? 202 : 200]
		);
	}
	await pool.query(
		`insert into assessment.placement_sessions
		 (id, learner_id, block, status, stage2_route, content_release_id, started_at, completed_at, result)
		 values ($1,$2,3,$3,null,$4,now(),$5,$6::jsonb)`,
		[
			randomUUID(),
			learnerId,
			options.block3 ?? 'completed',
			RELEASE,
			(options.block3 ?? 'completed') === 'completed' ? new Date() : null,
			JSON.stringify({
				version: 1,
				scoringVersion: 'placement-block3-v1',
				writing: { submittedAt: '2026-03-01T10:20:00.000Z' },
				speaking: options.speaking ?? { status: 'pending' }
			})
		]
	);
	return { learnerId, actor: fullActor };
}

async function seedEvaluation(learnerId: string, kind: 'writing' | 'speaking', status: string, bands: unknown, lowConfidence = false) {
	const id = randomUUID();
	await pool.query(
		`insert into assessment.evaluations
		 (id, learner_id, attempt_id, kind, genre, task_ref, status, output, runs, low_confidence,
		  low_confidence_source, sigma, bands, self_assessment, self_assessment_at,
		  rubric_version, prompt_version, anchor_set_version, provider, model, calibrated, created_at)
		 values ($1,$2,$3,$4,$5,$6,$7,null,null,$8,null,null,$9::jsonb,null,null,
		         'r','p','a','fake','fake',false,now())`,
		[id, learnerId, randomUUID(), kind, kind === 'writing' ? 'essay' : 'long_turn', kind === 'writing' ? 'PW-2' : 'PS-2', status, lowConfidence, JSON.stringify(bands)]
	);
	return id;
}

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await resetLearnerTables();
	await closeAll();
});
beforeEach(() => {
	planSpy.resultView.mockReset();
	planSpy.ensure.mockReset();
	planSpy.resultView.mockImplementation(async () => LEGACY);
	planSpy.ensure.mockImplementation(async () => LEGACY.plan);
});

describe('H-404 · punto de partida inicial', () => {
	it('block1 (bloque 3 no completed): H-404 devuelve null (la ruta mantiene H-108) y no crea revisión semanal', async () => {
		const { learnerId, actor } = await seedLearner({ block3: 'in_progress' });
		try {
			expect(await getInitialPlacementResult(actor)).toBeNull();
			const reviews = await pool.query(`select 1 from coaching.weekly_reviews where learner_id=$1`, [learnerId]);
			expect(reviews.rows).toHaveLength(0);
			expect(planSpy.resultView).not.toHaveBeenCalled();
		} finally {
			await cleanup(learnerId);
		}
	});

	it('initial: 5 destrezas, Writing/Speaking asegurados idempotentes, plan sin regenerar y 1 revisión inicial', async () => {
		const { learnerId, actor } = await seedLearner();
		try {
			await seedEvaluation(learnerId, 'writing', 'completed', {
				content: 4,
				communicative_achievement: 4,
				organisation: 4,
				language: 4
			});
			await seedEvaluation(learnerId, 'speaking', 'completed', {
				grammatical_resource: 4,
				lexical_resource: 4,
				discourse_management: 4,
				pronunciation: 4
			});
			const first = await getInitialPlacementResult(actor);
			expect(first).not.toBeNull();
			expect(first!.mode).toBe('initial');
			expect(first!.completedBlocks).toBe(3);
			expect(first!.provisional).toBe(true);
			expect(first!.provisionalText).toBe('Provisional · we will check your level again in week 3');
			expect(first!.skills.map((skill) => skill.key)).toEqual([
				'use_of_english',
				'reading',
				'listening',
				'writing',
				'speaking'
			]);
			for (const skill of first!.skills) {
				expect(skill.estimate).not.toBeNull();
				// Tanda 3 · el resumen H-404 ordena las 2 prioridades por la media;
				// el builder expone mean (de assessment.estimates) sin datos nuevos.
				expect(typeof skill.estimate!.mean, `${skill.key}: mean numérico`).toBe('number');
				expect(Number.isFinite(skill.estimate!.mean), `${skill.key}: mean finito`).toBe(true);
				expect(skill.estimate!.lo).toBeLessThanOrEqual(skill.estimate!.hi);
				expect(skill.estimate!.provisional).toBe(true);
			}
			expect(
				first!.skills.slice(0, 3).map((skill) => skill.estimate!.mean),
				'medias placement UoE/Reading/Listening = 180',
			).toEqual([180, 180, 180]);
			const uoe = first!.skills[0]!;
			expect(uoe.status).toBe('ready');
			expect(uoe.estimate!.basis).toBe('placement');
			expect(uoe.aiLabel).toBe(false);
			const writing = first!.skills.find((skill) => skill.key === 'writing')!;
			expect(writing.status).toBe('ready');
			expect(writing.aiLabel).toBe(true);
			expect(writing.estimate!.basis).toBe('production_llm');
			expect(writing.lowConfidence).toBe(false);
			const speaking = first!.skills.find((skill) => skill.key === 'speaking')!;
			expect(speaking.status).toBe('ready');
			expect(speaking.aiLabel).toBe(true);
			expect(speaking.estimate!.basis).toBe('production_llm');
			// Segunda carga: no duplica observaciones/estimaciones/revisión ni llama a ensureProvisionalPlan.
			const second = await getInitialPlacementResult(actor);
			expect(second!.weeklyReview.id).toBe(first!.weeklyReview.id);
			expect(second!.weeklyReview.weekStart).toBe(first!.weeklyReview.weekStart);
			expect(planSpy.ensure).not.toHaveBeenCalled();
			const reviews = await pool.query<{ n: number; mode: string; status: string; decision: string; message: string; signals: Record<string, unknown>; week_start: string }>(
				`select count(*) over()::int n, mode, status, decision, message, signals, week_start::text
				   from coaching.weekly_reviews where learner_id=$1`,
				[learnerId]
			);
			expect(reviews.rows).toHaveLength(1);
			expect(reviews.rows[0]).toMatchObject({
				n: 1,
				mode: 'initial_assessment',
				status: 'ready',
				decision: 'keep'
			});
			expect(reviews.rows[0]!.message).toBe('Your starting point is ready. We will check your level again in week 3.');
			expect(reviews.rows[0]!.week_start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
			expect(reviews.rows[0]!.signals).toMatchObject({
				placementInitial: true,
				noMic: false,
				speakingEvidence: 'bands',
				writingEvidence: 'bands',
				pendingSkills: []
			});
			const obs = await pool.query<{ n: number; skill: string; source: string }>(
				`select count(*)::int n, skill, source from assessment.score_observations
				  where learner_id=$1 group by skill, source order by skill`,
				[learnerId]
			);
			expect(obs.rows.map((row) => `${row.skill}:${row.source}`)).toEqual([
				'speaking:placement',
				'writing:production_llm'
			]);
			expect(obs.rows.every((row) => row.n === 1)).toBe(true);
		} finally {
			await cleanup(learnerId);
		}
	});

	it('pending/not_authorized/partial sin observación → prior H-108, aiLabel false y notas; sin inventar bandas', async () => {
		const { learnerId, actor } = await seedLearner();
		try {
			await seedEvaluation(learnerId, 'writing', 'pending', null);
			await seedEvaluation(learnerId, 'speaking', 'not_authorized', null);
			const view = await getInitialPlacementResult(actor);
			const writing = view!.skills.find((skill) => skill.key === 'writing')!;
			expect(writing.status).toBe('pending');
			expect(writing.aiLabel).toBe(false);
			expect(writing.estimate!.basis).toBe('self_assessment');
			expect(writing.note).toBe('Writing feedback is still being checked.');
			const speaking = view!.skills.find((skill) => skill.key === 'speaking')!;
			expect(speaking.status).toBe('not_authorized');
			expect(speaking.aiLabel).toBe(false);
			expect(speaking.estimate!.basis).toBe('self_assessment');
			expect(speaking.note).toBe(
				'AI evaluation is off. Turn on AI feedback in Account to get your Speaking estimate.'
			);
			expect(planSpy.ensure).not.toHaveBeenCalled();
		} finally {
			await cleanup(learnerId);
		}
	});

	it('no-mic 5a: Speaking self_assessment_only, noMic y prior σ=25; signals/nota', async () => {
		const { learnerId, actor } = await seedLearner({
			speaking: {
				status: 'no_mic',
				noMic: true,
				selfAssessmentOnly: true,
				prior: 'self_assessment',
				sigma: 25
			}
		});
		try {
			// Estimación prior de no-mic (H-403 la escribe con sd=25; aquí se ajusta la de H-108).
			await pool.query(
				`update assessment.estimates set sd=25, lo=142, hi=202
				  where learner_id=$1 and skill='speaking' and source='self_assessment'`,
				[learnerId]
			);
			const view = await getInitialPlacementResult(actor);
			const speaking = view!.skills.find((skill) => skill.key === 'speaking')!;
			expect(speaking.status).toBe('self_assessment_only');
			expect(speaking.noMic).toBe(true);
			expect(speaking.aiLabel).toBe(false);
			expect(speaking.estimate).toMatchObject({ basis: 'self_assessment', sd: 25, lo: 142, hi: 202 });
			expect(speaking.note).toBe('Speaking uses only your self-assessment with a wide range.');
			expect(view!.weeklyReview).toBeTruthy();
			const review = await pool.query<{ signals: Record<string, unknown> }>(
				`select signals from coaching.weekly_reviews where learner_id=$1`,
				[learnerId]
			);
			expect(review.rows[0]!.signals).toMatchObject({
				noMic: true,
				speakingEvidence: 'self_assessment_only'
			});
			const obs = await pool.query(`select 1 from assessment.score_observations where learner_id=$1`, [learnerId]);
			expect(obs.rows).toHaveLength(0);
		} finally {
			await cleanup(learnerId);
		}
	});
});

/**
 * H-613 · integración (c1_test): challenge-v1 rerun/panel fake, versión nueva
 * sin perder original, observación reemplazada, outbox sin texto, kept→panel,
 * not_authorized sin LLM y una abierta/una por criterio.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { acquireTestLock, closeAll, createLearnerUser, pool, resetLearnerTables } from '../learner/helpers';
import {
	openChallenge,
	escalateChallenge,
	processChallengeById
} from '../../../src/lib/server/challenges';

const RELEASE = 'h613-challenge-test-release';
const TEXT = 'I strongly believe that technology has changed the way we learn and think every day.';
const ENV: Record<string, string> = { AI_MODE: 'fake', LLM_PROVIDER: 'fake' };
const saved: Record<string, string | undefined> = {};
const BANDS = {
	content: 3,
	communicative_achievement: 4,
	organisation: 4,
	language: 4
};

async function cleanup(learnerId: string): Promise<void> {
	for (const statement of [
		'delete from assessment.challenge_outbox where learner_id=$1',
		'delete from assessment.challenges where learner_id=$1',
		'delete from assessment.score_observations where learner_id=$1',
		'delete from assessment.evaluations where learner_id=$1',
		'delete from learner.attempts where learner_id=$1',
		'delete from learner.profiles where learner_id=$1',
		'delete from identity.consents where user_id=$1'
	]) {
		await pool.query(statement, [learnerId]);
	}
}

async function seedEvaluation(options: { consent?: boolean; bands?: Record<string, number> } = {}) {
	await pool.query(
		`insert into content.content_releases (id, commit_sha, imported_at, summary)
		 values ($1,'h613-test',now(),'{"source":"h613-test"}'::jsonb) on conflict (id) do nothing`,
		[RELEASE]
	);
	const { learnerId, actor } = await createLearnerUser();
	const attemptId = randomUUID();
	const evaluationId = randomUUID();
	await pool.query(
		`insert into learner.attempts
		 (id, learner_id, activity_type, track, exam_part, subskill_codes, verb, response, result, occurred_at, family)
		 values ($1,$2,'writing','productive','P2',$3::text[],'write',$4::jsonb,null,now(),'free_production')`,
		[attemptId, learnerId, ['W1.CONTENT'], JSON.stringify({ text: TEXT })]
	);
	await pool.query(
		`insert into assessment.evaluations
		 (id, learner_id, attempt_id, kind, genre, task_ref, status, output, runs, low_confidence,
		  low_confidence_source, sigma, bands, self_assessment, self_assessment_at, rubric_version,
		  prompt_version, anchor_set_version, provider, model, calibrated, created_at, completed_at)
		 values ($1,$2,$3,'writing','essay','PW-1','completed',null,null,false,null,null,$4::jsonb,
		         $5::jsonb,now(),'writing-v2','writing-eval-v1','anchors-writing-v1','fake','fake',false,now(),now())`,
		[evaluationId, learnerId, attemptId, JSON.stringify(options.bands ?? BANDS), JSON.stringify(BANDS)]
	);
	if (options.consent !== false) {
		await pool.query(
			`insert into identity.consents (id, user_id, kind, document_version, granted_at)
			 values ($1,$2,'llm_transfer','llm-transfer-v1',now())`,
			[randomUUID(), learnerId]
		);
	}
	return { learnerId, actor, attemptId, evaluationId };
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
beforeEach(() => Object.assign(process.env, ENV));

describe('H-613 · challenge/panel', () => {
	it('rerun que sube: changed, versión nueva, original conservada, observación reemplazada y outbox sin texto', async () => {
		const { learnerId, actor, attemptId, evaluationId } = await seedEvaluation({ bands: { ...BANDS, content: 3 } });
		try {
			// Observación de la evaluación original (H-404): se reemplaza al cambiar.
			await pool.query(
				`insert into assessment.score_observations
				 (id, learner_id, skill, source, ref_id, raw, raw_max, scale_score, below_scale, sd,
				  conversion_version, superseded_by, occurred_at, recorded_at)
				 values ($1,$2,'writing','production_llm',$3,15,20,170,false,10,'conversion-v1',null,now(),now())`,
				[randomUUID(), learnerId, evaluationId]
			);
			const opened = await openChallenge(actor, {
				evaluationId,
				criterion: 'content',
				quote: 'technology has changed the way we learn',
				requestedBand: 5
			});
			await expect(
				openChallenge(actor, {
					evaluationId,
					criterion: 'organisation',
					quote: 'technology has changed the way we learn',
					requestedBand: 5
				})
			).rejects.toMatchObject({ code: 'challenge_open' });
			const outcome = await processChallengeById(opened.challengeId);
			expect(outcome).toBe('changed');
			const challenge = await pool.query<{ status: string; final_band: number; rerun_evaluation_id: string; final_evaluation_id: string; rerun_band: number }>(
				`select status, final_band, rerun_evaluation_id, final_evaluation_id, rerun_band from assessment.challenges where id=$1`,
				[opened.challengeId]
			);
			expect(challenge.rows[0]).toMatchObject({ status: 'changed', final_band: 4, rerun_band: 4 });
			const newId = challenge.rows[0]!.final_evaluation_id;
			expect(challenge.rows[0]!.rerun_evaluation_id).toBe(newId);
			const evals = await pool.query<{ id: string; status: string; version: number; parent_evaluation_id: string | null; superseded_by: string | null; bands: Record<string, number> }>(
				`select id, status, version, parent_evaluation_id, superseded_by, bands from assessment.evaluations where learner_id=$1 order by version`,
				[learnerId]
			);
			expect(evals.rows).toHaveLength(2);
			expect(evals.rows[0]).toMatchObject({ id: evaluationId, status: 'changed', version: 1, superseded_by: newId });
			expect(evals.rows[1]).toMatchObject({ id: newId, status: 'completed', version: 2, parent_evaluation_id: evaluationId });
			const newAttempt = await pool.query<{ attempt_id: string }>(`select attempt_id from assessment.evaluations where id=$1`, [newId]);
			expect(newAttempt.rows[0]!.attempt_id).toBe(attemptId);
			expect(evals.rows[1]!.bands).toEqual({ ...BANDS, content: 4 });
			const obs = await pool.query<{ ref_id: string; sd: string }>(
				`select ref_id, sd::text sd from assessment.score_observations where learner_id=$1 and skill='writing'`,
				[learnerId]
			);
			expect(obs.rows).toHaveLength(1);
			expect(obs.rows[0]!.ref_id).toBe(newId);
			expect(Number(obs.rows[0]!.sd)).toBe(15);
			const events = await pool.query<{ event_type: string; payload: Record<string, unknown> }>(
				`select event_type, payload from assessment.challenge_outbox where learner_id=$1 order by created_at`,
				[learnerId]
			);
			expect(events.rows.map((row) => row.event_type)).toEqual(['ChallengeOpened', 'ChallengeCompleted']);
			for (const event of events.rows) {
				expect(JSON.stringify(event.payload)).not.toContain('technology');
				expect(JSON.stringify(event.payload)).not.toContain('changed the way');
			}
			// Un criterio ya impugnado no se repite; otro criterio sí tras cerrar el ciclo.
			await expect(
				openChallenge(actor, {
					evaluationId,
					criterion: 'content',
					quote: 'technology has changed the way we learn',
					requestedBand: 5
				})
			).rejects.toMatchObject({ code: 'criterion_challenged' });
			await expect(
				openChallenge(actor, {
					evaluationId,
					criterion: 'language',
					quote: 'technology has changed the way we learn',
					requestedBand: 5
				})
			).resolves.toBeTruthy();
		} finally {
			await cleanup(learnerId);
		}
	});

	it('kept → escalate → panel (3 anclas/mediana, candidato); sin llm_transfer → not_authorized (0 versiones)', async () => {
		const { learnerId, actor, evaluationId } = await seedEvaluation({ bands: { ...BANDS, content: 3 } });
		try {
			await expect(
				openChallenge(actor, {
					evaluationId,
					criterion: 'content',
					quote: 'not in the text',
					requestedBand: 4
				})
			).rejects.toMatchObject({ code: 'quote_not_found' });
			const opened = await openChallenge(actor, {
				evaluationId,
				criterion: 'content',
				quote: 'technology has changed the way we learn',
				requestedBand: 4
			});
			expect(await processChallengeById(opened.challengeId)).toBe('kept');
			await escalateChallenge(actor, opened.challengeId);
			expect(await processChallengeById(opened.challengeId)).toBe('panel_changed');
			const challenge = await pool.query<{ status: string; panel_bands: number[]; panel_candidate: boolean; final_band: number }>(
				`select status, panel_bands, panel_candidate, final_band from assessment.challenges where id=$1`,
				[opened.challengeId]
			);
			expect(challenge.rows[0]).toMatchObject({
				status: 'panel_changed',
				panel_bands: [4, 4, 4],
				panel_candidate: true,
				final_band: 4
			});
			const versions = await pool.query<{ n: number }>(`select count(*)::int n from assessment.evaluations where learner_id=$1`, [learnerId]);
			expect(versions.rows[0]!.n).toBe(2);
			// Otro learner no puede escalar/abrir (servicio exige dueño).
			const other = await createLearnerUser();
			try {
				await expect(escalateChallenge(other.actor, opened.challengeId)).rejects.toMatchObject({ code: 'not_found' });
				await expect(
					openChallenge(other.actor, {
						evaluationId,
						criterion: 'language',
						quote: 'technology has changed the way we learn',
						requestedBand: 5
					})
				).rejects.toMatchObject({ code: 'not_found' });
			} finally {
				await cleanup(other.learnerId);
			}
		} finally {
			await cleanup(learnerId);
		}
	});

	it('sin llm_transfer: not_authorized, 0 corridas/0 versiones; retry re-encola tras consentir', async () => {
		const { learnerId, actor, evaluationId } = await seedEvaluation({ consent: false, bands: BANDS });
		try {
			const opened = await openChallenge(actor, {
				evaluationId,
				criterion: 'content',
				quote: 'technology has changed the way we learn',
				requestedBand: 5
			});
			expect(await processChallengeById(opened.challengeId)).toBe('not_authorized');
			const challenge = await pool.query<{ status: string; failure_code: string }>(
				`select status, failure_code from assessment.challenges where id=$1`,
				[opened.challengeId]
			);
			expect(challenge.rows[0]).toMatchObject({ status: 'not_authorized' });
			await expect(
				escalateChallenge(actor, opened.challengeId)
			).rejects.toMatchObject({ code: 'not_escalatable' });
			const versions = await pool.query<{ n: number }>(`select count(*)::int n from assessment.evaluations where learner_id=$1`, [learnerId]);
			expect(versions.rows[0]!.n).toBe(1);
		} finally {
			await cleanup(learnerId);
		}
	});

	it('elegibilidad: criterio inválido, banda ≤ actual, cita corta y banda 5', async () => {
		const { learnerId, actor, attemptId } = await seedEvaluation({ bands: { ...BANDS, language: 5 } });
		try {
			const evaluationId = (await pool.query<{ id: string }>(`select id from assessment.evaluations where attempt_id=$1`, [attemptId])).rows[0]!.id;
			await expect(
				openChallenge(actor, { evaluationId, criterion: 'nope', quote: 'technology has changed', requestedBand: 5 })
			).rejects.toMatchObject({ code: 'invalid_criterion' });
			await expect(
				openChallenge(actor, { evaluationId, criterion: 'content', quote: 'technology has changed', requestedBand: 3 })
			).rejects.toMatchObject({ code: 'invalid_band' });
			await expect(
				openChallenge(actor, { evaluationId, criterion: 'content', quote: 'ab', requestedBand: 4 })
			).rejects.toMatchObject({ code: 'invalid_quote' });
			await expect(
				openChallenge(actor, { evaluationId, criterion: 'language', quote: 'technology has changed', requestedBand: 5 })
			).rejects.toMatchObject({ code: 'not_eligible' });
			await expect(
				openChallenge(actor, { evaluationId, criterion: 'content', quote: 'technology has changed', requestedBand: 4, reason: 'x'.repeat(241) })
			).rejects.toMatchObject({ code: 'invalid_reason' });
		} finally {
			await cleanup(learnerId);
		}
	});
});

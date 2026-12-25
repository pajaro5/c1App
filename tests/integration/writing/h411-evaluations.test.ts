/**
 * H-411 · auth: agregación 2/3 corridas, Low confidence, autoevaluación,
 * entrega Writing sin consentimiento (`not_authorized`, 0 job/LLM), idempotencia
 * por attemptId, load oculto hasta autoevaluar y propiedad/404 lógico.
 * Learner/DB reales de c1_test; no usa content/AI (la evaluación real la cubre
 * el e2e con c1; aquí se valida el contrato de auth/estado).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	pool,
	resetLearnerTables
} from '../learner/helpers';
import {
	EvaluationActionError,
	getEvaluationView,
	getWritingPageView,
	retryEvaluation,
	submitSelfAssessment,
	submitWriting
} from '../../../src/lib/server/evaluations';
import { parseEvaluationOutput } from '../../../src/lib/server/modules/ai/domain/eval';
import {
	aggregateBands,
	lowConfidenceFor,
	needsThirdRun,
	parseSelfAssessment,
	sameSelfAssessment,
	composeFinalOutput,
	type WritingBands
} from '../../../src/lib/server/modules/assessment/domain/evaluations';

const TEXT =
	'Some people believe that studying abroad is the best way to learn a language. I partly agree with this view. ' +
	'Living in another country gives learners constant exposure to the language in everyday situations, which can build confidence quickly. ' +
	'However, it is not the only effective option. Modern classrooms also provide structured practice and clear explanations, which many students need. ' +
	'For example, a learner who studies at home can review grammar carefully and ask questions at any time. ' +
	'Teachers can correct mistakes immediately and explain difficult rules in a simple way. ' +
	'In addition, technology now allows students to speak with native speakers online and to watch films, listen to podcasts and read authentic articles. ' +
	'These activities make language learning more flexible and affordable than ever before. ' +
	'In conclusion, studying abroad is valuable but not essential, and the best choice depends on each person and their goals. ' +
	'Both options can work well when the learner is motivated and practices often.';

const BANDS_4: WritingBands = {
	content: 4,
	communicative_achievement: 4,
	organisation: 4,
	language: 4
};

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await cleanup();
	await resetLearnerTables();
	await closeAll();
});
beforeEach(async () => {
	await cleanup();
	await resetLearnerTables();
});

async function cleanup(): Promise<void> {
	// c1_test es exclusivo de tests: deja evaluations en baseline 0.
	await pool.query('delete from assessment.evaluations');
}

const VALID_ATTEMPT_ID = '11111111-1111-4111-8111-111111111111';

describe('H-411 · dominio de evaluación', () => {
	it('2 corridas: media floor; ±1 no dispersa; diff ≥2 exige 3.ª; mediana con 3 y dispersión rango>1', () => {
		const a: WritingBands = { content: 4, communicative_achievement: 4, organisation: 4, language: 4 };
		const b: WritingBands = { content: 3, communicative_achievement: 4, organisation: 4, language: 5 };
		expect(needsThirdRun(a, b)).toBe(false);
		const two = aggregateBands([a, b]);
		expect(two).toMatchObject({ runCount: 2, thirdRun: false, dispersion: false, partial: false });
		expect(two.bands).toEqual({
			content: 3,
			communicative_achievement: 4,
			organisation: 4,
			language: 4
		});

		const c: WritingBands = { content: 2, communicative_achievement: 4, organisation: 4, language: 4 };
		expect(needsThirdRun(a, c)).toBe(true);
		const three = aggregateBands([a, c, b]);
		expect(three).toMatchObject({ runCount: 3, thirdRun: true, partial: false });
		// content: [4,2,3] → mediana 3 (rango 2 → dispersión); language: [4,4,5] → 4.
		expect(three.bands).toEqual({
			content: 3,
			communicative_achievement: 4,
			organisation: 4,
			language: 4
		});
		expect(three.dispersion).toBe(true);

		const d: WritingBands = { content: 5, communicative_achievement: 4, organisation: 4, language: 4 };
		const e: WritingBands = { content: 1, communicative_achievement: 4, organisation: 4, language: 4 };
		const f: WritingBands = { content: 3, communicative_achievement: 4, organisation: 4, language: 4 };
		const dispersed = aggregateBands([d, e, f]);
		expect(dispersed).toMatchObject({ thirdRun: true, dispersion: true });
		expect(dispersed.bands.content).toBe(3);
	});

	it('sin evidencia en una corrida → banda null/partial; Low confidence = calibración o dispersión; σ 15/10', () => {
		const a: WritingBands = { content: 4, communicative_achievement: 4, organisation: null, language: 4 };
		const b: WritingBands = { content: 4, communicative_achievement: 4, organisation: 4, language: 4 };
		const agg = aggregateBands([a, b]);
		expect(agg.bands.organisation).toBeNull();
		expect(agg.partial).toBe(true);
		expect(lowConfidenceFor(false, false)).toEqual({
			lowConfidence: false,
			lowConfidenceSource: null,
			sigma: 10
		});
		expect(lowConfidenceFor(true, false)).toEqual({
			lowConfidence: true,
			lowConfidenceSource: 'calibration',
			sigma: 15
		});
		expect(lowConfidenceFor(false, true)).toEqual({
			lowConfidence: true,
			lowConfidenceSource: 'dispersion',
			sigma: 15
		});
		expect(lowConfidenceFor(true, true)).toEqual({
			lowConfidence: true,
			lowConfidenceSource: 'both',
			sigma: 15
		});
	});

	it('autoevaluación: 4 criterios 0–5; comparación por mapa', () => {
		expect(parseSelfAssessment({ content: 0, communicative_achievement: 5, organisation: 3, language: 2 })).toEqual({
			ok: true,
			value: { content: 0, communicative_achievement: 5, organisation: 3, language: 2 }
		});
		expect(parseSelfAssessment({ content: 6, communicative_achievement: 5, organisation: 3, language: 2 }).ok).toBe(false);
		expect(parseSelfAssessment({ content: 3 }).ok).toBe(false);
		const self = { content: 3, communicative_achievement: 3, organisation: 3, language: 3 };
		expect(sameSelfAssessment(self, { ...self })).toBe(true);
		expect(sameSelfAssessment(self, { ...self, language: 4 })).toBe(false);
	});

	it('composeFinalOutput fija la banda final y oculta evidencia si la banda es null (RN-10)', () => {
		const base = {
			schema_version: 'eval-output-v1',
			task_fulfilled: true,
			off_topic: false,
			criteria: [
				{ criterion: 'content', band: 5, evidence: [{ quote: 'x y z', note: 'n' }], reason: 'r' },
				{ criterion: 'communicative_achievement', band: 5, evidence: [{ quote: 'x y z', note: 'n' }], reason: 'r' },
				{ criterion: 'organisation', band: 5, evidence: [{ quote: 'x y z', note: 'n' }], reason: 'r' },
				{ criterion: 'language', band: 5, evidence: [{ quote: 'x y z', note: 'n' }], reason: 'r' }
			],
			strength: { criterion: 'content', quote: 'x y z', note: 'n' },
			improvements: [{ criterion: 'language', quote: 'x y z', suggestion: 'Try this.' }]
		};
		const out = composeFinalOutput(base, { ...BANDS_4, language: null }) as {
			criteria: Array<{ criterion: string; band: number; evidence: Array<{ quote: string }> }>;
		};
		const language = out.criteria.find((entry) => entry.criterion === 'language');
		expect(language?.band).toBe(5);
		expect(language?.evidence[0]?.quote).toBe('__no_evidence_in_text__');
		expect(out.criteria.find((entry) => entry.criterion === 'content')?.band).toBe(4);
	});
});

describe('H-411 · >2 mejoras: se aceptan para que content recorte a 2 (no pending)', () => {
	it('schema H-410 estricto rechaza 3; H-411 (allowExtraImprovements) las acepta y content recorta', () => {
		const quote = 'Some people believe that studying abroad is the best way to learn a language.';
		const output = {
			schema_version: 'eval-output-v1',
			task_fulfilled: true,
			off_topic: false,
			criteria: ['content', 'communicative_achievement', 'organisation', 'language'].map(
				(criterion) => ({
					criterion,
					band: 4,
					evidence: [{ quote, note: 'Evidence.' }],
					reason: 'Reason.'
				})
			),
			strength: { criterion: 'content', quote, note: 'Clear.' },
			improvements: [
				{ criterion: 'language', quote, suggestion: 'Try a clearer link.' },
				{ criterion: 'organisation', quote, suggestion: 'Open with a topic sentence.' },
				{ criterion: 'content', quote, suggestion: 'Add one more example.' }
			]
		};
		expect(parseEvaluationOutput(output, ['content', 'communicative_achievement', 'organisation', 'language']).ok).toBe(false);
		const loose = parseEvaluationOutput(
			output,
			['content', 'communicative_achievement', 'organisation', 'language'],
			{ allowExtraImprovements: true }
		);
		expect(loose.ok).toBe(true);
		if (loose.ok) expect(loose.output.improvements).toHaveLength(3);
	});
});

describe('H-411 · entrega/autoevaluación (auth, sin consentimiento: 0 LLM/0 job)', () => {
	it('submit sin consentimiento: Attempt writing/free_production/W1 + evaluation not_authorized; idempotente; sin bandas hasta autoevaluar; retry exige consentimiento', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const page = await getWritingPageView(actor);
		expect(page.task.taskRef).toBe('PW-1');
		expect(page.task.minWords).toBe(150);
		expect(page.task.maxWords).toBe(180);
		expect(page.consent).toBe(false);
		const first = await submitWriting(actor, { attemptId: VALID_ATTEMPT_ID, text: TEXT });
		expect(first.status).toBe('not_authorized');
		const attempt = await pool.query<{
			activity_type: string;
			family: string;
			exam_part: string;
			verb: string;
			subskill_codes: string[];
			response: Record<string, unknown>;
		}>(
			'select activity_type, family, exam_part, verb, subskill_codes, response from learner.attempts where id = $1 and learner_id = $2',
			[VALID_ATTEMPT_ID, learnerId]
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
			text: TEXT
		});
		expect(typeof attempt.rows[0]?.response.wordCount).toBe('number');
		const again = await submitWriting(actor, { attemptId: VALID_ATTEMPT_ID, text: TEXT });
		expect(again.evaluationId).toBe(first.evaluationId);
		expect(again.status).toBe('not_authorized');
		expect(
			(
				await pool.query<{ n: number }>(
					'select count(*)::int n from assessment.evaluations where learner_id = $1',
					[learnerId]
				)
			).rows[0]?.n
		).toBe(1);

		// Load del dueño: oculto todo hasta autoevaluar; no hay bandas/feedback.
		const view = await getEvaluationView(actor, first.evaluationId);
		expect(view).not.toBeNull();
		expect(view).toMatchObject({
			status: 'not_authorized',
			consent: false,
			polling: false,
			text: TEXT
		});
		expect(view?.evaluation).toMatchObject({
			selfAssessed: false,
			selfAssessment: null,
			lowConfidence: null,
			lowConfidenceSource: null,
			sigma: null,
			partial: null,
			runCount: null,
			thirdRun: null,
			versions: null,
			feedback: null,
			canSelfAssess: false,
			canRetry: false
		});
		// Ajeno: no hay vista.
		const other = await createLearnerUser();
		expect(await getEvaluationView(other.actor, first.evaluationId)).toBeNull();

		// Autoevaluación no permitida en not_authorized; retry sin consent se rechaza.
		await expect(
			submitSelfAssessment(actor, {
				evaluationId: first.evaluationId,
				selfAssessment: { content: 3, communicative_achievement: 3, organisation: 3, language: 3 }
			})
		).rejects.toMatchObject({ code: 'evaluation_not_ready' });
		await expect(retryEvaluation(actor, first.evaluationId)).rejects.toMatchObject({
			code: 'consent_required'
		});
		// Texto fuera de 150–180 → invalid_text; attemptId inválido → invalid_attempt.
		await expect(
			submitWriting(actor, { attemptId: '22222222-2222-4222-8222-222222222222', text: 'Too short.' })
		).rejects.toBeInstanceOf(EvaluationActionError);
		await expect(
			submitWriting(actor, { attemptId: 'not-a-uuid', text: TEXT })
		).rejects.toMatchObject({ code: 'invalid_attempt' });
	});

	it('idempotencia: mismo attemptId con otro texto no duplica Attempt ni evaluación; el texto guardado es el primero', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const first = await submitWriting(actor, { attemptId: VALID_ATTEMPT_ID, text: TEXT });
		const secondText = TEXT.replace('I partly agree', 'I mostly agree');
		const second = await submitWriting(actor, { attemptId: VALID_ATTEMPT_ID, text: secondText });
		expect(second.evaluationId).toBe(first.evaluationId);
		const attempts = await pool.query<{ response: { text: string } }>(
			'select response from learner.attempts where learner_id = $1 and activity_type = $2',
			[learnerId, 'writing']
		);
		expect(attempts.rows).toHaveLength(1);
		expect(attempts.rows[0]?.response.text).toBe(TEXT);
		const evaluations = await pool.query<{ n: number }>(
			'select count(*)::int n from assessment.evaluations where learner_id = $1',
			[learnerId]
		);
		expect(evaluations.rows[0]?.n).toBe(1);
	});
});

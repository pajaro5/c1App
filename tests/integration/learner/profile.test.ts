/**
 * H-105 · Perfil, metas, intereses y autoevaluación (CU-02b, CU-03).
 * Escenarios: sin fecha de examen (horizonte 12 meses), autoevaluación con
 * prior de peso bajo sin nivel/banda, minutos fuera de rango, y cambiar metas
 * después en Account (se conserva la autoevaluación). H-108/H-204 (regenerar
 * plan / recordatorio de 4 semanas) quedan fuera de R1 y no se simulan.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	db,
	learner,
	makeActor,
	readProfileRow,
	resetLearnerTables,
	sampleAnswers
} from './helpers';
import {
	addMonthsToDate,
	localDateInTimezone
} from '../../../src/lib/server/modules/learner/domain/dates';
import {
	LEARNER_INTERESTS
} from '../../../src/lib/server/modules/learner/domain/profile';
import { PRIOR_SCORES } from '../../../src/lib/server/modules/learner/domain/self-assessment';
import { LearnerRuleError } from '../../../src/lib/server/modules/learner/application/errors';
import { AuthorizationError } from '../../../src/lib/server/modules/identity/application/errors';

const TODAY = localDateInTimezone(new Date(), 'America/Bogota');
const FUTURE_EXAM = addMonthsToDate(TODAY, 3);
const FUTURE_EXAM_2 = addMonthsToDate(TODAY, 5);
const PAST_DATE = addMonthsToDate(TODAY, -1);

async function expectRuleError(promise: Promise<unknown>, code: string): Promise<void> {
	await expect(promise).rejects.toBeInstanceOf(LearnerRuleError);
	await expect(promise).rejects.toMatchObject({ code });
}

describe('H-105 · perfil y autoevaluación (learner.profiles)', () => {
	beforeAll(async () => {
		await acquireTestLock();
	});
	beforeEach(async () => {
		await resetLearnerTables();
	});
	afterAll(async () => {
		await closeAll();
	});

	it('sin fila: valores por defecto, no crea nada y el horizonte es 12 meses', async () => {
		const { actor, learnerId } = await createLearnerUser();
		const profile = await learner.getProfile(actor);
		expect(profile).toMatchObject({
			learnerId,
			exists: false,
			timezone: 'America/Bogota',
			sessionTargetMinutes: 18,
			newItemsPerDay: 10,
			corePacePerDay: 4,
			speechLocale: 'en-US',
			sessionsPerWeek: 6,
			sessionDays: [1, 2, 3, 4, 5, 6],
			examDate: null,
			horizonMonths: 12,
			interests: [],
			selfAssessment: null,
			updatedAt: null
		});
		expect(profile.planHorizonEnd).toBe(addMonthsToDate(TODAY, 12));
		expect(await readProfileRow(learnerId)).toBeNull();
		expect(await learner.getPlacementProfileStatus(learnerId)).toEqual({
			profileComplete: false,
			selfAssessmentComplete: false,
			examDate: null,
			horizonMonths: 12
		});
		expect(await learner.getSelfAssessmentPriors(learnerId)).toBeNull();
	});

	it('guarda perfil + autoevaluación: sin fecha, horizonte 12 meses, priors 182/172/162 con σ15 y peso bajo', async () => {
		const { actor, learnerId } = await createLearnerUser();
		const saved = await learner.saveProfile(actor, {
			examDate: null,
			sessionTargetMinutes: 18,
			interests: ['work', 'travel', 'work'],
			selfAssessmentAnswers: sampleAnswers()
		});
		expect(saved.exists).toBe(true);
		expect(saved.examDate).toBeNull();
		expect(saved.horizonMonths).toBe(12);
		expect(saved.sessionTargetMinutes).toBe(18);
		expect(saved.interests).toEqual(['work', 'travel']);
		expect(saved.planHorizonEnd).toBe(addMonthsToDate(TODAY, 12));
		expect(saved.selfAssessment).not.toBeNull();
		expect(saved.selfAssessment).toMatchObject({
			instrumentVersion: '1.0.0',
			answers: sampleAnswers()
		});
		expect(saved.selfAssessment!.priors.reading).toEqual({
			prior: 'c1',
			score: 182,
			sigma: 15,
			weight: 'low'
		});
		expect(saved.selfAssessment!.priors.listening.score).toBe(172);
		expect(saved.selfAssessment!.priors.writing.score).toBe(162);
		expect(saved.selfAssessment!.priors.speaking.score).toBe(182);
		expect(saved.selfAssessment!.priors.use_of_english.score).toBe(172);

		// Persistido en JSONB y legible para H-108 / placement.
		const row = await readProfileRow(learnerId);
		expect(row).not.toBeNull();
		expect(row!.examDate).toBeNull();
		expect(row!.horizonMonths).toBe(12);
		expect(row!.interests).toEqual(['work', 'travel']);
		expect(row!.selfAssessment).toMatchObject({
			instrumentVersion: '1.0.0',
			answers: sampleAnswers()
		});
		expect(row!.selfAssessment!.priors.reading.score).toBe(PRIOR_SCORES.c1);
		expect(await learner.getSelfAssessmentPriors(learnerId)).toEqual(saved.selfAssessment!.priors);
		expect(await learner.getPlacementProfileStatus(learnerId)).toEqual({
			profileComplete: true,
			selfAssessmentComplete: true,
			examDate: null,
			horizonMonths: 12
		});
	});

	it('con fecha de examen: horizonte del plan = fecha; el resto de columnas base se mantienen', async () => {
		const { actor, learnerId } = await createLearnerUser();
		const saved = await learner.saveProfile(actor, {
			examDate: FUTURE_EXAM,
			sessionTargetMinutes: 5,
			interests: [],
			selfAssessmentAnswers: sampleAnswers()
		});
		expect(saved.examDate).toBe(FUTURE_EXAM);
		expect(saved.planHorizonEnd).toBe(FUTURE_EXAM);
		expect(saved.sessionTargetMinutes).toBe(5);
		expect(saved).toMatchObject({
			timezone: 'America/Bogota',
			newItemsPerDay: 10,
			corePacePerDay: 4,
			speechLocale: 'en-US',
			sessionsPerWeek: 6,
			sessionDays: [1, 2, 3, 4, 5, 6],
			horizonMonths: 12
		});
		expect(await learner.getPlacementProfileStatus(learnerId)).toMatchObject({
			examDate: FUTURE_EXAM,
			horizonMonths: 12
		});
	});

	it('minutos fuera de rango (3, 90, decimal, vacío): rechazo sin guardar y con el código estable', async () => {
		const { actor, learnerId } = await createLearnerUser();
		for (const minutes of [3, 90, 5.5, Number.NaN, -5, 61]) {
			await expectRuleError(
				learner.saveProfile(actor, {
					examDate: null,
					sessionTargetMinutes: minutes,
					interests: [],
					selfAssessmentAnswers: sampleAnswers()
				}),
				'minutes_out_of_range'
			);
		}
		expect(await readProfileRow(learnerId)).toBeNull();
		// Límites válidos.
		const at5 = await learner.saveProfile(actor, {
			examDate: null,
			sessionTargetMinutes: 5,
			interests: [],
			selfAssessmentAnswers: sampleAnswers()
		});
		expect(at5.sessionTargetMinutes).toBe(5);
		const at60 = await learner.saveProfile(actor, {
			examDate: null,
			sessionTargetMinutes: 60,
			interests: [],
			selfAssessmentAnswers: sampleAnswers()
		});
		expect(at60.sessionTargetMinutes).toBe(60);
	});

	it('fecha de examen: formato inválido, fecha inexistente o pasada → rechazo; hoy es válida', async () => {
		const { actor, learnerId } = await createLearnerUser();
		for (const bad of ['2026-02-30', '12/05/2027', 'mañana', '', '2027-13-01']) {
			await expectRuleError(
				learner.saveProfile(actor, {
					examDate: bad,
					sessionTargetMinutes: 18,
					interests: [],
					selfAssessmentAnswers: sampleAnswers()
				}),
				'invalid_exam_date'
			);
		}
		await expectRuleError(
			learner.saveProfile(actor, {
				examDate: PAST_DATE,
				sessionTargetMinutes: 18,
				interests: [],
				selfAssessmentAnswers: sampleAnswers()
			}),
			'exam_date_in_past'
		);
		expect(await readProfileRow(learnerId)).toBeNull();
		const today = await learner.saveProfile(actor, {
			examDate: TODAY,
			sessionTargetMinutes: 18,
			interests: [],
			selfAssessmentAnswers: sampleAnswers()
		});
		expect(today.examDate).toBe(TODAY);
	});

	it('intereses fuera de la lista cerrada → invalid_interests; autoevaluación incompleta o inválida → missing_assessment', async () => {
		const { actor, learnerId } = await createLearnerUser();
		await expectRuleError(
			learner.saveProfile(actor, {
				examDate: null,
				sessionTargetMinutes: 18,
				interests: ['work', 'moda'],
				selfAssessmentAnswers: sampleAnswers()
			}),
			'invalid_interests'
		);
		const incomplete = sampleAnswers();
		delete incomplete['SA-10'];
		await expectRuleError(
			learner.saveProfile(actor, {
				examDate: null,
				sessionTargetMinutes: 18,
				interests: [],
				selfAssessmentAnswers: incomplete
			}),
			'missing_assessment'
		);
		await expectRuleError(
			learner.saveProfile(actor, {
				examDate: null,
				sessionTargetMinutes: 18,
				interests: [],
				selfAssessmentAnswers: sampleAnswers({ 'SA-05': 5 })
			}),
			'missing_assessment'
		);
		await expectRuleError(
			learner.saveProfile(actor, {
				examDate: null,
				sessionTargetMinutes: 18,
				interests: [],
				selfAssessmentAnswers: {}
			}),
			'missing_assessment'
		);
		expect(await readProfileRow(learnerId)).toBeNull();
	});

	it('CU-03: cambiar metas después conserva autoevaluación y priors; Account antes del perfil no lo completa', async () => {
		const { actor, learnerId } = await createLearnerUser();
		// `/account?/goals` antes de hacer H-105: crea fila con perfil pero sin autoevaluación.
		const onlyGoals = await learner.saveProfile(actor, {
			examDate: null,
			sessionTargetMinutes: 25,
			interests: ['science']
		});
		expect(onlyGoals.exists).toBe(true);
		expect(onlyGoals.selfAssessment).toBeNull();
		expect(await learner.getPlacementProfileStatus(learnerId)).toMatchObject({
			profileComplete: false,
			selfAssessmentComplete: false
		});

		// Completa H-105.
		const full = await learner.saveProfile(actor, {
			examDate: FUTURE_EXAM,
			sessionTargetMinutes: 25,
			interests: ['science'],
			selfAssessmentAnswers: sampleAnswers()
		});
		const priorsBefore = full.selfAssessment!.priors;

		// Cambia metas en Account: fecha, minutos e intereses; sin autoevaluación.
		const changed = await learner.saveProfile(actor, {
			examDate: FUTURE_EXAM_2,
			sessionTargetMinutes: 40,
			interests: ['health', 'society']
		});
		expect(changed.examDate).toBe(FUTURE_EXAM_2);
		expect(changed.sessionTargetMinutes).toBe(40);
		expect(changed.interests).toEqual(['health', 'society']);
		expect(changed.selfAssessment).toEqual(full.selfAssessment);
		expect(changed.selfAssessment!.priors).toEqual(priorsBefore);
		expect(changed.planHorizonEnd).toBe(FUTURE_EXAM_2);
		expect(await learner.getPlacementProfileStatus(learnerId)).toMatchObject({
			profileComplete: true
		});
		// Cambiar a "sin fecha" vuelve al horizonte de 12 meses y conserva el prior.
		const noDate = await learner.saveProfile(actor, {
			examDate: null,
			sessionTargetMinutes: 18,
			interests: ['work']
		});
		expect(noDate.examDate).toBeNull();
		expect(noDate.planHorizonEnd).toBe(addMonthsToDate(TODAY, 12));
		expect(noDate.selfAssessment!.priors).toEqual(priorsBefore);
	});

	it('un rechazo de validación no pisa el perfil ya guardado', async () => {
		const { actor, learnerId } = await createLearnerUser();
		await learner.saveProfile(actor, {
			examDate: FUTURE_EXAM,
			sessionTargetMinutes: 30,
			interests: ['work'],
			selfAssessmentAnswers: sampleAnswers()
		});
		await expectRuleError(
			learner.saveProfile(actor, {
				examDate: null,
				sessionTargetMinutes: 3,
				interests: ['otro'],
				selfAssessmentAnswers: sampleAnswers()
			}),
			'minutes_out_of_range'
		);
		const row = await learner.getProfile(actor);
		expect(row.examDate).toBe(FUTURE_EXAM);
		expect(row.sessionTargetMinutes).toBe(30);
		expect(row.interests).toEqual(['work']);
		expect(await readProfileRow(learnerId)).not.toBeNull();
	});

	it('solo el aprendiz dueño: admin y tutor reciben 403 y no leen ni escriben datos de aprendizaje', async () => {
		const { actor } = await createLearnerUser();
		await learner.saveProfile(actor, {
			examDate: null,
			sessionTargetMinutes: 18,
			interests: ['work'],
			selfAssessmentAnswers: sampleAnswers()
		});
		for (const other of [
			makeActor('admin', ['platform', 'curator']),
			makeActor('tutor')
		]) {
			await expect(learner.getProfile(other)).rejects.toBeInstanceOf(AuthorizationError);
			await expect(learner.getProfile(other)).rejects.toMatchObject({
				decision: { allowed: false, status: 403, code: 'forbidden_role' }
			});
			await expect(
				learner.saveProfile(other, {
					examDate: null,
					sessionTargetMinutes: 18,
					interests: [],
					selfAssessmentAnswers: sampleAnswers()
				})
			).rejects.toMatchObject({ decision: { status: 403, code: 'forbidden_role' } });
		}
		// Otro aprendiz no ve el perfil del primero: lee/crea el suyo.
		const otherLearner = await createLearnerUser();
		expect((await learner.getProfile(otherLearner.actor)).exists).toBe(false);
		// La API interna (sin actor) sí lee el perfil para H-108/placement.
		const internal = await learner.getProfileForLearner(actor.userId);
		expect(internal.exists).toBe(true);
		expect(internal.selfAssessment?.priors.reading.score).toBe(182);
	});

	it('los CHECKs de la base rechazan minutos, horizonte, locale y días inválidos', async () => {
		const { actor, learnerId } = await createLearnerUser();
		await learner.saveProfile(actor, {
			examDate: null,
			sessionTargetMinutes: 18,
			interests: [],
			selfAssessmentAnswers: sampleAnswers()
		});
		await expect(
			db.execute(sql`UPDATE learner.profiles SET session_target_minutes = 3 WHERE learner_id = ${learnerId}`)
		).rejects.toThrow();
		await expect(
			db.execute(sql`UPDATE learner.profiles SET horizon_months = 0 WHERE learner_id = ${learnerId}`)
		).rejects.toThrow();
		await expect(
			db.execute(sql`UPDATE learner.profiles SET speech_locale = 'fr-FR' WHERE learner_id = ${learnerId}`)
		).rejects.toThrow();
		await expect(
			db.execute(sql`UPDATE learner.profiles SET session_days = '{8}'::smallint[] WHERE learner_id = ${learnerId}`)
		).rejects.toThrow();
	});

	it('instrumento C-01 desde content/placement/self-assessment.yaml: 10 descriptores, escala de 4 y textos', () => {
		const instrument = learner.getSelfAssessmentInstrument();
		expect(instrument.version).toBe('1.0.0');
		expect(instrument.instructions).toContain('no right or wrong answers');
		expect(instrument.scale).toEqual([
			{ value: 1, label: 'Not yet' },
			{ value: 2, label: 'With difficulty' },
			{ value: 3, label: 'Quite well' },
			{ value: 4, label: 'Easily' }
		]);
		expect(instrument.descriptors).toHaveLength(10);
		expect(instrument.descriptors.map((descriptor) => descriptor.id)).toEqual([
			'SA-01',
			'SA-02',
			'SA-03',
			'SA-04',
			'SA-05',
			'SA-06',
			'SA-07',
			'SA-08',
			'SA-09',
			'SA-10'
		]);
		for (const skill of ['reading', 'listening', 'writing', 'speaking', 'use_of_english']) {
			const levels = instrument.descriptors
				.filter((descriptor) => descriptor.skill === skill)
				.map((descriptor) => descriptor.level)
				.sort();
			expect(levels).toEqual(['B2', 'C1']);
		}
		expect(instrument.descriptors.every((descriptor) => descriptor.text.length > 20)).toBe(true);
		expect(instrument.descriptors.every((descriptor) => !/pass|fail|band|level/i.test(descriptor.text))).toBe(
			true
		);
	});

	it('opciones de intereses para la UI: 10 valores con etiqueta en inglés', () => {
		const options = learner.getInterestOptions();
		expect(options).toEqual(LEARNER_INTERESTS);
		expect(options).toHaveLength(10);
		expect(options.every((option) => option.value.length > 0 && option.label.length > 0)).toBe(true);
	});
});

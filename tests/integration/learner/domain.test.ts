/**
 * H-102/H-105 · Reglas puras: progresión de estados (srs.md §3.2 y §7),
 * fechas locales/horizonte, autoevaluación/prior y perfil/intereses.
 */
import { describe, expect, it } from 'vitest';
import {
	advanceOnAgain,
	advanceOnHard,
	advanceOnSuccess,
	applyTransferDetection,
	advancingFamily,
	familyTrack,
	MASTERY_ORDER,
	MASTERY_STATES,
	requiresProductiveCard,
	requiresReceptiveCard,
	stateAfterRepeatedFailure,
	type ConsecutiveAgain,
	type MasteryState,
	type ProgressionResult,
	type ProgressionState
} from '../../../src/lib/server/modules/learner/domain/learner';
import {
	addMonthsToDate,
	isValidIsoDate,
	isValidTimezone,
	localDateInTimezone,
	planHorizonEnd
} from '../../../src/lib/server/modules/learner/domain/dates';
import {
	computeSelfAssessmentPriors,
	PRIOR_SCORES,
	PRIOR_SIGMA,
	priorForSkill,
	SELF_ASSESSMENT_SKILLS
} from '../../../src/lib/server/modules/learner/domain/self-assessment';
import {
	DEFAULT_HORIZON_MONTHS,
	INTEREST_VALUES,
	isValidSessionTargetMinutes,
	LEARNER_INTERESTS,
	normalizeInterests
} from '../../../src/lib/server/modules/learner/domain/profile';
import { readProfileForm } from '../../../src/lib/server/modules/learner/application/form';

const ZERO: ConsecutiveAgain = { receptive: 0, productive: 0 };

function state(
	masteryState: MasteryState,
	extra: Partial<ProgressionState> = {}
): ProgressionState {
	return {
		masteryState,
		advanceDays: extra.advanceDays ?? [],
		consecutiveAgain: extra.consecutiveAgain ?? { ...ZERO }
	};
}

describe('H-102 · máquina de estados (srs.md §3.2)', () => {
	it('orden total de estados y pistas por familia', () => {
		expect(MASTERY_STATES).toEqual([
			'captured',
			'noticed',
			'recognized',
			'produced_cued',
			'produced_free',
			'transferred'
		]);
		expect(MASTERY_ORDER.captured).toBeLessThan(MASTERY_ORDER.noticed);
		expect(MASTERY_ORDER.transferred).toBe(5);
		expect(familyTrack('recognition')).toBe('receptive');
		expect(familyTrack('cued_recall')).toBe('productive');
		expect(familyTrack('production')).toBe('productive');
		expect(familyTrack('free_production')).toBe('productive');
		expect(advancingFamily('noticed')).toBe('recognition');
		expect(advancingFamily('recognized')).toBe('cued_recall');
		expect(advancingFamily('produced_cued')).toBe('production');
		expect(advancingFamily('captured')).toBeNull();
		expect(advancingFamily('produced_free')).toBeNull();
	});

	it('dos éxitos en días distintos (RN-61): lunes 8:00 y 21:00 siguen en noticed; el martes pasa a recognized', () => {
		const monday = state('noticed');
		const first = advanceOnSuccess(monday, 'recognition', '2026-01-05');
		expect(first.masteryState).toBe('noticed');
		expect(first.advanceDays).toEqual(['2026-01-05']);
		expect(first.stateChanged).toBe(false);
		const secondSameDay = advanceOnSuccess(first, 'recognition', '2026-01-05');
		expect(secondSameDay.masteryState).toBe('noticed');
		expect(secondSameDay.advanceDays).toEqual(['2026-01-05']);
		const tuesday = advanceOnSuccess(secondSameDay, 'recognition', '2026-01-06');
		expect(tuesday.masteryState).toBe('recognized');
		expect(tuesday.advanceDays).toEqual([]);
		expect(tuesday.stateChanged).toBe(true);
		// El éxito de reconocimiento también resetea la racha receptiva.
		expect(tuesday.consecutiveAgain).toEqual({ receptive: 0, productive: 0 });
	});

	it('el reconocimiento no pasa de recognized (RN-04) y no toca el avance de cued_recall', () => {
		const recognized = state('recognized', {
			advanceDays: ['2026-01-05'],
			consecutiveAgain: { receptive: 1, productive: 0 }
		});
		for (const day of ['2026-01-06', '2026-01-07', '2026-01-08']) {
			const result = advanceOnSuccess(recognized, 'recognition', day);
			expect(result.masteryState).toBe('recognized');
			expect(result.advanceDays).toEqual(['2026-01-05']);
			expect(result.stateChanged).toBe(false);
		}
	});

	it('recognized → produced_cued con dos días de cued_recall; produced_cued → produced_free con dos de production', () => {
		let current = state('recognized');
		current = advanceOnSuccess(current, 'cued_recall', '2026-01-05');
		expect(current.masteryState).toBe('recognized');
		expect(current.advanceDays).toEqual(['2026-01-05']);
		current = advanceOnSuccess(current, 'cued_recall', '2026-01-06');
		expect(current.masteryState).toBe('produced_cued');
		expect(current.advanceDays).toEqual([]);
		current = advanceOnSuccess(current, 'production', '2026-01-07');
		expect(current.masteryState).toBe('produced_cued');
		current = advanceOnSuccess(current, 'production', '2026-01-08');
		expect(current.masteryState).toBe('produced_free');
	});

	it('hard no suma ni reinicia el avance, pero pone a 0 la racha de su pista', () => {
		const recognized = state('recognized', {
			advanceDays: ['2026-01-05'],
			consecutiveAgain: { receptive: 1, productive: 1 }
		});
		const result = advanceOnHard(recognized, 'cued_recall');
		expect(result.masteryState).toBe('recognized');
		expect(result.advanceDays).toEqual(['2026-01-05']);
		expect(result.consecutiveAgain).toEqual({ receptive: 1, productive: 0 });
		expect(result.stateChanged).toBe(false);
	});

	it('fallo repetido baja un nivel (RN-62): produced_free + again productivo x2 → produced_cued y avance vacío', () => {
		let current: ProgressionResult = {
			...state('produced_free', {
				advanceDays: [],
				consecutiveAgain: { receptive: 0, productive: 0 }
			}),
			stateChanged: false
		};
		current = advanceOnAgain(current, 'production');
		expect(current.masteryState).toBe('produced_free');
		expect(current.consecutiveAgain.productive).toBe(1);
		current = advanceOnAgain(current, 'production');
		expect(current.masteryState).toBe('produced_cued');
		expect(current.advanceDays).toEqual([]);
		expect(current.consecutiveAgain.productive).toBe(0);
		expect(current.stateChanged).toBe(true);
	});

	it('un solo fallo no baja: produced_cued + again y luego good sigue en produced_cued', () => {
		let current = state('produced_cued');
		current = advanceOnAgain(current, 'production');
		expect(current.masteryState).toBe('produced_cued');
		expect(current.consecutiveAgain.productive).toBe(1);
		current = advanceOnSuccess(current, 'production', '2026-01-05');
		expect(current.masteryState).toBe('produced_cued');
		expect(current.consecutiveAgain.productive).toBe(0);
	});

	it('un fallo en la familia que avanza vacía advance_days aunque no baje el estado', () => {
		const noticed = state('noticed', { advanceDays: ['2026-01-05'] });
		const failed = advanceOnAgain(noticed, 'recognition');
		expect(failed.masteryState).toBe('noticed');
		expect(failed.advanceDays).toEqual([]);
		expect(failed.consecutiveAgain.receptive).toBe(1);
		// Un fallo receptivo en recognized no toca el avance de cued_recall (otra familia)...
		const recognized = state('recognized', {
			advanceDays: ['2026-01-05'],
			consecutiveAgain: { receptive: 0, productive: 0 }
		});
		const receptiveFail = advanceOnAgain(recognized, 'recognition');
		expect(receptiveFail.advanceDays).toEqual(['2026-01-05']);
		expect(receptiveFail.masteryState).toBe('recognized');
		// ...pero el segundo fallo receptivo lo baja a noticed y vacía el avance.
		const second = advanceOnAgain(receptiveFail, 'recognition');
		expect(second.masteryState).toBe('noticed');
		expect(second.advanceDays).toEqual([]);
	});

	it('transferred no es terminal (RN-63): dos fallos productivos lo devuelven a produced_free', () => {
		let current = state('transferred');
		current = advanceOnAgain(current, 'production');
		expect(current.masteryState).toBe('transferred');
		current = advanceOnAgain(current, 'production');
		expect(current.masteryState).toBe('produced_free');
	});

	it('nunca baja por debajo de noticed', () => {
		expect(stateAfterRepeatedFailure('noticed')).toBe('noticed');
		expect(stateAfterRepeatedFailure('captured')).toBe('captured');
		let current = state('noticed');
		current = advanceOnAgain(current, 'recognition');
		current = advanceOnAgain(current, 'recognition');
		expect(current.masteryState).toBe('noticed');
	});

	it('detección de transferencia: produced_free → transferred; no aplica desde otro estado', () => {
		expect(applyTransferDetection(state('produced_free')).masteryState).toBe('transferred');
		expect(applyTransferDetection(state('produced_free')).stateChanged).toBe(true);
		expect(applyTransferDetection(state('produced_cued')).masteryState).toBe('produced_cued');
		expect(applyTransferDetection(state('transferred')).stateChanged).toBe(false);
	});

	it('qué tarjetas exige cada estado (CHECKs de la tabla)', () => {
		expect(requiresReceptiveCard('captured')).toBe(false);
		expect(requiresReceptiveCard('noticed')).toBe(true);
		expect(requiresProductiveCard('captured')).toBe(false);
		expect(requiresProductiveCard('noticed')).toBe(false);
		expect(requiresProductiveCard('recognized')).toBe(true);
		expect(requiresProductiveCard('transferred')).toBe(true);
	});
});

describe('H-105 · fechas locales y horizonte (RN-48, RN-61)', () => {
	it('localDateInTimezone usa la zona del aprendiz', () => {
		expect(localDateInTimezone(new Date('2026-01-06T02:00:00.000Z'), 'America/Bogota')).toBe(
			'2026-01-05'
		);
		expect(localDateInTimezone(new Date('2026-01-06T13:00:00.000Z'), 'America/Bogota')).toBe(
			'2026-01-06'
		);
		expect(localDateInTimezone(new Date('2026-01-06T02:00:00.000Z'), 'UTC')).toBe('2026-01-06');
		// Zona inválida: no revienta (cae a UTC).
		expect(localDateInTimezone(new Date('2026-01-06T02:00:00.000Z'), 'No/Existe')).toBe(
			'2026-01-06'
		);
		expect(isValidTimezone('America/Bogota')).toBe(true);
		expect(isValidTimezone('No/Existe')).toBe(false);
	});

	it('valida fechas ISO reales (rechaza 2026-02-30 y formatos raros)', () => {
		expect(isValidIsoDate('2026-12-31')).toBe(true);
		expect(isValidIsoDate('2028-02-29')).toBe(true);
		expect(isValidIsoDate('2026-02-29')).toBe(false);
		expect(isValidIsoDate('2026-02-30')).toBe(false);
		expect(isValidIsoDate('2026-13-01')).toBe(false);
		expect(isValidIsoDate('31-12-2026')).toBe(false);
		expect(isValidIsoDate('')).toBe(false);
	});

	it('suma meses respetando el fin de mes', () => {
		expect(addMonthsToDate('2026-01-31', 1)).toBe('2026-02-28');
		expect(addMonthsToDate('2026-01-15', 12)).toBe('2027-01-15');
		expect(addMonthsToDate('2026-12-31', 2)).toBe('2027-02-28');
		expect(addMonthsToDate('2026-01-05', 0)).toBe('2026-01-05');
	});

	it('sin fecha de examen → horizonte = hoy + horizon_months (12 por defecto); con fecha → manda la fecha', () => {
		expect(DEFAULT_HORIZON_MONTHS).toBe(12);
		expect(
			planHorizonEnd({ examDate: null, horizonMonths: DEFAULT_HORIZON_MONTHS, today: '2026-01-05' })
		).toBe('2027-01-05');
		expect(planHorizonEnd({ examDate: null, horizonMonths: 6, today: '2026-01-05' })).toBe(
			'2026-07-05'
		);
		expect(
			planHorizonEnd({ examDate: '2026-09-12', horizonMonths: 12, today: '2026-01-05' })
		).toBe('2026-09-12');
	});
});

describe('H-105 · autoevaluación y prior (puntuacion.md §2.4, self-assessment.yaml)', () => {
	const descriptors = [
		{ id: 'SA-01', skill: 'reading', level: 'B2' },
		{ id: 'SA-02', skill: 'reading', level: 'C1' },
		{ id: 'SA-03', skill: 'listening', level: 'B2' },
		{ id: 'SA-04', skill: 'listening', level: 'C1' },
		{ id: 'SA-05', skill: 'writing', level: 'B2' },
		{ id: 'SA-06', skill: 'writing', level: 'C1' },
		{ id: 'SA-07', skill: 'speaking', level: 'B2' },
		{ id: 'SA-08', skill: 'speaking', level: 'C1' },
		{ id: 'SA-09', skill: 'use_of_english', level: 'B2' },
		{ id: 'SA-10', skill: 'use_of_english', level: 'C1' }
	];
	const all = (value: number) =>
		Object.fromEntries(descriptors.map((descriptor) => [descriptor.id, value]));

	it('regla por destreza: B2>=3 y C1>=3 → C1; B2>=3 y C1<3 → B2 alto; resto → B2', () => {
		expect(priorForSkill(3, 3)).toBe('c1');
		expect(priorForSkill(4, 4)).toBe('c1');
		expect(priorForSkill(3, 2)).toBe('b2_high');
		expect(priorForSkill(4, 1)).toBe('b2_high');
		expect(priorForSkill(2, 4)).toBe('b2');
		expect(priorForSkill(1, 1)).toBe('b2');
	});

	it('prior con peso bajo: 182/172/162, σ 15, weight low', () => {
		expect(PRIOR_SCORES).toEqual({ b2: 162, b2_high: 172, c1: 182 });
		expect(PRIOR_SIGMA).toBe(15);
		const result = computeSelfAssessmentPriors(
			{
				'SA-01': 4,
				'SA-02': 3,
				'SA-03': 3,
				'SA-04': 2,
				'SA-05': 2,
				'SA-06': 2,
				'SA-07': 4,
				'SA-08': 4,
				'SA-09': 3,
				'SA-10': 1
			},
			descriptors
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.priors.reading).toEqual({
			prior: 'c1',
			score: 182,
			sigma: 15,
			weight: 'low'
		});
		expect(result.priors.listening).toEqual({
			prior: 'b2_high',
			score: 172,
			sigma: 15,
			weight: 'low'
		});
		expect(result.priors.writing).toEqual({
			prior: 'b2',
			score: 162,
			sigma: 15,
			weight: 'low'
		});
		expect(result.priors.speaking.prior).toBe('c1');
		expect(result.priors.use_of_english.prior).toBe('b2_high');
		expect(Object.keys(result.priors).sort()).toEqual([...SELF_ASSESSMENT_SKILLS].sort());
	});

	it('todas "Not yet" → prior B2 (162) en las 5 destrezas; todas "Easily" → C1 (182)', () => {
		const low = computeSelfAssessmentPriors(all(1), descriptors);
		const high = computeSelfAssessmentPriors(all(4), descriptors);
		expect(low.ok && high.ok).toBe(true);
		if (!low.ok || !high.ok) return;
		for (const skill of SELF_ASSESSMENT_SKILLS) {
			expect(low.priors[skill].score).toBe(162);
			expect(high.priors[skill].score).toBe(182);
		}
	});

	it('exige los 10 descriptores con valores 1..4; acepta strings numéricos del formulario', () => {
		const missing = computeSelfAssessmentPriors(
			{ ...all(3), 'SA-10': undefined },
			descriptors
		);
		expect(missing).toEqual({ ok: false, reason: 'missing_answers' });
		expect(computeSelfAssessmentPriors({ ...all(3), 'SA-10': 5 }, descriptors)).toEqual({
			ok: false,
			reason: 'missing_answers'
		});
		expect(computeSelfAssessmentPriors({ ...all(3), 'SA-10': 0 }, descriptors)).toEqual({
			ok: false,
			reason: 'missing_answers'
		});
		expect(computeSelfAssessmentPriors(all(2.5), descriptors)).toEqual({
			ok: false,
			reason: 'missing_answers'
		});
		const asStrings = Object.fromEntries(
			Object.entries(all(3)).map(([key, value]) => [key, String(value)])
		);
		const fromForm = computeSelfAssessmentPriors(asStrings, descriptors);
		expect(fromForm.ok).toBe(true);
		if (fromForm.ok) {
			expect(fromForm.answers['SA-01']).toBe(3);
			expect(fromForm.priors.reading.score).toBe(182);
		}
	});

	it('instrumento inválido (falta un nivel o una destreza) → invalid_instrument', () => {
		const broken = descriptors.filter((descriptor) => descriptor.id !== 'SA-10');
		expect(computeSelfAssessmentPriors(all(3), broken)).toEqual({
			ok: false,
			reason: 'invalid_instrument'
		});
	});
});

describe('H-105 · perfil, intereses y formulario', () => {
	it('minutos diarios: enteros de 5 a 60', () => {
		expect(isValidSessionTargetMinutes(5)).toBe(true);
		expect(isValidSessionTargetMinutes(60)).toBe(true);
		expect(isValidSessionTargetMinutes(18)).toBe(true);
		expect(isValidSessionTargetMinutes(3)).toBe(false);
		expect(isValidSessionTargetMinutes(90)).toBe(false);
		expect(isValidSessionTargetMinutes(5.5)).toBe(false);
		expect(isValidSessionTargetMinutes(Number.NaN)).toBe(false);
		expect(isValidSessionTargetMinutes('18')).toBe(false);
	});

	it('intereses: lista cerrada de 10; deduplica y rechaza desconocidos', () => {
		expect(LEARNER_INTERESTS).toHaveLength(10);
		expect(INTEREST_VALUES).toEqual([
			'work',
			'travel',
			'science',
			'environment',
			'health',
			'education',
			'culture',
			'literature',
			'society',
			'sport'
		]);
		expect(normalizeInterests(['work', 'travel', 'work'])).toEqual(['work', 'travel']);
		expect(normalizeInterests([])).toEqual([]);
		expect(normalizeInterests(['work', 'moda'])).toBeNull();
		expect(normalizeInterests(['WORK'])).toBeNull();
	});

	it('readProfileForm entiende examMode, campos y respuestas SA-XX', () => {
		const form = new FormData();
		form.set('examMode', 'none');
		form.set('examDate', '2026-06-01');
		form.set('minutes', '25');
		form.append('interests', 'work');
		form.append('interests', 'science');
		form.set('SA-01', '4');
		form.set('SA-02', '3');
		form.set('otro', 'x');
		const parsed = readProfileForm(form, { withSelfAssessment: true });
		expect(parsed.examDate).toBeNull();
		expect(parsed.sessionTargetMinutes).toBe(25);
		expect(parsed.interests).toEqual(['work', 'science']);
		expect(parsed.selfAssessmentAnswers).toEqual({ 'SA-01': '4', 'SA-02': '3' });
		expect(parsed.values).toEqual({
			examMode: 'none',
			examDate: '2026-06-01',
			minutes: '25',
			interests: ['work', 'science'],
			answers: { 'SA-01': '4', 'SA-02': '3' }
		});
	});

	it('readProfileForm con fecha y sin autoevaluación (Account)', () => {
		const form = new FormData();
		form.set('examMode', 'date');
		form.set('examDate', ' 2026-09-12 ');
		form.set('minutes', '90');
		const parsed = readProfileForm(form, { withSelfAssessment: false });
		expect(parsed.examDate).toBe('2026-09-12');
		expect(parsed.sessionTargetMinutes).toBe(90);
		expect(parsed.selfAssessmentAnswers).toBeUndefined();
		expect(parsed.values.answers).toBeUndefined();
		// Minutes vacío o no numérico → NaN (el servicio lo rechaza).
		const empty = new FormData();
		empty.set('examMode', 'none');
		empty.set('minutes', '');
		expect(Number.isNaN(readProfileForm(empty, { withSelfAssessment: false }).sessionTargetMinutes)).toBe(true);
	});
});

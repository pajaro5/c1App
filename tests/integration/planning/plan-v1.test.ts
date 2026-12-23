/**
 * `plan-v1` puro (H-108; plan.md §4–§8 y §10). Ejemplos obligatorios de §8:
 * Ej.1 reparto reproducible de Pablo; Ej.2 ajuste de peso Listening 30 % con
 * reescalado; Ej.3 guarda del 10 % (Speaking 5 % → rechazo y propuesta 10 %);
 * Ej.4 3 sesiones → A = 59, G7 en ventana de 2 semanas y mensaje de alternancia.
 */
import { describe, expect, it } from 'vitest';
import {
	ALGORITHM_VERSION,
	DEFAULT_GOAL,
	PlanValidationError,
	applyWeightAdjustments,
	automaticWeights,
	buildPlan,
	buildPlanWindow,
	computeSlotCounts,
	isoDateAddDays,
	isoWeekday,
	selectWritingGenre,
	skillGaps,
	validateWeightAdjustment,
	weekStartOf,
	type BuildPlanInput,
	type PlanAdjustmentInput,
	type PlanSlot,
	type ScoreBandInput,
	type Skill,
	type SkillEstimate
} from '../../../src/lib/server/modules/planning/domain/plan';
import { SKILLS } from '../../../src/lib/server/modules/planning/domain/plan-types';

const WEEK_START = '2026-12-21'; // lunes
const ESTIMATES: Record<Skill, SkillEstimate> = {
	reading: { mean: 185, lo: 178, hi: 192, provisional: true, source: 'placement' },
	use_of_english: { mean: 182, lo: 176, hi: 188, provisional: true, source: 'placement' },
	writing: { mean: 180, lo: 165, hi: 195, provisional: true, source: 'self_assessment' },
	listening: { mean: 188, lo: 173, hi: 203, provisional: true, source: 'self_assessment' },
	speaking: { mean: 186, lo: 171, hi: 201, provisional: true, source: 'self_assessment' }
};

const SCORE_BANDS: ScoreBandInput[] = [
	{ skill: 'reading', min: 180, max: 186, focus: 'Opinion, attitude and implication', parts: [5, 6] },
	{ skill: 'use_of_english', min: 180, max: 186, focus: 'Word formation with prefixes and suffixes', parts: [3] },
	{ skill: 'writing', min: 180, max: 186, focus: 'Organisation and register', parts: [1, 2] },
	{ skill: 'listening', min: 187, max: 192, focus: 'Agreement between speakers and implied meaning', parts: [3, 4] },
	{ skill: 'speaking', min: 180, max: 186, focus: 'Lexical range and speculation', parts: [2, 4] }
];

function baseInput(overrides: Partial<BuildPlanInput> = {}): BuildPlanInput {
	return {
		learnerId: 'learner-1',
		weekStart: WEEK_START,
		estimates: ESTIMATES,
		profile: { sessionTargetMinutes: 18, sessionsPerWeek: 6, sessionDays: [1, 2, 3, 4, 5, 6] },
		phaveBand: 1,
		scoreBands: SCORE_BANDS,
		...overrides
	};
}

function blockSlots(slots: readonly PlanSlot[]): PlanSlot[] {
	return slots.filter((slot) => slot.kind !== 'weekly_writing');
}

function countBySkill(slots: readonly PlanSlot[]): Record<string, number> {
	const counts: Record<string, number> = {};
	for (const slot of blockSlots(slots)) counts[slot.skill] = (counts[slot.skill] ?? 0) + 1;
	return counts;
}

describe('plan-v1 · brechas y pesos (plan.md §4.2)', () => {
	it('Ejemplo 1: brechas 9,75 / 12,5 / 16,75 / 8,75 / 10,75 y pesos 18,3 / 20,7 / 24,3 / 17,5 / 19,2', () => {
		const { gaps, sum } = skillGaps(ESTIMATES);
		expect(gaps.reading).toBeCloseTo(9.75, 10);
		expect(gaps.use_of_english).toBeCloseTo(12.5, 10);
		expect(gaps.writing).toBeCloseTo(16.75, 10);
		expect(gaps.listening).toBeCloseTo(8.75, 10);
		expect(gaps.speaking).toBeCloseTo(10.75, 10);
		expect(sum).toBeCloseTo(58.5, 10);

		const weights = automaticWeights(ESTIMATES);
		expect(weights.reading).toBeCloseTo(18.3333, 3);
		expect(weights.use_of_english).toBeCloseTo(20.6838, 3);
		expect(weights.writing).toBeCloseTo(24.3162, 3);
		expect(weights.listening).toBeCloseTo(17.4786, 3);
		expect(weights.speaking).toBeCloseTo(19.188, 3);
		expect(SKILLS.reduce((acc, skill) => acc + weights[skill], 0)).toBeCloseTo(100, 9);
	});

	it('si Σ brecha = 0 → 20 % para todas; el piso del 10 % y el techo del 60 % están en la fórmula', () => {
		const perfect = Object.fromEntries(
			SKILLS.map((skill) => [skill, { mean: 200, lo: 200, hi: 200 }])
		) as Record<Skill, SkillEstimate>;
		expect(skillGaps(perfect).sum).toBe(0);
		expect(automaticWeights(perfect)).toEqual({
			reading: 20,
			use_of_english: 20,
			writing: 20,
			listening: 20,
			speaking: 20
		});
		// Una sola destreza con toda la brecha: 10 + 50 = 60 %; las demás, 10 %.
		const onlySpeaking = Object.fromEntries(
			SKILLS.map((skill) => [
				skill,
				skill === 'speaking'
					? { mean: 150, lo: 150, hi: 150 }
					: { mean: 193, lo: 193, hi: 193 }
			])
		) as Record<Skill, SkillEstimate>;
		const weights = automaticWeights(onlySpeaking);
		expect(weights.speaking).toBeCloseTo(60, 9);
		for (const skill of SKILLS.filter((s) => s !== 'speaking')) {
			expect(weights[skill]).toBeCloseTo(10, 9);
		}
	});
});

describe('plan-v1 · Ejemplo 1: Pablo tras el bloque 1 (plan.md §8)', () => {
	const plan = buildPlan(baseInput());

	it('asignación R 18,3 · UoE 20,7 · W 24,3 · L 17,5 · S 19,2 (±0,1) y suma 100', () => {
		expect(plan.allocation).toEqual({
			reading: 18.3,
			use_of_english: 20.7,
			writing: 24.3,
			listening: 17.5,
			speaking: 19.2
		});
		expect(Object.values(plan.allocation).reduce((a, b) => a + b, 0)).toBe(100);
		for (const skill of SKILLS) expect(plan.allocation[skill]).toBeGreaterThanOrEqual(10);
		expect(Math.max(...Object.values(plan.allocation))).toBeLessThanOrEqual(60);
	});

	it('slots: UoE 2, S 2, R 1, L 1 + tarea semanal de Writing de 35 min; sin slots de bloque de Writing', () => {
		const counts = countBySkill(plan.slots);
		expect(counts).toEqual({ use_of_english: 2, speaking: 2, reading: 1, listening: 1 });
		expect(blockSlots(plan.slots)).toHaveLength(6);
		const writing = plan.slots.filter((slot) => slot.kind === 'weekly_writing');
		expect(writing).toHaveLength(1);
		expect(writing[0]).toMatchObject({
			skill: 'writing',
			kind: 'weekly_writing',
			minutes: 35,
			day: null,
			date: null,
			slotKey: `${WEEK_START}:weekly-writing`,
			examPart: 1,
			examLabel: 'Writing · Part 1'
		});
		expect(plan.assignableMinutes).toBe(83);
		expect(plan.writingTaskMinutes).toBe(35);
		expect(plan.inputs.profile).toMatchObject({
			sessionTargetMinutes: 18,
			sessionsPerWeek: 6,
			sessionDays: [1, 2, 3, 4, 5, 6],
			blockMinutes: 8,
			assignableMinutes: 83
		});
	});

	it('orden en la semana: UoE, S, UoE, S, R, L en lunes..sábado (sin repetir destreza en días seguidos)', () => {
		const ordered = blockSlots(plan.slots);
		expect(ordered.map((slot) => slot.day)).toEqual([1, 2, 3, 4, 5, 6]);
		expect(ordered.map((slot) => slot.skill)).toEqual([
			'use_of_english',
			'speaking',
			'use_of_english',
			'speaking',
			'reading',
			'listening'
		]);
		expect(ordered.map((slot) => slot.date)).toEqual([
			'2026-12-21',
			'2026-12-22',
			'2026-12-23',
			'2026-12-24',
			'2026-12-25',
			'2026-12-26'
		]);
		expect(ordered.map((slot) => slot.weekday)).toEqual([
			'Monday',
			'Tuesday',
			'Wednesday',
			'Thursday',
			'Friday',
			'Saturday'
		]);
		for (let i = 1; i < ordered.length; i += 1) {
			expect(ordered[i]!.skill).not.toBe(ordered[i - 1]!.skill);
		}
	});

	it('foco y parte por ScoreBand; in_app en UoE, self_reported en R/L/S, weekly_writing en Writing', () => {
		const byKey = Object.fromEntries(
			plan.slots.filter((slot) => slot.day !== null).map((slot) => [slot.slotKey, slot])
		);
		expect(byKey[`${WEEK_START}:1:use_of_english`]).toMatchObject({
			kind: 'in_app',
			examPart: 3,
			examLabel: 'Use of English · Part 3',
			focus: 'Word formation with prefixes and suffixes',
			minutes: 8,
			guidedTask: null
		});
		const speakingSlots = blockSlots(plan.slots).filter((slot) => slot.skill === 'speaking');
		expect(speakingSlots.map((slot) => slot.examPart)).toEqual([2, 4]);
		for (const slot of speakingSlots) {
			expect(slot).toMatchObject({
				kind: 'self_reported',
				examLabel: `Speaking · Part ${slot.examPart}`,
				focus: 'Lexical range and speculation',
				minutes: 8
			});
			expect(slot.guidedTask).not.toBeNull();
			expect(slot.guidedTask!.instructions.length).toBeGreaterThan(20);
			expect(slot.guidedTask!.reflectionPrompt.endsWith('?')).toBe(true);
			expect(slot.guidedTask!.title.length).toBeGreaterThan(5);
		}
		const listening = blockSlots(plan.slots).find((slot) => slot.skill === 'listening')!;
		expect(listening).toMatchObject({
			kind: 'self_reported',
			examPart: 3,
			examLabel: 'Listening · Part 3',
			minutes: 8
		});
		expect(listening.guidedTask!.instructions).toContain('podcast or interview');
		const reading = blockSlots(plan.slots).find((slot) => slot.skill === 'reading')!;
		expect(reading).toMatchObject({ kind: 'self_reported', examPart: 5, examLabel: 'Reading · Part 5' });
		expect(reading.guidedTask!.instructions.length).toBeGreaterThan(20);
	});

	it('metadatos: provisional, plan-v1, PHaVE band 1, límite de nuevos 10 (T=18 ≥ 15), guardas G3/G7', () => {
		expect(plan.status).toBe('provisional');
		expect(plan.algorithmVersion).toBe(ALGORITHM_VERSION);
		expect(plan.algorithmVersion).toBe('plan-v1');
		expect(plan.phaveBand).toBe(1);
		expect(plan.newItemsPerDay).toBe(10);
		expect(plan.newItemsLimit).toBe(10);
		expect(plan.writingGenre).toBe('essay');
		expect(plan.weekStart).toBe(WEEK_START);
		expect(plan.version).toBe(1);
		const guards = Object.fromEntries(plan.guardsApplied.map((guard) => [guard.guard, guard]));
		expect(guards.G1!.applied).toBe(false);
		expect(guards.G3!.applied).toBe(true);
		expect(guards.G4!.applied).toBe(false);
		expect(guards.G5!.applied).toBe(false);
		expect(guards.G7!.applied).toBe(false);
		expect(plan.guardsApplied.map((guard) => guard.guard)).toEqual(['G1', 'G3', 'G4', 'G5', 'G7']);
	});

	it('explicaciones para el estudiante: provisional, por destreza, Writing, PHaVE y tareas guiadas; sin pass/fail', () => {
		expect(plan.explanations.length).toBeGreaterThanOrEqual(7);
		expect(plan.explanations[0]).toContain('provisional');
		expect(plan.explanations.some((line) => line.includes('Reading gets 18.3%'))).toBe(true);
		expect(plan.explanations.some((line) => line.includes('Use of English gets 20.7%'))).toBe(true);
		expect(plan.explanations.some((line) => line.includes('Writing gets 24.3%'))).toBe(true);
		expect(plan.explanations.some((line) => line.includes('weekly task (35 min)'))).toBe(true);
		expect(plan.explanations.some((line) => line.includes('PHaVE band 1'))).toBe(true);
		expect(plan.explanations.some((line) => line.includes('up to 10 new items a day'))).toBe(true);
		expect(plan.explanations.some((line) => line.includes('guided tasks outside the app'))).toBe(true);
		// RN-45: ni "pass" ni "fail" (tampoco como subcadena) en textos para el estudiante.
		for (const line of plan.explanations) {
			const lower = line.toLowerCase();
			expect(lower, line).not.toContain('pass');
			expect(lower, line).not.toContain('fail');
		}
		for (const slot of plan.slots) {
			const texts = [slot.focus, slot.examLabel ?? '', slot.guidedTask?.title ?? '', slot.guidedTask?.instructions ?? '', slot.guidedTask?.reflectionPrompt ?? '']
				.join(' ')
				.toLowerCase();
			expect(texts, slot.slotKey).not.toContain('pass');
			expect(texts, slot.slotKey).not.toContain('fail');
		}
	});

	it('es determinista: las mismas entradas dan exactamente el mismo plan', () => {
		expect(buildPlan(baseInput())).toEqual(plan);
		expect(buildPlanWindow(baseInput()).weeks[0]).toEqual(plan);
	});

	it('formatea los puntos de las explicaciones sin errores de coma flotante (p. ej. 12.8, no 12.800000000000011)', () => {
		const estimates: Record<Skill, SkillEstimate> = {
			...ESTIMATES,
			reading: { mean: 180.2, lo: 174, hi: 187 },
			listening: { mean: 187.7, lo: 173, hi: 203 }
		};
		const custom = buildPlan(baseInput({ estimates }));
		const text = custom.explanations.join('\n');
		expect(text).toContain('Reading gets');
		expect(text).toContain('its gap to your goal is 12.8 points');
		expect(text).toContain('its gap to your goal is 5.3 points');
		expect(text).not.toContain('12.800000000000011');
		expect(text).not.toContain('5.300000000000001');
		for (const line of custom.explanations) {
			expect(line).not.toMatch(/\d\.\d{3,}/);
		}
	});

	it('ventana de 2 semanas: semana siguiente = weekStart + 7, mismos slots y claves únicas', () => {
		const { weeks } = buildPlanWindow(baseInput());
		expect(weeks).toHaveLength(2);
		expect(weeks[1].weekStart).toBe(isoDateAddDays(WEEK_START, 7));
		expect(countBySkill(weeks[1].slots)).toEqual(countBySkill(weeks[0].slots));
		expect(weeks[1].allocation).toEqual(weeks[0].allocation);
		expect(weeks[1].writingGenre).toBe('essay');
		const keys = weeks.flatMap((week) => week.slots.map((slot) => slot.slotKey));
		expect(new Set(keys).size).toBe(keys.length);
		expect(weeks[1].slots.filter((slot) => slot.kind !== 'weekly_writing').map((slot) => slot.date)).toEqual([
			'2026-12-28',
			'2026-12-29',
			'2026-12-30',
			'2026-12-31',
			'2027-01-01',
			'2027-01-02'
		]);
		expect(weeks[1].inputs.history).toEqual([]);
	});
});

describe('plan-v1 · capa 2 y guardas (Ejemplos 2 y 3; plan.md §5, §6)', () => {
	const adjustment: PlanAdjustmentInput[] = [
		{ kind: 'weight', skill: 'listening', params: { weightPercent: 30 } }
	];

	it('Ejemplo 2: Listening fija 30 % → R 15,6 · UoE 17,5 · W 20,6 · L 30 · S 16,3 y slots L 2, UoE 2, S 1, R 1', () => {
		const plan = buildPlan(baseInput({ adjustments: adjustment }));
		expect(plan.allocation).toEqual({
			reading: 15.6,
			use_of_english: 17.5,
			writing: 20.6,
			listening: 30,
			speaking: 16.3
		});
		expect(Object.values(plan.allocation).reduce((a, b) => a + b, 0)).toBe(100);
		expect(plan.allocation.reading).toBeCloseTo(15.6, 1);
		for (const skill of SKILLS) expect(plan.allocation[skill]).toBeGreaterThanOrEqual(10);
		expect(countBySkill(plan.slots)).toEqual({
			listening: 2,
			use_of_english: 2,
			speaking: 1,
			reading: 1
		});
		const g1 = plan.guardsApplied.find((guard) => guard.guard === 'G1')!;
		expect(g1.applied).toBe(true);
		expect(g1.detail).toContain('10 %');
		expect(plan.inputs.adjustments).toEqual(adjustment);
		expect(plan.explanations.some((line) => line.includes('Your tutor set the time for Listening'))).toBe(true);
	});

	it('Ejemplo 3: Speaking = 5 % se rechaza con "Speaking can\'t go below 10 %." y se propone 10 %', () => {
		const automatic = automaticWeights(ESTIMATES);
		const validation = validateWeightAdjustment(automatic, 'speaking', 5);
		expect(validation.ok).toBe(false);
		if (validation.ok) return;
		expect(validation.message).toBe("Speaking can't go below 10 %.");
		expect(validation.suggested).toBe(10);
		expect(validation.code).toBe('below_min');
		expect(validation.skill).toBe('speaking');
		// El valor propuesto sí es válido.
		const proposed = validateWeightAdjustment(automatic, 'speaking', validation.suggested);
		expect(proposed.ok).toBe(true);
		if (proposed.ok) {
			for (const skill of SKILLS) expect(proposed.weights[skill]).toBeGreaterThanOrEqual(10 - 1e-9);
		}
		// El builder no aplica un ajuste inválido.
		expect(() =>
			buildPlan(
				baseInput({
					adjustments: [{ kind: 'weight', skill: 'speaking', params: { weightPercent: 5 } }]
				})
			)
		).toThrow(PlanValidationError);
		try {
			buildPlan(
				baseInput({
					adjustments: [{ kind: 'weight', skill: 'speaking', params: { weightPercent: 5 } }]
				})
			);
		} catch (error) {
			expect((error as PlanValidationError).message).toBe("Speaking can't go below 10 %.");
			expect((error as PlanValidationError).suggested).toBe(10);
		}
	});

	it('un ajuste que deja a otra destreza por debajo del 10 % se rechaza y propone un valor permitido', () => {
		const automatic = automaticWeights(ESTIMATES);
		const validation = validateWeightAdjustment(automatic, 'listening', 60);
		expect(validation.ok).toBe(false);
		if (validation.ok) return;
		expect(validation.code).toBe('other_below_min');
		expect(validation.message).toContain("can't go below 10 %.");
		expect(validation.suggested).toBeGreaterThanOrEqual(10);
		expect(validation.suggested).toBeLessThan(60);
		const retry = validateWeightAdjustment(automatic, 'listening', validation.suggested);
		expect(retry.ok).toBe(true);
		// Por encima del 60 % también se rechaza.
		const above = validateWeightAdjustment(automatic, 'listening', 61);
		expect(above.ok).toBe(false);
		if (!above.ok) expect(above.suggested).toBe(60);
	});

	it('varios ajustes de peso: se fijan y el resto se reparte en proporción (suma 100)', () => {
		const { weights, adjusted } = applyWeightAdjustments(automaticWeights(ESTIMATES), [
			{ kind: 'weight', skill: 'listening', params: { weightPercent: 25 } },
			{ kind: 'weight', skill: 'reading', params: { weightPercent: 25 } }
		]);
		expect(adjusted.sort()).toEqual(['listening', 'reading']);
		expect(weights.listening).toBe(25);
		expect(weights.reading).toBe(25);
		expect(SKILLS.reduce((acc, skill) => acc + weights[skill], 0)).toBeCloseTo(100, 9);
		for (const skill of SKILLS) expect(weights[skill]).toBeGreaterThanOrEqual(10 - 1e-9);
	});

	it('ajuste de foco del tutor: cambia el foco (y la parte si se indica) sin tocar pesos', () => {
		const plan = buildPlan(
			baseInput({
				adjustments: [
					{
						kind: 'focus',
						skill: 'reading',
						params: { focus: 'Gapped text with reference words', examPart: 7 }
					}
				]
			})
		);
		const reading = blockSlots(plan.slots).find((slot) => slot.skill === 'reading')!;
		expect(reading.focus).toBe('Gapped text with reference words');
		expect(reading.examPart).toBe(7);
		expect(reading.examLabel).toBe('Reading · Part 7');
		expect(plan.allocation.reading).toBe(18.3);
	});
});

describe('plan-v1 · pocas sesiones (Ejemplo 4; G7 en ventana de 2 semanas)', () => {
	const input = baseInput({
		profile: { sessionTargetMinutes: 18, sessionsPerWeek: 3, sessionDays: [1, 2, 3] }
	});
	const { weeks } = buildPlanWindow(input);

	it('A = 3 × 8 + 35 = 59 y Writing conserva su tarea semanal (sin slots de bloque)', () => {
		expect(weeks[0].assignableMinutes).toBe(59);
		expect(weeks[0].writingTaskMinutes).toBe(35);
		expect(weeks[0].inputs.profile).toMatchObject({
			sessionsPerWeek: 3,
			sessionDays: [1, 2, 3],
			blockMinutes: 8,
			assignableMinutes: 59
		});
		expect(weeks[0].slots.filter((slot) => slot.kind === 'weekly_writing')).toHaveLength(1);
		expect(blockSlots(weeks[0].slots)).toHaveLength(3);
		expect(blockSlots(weeks[1].slots)).toHaveLength(3);
	});

	it('semana 1: UoE, S y R; semana 2: L, UoE y S (cada destreza aparece al menos una vez en 2 semanas)', () => {
		expect(new Set(blockSlots(weeks[0].slots).map((slot) => slot.skill))).toEqual(
			new Set(['use_of_english', 'speaking', 'reading'])
		);
		expect(new Set(blockSlots(weeks[1].slots).map((slot) => slot.skill))).toEqual(
			new Set(['listening', 'use_of_english', 'speaking'])
		);
		expect(blockSlots(weeks[0].slots).map((slot) => slot.day)).toEqual([1, 2, 3]);
		expect(blockSlots(weeks[1].slots).map((slot) => slot.day)).toEqual([1, 2, 3]);
		const covered = new Set(
			[...blockSlots(weeks[0].slots), ...blockSlots(weeks[1].slots)].map((slot) => slot.skill)
		);
		expect([...covered].sort()).toEqual(['listening', 'reading', 'speaking', 'use_of_english']);
	});

	it('el plan explica la alternancia con el texto exacto de plan.md §8 y marca G7', () => {
		const expected = 'With 3 sessions a week, Listening comes every other week.';
		expect(weeks[0].explanations).toContain(expected);
		expect(weeks[1].explanations).toContain(expected);
		for (const week of weeks) {
			const g7 = week.guardsApplied.find((guard) => guard.guard === 'G7')!;
			expect(g7.applied).toBe(true);
			expect(g7.detail).toContain('two weeks');
		}
	});

	it('con 2 sesiones también se cumple la presencia en 2 semanas', () => {
		const result = computeSlotCounts({
			weights: automaticWeights(ESTIMATES),
			sessionsPerWeek: 2,
			assignableMinutes: 2 * 8 + 35,
			weeklyWritingMinutes: 35
		});
		const covered = new Set([...Object.entries(result.week1), ...Object.entries(result.week2)]
			.filter(([, count]) => count > 0)
			.map(([skill]) => skill));
		expect([...covered].sort()).toEqual(['listening', 'reading', 'speaking', 'use_of_english']);
		expect(Object.values(result.week1).reduce((a, b) => a + b, 0)).toBe(2);
		expect(Object.values(result.week2).reduce((a, b) => a + b, 0)).toBe(2);
	});

	it('con 5 sesiones cada destreza tiene al menos 1 slot en la misma semana (G7 no aplica)', () => {
		const plan = buildPlan(
			baseInput({ profile: { sessionTargetMinutes: 18, sessionsPerWeek: 5, sessionDays: [1, 2, 3, 4, 5] } })
		);
		expect(blockSlots(plan.slots)).toHaveLength(5);
		expect(Object.keys(countBySkill(plan.slots)).sort()).toEqual([
			'listening',
			'reading',
			'speaking',
			'use_of_english'
		]);
		const g7 = plan.guardsApplied.find((guard) => guard.guard === 'G7')!;
		expect(g7.applied).toBe(false);
	});
});

describe('plan-v1 · Writing, PHaVE y límite de nuevos (plan.md §4.5, §7)', () => {
	it('primer género: ensayo con historial vacío', () => {
		expect(selectWritingGenre([], WEEK_START)).toEqual({ genre: 'essay', rule: 'essay_rule' });
		const plan = buildPlan(baseInput());
		expect(plan.writingGenre).toBe('essay');
		expect(plan.inputs.writingGenreRule).toBe('essay_rule');
		const g5 = plan.guardsApplied.find((guard) => guard.guard === 'G5')!;
		expect(g5.applied).toBe(false);
		expect(g5.detail).toContain('essay');
		expect(plan.explanations.some((line) => line.includes('this week it is an essay'))).toBe(true);
	});

	it('si las 2 últimas semanas fueron email y reseña → ensayo aunque se prefiera otro', () => {
		const genre = selectWritingGenre(
			[
				{ weekStart: isoDateAddDays(WEEK_START, -7), genre: 'email_letter' },
				{ weekStart: isoDateAddDays(WEEK_START, -14), genre: 'review' }
			],
			WEEK_START
		);
		expect(genre).toEqual({ genre: 'essay', rule: 'essay_rule' });
	});

	it('si ya hubo ensayo en las 2 últimas semanas → rota a un género no escrito en las últimas 5', () => {
		const genre = selectWritingGenre(
			[
				{ weekStart: isoDateAddDays(WEEK_START, -7), genre: 'essay' },
				{ weekStart: isoDateAddDays(WEEK_START, -14), genre: 'email_letter' }
			],
			WEEK_START
		);
		expect(genre).toEqual({ genre: 'proposal', rule: 'rotation_rule' });
		const plan = buildPlan(
			baseInput({
				history: [
					{ weekStart: isoDateAddDays(WEEK_START, -7), genre: 'essay' },
					{ weekStart: isoDateAddDays(WEEK_START, -14), genre: 'email_letter' }
				]
			})
		);
		expect(plan.writingGenre).toBe('proposal');
		expect(plan.slots.find((slot) => slot.kind === 'weekly_writing')!.examPart).toBe(2);
		const g5 = plan.guardsApplied.find((guard) => guard.guard === 'G5')!;
		expect(g5.applied).toBe(true);
		expect(plan.explanations.some((line) => line.includes('this week it is a proposal'))).toBe(true);
	});

	it('límite de nuevos: 10 si T ≥ 15 y 6 si T < 15; nunca por encima del máximo del sistema (15)', () => {
		const t15 = buildPlan(baseInput({ profile: { sessionTargetMinutes: 15, sessionsPerWeek: 6, sessionDays: [1, 2, 3, 4, 5, 6] } }));
		expect(t15.inputs.profile.sessionTargetMinutes).toBe(15);
		expect(t15.newItemsPerDay).toBe(10);
		const t14 = buildPlan(baseInput({ profile: { sessionTargetMinutes: 14, sessionsPerWeek: 6, sessionDays: [1, 2, 3, 4, 5, 6] } }));
		expect(t14.newItemsPerDay).toBe(6);
		expect(t14.newItemsLimit).toBe(6);
		expect(t14.explanations.some((line) => line.includes('up to 6 new items a day'))).toBe(true);
		const capped = buildPlan(baseInput({ maxNewItems: 20 }));
		expect(capped.newItemsPerDay).toBe(10);
		const lowered = buildPlan(baseInput({ maxNewItems: 8 }));
		expect(lowered.newItemsPerDay).toBe(8);
		const lowT = buildPlan(
			baseInput({
				profile: { sessionTargetMinutes: 5, sessionsPerWeek: 6, sessionDays: [1, 2, 3, 4, 5, 6] }
			})
		);
		expect(lowT.newItemsPerDay).toBe(6);
		expect(lowT.assignableMinutes).toBe(6 * 2 + 35);
	});

	it('PHaVE band y new items quedan en inputs (reproducible) y en el plan', () => {
		const plan = buildPlan(baseInput({ phaveBand: 3 }));
		expect(plan.phaveBand).toBe(3);
		expect(plan.inputs.phaveBand).toBe(3);
		expect(plan.inputs.goal).toBe(DEFAULT_GOAL);
		expect(plan.inputs.goal).toBe(193);
		expect(plan.explanations.some((line) => line.includes('PHaVE band 3'))).toBe(true);
	});
});

describe('plan-v1 · utilidades de fechas y entradas inválidas', () => {
	it('weekStartOf, isoWeekday e isoDateAddDays', () => {
		expect(isoWeekday('2026-12-21')).toBe(1);
		expect(isoWeekday('2026-12-27')).toBe(7);
		expect(weekStartOf('2026-12-21')).toBe('2026-12-21');
		expect(weekStartOf('2026-12-23')).toBe('2026-12-21');
		expect(weekStartOf('2026-12-27')).toBe('2026-12-21');
		expect(weekStartOf('2027-01-01')).toBe('2026-12-28');
		expect(isoDateAddDays('2026-12-28', 7)).toBe('2027-01-04');
		expect(isoDateAddDays('2026-12-21', -7)).toBe('2026-12-14');
	});

	it('rechaza estimaciones incompletas o PHaVE fuera de 1–6', () => {
		const missing = { ...ESTIMATES, reading: undefined } as unknown as Record<Skill, SkillEstimate>;
		expect(() => buildPlan(baseInput({ estimates: missing }))).toThrow();
		expect(() => buildPlan(baseInput({ phaveBand: 0 }))).toThrow();
		expect(() => buildPlan(baseInput({ phaveBand: 7 }))).toThrow();
	});
});

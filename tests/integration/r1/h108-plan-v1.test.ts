import { describe, expect, it } from 'vitest';
import {
  MAX_SKILL_PERCENT,
  MIN_SKILL_PERCENT,
  PlanValidationError,
  SKILLS,
  applyWeightAdjustments,
  automaticWeights,
  buildPlan,
  buildPlanWindow,
  computeSlotCounts,
  selectWritingGenre,
  skillGaps,
  validateWeightAdjustment,
  type BuildPlanInput,
  type PlanSlot,
  type PlanWeek,
  type Skill,
  type SkillEstimate,
} from '../../../src/lib/server/modules/planning/domain/plan';

/**
 * H-108 · `plan-v1` (plan.md §8). Los ejemplos de §8 son tests obligatorios:
 * Ej.1 reparto y slots de Pablo tras el bloque 1; Ej.2 ajuste del tutor
 * Listening = 30 % con reescalado; Ej.3 guarda del 10 %; Ej.4 pocas sesiones
 * (G7 en ventana de 2 semanas); más género RN-18, PHaVE/new items, provisional
 * y ausencia de "pass"/"fail". Funciones puras: no usan BD ni contenido.
 */

const EX1: Record<Skill, SkillEstimate> = {
  reading: { mean: 185, lo: 178, hi: 192 },
  use_of_english: { mean: 182, lo: 176, hi: 188 },
  writing: { mean: 180, lo: 165, hi: 195 },
  listening: { mean: 188, lo: 173, hi: 203 },
  speaking: { mean: 186, lo: 171, hi: 201 },
};

const WEEK_START = '2026-12-21'; // lunes

function baseInput(overrides: Partial<BuildPlanInput> = {}): BuildPlanInput {
  return {
    learnerId: '00000000-0000-4000-8000-000000000000',
    weekStart: WEEK_START,
    estimates: EX1,
    profile: { sessionTargetMinutes: 18, sessionsPerWeek: 6, sessionDays: [1, 2, 3, 4, 5, 6] },
    phaveBand: 2,
    scoreBands: [],
    ...overrides,
  };
}

function blockSlots(plan: PlanWeek): PlanSlot[] {
  return plan.slots.filter((slot) => slot.kind !== 'weekly_writing');
}

function countsBySkill(plan: PlanWeek): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const slot of blockSlots(plan)) counts[slot.skill] = (counts[slot.skill] ?? 0) + 1;
  return counts;
}

function guard(plan: PlanWeek, id: string) {
  return plan.guardsApplied.find((entry) => entry.guard === id);
}

function planText(plan: PlanWeek): string {
  return [...plan.explanations, ...plan.guardsApplied.map((entry) => entry.detail)].join('\n');
}

/** Suma de porcentajes de asignación (100 ± 0,05). */
function expectAllocationValid(plan: PlanWeek): void {
  const sum = SKILLS.reduce((acc, skill) => acc + plan.allocation[skill], 0);
  expect(sum, 'las asignaciones suman 100 %').toBeCloseTo(100, 1);
  for (const skill of SKILLS) {
    expect(plan.allocation[skill], `${skill} no baja de 10 %`).toBeGreaterThanOrEqual(
      MIN_SKILL_PERCENT,
    );
    expect(plan.allocation[skill], `${skill} no pasa de 60 %`).toBeLessThanOrEqual(
      MAX_SKILL_PERCENT,
    );
  }
}

describe('H-108 · plan-v1 · ejemplos obligatorios de plan.md §8', () => {
  it('Ejemplo 1: brechas, pesos automáticos y reparto de slots (UoE 2, S 2, R 1, L 1 + tarea de Writing)', () => {
    const { gaps, sum } = skillGaps(EX1);
    expect(gaps).toEqual({
      reading: 9.75,
      use_of_english: 12.5,
      writing: 16.75,
      listening: 8.75,
      speaking: 10.75,
    });
    expect(sum).toBeCloseTo(58.5, 6);

    const weights = automaticWeights(EX1);
    expect(weights.reading).toBeCloseTo(18.3, 1);
    expect(weights.use_of_english).toBeCloseTo(20.7, 1);
    expect(weights.writing).toBeCloseTo(24.3, 1);
    expect(weights.listening).toBeCloseTo(17.5, 1);
    expect(weights.speaking).toBeCloseTo(19.2, 1);
    expect(SKILLS.reduce((acc, skill) => acc + weights[skill], 0)).toBeCloseTo(100, 6);

    const plan = buildPlan(baseInput());
    expect(plan.allocation).toEqual({
      reading: 18.3,
      use_of_english: 20.7,
      writing: 24.3,
      listening: 17.5,
      speaking: 19.2,
    });
    expectAllocationValid(plan);

    // A = 6 × round(0,45 × 18) + 35 = 6 × 8 + 35 = 83 min; Writing tiene la
    // tarea semanal (35 min = 42 %) y no recibe slots de bloque.
    expect(plan.assignableMinutes).toBe(83);
    expect(plan.inputs.profile.blockMinutes).toBe(8);
    expect(plan.inputs.profile.assignableMinutes).toBe(83);
    expect(plan.writingTaskMinutes).toBe(35);
    expect(plan.writingGenre).toBe('essay');
    expect(plan.inputs.writingGenreRule).toBe('essay_rule');

    expect(countsBySkill(plan)).toEqual({
      reading: 1,
      use_of_english: 2,
      listening: 1,
      speaking: 2,
    });
    const writingTask = plan.slots.filter((slot) => slot.kind === 'weekly_writing');
    expect(writingTask).toHaveLength(1);
    expect(writingTask[0]?.skill).toBe('writing');
    expect(writingTask[0]?.minutes).toBe(35);
    expect(plan.slots.filter((slot) => slot.kind === 'weekly_writing' && slot.skill !== 'writing')).toHaveLength(0);

    // Reparto por tipo de actividad en R1: UoE in_app; R/L/S self_reported;
    // Writing weekly_writing. Todos los slots de bloque tienen ExamTarget.
    for (const slot of blockSlots(plan)) {
      if (slot.skill === 'use_of_english') {
        expect(slot.kind, `${slot.slotKey}: UoE es in_app`).toBe('in_app');
      } else {
        expect(slot.kind, `${slot.slotKey}: R/L/S son tareas guiadas`).toBe('self_reported');
        expect(slot.guidedTask, `${slot.slotKey}: tarea guiada con título/instrucciones/reflexión`).not.toBeNull();
        expect(slot.guidedTask?.title.length).toBeGreaterThan(0);
        expect(slot.guidedTask?.reflectionPrompt.length).toBeGreaterThan(0);
      }
      expect(typeof slot.examPart, `${slot.slotKey}: examPart`).toBe('number');
      expect(slot.focus.length, `${slot.slotKey}: foco`).toBeGreaterThan(0);
    }

    // PlanSnapshot provisional y guardas G1/G3/G5/G7.
    expect(plan.status).toBe('provisional');
    expect(plan.algorithmVersion).toBe('plan-v1');
    expect(planText(plan)).not.toMatch(/\b(pass|fail|aprobado|reprobado)\b/i);
    expect(guard(plan, 'G1')?.applied).toBe(false);
    expect(guard(plan, 'G3')?.applied).toBe(true);
    expect(guard(plan, 'G5')?.applied).toBe(false);
    expect(guard(plan, 'G7')?.applied).toBe(false);
    expect(guard(plan, 'G7')?.detail).toContain('at least one block slot');
    expect(guard(plan, 'G4')?.detail).toContain('New items a day: 10');
    expect(planText(plan)).toContain('PHaVE band 2');

    // Determinista: mismas entradas → mismo plan.
    expect(buildPlan(baseInput())).toEqual(plan);
  });

  it('Ejemplo 2: Listening fijado al 30 % reescala el resto (R 15,6 · UoE 17,5 · W 20,6 · S 16,3) y slots L 2, UoE 2, S 1, R 1', () => {
    const adjustment = { kind: 'weight', skill: 'listening' as Skill, params: { weightPercent: 30 } };
    const automatic = automaticWeights(EX1);
    const { weights, adjusted } = applyWeightAdjustments(automatic, [adjustment]);
    expect(adjusted).toEqual(['listening']);
    expect(weights.reading).toBeCloseTo(15.6, 1);
    expect(weights.use_of_english).toBeCloseTo(17.5, 1);
    expect(weights.writing).toBeCloseTo(20.6, 1);
    expect(weights.listening).toBeCloseTo(30, 6);
    expect(weights.speaking).toBeCloseTo(16.3, 1);

    const plan = buildPlan(baseInput({ adjustments: [adjustment] }));
    expect(plan.allocation).toEqual({
      reading: 15.6,
      use_of_english: 17.5,
      writing: 20.6,
      listening: 30,
      speaking: 16.3,
    });
    expectAllocationValid(plan);
    expect(Math.min(...SKILLS.map((skill) => plan.allocation[skill]))).toBeGreaterThanOrEqual(
      MIN_SKILL_PERCENT,
    );
    expect(countsBySkill(plan)).toEqual({
      reading: 1,
      use_of_english: 2,
      listening: 2,
      speaking: 1,
    });
    expect(guard(plan, 'G1')?.applied).toBe(true);
    expect(guard(plan, 'G1')?.detail).toContain('10 % or more');
    expect(planText(plan)).toContain('Your tutor set the time for Listening');
    // El ajuste del tutor no introduce "pass"/"fail" en el plan.
    expect(planText(plan)).not.toMatch(/\b(pass|fail|aprobado|reprobado)\b/i);
  });

  it('Ejemplo 3: guarda del 10 % — Speaking = 5 % se rechaza con "Speaking can\'t go below 10 %." y propone 10 %', () => {
    const automatic = automaticWeights(EX1);
    const validation = validateWeightAdjustment(automatic, 'speaking', 5);
    expect(validation.ok).toBe(false);
    if (!validation.ok) {
      expect(validation.code).toBe('below_min');
      expect(validation.skill).toBe('speaking');
      expect(validation.message).toBe("Speaking can't go below 10 %.");
      expect(validation.suggested).toBe(10);
    }

    let thrown: unknown;
    try {
      applyWeightAdjustments(automatic, [
        { kind: 'weight', skill: 'speaking', params: { weightPercent: 5 } },
      ]);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(PlanValidationError);
    expect((thrown as PlanValidationError).message).toBe("Speaking can't go below 10 %.");
    expect((thrown as PlanValidationError).code).toBe('below_min');
    expect((thrown as PlanValidationError).suggested).toBe(10);

    expect(() =>
      buildPlan(
        baseInput({
          adjustments: [{ kind: 'weight', skill: 'speaking', params: { weightPercent: 5 } }],
        }),
      ),
    ).toThrow("Speaking can't go below 10 %.");

    // Por encima del 60 % también se rechaza y se propone 60.
    const tooHigh = validateWeightAdjustment(automatic, 'speaking', 65);
    expect(tooHigh.ok).toBe(false);
    if (!tooHigh.ok) {
      expect(tooHigh.code).toBe('above_max');
      expect(tooHigh.suggested).toBe(60);
    }
  });

  it('Ejemplo 4: 3 sesiones/semana (A=59) → G7 en ventana de 2 semanas y mensaje de alternancia', () => {
    const automatic = automaticWeights(EX1);
    const counts = computeSlotCounts({
      weights: automatic,
      sessionsPerWeek: 3,
      assignableMinutes: 59,
      weeklyWritingMinutes: 35,
    });
    expect(counts.week1).toEqual({
      reading: 1,
      use_of_english: 1,
      writing: 0,
      listening: 0,
      speaking: 1,
    });
    expect(counts.week2).toEqual({
      reading: 0,
      use_of_english: 1,
      writing: 0,
      listening: 1,
      speaking: 1,
    });
    expect(counts.alternationMessage).toBe(
      'With 3 sessions a week, Listening comes every other week.',
    );

    const window = buildPlanWindow(
      baseInput({
        profile: { sessionTargetMinutes: 18, sessionsPerWeek: 3, sessionDays: [1, 3, 5] },
      }),
    );
    const [week1, week2] = window.weeks;
    expect(week1?.assignableMinutes).toBe(59);
    expect(week2?.assignableMinutes).toBe(59);
    expect(week1?.inputs.profile.assignableMinutes).toBe(59);
    expect(week1?.slots.filter((slot) => slot.kind === 'weekly_writing')).toHaveLength(1);
    expect(week2?.slots.filter((slot) => slot.kind === 'weekly_writing')).toHaveLength(1);

    const week1Skills = blockSlots(week1 as PlanWeek).map((slot) => slot.skill);
    const week2Skills = blockSlots(week2 as PlanWeek).map((slot) => slot.skill);
    expect(new Set(week1Skills)).toEqual(new Set(['use_of_english', 'speaking', 'reading']));
    expect(new Set(week2Skills)).toEqual(new Set(['listening', 'use_of_english', 'speaking']));
    // Cada destreza con actividad de bloque aparece al menos una vez en 2 semanas.
    for (const skill of ['reading', 'use_of_english', 'listening', 'speaking'] as Skill[]) {
      expect(
        [...week1Skills, ...week2Skills].includes(skill),
        `${skill} aparece en la ventana de 2 semanas`,
      ).toBe(true);
    }
    expect(week1?.explanations.join('\n')).toContain(
      'With 3 sessions a week, Listening comes every other week.',
    );
    expect(guard(week1 as PlanWeek, 'G7')?.applied).toBe(true);
    expect(guard(week1 as PlanWeek, 'G7')?.detail).toContain('two weeks');
    expect(week1?.status).toBe('provisional');
    expect(week2?.status).toBe('provisional');
  });
});

describe('H-108 · plan-v1 · reglas complementarias (RN-18, PHaVE, nuevos, provisional)', () => {
  it('RN-18: ensayo si no hubo ensayo en las 2 semanas que rodean la semana; si lo hubo, rota entre los no escritos', () => {
    // Las dos semanas anteriores fueron email y reseña (semanas 2026-12-08 y 2026-12-15).
    const noEssay = selectWritingGenre(
      [
        { weekStart: '2026-12-08', genre: 'email_letter' },
        { weekStart: '2026-12-15', genre: 'review' },
      ],
      WEEK_START,
    );
    expect(noEssay).toEqual({ genre: 'essay', rule: 'essay_rule' });
    const planEssay = buildPlan(
      baseInput({
        history: [
          { weekStart: '2026-12-08', genre: 'email_letter' },
          { weekStart: '2026-12-15', genre: 'review' },
        ],
      }),
    );
    expect(planEssay.writingGenre).toBe('essay');
    expect(planEssay.inputs.writingGenreRule).toBe('essay_rule');
    expect(guard(planEssay, 'G5')?.applied).toBe(false);

    // Si la semana pasada hubo ensayo, toca otro género no escrito en 5 semanas.
    const afterEssay = selectWritingGenre(
      [
        { weekStart: '2026-12-08', genre: 'email_letter' },
        { weekStart: '2026-12-15', genre: 'essay' },
      ],
      WEEK_START,
    );
    expect(afterEssay).toEqual({ genre: 'proposal', rule: 'rotation_rule' });
    const planRotation = buildPlan(
      baseInput({
        history: [
          { weekStart: '2026-12-08', genre: 'email_letter' },
          { weekStart: '2026-12-15', genre: 'essay' },
        ],
      }),
    );
    expect(planRotation.writingGenre).toBe('proposal');
    expect(guard(planRotation, 'G5')?.applied).toBe(true);
    expect(planRotation.explanations.join('\n')).toContain('this week it is a proposal');
  });

  it('fija banda PHaVE y límite de ítems nuevos: 10 con T≥15 y 6 con T<15 (tope del sistema 15)', () => {
    const high = buildPlan(
      baseInput({
        phaveBand: 3,
        profile: { sessionTargetMinutes: 20, sessionsPerWeek: 6, sessionDays: [1, 2, 3, 4, 5, 6] },
      }),
    );
    expect(high.phaveBand).toBe(3);
    expect(high.newItemsPerDay).toBe(10);
    expect(high.newItemsLimit).toBe(10);
    expect(high.inputs.newItemsPerDay).toBe(10);
    expect(high.explanations.join('\n')).toContain('PHaVE band 3');
    expect(high.explanations.join('\n')).toContain('up to 10 new items a day');

    // T = 15 justo en el umbral → 10; T = 14 → 6.
    const atThreshold = buildPlan(
      baseInput({
        profile: { sessionTargetMinutes: 15, sessionsPerWeek: 6, sessionDays: [1, 2, 3, 4, 5, 6] },
      }),
    );
    expect(atThreshold.newItemsPerDay).toBe(10);
    const low = buildPlan(
      baseInput({
        phaveBand: 1,
        profile: { sessionTargetMinutes: 14, sessionsPerWeek: 6, sessionDays: [1, 2, 3, 4, 5, 6] },
      }),
    );
    expect(low.phaveBand).toBe(1);
    expect(low.newItemsPerDay).toBe(6);
    expect(low.newItemsLimit).toBe(6);
    expect(low.explanations.join('\n')).toContain('up to 6 new items a day');

    // Límite configurado menor que el sistema: se respeta (nunca supera 15).
    const capped = buildPlan(
      baseInput({
        maxNewItems: 8,
        profile: { sessionTargetMinutes: 20, sessionsPerWeek: 6, sessionDays: [1, 2, 3, 4, 5, 6] },
      }),
    );
    expect(capped.newItemsPerDay).toBe(8);
    expect(capped.newItemsLimit).toBe(8);
    const overSystem = buildPlan(
      baseInput({
        maxNewItems: 99,
        profile: { sessionTargetMinutes: 20, sessionsPerWeek: 6, sessionDays: [1, 2, 3, 4, 5, 6] },
      }),
    );
    expect(overSystem.newItemsPerDay).toBeLessThanOrEqual(15);
  });

  it('todas las destrezas reciben ≥10 % y el plan es provisional en todos los repartos probados', () => {
    const scenarios: Array<Partial<BuildPlanInput>> = [
      {},
      { adjustments: [{ kind: 'weight', skill: 'listening', params: { weightPercent: 30 } }] },
      { profile: { sessionTargetMinutes: 60, sessionsPerWeek: 2, sessionDays: [1, 4] } },
      { profile: { sessionTargetMinutes: 5, sessionsPerWeek: 7, sessionDays: [1, 2, 3, 4, 5, 6, 7] } },
      // Destreza muy por encima de la meta: no puede desaparecer (piso 10 %).
      {
        estimates: {
          ...EX1,
          reading: { mean: 208, lo: 204, hi: 210 },
          use_of_english: { mean: 208, lo: 204, hi: 210 },
        },
      },
      // Destreza muy por debajo: no puede acaparar más del 60 %.
      {
        estimates: {
          ...EX1,
          speaking: { mean: 142, lo: 142, hi: 142 },
        },
      },
    ];
    for (const overrides of scenarios) {
      const plan = buildPlan(baseInput(overrides));
      expect(plan.status, 'PlanSnapshot provisional').toBe('provisional');
      expectAllocationValid(plan);
      expect(plan.explanations.length, 'explicaciones para el estudiante').toBeGreaterThan(0);
      expect(planText(plan)).not.toMatch(/\b(pass|fail|aprobado|reprobado)\b/i);
    }
  });
});

import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { completeBlock1Vocab, openStage1FromResult } from './helpers/block1';
import {
  fetchEstimates,
  fetchPlanOutcome,
  fetchScoreObservations,
  fetchStage1Outcome,
  type PlanOutcome,
} from './helpers/content-db';
import {
  boxOf,
  expectNoHorizontalOverflow,
  expectSideBySide,
  expectStacked,
  setViewport,
} from './helpers/layout';
import { signInFreshLearner, signInWithMagicLink } from './helpers/placement';
import { STAGE1_PLANS, answerStage1 } from './helpers/stage1';
import { settleUi } from './helpers/signin';

/**
 * H-108 · PlacementResult provisional y tarea guiada en Today (CU-59).
 *
 * Flujo real completo: perfil (minutos 20, autoevaluación "Quite well") →
 * vocabulario/PHaVE (5 reales/banda + 6 pseudopalabras → f=0,30; PHaVE 9/10 y
 * 4/10 → banda 2) → etapa 1 (8/12 → difícil; R 9/9 marcas, UoE 3/8) →
 * `/app/placement/result` → `/app` con bloque 1 hecho → `/app/today` con tarea
 * guiada `self_reported` (Done + reflexión).
 *
 * Comprueba:
 * - PlanSnapshot provisional (2 semanas), ninguna destreza < 10 %, PHaVE band,
 *   límite de nuevos (10 con T=20), género ensayo; explicaciones sin pass/fail;
 * - rangos por destreza (no un número único), L/W/S más anchos y "Provisional"
 *   (las 5 en R1), coincidencia con `assessment.estimates` y observaciones;
 * - /app tras H-107 (bloque 1 Done, CTA al resultado), ausencia de pass/fail en
 *   result y Today;
 * - Today: tarea guiada con "Done" + reflexión obligatoria; guarda en
 *   `planning.slot_completions` y **no** cambia las estimaciones;
 * - responsive 320/390/768/1280/1920 (#233: result y Today con sidebar;
 *   dashboard 1056 a 1280 / 1100 a 1920 (H-318), plan 640 + tiles 320 + acciones; Today rail)
 *   y axe a 1280/1920.
 *
 * Sin ítems ni claves: todo se lee de content/ en runtime y de la BD local.
 */

const UI_SKILLS: Array<[string, string]> = [
  ['reading', 'Reading'],
  ['use_of_english', 'Use of English'],
  ['writing', 'Writing'],
  ['listening', 'Listening'],
  ['speaking', 'Speaking'],
];

const REFLECTION = 'I compared two opinions and noted the writer’s stance.';

interface SkillRow {
  name: string;
  range: { lo: number; hi: number };
  provisional: boolean;
}

function formatWords(n: number): string {
  return new Intl.NumberFormat('en-GB').format(n);
}

async function openResult(page: Page, email: string, minutes = 20): Promise<{
  vocabularyRange: { lo: number; hi: number };
}> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signInFreshLearner(page, email);
  await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/placement\/profile$/);
  const block1 = await completeBlock1Vocab(page, { minutes });
  await openStage1FromResult(page);
  await answerStage1(page, STAGE1_PLANS.hard);
  await expect(page).toHaveURL(/\/app\/placement\/result$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true }),
  ).toBeVisible();
  await settleUi(page);
  return { vocabularyRange: block1.expectedVocabulary.range };
}

async function readSkillRows(page: Page): Promise<SkillRow[]> {
  const items = page.locator('ul.skills > li.skill');
  const count = await items.count();
  const rows: SkillRow[] = [];
  for (let index = 0; index < count; index += 1) {
    const item = items.nth(index);
    const name = (await item.locator('.skill__name').innerText()).trim();
    // La UI redondea el rango hacia fuera a enteros (p. ej. 175.8–198.6 → 175–199);
    // el rango se muestra con guion en dash y sin espacios.
    const rangeText = (
      await item.locator('.skill__range [aria-hidden="true"]').innerText()
    ).trim();
    const match = /^(\d{3})–(\d{3})$/.exec(rangeText);
    if (!match) throw new Error(`Rango con formato inesperado en ${name}: "${rangeText}"`);
    rows.push({
      name,
      range: { lo: Number(match[1]), hi: Number(match[2]) },
      provisional: (await item.locator('.skill__tag').count()) > 0,
    });
  }
  return rows;
}

function expectNoVerdictText(text: string, screen: string): void {
  expect(
    /\b(pass|fail|aprobado|reprobado)\b/i.test(text),
    `${screen}: no debe contener pass/fail/aprobado/reprobado (RN-45)`,
  ).toBe(false);
}

function planTexts(plan: PlanOutcome): string {
  return [
    ...plan.snapshots.flatMap((snapshot) => snapshot.explanations),
    ...plan.snapshots.flatMap((snapshot) => snapshot.guardsApplied.map((guard) => guard.detail)),
  ].join('\n');
}

async function readAllocations(
  page: Page,
): Promise<Array<{ label: string; value: number }>> {
  const items = page.locator('ul.alloc__legend > li.alloc__item');
  const count = await items.count();
  const rows: Array<{ label: string; value: number }> = [];
  for (let index = 0; index < count; index += 1) {
    const item = items.nth(index);
    const label = (await item.locator('.alloc__skill').innerText()).trim();
    const percent = (await item.locator('.alloc__percent').innerText()).trim();
    const match = /^(\d+(?:\.\d+)?)%$/.exec(percent);
    if (!match) throw new Error(`Porcentaje inesperado en ${label}: "${percent}"`);
    rows.push({ label, value: Number(match[1]) });
  }
  return rows;
}

test.describe('H-108 · PlacementResult provisional y Today', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('resultado: rangos + Provisional, plan provisional con guardas, sin pass/fail; /app; Today con Done + reflexión; responsive y axe', { tag: '@critical' }, async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const email = await createInvitedAccount('learner', 'result-today');
    const { vocabularyRange } = await openResult(page, email);

    // -----------------------------------------------------------------
    // H-107 persistido: etapa 1 hard (8/12), R 9/9 marcas, UoE 3/8.
    // -----------------------------------------------------------------
    const stage1 = await fetchStage1Outcome(email);
    expect(stage1.sessionStatus).toBe('completed');
    expect(stage1.stage2Route).toBe('hard');
    expect(stage1.stage1?.correct).toBe(8);
    expect(stage1.stage1?.route).toBe('hard');

    // -----------------------------------------------------------------
    // H-108 · estimaciones: 5 destrezas, todas provisionales; R/UoE con
    // observación de etapa 1 (σ11) y L/W/S solo autoevaluación (σ15).
    // -----------------------------------------------------------------
    const estimates = await fetchEstimates(email);
    expect(Object.keys(estimates).sort()).toEqual(UI_SKILLS.map(([key]) => key).sort());
    for (const [key] of UI_SKILLS) {
      const estimate = estimates[key];
      expect(estimate, `${key}: estimación persistida`).toBeDefined();
      expect(estimate?.provisional, `${key}: provisional`).toBe(true);
      expect(estimate?.modelVersion).toBe('estimate-v1');
      expect(estimate?.conversionVersion).toBe('conversion-v1');
      expect(estimate?.lo, `${key}: lo ≤ mean`).toBeLessThanOrEqual(estimate?.mean ?? 0);
      expect(estimate?.hi, `${key}: mean ≤ hi`).toBeGreaterThanOrEqual(estimate?.mean ?? 0);
    }
    expect(estimates.reading?.source).toBe('placement');
    expect(estimates.use_of_english?.source).toBe('placement');
    expect(estimates.reading?.evidenceCount).toBe(1);
    expect(estimates.use_of_english?.evidenceCount).toBe(1);
    // Reading 9/9 marcas → obs 190; UoE 3/8 marcas → obs 165; prior C1 182.
    expect(estimates.reading?.mean).toBeCloseTo(187.2, 1);
    expect(estimates.use_of_english?.mean).toBeCloseTo(170.9, 1);
    expect(estimates.reading?.sd).toBeCloseTo(8.9, 1);
    for (const key of ['writing', 'listening', 'speaking']) {
      const estimate = estimates[key];
      expect(estimate?.source, `${key}: source`).toBe('self_assessment');
      expect(estimate?.evidenceCount, `${key}: sin observación`).toBe(0);
      expect(estimate?.mean, `${key}: prior C1 (Quite well)`).toBe(182);
      expect(estimate?.sd, `${key}: sd 15`).toBe(15);
    }
    const width = (key: string): number => {
      const row = estimates[key];
      if (!row) throw new Error(`Sin estimación para ${key}`);
      return row.hi - row.lo;
    };
    for (const key of ['writing', 'listening', 'speaking']) {
      expect(width(key), `${key}: rango más ancho que Reading`).toBeGreaterThan(width('reading'));
      expect(width(key), `${key}: rango más ancho que UoE`).toBeGreaterThan(
        width('use_of_english'),
      );
    }

    // Observaciones: 5 autoevaluación (σ15) + 2 etapa 1 (R/UoE, σ11).
    const observations = await fetchScoreObservations(email);
    expect(observations.filter((row) => row.source === 'self_assessment')).toHaveLength(5);
    const placementObs = observations.filter((row) => row.source === 'placement');
    expect(placementObs).toHaveLength(2);
    const readingObs = placementObs.find((row) => row.skill === 'reading');
    const uoeObs = placementObs.find((row) => row.skill === 'use_of_english');
    expect(readingObs).toMatchObject({ scaleScore: 190, sd: 11, raw: 9, rawMax: 9 });
    expect(uoeObs).toMatchObject({ scaleScore: 165, sd: 11, raw: 3, rawMax: 8 });

    // -----------------------------------------------------------------
    // Pantalla PlacementResult: rangos, Provisional, notas y plan.
    // -----------------------------------------------------------------
    expectNoVerdictText(await page.locator('main#main-content').innerText(), 'PlacementResult');
    await expect(page.getByText('Estimates, not official scores.', { exact: false }).first()).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 2, name: 'Your skills', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        'Wide ranges are normal at the start; they narrow as you practise.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        'Listening, Writing and Speaking start from your self-assessment, so their ranges are wider.',
        { exact: true },
      ),
    ).toBeVisible();

    const skillRows = await readSkillRows(page);
    expect(skillRows.map((row) => row.name)).toEqual(UI_SKILLS.map(([, label]) => label));
    for (const [index, [key, label]] of UI_SKILLS.entries()) {
      const row = skillRows[index];
      expect(row, `${label}: fila`).toBeDefined();
      const estimate = estimates[key];
      if (!estimate || !row) throw new Error(`Sin datos para ${label}`);
      // Rango entero hacia fuera: floor(lo) ≤ lo y ceil(hi) ≥ hi.
      expect(row.range.lo, `${label}: lo mostrado = floor(lo estimado)`).toBe(
        Math.floor(estimate.lo),
      );
      expect(row.range.hi, `${label}: hi mostrado = ceil(hi estimado)`).toBe(Math.ceil(estimate.hi));
      expect(row.range.lo, `${label}: rango contiene la estimación`).toBeLessThanOrEqual(
        estimate.mean,
      );
      expect(row.range.hi, `${label}: rango contiene la estimación`).toBeGreaterThanOrEqual(
        estimate.mean,
      );
      expect(row.provisional, `${label}: etiqueta Provisional`).toBe(true);
    }
    // 5 etiquetas "Provisional" (una por destreza) en R1; L/W/S más anchas.
    await expect(page.locator('ul.skills .skill__tag')).toHaveCount(5);
    for (const [index, [, label]] of UI_SKILLS.entries()) {
      const row = skillRows[index];
      if (!row) throw new Error(`Sin fila para ${label}`);
      expect(row.range.hi, `${label}: rango con extremos distintos`).toBeGreaterThan(row.range.lo);
    }
    const uiWidth = (name: string): number => {
      const row = skillRows.find((candidate) => candidate.name === name);
      if (!row) throw new Error(`Sin fila ${name}`);
      return row.range.hi - row.range.lo;
    };
    for (const broad of ['Writing', 'Listening', 'Speaking']) {
      expect(uiWidth(broad), `${broad}: rango más ancho que Reading`).toBeGreaterThan(
        uiWidth('Reading'),
      );
      expect(uiWidth(broad), `${broad}: rango más ancho que Use of English`).toBeGreaterThan(
        uiWidth('Use of English'),
      );
    }

    // Tarjetas de vocabulario y PHaVE (H-106).
    await expect(page.getByText('Vocabulary size', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        `Between ${formatWords(vocabularyRange.lo)} and ${formatWords(vocabularyRange.hi)} words`,
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByText('Phrasal verbs', { exact: true })).toBeVisible();
    await expect(page.getByText('Band 2', { exact: true })).toBeVisible();
    await expect(
      page.getByText("We'll start your phrasal verbs at band 2.", { exact: true }),
    ).toBeVisible();

    // Plan de 2 semanas: provisional, guardas, PHaVE, nuevos, género, tareas.
    const plan = await fetchPlanOutcome(email);
    expect(plan.snapshots, '2 semanas de plan provisional').toHaveLength(2);
    expect(plan.completions, 'sin tareas completadas aún').toHaveLength(0);
    const [week0, week1] = plan.snapshots;
    if (!week0 || !week1) throw new Error('Faltan snapshots de plan');
    expect(week0.algorithmVersion).toBe('plan-v1');
    expect(week1.algorithmVersion).toBe('plan-v1');
    expect(week0.status).toBe('provisional');
    expect(week1.status).toBe('provisional');
    expect(week0.writingGenre).toBe('essay');
    expect(week0.inputs.phaveBand).toBe(2);
    expect(week0.inputs.newItemsPerDay).toBe(10);
    expect(week0.inputs.profile?.sessionTargetMinutes).toBe(20);
    expect(week0.inputs.profile?.sessionsPerWeek).toBe(6);
    const start0 = Date.parse(`${week0.weekStart}T00:00:00Z`);
    const start1 = Date.parse(`${week1.weekStart}T00:00:00Z`);
    expect(start1 - start0, 'semana 2 = semana 1 + 7 días').toBe(7 * 24 * 60 * 60 * 1000);
    for (const snapshot of plan.snapshots) {
      const sum = Object.values(snapshot.allocation).reduce((acc, value) => acc + value, 0);
      expect(sum, `${snapshot.weekStart}: asignaciones suman 100`).toBeCloseTo(100, 1);
      for (const [key, label] of UI_SKILLS) {
        const value = snapshot.allocation[key];
        expect(value, `${snapshot.weekStart} · ${label}: ≥10 %`).toBeGreaterThanOrEqual(10);
        expect(value, `${snapshot.weekStart} · ${label}: ≤60 %`).toBeLessThanOrEqual(60);
      }
      expect(snapshot.guardsApplied.length, 'guardas aplicadas').toBeGreaterThan(0);
      expect(snapshot.slots.length, 'slots de la semana').toBeGreaterThan(0);
      expectNoVerdictText(snapshot.explanations.join('\n'), `plan ${snapshot.weekStart}`);
      // Tareas guiadas self_reported (R/L/S) y Writing semanal; UoE in_app.
      const selfReported = snapshot.slots.filter((slot) => slot.kind === 'self_reported');
      expect(
        selfReported.every((slot) => ['reading', 'listening', 'speaking'].includes(slot.skill ?? '')),
        'solo R/L/S son self_reported',
      ).toBe(true);
      expect(
        snapshot.slots.some((slot) => slot.skill === 'use_of_english' && slot.kind === 'in_app'),
        'UoE tiene actividad in_app',
      ).toBe(true);
      const writingSlots = snapshot.slots.filter((slot) => slot.kind === 'weekly_writing');
      expect(writingSlots, 'tarea semanal de Writing').toHaveLength(1);
      expect(writingSlots[0]?.skill).toBe('writing');
      for (const slot of snapshot.slots.filter((candidate) => candidate.kind !== 'weekly_writing')) {
        expect(typeof slot.examPart, `${slot.skill}: ExamTarget`).toBe('number');
        if (slot.kind === 'self_reported') {
          expect(slot.guidedTask?.title, `${slot.skill}: título de tarea guiada`).toBeTruthy();
          expect(
            slot.guidedTask?.reflectionPrompt,
            `${slot.skill}: pregunta de reflexión`,
          ).toBeTruthy();
        }
      }
    }
    expect(
      [...week0.guardsApplied, ...week1.guardsApplied].some((guard) => guard.guard === 'G7'),
      'G7 (presencia) evaluada',
    ).toBe(true);
    expect(planTexts(plan), 'explicaciones/guardas sin pass/fail').not.toMatch(
      /\b(pass|fail|aprobado|reprobado)\b/i,
    );

    // UI del plan: título, reparto (barra + lista + aria) y facts.
    await expect(
      page.getByRole('heading', { level: 2, name: 'Your plan for the next 2 weeks', exact: true }),
    ).toBeVisible();
    const allocations = await readAllocations(page);
    expect(allocations.map((row) => row.label)).toEqual(UI_SKILLS.map(([, label]) => label));
    let allocationSum = 0;
    for (const row of allocations) {
      const key = UI_SKILLS.find(([, label]) => label === row.label)?.[0];
      if (!key) throw new Error(`Destreza desconocida en la UI: ${row.label}`);
      const fromDb = week0.allocation[key];
      expect(row.value, `${row.label}: % en UI = % del snapshot`).toBe(fromDb);
      expect(row.value, `${row.label}: ≥10 % visible`).toBeGreaterThanOrEqual(10);
      allocationSum += row.value;
    }
    expect(allocationSum, 'los porcentajes visibles suman 100').toBeCloseTo(100, 1);
    const allocAria = await page.locator('.alloc__bar[role="img"]').getAttribute('aria-label');
    expect(allocAria, 'aria-label del reparto').toContain('Time share by skill:');
    for (const row of allocations) {
      const formatted = Number.isInteger(row.value) ? `${row.value}%` : `${row.value.toFixed(1)}%`;
      expect(allocAria, `aria-label incluye ${row.label}`).toContain(`${row.label} ${formatted}`);
    }
    const planCardText = await page.locator('.plan-card').innerText();
    expect(planCardText).toContain('First writing genre: Essay');
    expect(planCardText).toContain('Time: 20 minutes a day, 6 days a week');
    expect(planCardText).toContain('New items a day: 10');
    expect(planCardText).toContain('Phrasal verbs: band 2');
    expect(planCardText).toContain('Guided task');
    expect(planCardText).toContain('Weekly writing');
    await expect(page.locator('.weeks section.week')).toHaveCount(2);
    expect(await page.locator('.weeks .week__title').first().innerText()).toMatch(
      /^Week 1 · from /,
    );
    expect(await page.locator('.weeks .week__title').nth(1).innerText()).toMatch(
      /^Week 2 · from /,
    );
    await expect(page.locator('.weeks .week').first().locator('li.slot')).toHaveCount(
      week0.slots.length,
    );
    await expect(page.locator('.weeks .week').nth(1).locator('li.slot')).toHaveCount(
      week1.slots.length,
    );

    // CTAs del resultado.
    const startPlan = page.getByRole('link', { name: 'Start my plan', exact: true });
    await expect(startPlan).toHaveAttribute('href', '/app/today');
    await expect(
      page.getByRole('link', { name: 'Go to your account', exact: true }),
    ).toHaveAttribute('href', '/account');
    await expect(page.getByRole('link', { name: 'Back', exact: true })).toHaveAttribute(
      'href',
      '/app',
    );

    // GET /api/v1/plan/current: plan vigente (semana actual) reproducible y sin
    // ítems/claves del banco.
    const planApi = await page.request.get('/api/v1/plan/current');
    expect(planApi.status()).toBe(200);
    expect(planApi.headers()['cache-control'] ?? '').toContain('no-store');
    const planBody = (await planApi.json()) as {
      plan: {
        weekStart: string;
        status: string;
        algorithmVersion: string;
        allocation: Record<string, number>;
        phaveBand: number;
        newItemsPerDay: number;
        newItemsLimit: number;
        writingGenre: string;
        inputs: Record<string, unknown>;
      } | null;
    };
    expect(planBody.plan, 'plan vigente para el aprendiz').not.toBeNull();
    expect(planBody.plan).toMatchObject({
      weekStart: week0.weekStart,
      status: 'provisional',
      algorithmVersion: 'plan-v1',
      phaveBand: 2,
      newItemsPerDay: 10,
      newItemsLimit: 10,
      writingGenre: 'essay',
    });
    expect(planBody.plan?.allocation).toEqual(week0.allocation);
    expect(planBody.plan?.inputs).toMatchObject({
      algorithmVersion: 'plan-v1',
      phaveBand: 2,
      newItemsPerDay: 10,
    });
    const serializedPlan = JSON.stringify(planBody);
    expect(serializedPlan, 'la API del plan no filtra ítems/claves').not.toMatch(
      /"(options|answer|correctIndex|acceptedAnswers|answer_text|words|pseudowords)"/i,
    );

    // #233 · Responsive del resultado H-108 con sidebar (Progress activo): dashboard
    // `main` 1056 a 1280 / 1100 a 1920 (H-318; 800 a 1024), 640 a 768 y ancho de móvil; skills
    // en fila completa encima; a ≥1280 plan 640 + tiles 320 + actions a la
    // derecha; en <1280 se apila (skills → plan → tiles → actions).
    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, '/app/placement/result');
      const main = await boxOf(page.locator('main#main-content'), 'result main');
      if (width >= 1280) {
        if (width >= 1920) {
          expect(main.width, `result @${width}: dashboard 1100`).toBeGreaterThanOrEqual(1086);
          expect(main.width, `result @${width}: dashboard 1100`).toBeLessThanOrEqual(1114);
        } else {
          expect(main.width, `result @${width}: dashboard 1056`).toBeGreaterThanOrEqual(1042);
          expect(main.width, `result @${width}: dashboard 1056`).toBeLessThanOrEqual(1070);
        }
      } else if (width === 1024) {
        expect(main.width, `result @1024: main 800`).toBeGreaterThanOrEqual(786);
        expect(main.width, `result @1024: main 800`).toBeLessThanOrEqual(820);
      } else if (width === 768) {
        expect(main.width, `result @768: columna ~40rem`).toBeGreaterThanOrEqual(600);
        expect(main.width, `result @768: columna ~40rem`).toBeLessThanOrEqual(680);
      } else {
        expect(main.width, `result @${width}: cabe en móvil`).toBeLessThanOrEqual(width);
      }
      const skills = await boxOf(page.locator('.result__skills'), 'result skills');
      const plan = await boxOf(page.locator('.plan-card'), 'result plan');
      const tiles = await boxOf(page.locator('.result__tiles'), 'result tiles');
      const actions = await boxOf(page.locator('.result__actions'), 'result actions');
      if (width >= 1024) {
        await expect(page.locator('#learner-sidebar')).toBeVisible();
        await expect(page.locator('#sidebar-progress')).toHaveAttribute('aria-current', 'page');
        await expect(page.locator('#sidebar-today')).not.toHaveAttribute('aria-current', 'page');
        await expect(page.locator('ul.skills > li.skill')).toHaveCount(5);
        expect(skills.y, `result @${width}: skills encima del plan`).toBeLessThan(plan.y);
        if (width >= 1280) {
          expect(plan.width, `result @${width}: plan 640`).toBeGreaterThanOrEqual(630);
          expect(plan.width, `result @${width}: plan 640`).toBeLessThanOrEqual(650);
          expect(tiles.width, `result @${width}: tiles 320`).toBeGreaterThanOrEqual(306);
          expect(tiles.width, `result @${width}: tiles 320`).toBeLessThanOrEqual(334);
          expect(actions.x, `result @${width}: acciones a la derecha`).toBeGreaterThan(plan.x + 300);
          expectSideBySide(plan, tiles, `result @${width}: plan | tiles`, {
            rowTolerance: 80,
            minGap: 16,
          });
        } else {
          expectStacked(plan, tiles, `result @1024: plan → tiles`, {
            columnTolerance: 8,
            minGap: 20,
          });
        }
      } else {
        // <80rem: una columna en orden DOM (skills → tiles → plan → actions);
        // el orden plan→tiles solo existe en la rejilla de ≥80rem.
        await expect(page.locator('#learner-sidebar')).toHaveCount(0);
        expectStacked(skills, tiles, `result @${width}: skills → tiles`, {
          columnTolerance: 8,
          minGap: 20,
        });
        expectStacked(tiles, plan, `result @${width}: tiles → plan`, {
          columnTolerance: 8,
          minGap: 20,
        });
        expectStacked(plan, actions, `result @${width}: plan → actions`, {
          columnTolerance: 8,
          minGap: 20,
        });
      }
      if (width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `/app/placement/result @${width}`);
      }
    }
    await setViewport(page, 1280);

    // -----------------------------------------------------------------
    // /app tras H-107: bloque 1 Done, sin CTA de continuar; CTA al resultado.
    // -----------------------------------------------------------------
    await page.getByRole('link', { name: 'Back', exact: true }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Find your starting point', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText('Block 1 is complete. Your starting point and plan are ready.', {
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('progressbar', { name: 'Assessment progress', exact: true }),
    ).toHaveAttribute('aria-valuenow', '1');
    await expect(page.getByRole('link', { name: 'Continue block 1', exact: true })).toHaveCount(0);
    const block2Cta = page.locator('#placement-block2-cta');
    await expect(block2Cta).toHaveText('Start Block 2');
    await expect(block2Cta).toHaveAttribute('href', '/app/placement/stage2');
    await expect(block2Cta).toHaveAttribute('data-block', 'block2');
    await expect(page.getByText('In progress', { exact: true })).toBeVisible();
    await expect(page.getByText('Later', { exact: true })).toHaveCount(1);
    await expect(
      page.getByRole('link', { name: 'View your starting point', exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText('Next: Use of English and Reading stage 1 (coming next).')).toHaveCount(
      0,
    );

    // Vuelta al resultado y CTA "Start my plan" → Today.
    await page.goto('/app/placement/result');
    await expect(page).toHaveURL(/\/app\/placement\/result$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Start my plan', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/today$/);

    // -----------------------------------------------------------------
    // Today: tarea guiada self_reported con Done + reflexión.
    // -----------------------------------------------------------------
    await expect(page.getByRole('heading', { level: 1, name: 'Today', exact: true })).toBeVisible();
    await settleUi(page);
    expectNoVerdictText(await page.locator('main#main-content').innerText(), 'Today');
    await expect(
      page.getByRole('link', { name: 'View your starting point', exact: true }),
    ).toHaveAttribute('href', '/app/placement/result');
    await expect(page.getByRole('link', { name: 'Account', exact: true })).toHaveAttribute(
      'href',
      '/account',
    );

    // Tanda 3: Writing no es tarea guiada en Today (tarjeta única H-503).
    const expectedToday = week0.slots.filter(
      (slot) =>
        (slot.kind === 'self_reported' || slot.kind === 'weekly_writing') &&
        slot.skill !== 'writing',
    );
    const tasks = page.locator('article.guided-task');
    await expect(tasks).toHaveCount(expectedToday.length);
    expect(expectedToday.length, 'Today tiene al menos una tarea guiada').toBeGreaterThan(0);
    const taskIds = await tasks.locator('input[name="taskId"]').evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value),
    );
    expect(taskIds.sort()).toEqual(expectedToday.map((slot) => slot.slotKey ?? '').sort());
    const todayText = await page.locator('main#main-content').innerText();
    expect(todayText, 'las tareas muestran minutos').toMatch(/\b\d+\s*min\b/);

    // #233 · Responsive y axe de Today: dashboard con sidebar y rail; `main`
    // 1056 a 1280 / 1100 a 1920 (H-318), columna ~640 a 768 y ancho de móvil.
    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, '/app/today');
      const main = await boxOf(page.locator('main#main-content'), 'today main');
      await expect(page.locator('#today-rail')).toBeVisible();
      if (width >= 1280) {
        if (width >= 1920) {
          expect(main.width, `today @${width}: dashboard 1100`).toBeGreaterThanOrEqual(1086);
          expect(main.width, `today @${width}: dashboard 1100`).toBeLessThanOrEqual(1114);
        } else {
          expect(main.width, `today @${width}: dashboard 1056`).toBeGreaterThanOrEqual(1042);
          expect(main.width, `today @${width}: dashboard 1056`).toBeLessThanOrEqual(1070);
        }
        await expect(page.locator('#learner-sidebar')).toBeVisible();
        await expect(page.locator('#sidebar-today')).toHaveAttribute('aria-current', 'page');
      } else if (width === 768) {
        expect(main.width, `today @${width}: columna ~40rem`).toBeGreaterThanOrEqual(600);
        expect(main.width, `today @${width}: columna ~40rem`).toBeLessThanOrEqual(680);
        await expect(page.locator('#learner-sidebar')).toHaveCount(0);
      } else {
        expect(main.width, `today @${width}: cabe en móvil`).toBeLessThanOrEqual(width);
        await expect(page.locator('#learner-sidebar')).toHaveCount(0);
      }
      if (width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `/app/today @${width}`);
      }
    }
    await setViewport(page, 1280);

    // Tarea guiada de Listening (Gherkin: en R1 Listening no tiene actividad en
    // la app → tarea guiada fuera de la app con Done + reflexión). Done sin
    // reflexión → error de cliente; no navega ni guarda.
    const listeningTask = tasks.filter({ hasText: 'Listening' }).first();
    await expect(listeningTask, 'Today incluye una tarea guiada de Listening').toBeVisible();
    const taskId = await listeningTask.locator('input[name="taskId"]').inputValue();
    const matchedSlot = expectedToday.find((slot) => slot.slotKey === taskId);
    expect(matchedSlot, 'taskId = slotKey del plan').toBeDefined();
    expect(matchedSlot?.skill, 'la tarea elegida es Listening').toBe('listening');
    expect(matchedSlot?.kind, 'Listening es self_reported').toBe('self_reported');
    const reflectionInput = listeningTask.getByLabel('Your reflection', { exact: true });
    await expect(reflectionInput).toBeVisible();
    await expect(listeningTask.getByText(/\b\d+\s*min\b/)).toBeVisible();
    const doneButton = listeningTask.getByRole('button', { name: 'Done', exact: true });
    await doneButton.click();
    // Nota 46: un solo mensaje, en el error del campo (role=alert), con
    // aria-invalid + aria-describedby y foco; sin Alert duplicado.
    const reflectionAlert = listeningTask.getByRole('alert');
    await expect(reflectionAlert).toHaveCount(1);
    await expect(reflectionAlert).toHaveText('Write one line for your reflection before you mark it done.');
    await expect(listeningTask.locator('.alert')).toHaveCount(0);
    const reflectionId = await reflectionInput.getAttribute('id');
    expect(reflectionId).toBeTruthy();
    await expect(reflectionInput).toHaveAttribute('aria-invalid', 'true');
    await expect(reflectionInput).toHaveAttribute(
      'aria-describedby',
      new RegExp(`${reflectionId}-error`),
    );
    await expect(listeningTask.locator(`#${reflectionId}-error`)).toHaveAttribute('role', 'alert');
    await expect(reflectionInput).toBeFocused();
    await expect(page).toHaveURL(/\/app\/today$/);
    expect((await fetchPlanOutcome(email)).completions, 'sin guardar con reflexión vacía').toHaveLength(
      0,
    );

    const before = await fetchPlanOutcome(email);
    const estimatesBefore = await fetchEstimates(email);
    const observationsBefore = await fetchScoreObservations(email);
    await reflectionInput.fill(REFLECTION);
    await doneButton.click();
    await expect(page).toHaveURL(/\/app\/today\?saved=1$/);
    await expect(
      page.getByText('Done. Your reflection is saved.', { exact: true }),
    ).toBeVisible();
    const doneArticle = page.locator('article.guided-task--done');
    await expect(doneArticle).toHaveCount(1);
    await expect(doneArticle.locator('.guided-task__done')).toHaveText('Done');
    await expect(doneArticle.locator('.guided-task__saved-text')).toHaveText(REFLECTION);
    await expect(doneArticle.locator('input[name="taskId"]')).toHaveCount(0);

    const after = await fetchPlanOutcome(email);
    expect(after.completions, 'una tarea guiada completada').toHaveLength(1);
    expect(after.completions[0]).toMatchObject({
      slotKey: taskId,
      skill: matchedSlot?.skill,
      kind: matchedSlot?.kind,
      reflection: REFLECTION,
    });
    expect(after.snapshots, 'la tarea guiada no crea otro plan').toHaveLength(2);
    // El slot cuenta minutos pero NO cambia estimaciones ni observaciones.
    expect(await fetchEstimates(email), 'estimaciones sin cambios tras la tarea guiada').toEqual(
      estimatesBefore,
    );
    expect(
      await fetchScoreObservations(email),
      'observaciones sin cambios tras la tarea guiada',
    ).toEqual(observationsBefore);

    // Enlace "View your starting point" y cuenta (Account del topbar ya verificado).
    await page.getByRole('link', { name: 'View your starting point', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/placement\/result$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Go to your account', exact: true }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Account', exact: true }),
    ).toBeVisible();
    expect(before.snapshots).toHaveLength(2);
  });

  test('H-108 · GET /api/v1/plan/current: learner sin plan 200 {plan:null}, anónimo 401, tutor y admin 403 forbidden_role', async ({
    page,
    browser,
    request,
  }) => {
    // Sin sesión: 401 problem+json.
    const anonymous = await request.get('/api/v1/plan/current');
    expect(anonymous.status()).toBe(401);
    expect(anonymous.headers()['content-type'] ?? '').toContain('json');

    // Learner nuevo (sin bloque 1): 200 con plan null y cache-control no-store.
    const learnerEmail = await createInvitedAccount('learner', 'plan-api-learner');
    await signInFreshLearner(page, learnerEmail);
    const learnerApi = await page.request.get('/api/v1/plan/current');
    expect(learnerApi.status()).toBe(200);
    expect(learnerApi.headers()['cache-control'] ?? '').toContain('no-store');
    const learnerBody = (await learnerApi.json()) as { plan: unknown };
    expect(learnerBody.plan, 'sin bloque 1 completo no hay plan').toBeNull();

    // Tutor y admin no son aprendices: 403 forbidden_role en problem+json.
    const origin = new URL(page.url()).origin;
    for (const [role, label, landing] of [
      ['tutor', 'plan-api-tutor', /\/account$/],
      ['admin', 'plan-api-admin', /\/admin$/],
    ] as const) {
      const email = await createInvitedAccount(role, label);
      const context = await browser.newContext({ baseURL: origin });
      const rolePage = await context.newPage();
      await signInWithMagicLink(rolePage, email);
      await expect(rolePage).toHaveURL(landing);
      const forbidden = await rolePage.request.get('/api/v1/plan/current');
      expect(forbidden.status(), `${role}: 403`).toBe(403);
      expect(await forbidden.text(), `${role}: forbidden_role`).toContain('forbidden_role');
      await context.close();
    }
  });
});

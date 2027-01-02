import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { createInvitedAccount } from './helpers/accounts';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import { ready } from './helpers/h402-flow';
import {
  cleanupH502Accounts,
  openWritingPlan,
  seedSkips,
  WRITING_PLAN,
} from './helpers/h502-flow';
import {
  cleanupH502ForEmail,
  countDraftsForEmail,
  fetchH502,
  mondayInTimeZone,
} from './helpers/h502-db';

/**
 * H-502 · QA e2e de `/app/writing/plan` (`WritingPlan`; `lectura-escritura.md`
 * §4.1/§4.1.1 docs-v0.8.61; CU-15b; card 220; task-150..154).
 *
 * Preludio: bloque 1 + etapa 1 (H-107/H-108, plan vigente) → género del plan
 * (`writing_genre`) → repertorio de **marcos C-07** sembrado por DB: 6
 * `recognized`/`produced_cued` que encajan (use/register), 2 que no encajan y
 * 2 en estados excluidos. `/app/writing/plan`: género (no se elige), plantilla
 * del género, párrafos/función, 6 chunks (elige 2–3), 1 C1 por registro
 * (RN-25), `?/save` → `learner.drafts.plan` (`writing-plan-v1`), `?/skip` con
 * confirmación y racha; **3 seguidos = `skip_streak=3`** (señal H-612, sin UI
 * weekly/outbox); H-411/H-402/H-108 intactos; sin LLM.
 *
 * A · ensayo: `essay-balanced` (4 párrafos), 19 C1 (con inversion/cleft),
 * 6 chunks (filtrados); teclado; 2 chunks + C1 `GS.INV.NOT_ONLY` → guardar;
 * recarga con selección; editar a 3 + `GS.CLEFT.IT`; 1 fila; `skip` oculto y
 * 409 `plan_saved`; H-411 `/app/writing` intacto; axe/scroll/targets.
 * B · email informal: `letter-formal` (13 C1) vs `letter-informal` (7 C1, sin
 * `GS.INV.*`, con cleft); `invalid_c1` por servidor; confirmación de salto
 * (panel/cancelar/Escape); 2 semanas previas sembradas + salto actual → racha
 * 3; idempotente; sin weekly/outbox; recarga plan inicial; guardar → reset 0;
 * `#writing-plan-skip` oculto; `plan_saved`; axe/scroll.
 * C · validación/offline/roles: errores locales (estructura/chunks/C1) con
 * foco; `?/save` directo 400 (`invalid_structure`/`invalid_chunks`/
 * `not_enough_chunks`/`invalid_c1`); guardar offline → error conservando
 * selección; online → guardado; recarga; `confirmation_required`/
 * `plan_saved`; otro learner sin plan → `/app` y `not_eligible`; admin/tutor
 * 403; anónimo sign-in; axe/scroll.
 *
 * Sin ítems/claves/PII/transcripciones: los marcos C-07 se siembran por DB y
 * los tests usan `learnerItemId`/códigos; no se copian textos de marcos.
 * c1 con cuentas e2e y limpieza directa (drafts/items/plan/attempts/…);
 * c1 5 runs/audio 288 intactos; c1_test baseline.
 */

const CAMPAIGN = 'h502';

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H502_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

function planRoot(page: Page) {
  return page.locator('#writing-plan');
}

function structureRadio(page: Page, id: string) {
  return page.locator(`[data-structure-id="${id}"]`);
}

function chunkBox(page: Page, id: string) {
  return page.locator(`[data-chunk-id="${id}"]`);
}

function c1Radio(page: Page, code: string) {
  return page.locator(`[data-c1-code="${code}"]`);
}

function chunkCount(page: Page) {
  return page.locator('#writing-plan-chunk-count');
}

function planError(page: Page) {
  return page.locator('#writing-plan-error');
}

async function waitSaved(page: Page): Promise<void> {
  await expect(planRoot(page)).toHaveAttribute('data-state', 'saved');
  await expect(page.locator('#writing-plan-status')).toHaveText('Plan saved.');
}

/** Pulsa Guardar, espera la respuesta de `?/save` y el refresco a `saved`. */
async function savePlan(page: Page): Promise<void> {
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes('/app/writing/plan?/save') && response.request().method() === 'POST',
      { timeout: 20_000 },
    ),
    page.locator('#writing-plan-save').click(),
  ]);
  await waitSaved(page);
  await ready(page);
}

async function c1Codes(page: Page): Promise<string[]> {
  return await page
    .locator('#writing-plan-c1 [data-c1-code]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-c1-code') ?? ''));
}

/**
 * POST directo a una acción de H-502 con el protocolo de acciones de
 * SvelteKit (`x-sveltekit-action` + accept JSON); lee el status real del JSON
 * (`fail()` responde HTTP 200 con el estado dentro).
 */
async function postAction(
  page: Page,
  action: 'save' | 'skip',
  form: Record<string, string | string[]>,
): Promise<{ status: () => number; text: string; json: Record<string, unknown> | null }> {
  const origin = new URL(page.url()).origin;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(form)) {
    if (Array.isArray(value)) for (const item of value) params.append(key, item);
    else params.append(key, value);
  }
  const response = await page.request.post(`${WRITING_PLAN}?/${action}`, {
    headers: {
      origin,
      accept: 'application/json',
      'x-sveltekit-action': 'true',
      'content-type': 'application/x-www-form-urlencoded',
    },
    data: params.toString(),
  });
  const text = await response.text();
  let status = response.status();
  let json: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    json = parsed;
    if (typeof parsed.status === 'number') status = parsed.status;
  } catch {
    // no JSON: HTTP status
  }
  return { status: () => status, text, json };
}

test.describe.configure({ mode: 'serial' });

test('A: ensayo — estructura (4 párrafos), 19 C1 con inversión/cleft, 6 chunks filtrados, teclado, 2 chunks + C1 → drafts.plan, recarga, editar a 3, 1 fila, skip oculto/409, H-411 intacto, axe/scroll/targets', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-a`);
  try {
    const prelude = await openWritingPlan(page, email, 'essay');
    const { proposedIds, excludedIds, nonFittingIds, excludedStateIds } = prelude.seeded;
    expect(proposedIds, '6 chunks propuestos').toHaveLength(6);
    expect(excludedIds.length + nonFittingIds.length + excludedStateIds.length).toBeGreaterThanOrEqual(2);
    const before = await fetchH502(email);

    await expect(planRoot(page)).toHaveAttribute('data-state', 'plan');
    await expect(planRoot(page)).toHaveAttribute('data-genre', 'essay');
    await expect(page.locator('#writing-plan-title')).toHaveText('Plan your writing');
    await expect(page.locator('#writing-plan-genre')).toContainText(/Genre:\s*Essay/i);
    await expect(page.locator('#writing-plan-back')).toHaveText('Back to Today');
    await expect(page.locator('#writing-plan-back')).toHaveAttribute('href', '/app');
    await expect(page.locator('#writing-plan-status')).toHaveCount(0);
    await expect(page.locator('#writing-plan-skip')).toHaveText('Skip planning');
    await expect(page.locator('#writing-plan-save')).toHaveText('Save plan');

    // Estructura: 1 plantilla del ensayo; sin elegir no hay párrafos ni C1.
    const structures = await page
      .locator('#writing-plan-structure [data-structure-id]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-structure-id')));
    expect(structures, 'plantilla essay-balanced').toEqual(['essay-balanced']);
    await expect(page.locator('#writing-plan-paragraphs')).toHaveCount(0);

    // Chunks: 6 propuestos; ni los que no encajan ni los estados excluidos.
    const chunkIds = await page
      .locator('#writing-plan-chunks [data-chunk-id]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-chunk-id')));
    expect(chunkIds, '6 [data-chunk-id]').toHaveLength(6);
    expect(new Set(chunkIds), 'ids = learnerItemId sembrados').toEqual(new Set(proposedIds));
    for (const id of [...excludedIds, ...nonFittingIds, ...excludedStateIds]) {
      await expect(chunkBox(page, id), `chunk excluido ${id}`).toHaveCount(0);
    }
    await expect(chunkCount(page)).toHaveAttribute('data-count', '0');
    await expect(chunkCount(page)).toContainText('0 of 2–3 chunks');

    // Teclado: radio de estructura (Space) → párrafos y C1.
    await structureRadio(page, 'essay-balanced').focus();
    await page.keyboard.press('Space');
    await expect(structureRadio(page, 'essay-balanced')).toBeChecked();
    const paragraphs = page.locator('#writing-plan-paragraphs [data-paragraph]');
    await expect(paragraphs).toHaveCount(4);
    expect(
      await paragraphs.evaluateAll((els) => els.map((el) => el.getAttribute('data-paragraph'))),
      'funciones de párrafo',
    ).toEqual(['introduction', 'point_1', 'point_2', 'conclusion']);
    await expect(page.locator('#writing-plan-paragraphs')).toContainText(/introduction/i);
    await expect(page.locator('#writing-plan-c1-empty')).toHaveCount(0);
    const essayC1 = await c1Codes(page);
    expect(essayC1, '19 C1 del ensayo').toHaveLength(19);
    for (const code of ['GS.INV.NOT_ONLY', 'GS.INV.NEG_ADV', 'GS.COND.INVERTED', 'GS.CLEFT.IT', 'GS.CLEFT.WH']) {
      expect(essayC1, `ensayo incluye ${code}`).toContain(code);
    }

    // Chunks con teclado (checkboxes reales): 2 de 2–3.
    await chunkBox(page, proposedIds[0]!).focus();
    await page.keyboard.press('Space');
    await chunkBox(page, proposedIds[1]!).focus();
    await page.keyboard.press('Space');
    await expect(chunkBox(page, proposedIds[0]!)).toBeChecked();
    await expect(chunkBox(page, proposedIds[1]!)).toBeChecked();
    await expect(chunkCount(page)).toHaveAttribute('data-count', '2');
    await expect(chunkCount(page)).toContainText('2 of 2–3 chunks');

    // C1 con teclado: inversión (ensayo formal/neutral).
    await c1Radio(page, 'GS.INV.NOT_ONLY').focus();
    await page.keyboard.press('Space');
    await expect(c1Radio(page, 'GS.INV.NOT_ONLY')).toBeChecked();

    // Guardar.
    await savePlan(page);
    await expect(page.locator('#writing-plan-skip')).toHaveCount(0);
    await expect(planError(page)).toHaveCount(0);

    let snap = await fetchH502(email);
    expect(snap.drafts, '1 fila drafts semana actual').toHaveLength(1);
    let draft = snap.drafts[0]!;
    expect(draft.weekStart, 'week_start = lunes local').toBe(mondayInTimeZone(snap.timeZone));
    expect(draft.weekStart).toBe(before.currentWeek);
    expect(draft.genre).toBe('essay');
    expect(draft.planSkipped, 'plan guardado no skipped').toBe(false);
    expect(draft.skipStreak).toBe(0);
    expect(draft.text, 'H-502 no guarda texto').toBeNull();
    expect(draft.plan, 'plan writing-plan-v1').toBeTruthy();
    expect(draft.plan!.version).toBe('writing-plan-v1');
    expect(draft.plan!.genre).toBe('essay');
    expect(draft.plan!.structureId).toBe('essay-balanced');
    expect(Array.isArray(draft.plan!.structure) ? (draft.plan!.structure as unknown[]).length : 0).toBe(4);
    expect(draft.plan!.register).toEqual(['formal', 'neutral']);
    expect(draft.plan!.chunkIds, 'chunkIds = 2 learnerItemId').toEqual([proposedIds[0], proposedIds[1]]);
    expect((draft.plan!.c1 as { code?: string }).code).toBe('GS.INV.NOT_ONLY');
    expect(typeof (draft.plan!.c1 as { name?: unknown }).name).toBe('string');
    expect(typeof draft.plan!.savedAt).toBe('string');
    expect(snap.planSnapshotCount, 'H-502 no crea plan snapshots').toBe(before.planSnapshotCount);
    expect(snap.weeklyReviewCount, 'H-502 no crea weekly reviews').toBe(0);
    expect(snap.ledger, 'sin LLM/ledger').toEqual([]);

    // Recarga: estado saved y selección restaurada.
    await page.reload();
    await ready(page);
    await waitSaved(page);
    await expect(structureRadio(page, 'essay-balanced')).toBeChecked();
    await expect(chunkBox(page, proposedIds[0]!)).toBeChecked();
    await expect(chunkBox(page, proposedIds[1]!)).toBeChecked();
    await expect(chunkBox(page, proposedIds[2]!)).not.toBeChecked();
    await expect(c1Radio(page, 'GS.INV.NOT_ONLY')).toBeChecked();
    await expect(chunkCount(page)).toHaveAttribute('data-count', '2');
    await expect(page.locator('#writing-plan-skip')).toHaveCount(0);

    // Editar: 3 chunks + C1 cleft; sigue habiendo 1 fila.
    await chunkBox(page, proposedIds[2]!).check();
    await expect(chunkCount(page)).toHaveAttribute('data-count', '3');
    await c1Radio(page, 'GS.CLEFT.IT').check();
    await savePlan(page);
    snap = await fetchH502(email);
    expect(snap.drafts, 'editar no duplica').toHaveLength(1);
    draft = snap.drafts[0]!;
    expect(draft.plan!.chunkIds, '3 chunks').toEqual([proposedIds[0], proposedIds[1], proposedIds[2]]);
    expect((draft.plan!.c1 as { code?: string }).code).toBe('GS.CLEFT.IT');
    expect(draft.planSkipped).toBe(false);
    expect(draft.skipStreak).toBe(0);
    await page.reload();
    await ready(page);
    await waitSaved(page);
    await expect(chunkBox(page, proposedIds[2]!)).toBeChecked();

    // Errores de servidor: skip sin confirmar → 400; con plan guardado → 409.
    expect((await postAction(page, 'skip', {})).status(), 'confirmation_required').toBe(400);
    expect((await postAction(page, 'skip', { confirmed: 'true' })).status(), 'plan_saved').toBe(409);
    snap = await fetchH502(email);
    expect(snap.drafts, 'skip rechazado no altera').toHaveLength(1);
    expect(snap.drafts[0]!.planSkipped).toBe(false);

    // H-411 `/app/writing` intacto: sigue siendo la entrega Writing.
    await page.goto('/app/writing');
    await ready(page);
    await expect(page.locator('#writing')).toBeVisible();
    await page.goto(WRITING_PLAN);
    await ready(page);
    await waitSaved(page);

    // axe/scroll/targets.
    await setViewport(page, 1280);
    await maybeShot(page, 'h502-saved-1280');
    await expectNoAxeViolations(page, 'H-502 saved @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-502 saved @${width}`);
    }
    await setViewport(page, 390);
    await maybeShot(page, 'h502-saved-390');
    await expectNoAxeViolations(page, 'H-502 saved @390');
    await setViewport(page, 1920);
    await expectNoAxeViolations(page, 'H-502 saved @1920');
    await setViewport(page, 1280);
    for (const selector of ['#writing-plan-save', '#writing-plan-back']) {
      const box = await page.locator(selector).boundingBox();
      expect(box, `${selector} caja`).toBeTruthy();
      expect(box!.height, `${selector} ≥44`).toBeGreaterThanOrEqual(44);
    }
    snap = await fetchH502(email);
    expect(snap.drafts, 'sin filas extra').toHaveLength(1);
    expect(snap.weeklyReviewCount).toBe(0);
    expect(snap.ledger).toEqual([]);
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH502ForEmail(email).catch(() => undefined);
    await cleanupH502Accounts();
  }
});

test('B: email informal — C1 sin inversión (7) vs formal (13), invalid_c1 servidor, confirmación de salto (panel/cancelar/Escape), racha 3 con semanas previas, idempotente, sin weekly/outbox, recarga inicial, guardar → reset 0 y skip oculto/plan_saved; axe/scroll', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-b`);
  try {
    const prelude = await openWritingPlan(page, email, 'email_letter');
    const { proposedIds } = prelude.seeded;
    expect(proposedIds, '6 chunks de email').toHaveLength(6);
    await expect(planRoot(page)).toHaveAttribute('data-genre', 'email_letter');
    await expect(page.locator('#writing-plan-genre')).toContainText(/email/i);
    const structures = await page
      .locator('#writing-plan-structure [data-structure-id]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-structure-id')));
    expect(structures, 'plantillas formal e informal').toEqual(['letter-formal', 'letter-informal']);
    await expect(chunkCount(page)).toHaveAttribute('data-count', '0');

    // Formal: 13 C1 (incluye inversión).
    await structureRadio(page, 'letter-formal').check();
    await expect(page.locator('#writing-plan-paragraphs [data-paragraph]')).toHaveCount(5);
    const formalC1 = await c1Codes(page);
    expect(formalC1, '13 C1 formal').toHaveLength(13);
    expect(formalC1).toContain('GS.INV.NOT_ONLY');
    expect(formalC1).toContain('GS.INV.NEG_ADV');

    // Informal: 7 C1, sin inversión; con it/wh-cleft.
    await structureRadio(page, 'letter-informal').check();
    await expect(page.locator('#writing-plan-paragraphs [data-paragraph]')).toHaveCount(4);
    await expect(page.locator('#writing-plan-c1-empty')).toHaveCount(0);
    const informalC1 = await c1Codes(page);
    expect(informalC1, '7 C1 informal').toHaveLength(7);
    for (const forbidden of ['GS.INV.NOT_ONLY', 'GS.INV.NEG_ADV', 'GS.COND.INVERTED']) {
      expect(informalC1, `informal sin ${forbidden}`).not.toContain(forbidden);
    }
    expect(informalC1, 'informal con it-cleft').toContain('GS.CLEFT.IT');
    expect(informalC1, 'informal con wh-cleft').toContain('GS.CLEFT.WH');
    await expect(c1Radio(page, 'GS.INV.NOT_ONLY')).toHaveCount(0);

    // `invalid_c1` en servidor: estructura informal + inversión.
    expect(
      (
        await postAction(page, 'save', {
          structureId: 'letter-informal',
          chunkIds: proposedIds.slice(0, 2),
          c1Code: 'GS.INV.NOT_ONLY',
        })
      ).status(),
      'invalid_c1 (inversión en informal)',
    ).toBe(400);
    expect(await countDraftsForEmail(email), 'invalid_c1 no guarda').toBe(0);

    // Semanas previas con saltos (racha 1 y 2).
    await expect(planRoot(page)).toHaveAttribute('data-state', 'plan');
    await page.reload();
    await ready(page);
    await page.goto(WRITING_PLAN);
    await ready(page);
    const skipSeed = await seedSkips(email, 'email_letter');

    // Confirmación: abrir, cancelar (foco al trigger), abrir, Escape.
    const skipTrigger = page.locator('#writing-plan-skip');
    await expect(skipTrigger).toHaveText('Skip planning');
    await skipTrigger.click();
    const skipPanel = page.locator('#writing-plan-skip-panel');
    await expect(skipPanel).toBeVisible();
    await expect(skipPanel).toHaveAttribute('role', 'group');
    await expect(page.locator('#writing-plan-skip-question')).toHaveText(
      'Skip the plan for this week? You can plan next time.',
    );
    await expect(page.locator('#writing-plan-skip-confirm')).toBeFocused();
    await page.locator('#writing-plan-skip-cancel').click();
    await expect(skipPanel).toHaveCount(0);
    await expect(skipTrigger).toBeFocused();
    await skipTrigger.click();
    await expect(skipPanel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(skipPanel).toHaveCount(0);
    await expect(skipTrigger).toBeFocused();

    // 56 · confirmar salto → paso 3 (creative); racha 3 con las 2 semanas previas.
    await skipTrigger.click();
    await page.locator('#writing-plan-skip-confirm').click();
    await expect(page).toHaveURL(/\/app\/writing\/creative$/);
    await ready(page);
    await expect(page.locator('#writing-plan')).toHaveCount(0);
    await expect(page.locator('#write-step-3')).toBeVisible();
    const appText = await page.locator('main#main-content').innerText();
    expect(appText, 'H-502 no pinta la señal weekly').not.toContain('Skipped planning');
    let snap = await fetchH502(email);
    expect(snap.currentWeek).toBe(skipSeed.currentWeek);
    const current = snap.drafts.find((row) => row.weekStart === snap.currentWeek);
    expect(current, 'fila semana actual').toBeTruthy();
    expect(current!.plan, 'skip deja plan null').toBeNull();
    expect(current!.planSkipped, 'plan_skipped true').toBe(true);
    expect(current!.skipStreak, '3 saltos seguidos').toBe(3);
    expect(current!.genre).toBe('email_letter');
    expect(current!.text).toBeNull();
    expect(snap.drafts, '3 filas (2 previas + actual)').toHaveLength(3);
    for (const [index, week] of skipSeed.previousWeeks.entries()) {
      const previous = snap.drafts.find((row) => row.weekStart === week);
      expect(previous, `semana previa ${week}`).toBeTruthy();
      expect(previous!.planSkipped).toBe(true);
      expect(previous!.skipStreak, `racha previa ${index + 1}`).toBe(index + 1);
    }
    expect(snap.weeklyReviewCount, 'H-502 no crea weekly reviews').toBe(0);
    expect(snap.ledger, 'sin LLM/ledger').toEqual([]);

    // Idempotente en la misma semana (POST directo confirmado): sigue 3, 1 fila.
    await postAction(page, 'skip', { confirmed: 'true' });
    snap = await fetchH502(email);
    const currentAgain = snap.drafts.find((row) => row.weekStart === snap.currentWeek);
    expect(currentAgain!.skipStreak, 'skip idempotente').toBe(3);
    expect(snap.drafts, 'sin filas nuevas').toHaveLength(3);

    // Recarga del plan tras saltar: estado inicial (no saved), sin selección.
    await page.goto(WRITING_PLAN);
    await ready(page);
    await expect(planRoot(page)).toHaveAttribute('data-state', 'plan');
    await expect(page.locator('#writing-plan-skip')).toBeVisible();
    await expect(page.locator('#writing-plan-status')).toHaveCount(0);
    await expect(chunkCount(page)).toHaveAttribute('data-count', '0');
    await structureRadio(page, 'letter-informal').check();
    await expect(c1Radio(page, 'GS.CLEFT.IT')).not.toBeChecked();

    // Guardar tras saltar: plan, plan_skipped=false, racha 0; skip oculto; recarga saved.
    await chunkBox(page, proposedIds[0]!).check();
    await chunkBox(page, proposedIds[1]!).check();
    await c1Radio(page, 'GS.CLEFT.IT').check();
    await savePlan(page);
    await expect(page.locator('#writing-plan-skip')).toHaveCount(0);
    snap = await fetchH502(email);
    expect(snap.drafts, 'misma fila actual').toHaveLength(3);
    const savedRow = snap.drafts.find((row) => row.weekStart === snap.currentWeek)!;
    expect(savedRow.plan, 'plan guardado').toBeTruthy();
    expect(savedRow.planSkipped, 'guardar resetea skipped').toBe(false);
    expect(savedRow.skipStreak, 'guardar resetea racha').toBe(0);
    expect(savedRow.genre).toBe('email_letter');
    expect(savedRow.plan!.version).toBe('writing-plan-v1');
    expect(savedRow.plan!.structureId).toBe('letter-informal');
    expect(savedRow.plan!.chunkIds).toEqual([proposedIds[0], proposedIds[1]]);
    expect((savedRow.plan!.c1 as { code?: string }).code).toBe('GS.CLEFT.IT');
    expect(savedRow.plan!.register).toEqual(['informal']);
    await page.reload();
    await ready(page);
    await waitSaved(page);
    await expect(structureRadio(page, 'letter-informal')).toBeChecked();
    expect(await c1Codes(page), 'informal 7 tras recarga').toHaveLength(7);
    expect(await c1Codes(page)).not.toContain('GS.INV.NOT_ONLY');
    await expect(c1Radio(page, 'GS.CLEFT.IT')).toBeChecked();
    await expect(page.locator('#writing-plan-skip')).toHaveCount(0);
    expect((await postAction(page, 'skip', { confirmed: 'true' })).status(), 'plan_saved').toBe(409);

    // axe/scroll/targets (estado saved informal).
    await setViewport(page, 1280);
    await maybeShot(page, 'h502-informal-1280');
    await expectNoAxeViolations(page, 'H-502 informal saved @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-502 informal @${width}`);
    }
    await setViewport(page, 390);
    await maybeShot(page, 'h502-informal-390');
    await expectNoAxeViolations(page, 'H-502 informal @390');
    await setViewport(page, 1280);
    const saveBox = await page.locator('#writing-plan-save').boundingBox();
    expect(saveBox).toBeTruthy();
    expect(saveBox!.height, 'Save ≥44').toBeGreaterThanOrEqual(44);
    expect(snap.weeklyReviewCount).toBe(0);
    expect(snap.ledger).toEqual([]);
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    await cleanupH502ForEmail(email).catch(() => undefined);
    await cleanupH502Accounts();
  }
});

test('C: validación local (estructura/chunks/C1) y servidor (400), offline conserva selección y error, online guarda, confirmation_required/plan_saved, A/B/roles/404 (otro sin plan → /app, not_eligible; admin/tutor 403; anónimo sign-in); axe/scroll', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const contexts: BrowserContext[] = [];
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  const email = await createInvitedAccount('learner', `${CAMPAIGN}-c`);
  const other = await createInvitedAccount('learner', `${CAMPAIGN}-c-other`);
  const admin = await createInvitedAccount('admin', `${CAMPAIGN}-c-admin`);
  const tutor = await createInvitedAccount('tutor', `${CAMPAIGN}-c-tutor`);
  try {
    const prelude = await openWritingPlan(page, email, 'essay');
    const { proposedIds } = prelude.seeded;
    const before = await fetchH502(email);

    // ---------- validación local con foco en #writing-plan-error ----------
    await page.locator('#writing-plan-save').click();
    await expect(planError(page)).toBeVisible();
    await expect(planError(page)).toHaveAttribute('role', 'alert');
    await expect(planError(page)).toHaveText('Choose a structure.');
    await expect(planError(page)).toBeFocused();
    expect(await countDraftsForEmail(email), 'sin fila tras error local').toBe(0);

    await structureRadio(page, 'essay-balanced').check();
    await page.locator('#writing-plan-save').click();
    await expect(planError(page)).toHaveText('Choose 2 or 3 chunks.');
    await expect(planError(page)).toBeFocused();
    await chunkBox(page, proposedIds[0]!).check();
    await page.locator('#writing-plan-save').click();
    await expect(planError(page)).toHaveText('Choose 2 or 3 chunks.');
    await chunkBox(page, proposedIds[1]!).check();
    await page.locator('#writing-plan-save').click();
    await expect(planError(page)).toHaveText('Choose one C1 structure.');
    await expect(planError(page)).toBeFocused();
    expect(await countDraftsForEmail(email), 'sin fila tras errores locales').toBe(0);

    // C1 elegido; a partir de aquí la selección es válida.
    await c1Radio(page, 'GS.CLEFT.WH').check();
    expect(
      await page
        .locator('#writing-plan-chunks [data-chunk-id]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-chunk-id'))),
    ).toHaveLength(6);
    await chunkBox(page, proposedIds[0]!).uncheck();
    await chunkBox(page, proposedIds[1]!).uncheck();

    // ---------- validación de servidor (POST directo): 400, 0 filas ----------
    const validChunks = proposedIds.slice(0, 2);
    const cases: Array<[string, Record<string, string | string[]>, number]> = [
      ['invalid_structure', { structureId: 'nope', chunkIds: validChunks, c1Code: 'GS.CLEFT.WH' }, 400],
      ['invalid_chunks (1)', { structureId: 'essay-balanced', chunkIds: proposedIds.slice(0, 1), c1Code: 'GS.CLEFT.WH' }, 400],
      ['invalid_chunks (4)', { structureId: 'essay-balanced', chunkIds: proposedIds.slice(0, 4), c1Code: 'GS.CLEFT.WH' }, 400],
      ['invalid_chunks (fuera del repertorio)', { structureId: 'essay-balanced', chunkIds: [proposedIds[0]!, prelude.seeded.nonFittingIds[0]!], c1Code: 'GS.CLEFT.WH' }, 400],
      ['invalid_c1', { structureId: 'essay-balanced', chunkIds: validChunks, c1Code: 'GS.NOPE' }, 400],
    ];
    for (const [label, form, expected] of cases) {
      const response = await postAction(page, 'save', form);
      expect(response.status(), `${label} → ${expected}`).toBe(expected);
    }
    expect(await countDraftsForEmail(email), 'servidor no guarda con errores').toBe(0);

    // ---------- offline: error conservando selección; online guarda ----------
    await chunkBox(page, proposedIds[0]!).check();
    await chunkBox(page, proposedIds[1]!).check();
    await expect(chunkCount(page)).toHaveAttribute('data-count', '2');
    await expect(c1Radio(page, 'GS.CLEFT.WH')).toBeChecked();
    await ctx.setOffline(true);
    await page.locator('#writing-plan-save').click();
    await expect(planError(page)).toBeVisible({ timeout: 15_000 });
    await expect(planError(page)).toHaveText("We couldn't save your plan. Try again.");
    await expect(structureRadio(page, 'essay-balanced')).toBeChecked();
    await expect(chunkBox(page, proposedIds[0]!)).toBeChecked();
    await expect(chunkBox(page, proposedIds[1]!)).toBeChecked();
    await expect(c1Radio(page, 'GS.CLEFT.WH')).toBeChecked();
    expect(await countDraftsForEmail(email), 'offline no guarda').toBe(0);
    await ctx.setOffline(false);
    await savePlan(page);
    await expect(planError(page)).toHaveCount(0);
    let snap = await fetchH502(email);
    expect(snap.drafts, 'guardado tras offline').toHaveLength(1);
    const draft = snap.drafts[0]!;
    expect(draft.plan!.structureId).toBe('essay-balanced');
    expect(draft.plan!.chunkIds).toEqual([proposedIds[0], proposedIds[1]]);
    expect((draft.plan!.c1 as { code?: string }).code).toBe('GS.CLEFT.WH');
    expect(draft.planSkipped).toBe(false);
    expect(draft.skipStreak).toBe(0);
    expect(snap.planSnapshotCount).toBe(before.planSnapshotCount);
    expect(snap.weeklyReviewCount).toBe(0);
    expect(snap.ledger).toEqual([]);

    // Recarga: saved con selección.
    await page.reload();
    await ready(page);
    await waitSaved(page);
    await expect(c1Radio(page, 'GS.CLEFT.WH')).toBeChecked();
    await expect(chunkCount(page)).toHaveAttribute('data-count', '2');

    // Skip: sin confirmar 400; con plan guardado 409; sin fila nueva/racha.
    expect((await postAction(page, 'skip', {})).status(), 'confirmation_required').toBe(400);
    expect((await postAction(page, 'skip', { confirmed: 'true' })).status(), 'plan_saved').toBe(409);
    snap = await fetchH502(email);
    expect(snap.drafts).toHaveLength(1);
    expect(snap.drafts[0]!.planSkipped).toBe(false);
    expect(snap.drafts[0]!.skipStreak).toBe(0);

    // ---------- A/B/roles/404 ----------
    const otherCtx = await browser.newContext();
    const adminCtx = await browser.newContext();
    const tutorCtx = await browser.newContext();
    const anonCtx = await browser.newContext();
    contexts.push(otherCtx, adminCtx, tutorCtx, anonCtx);
    const otherPage = await otherCtx.newPage();
    await signInWithMagicLink(otherPage, other);
    await otherPage.goto(WRITING_PLAN);
    await expect(otherPage).toHaveURL(/\/app\/writing\/creative$/);
    await expect(otherPage.locator('#writing-plan')).toHaveCount(0);
    expect(
      (
        await postAction(otherPage, 'save', {
          structureId: 'essay-balanced',
          chunkIds: validChunks,
          c1Code: 'GS.CLEFT.WH',
        })
      ).status(),
      'otro learner sin plan → not_eligible',
    ).toBe(409);
    expect(await countDraftsForEmail(other), 'otro no guarda plan').toBe(0);
    const adminPage = await adminCtx.newPage();
    await signInWithMagicLink(adminPage, admin);
    const adminGet = await adminPage.goto(WRITING_PLAN);
    expect(adminGet?.status(), 'admin 403').toBe(403);
    const tutorPage = await tutorCtx.newPage();
    await signInWithMagicLink(tutorPage, tutor);
    const tutorGet = await tutorPage.goto(WRITING_PLAN);
    expect(tutorGet?.status(), 'tutor 403').toBe(403);
    const anonPage = await anonCtx.newPage();
    await anonPage.goto(WRITING_PLAN);
    await expect(anonPage).toHaveURL(/\/sign-in/);
    // El dueño conserva su plan y no aparecen filas ajenas.
    snap = await fetchH502(email);
    expect(snap.drafts).toHaveLength(1);
    expect(snap.drafts[0]!.plan!.chunkIds).toEqual([proposedIds[0], proposedIds[1]]);
    expect(await countDraftsForEmail(other)).toBe(0);

    // axe/scroll/targets (saved).
    await setViewport(page, 1280);
    await expectNoAxeViolations(page, 'H-502 validated @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `H-502 validated @${width}`);
    }
    await setViewport(page, 390);
    await expectNoAxeViolations(page, 'H-502 validated @390');
    await setViewport(page, 1920);
    await expectNoAxeViolations(page, 'H-502 validated @1920');
    await setViewport(page, 1280);
    const backBox = await page.locator('#writing-plan-back').boundingBox();
    expect(backBox).toBeTruthy();
    expect(backBox!.height, 'Back ≥44').toBeGreaterThanOrEqual(44);
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
    for (const address of [email, other, admin, tutor]) {
      await cleanupH502ForEmail(address).catch(() => undefined);
    }
    await cleanupH502Accounts();
  }
});

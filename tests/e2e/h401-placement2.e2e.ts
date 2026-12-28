import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { completeBlock1Vocab, openStage1FromResult } from './helpers/block1';
import { fetchEstimates, fetchPlanOutcome } from './helpers/content-db';
import {
  countEncounterAudio,
  countPlacementBlockForEmail,
  fetchEstimateRows,
  fetchPlacementBlock2,
  fetchPlacementObservationCounts,
  fetchPlacementObservationsForRef,
} from './helpers/h401-db';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInFreshLearner, signInWithMagicLink } from './helpers/placement';
import { STAGE1_PLANS, answerStage1 } from './helpers/stage1';
import { settleUi } from './helpers/signin';

/**
 * H-401 · QA e2e del bloque 2 de la evaluación inicial (CU-02d/02e):
 * `/app/placement/stage2` (C-02 partes 1–5: UoE 1–4 + Reading 5; **Reading 7
 * no se sirve**), `/app/placement/listening` (LX1→LX3→review en la misma ruta;
 * audio máx. 2/extracto controlado en servidor; 3.ª → 409 `no_plays_left`;
 * offline no consume; `?/answer` autosave; `?/submit`; review read-only) y el
 * hub `/app` (`PlacementStart`: `#placement-block2-cta`, bloque 3 →
 * `/app/placement/writing`). **Sin H-402–404/Speaking**; sin score/resultado;
 * sin migración (`result` `placement-block2-v1`); observaciones σ9/σ12 +
 * estimates + CU-59 idempotentes.
 *
 * Contrato: `docs/specs/placement.md` (`0b1b9a5`) + `estados-y-copy` §bloque 2
 * + lead final. Split: la integración de auth (`c1_test`) cubre atomicidad/
 * concurrencia de `?/play`, reglas de estado, RN-44, result/observaciones/
 * estimates/CU-59 y A/B; este e2e cubre el flujo real de UI, 2 plays/recarga/
 * 3.ª/offline, autosave/submit, review read-only/velocidad/reload, hub, IDs,
 * privacidad y axe. No se copian ítems ni claves: las respuestas se eligen
 * desde el DOM (`[data-item-id]`) y no se usan las claves del banco.
 *
 * Baseline c1: usuarios e2e 0, `placement_sessions` block 2/3 0, `audio` 288.
 * `.env` local puede estar `AI_MODE=real` (Pablo): e2e con
 * `AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK=''`. No tocar calibración
 * real ni `c1` audio 288.
 */

const CAMPAIGN = 'h401';
const WRITING = '/app/placement/writing';
const STAGE2 = '/app/placement/stage2';
const LISTENING = '/app/placement/listening';

type Stage1Route = 'easy' | 'hard';

interface PlacementSessionBody {
  placement: {
    nextStep: string;
    completedBlocks: number;
    blocks: Array<{ block: number; status: string; stage2Route?: Stage1Route | null }>;
  };
}

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H401_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

async function ready(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(120);
}

/** Copys de intro que sí contienen “pass or fail” (“There is no pass or fail.”). */
function stripNoVerdictCopy(text: string): string {
  return text.replace(/There is no pass or fail\./gi, '').replace(/no pass or fail/gi, '');
}

/** Sin score/pass/fail/bandas visibles (RN-45; H-401 no muestra resultado). */
async function expectNoScoreOrVerdict(page: Page, screen: string): Promise<void> {
  const text = await page.locator('main#main-content').innerText();
  expect(stripNoVerdictCopy(text), `${screen}: sin pass/fail/score/band`).not.toMatch(
    /\b(pass|fail|score|band|aprobado|reprobado)\b/i,
  );
}

/**
 * `result` del bloque 2 (contrato final product 48ecf93): `version: 1` (número)
 * + `scoringVersion: 'placement-block2-v1'`; respuestas solo en
 * `stage2.answers`/`listening.answers` (sin `stage2_answers`/`listening_answers`).
 */
function expectBlock2Result(result: Record<string, unknown> | null | undefined): void {
  expect(result, 'result block 2').toBeTruthy();
  expect(result!.version, 'result.version numérico').toBe(1);
  expect(result!.scoringVersion, 'result.scoringVersion').toBe('placement-block2-v1');
  expect(result, 'sin stage2_answers duplicado').not.toHaveProperty('stage2_answers');
  expect(result, 'sin listening_answers duplicado').not.toHaveProperty('listening_answers');
}

async function placementSession(page: Page): Promise<PlacementSessionBody> {
  const response = await page.request.get('/api/v1/placement/session');
  expect(response.status(), 'GET /api/v1/placement/session').toBe(200);
  return (await response.json()) as PlacementSessionBody;
}

/**
 * Flujo real del bloque 1 (H-107 helpers): perfil/vocab/PHaVE → etapa 1 con
 * `STAGE1_PLANS` (hard = 8/12 → ruta hard; easy = 7/12 → ruta easy) →
 * resultado H-108 → hub `/app`.
 */
async function completeBlock1AndStage1(page: Page, email: string, route: Stage1Route): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signInFreshLearner(page, email);
  await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/placement\/profile$/);
  await completeBlock1Vocab(page, { minutes: 20 });
  await openStage1FromResult(page);
  await answerStage1(page, STAGE1_PLANS[route]);
  await expect(page).toHaveURL(/\/app\/placement\/result$/);
  await ready(page);
  await page.goto('/app');
  await ready(page);
}

async function expectBlock2Cta(
  page: Page,
  expected: { label: string; href: string },
): Promise<void> {
  const cta = page.locator('#placement-block2-cta');
  await expect(cta, 'CTA bloque 2').toBeVisible();
  await expect(cta).toHaveAttribute('data-block', 'block2');
  await expect(cta).toHaveText(expected.label);
  await expect(cta).toHaveAttribute('href', expected.href);
}

async function expectBlock3Cta(page: Page, href: string): Promise<void> {
  const cta = page.locator('#placement-block3-cta');
  await expect(cta, 'CTA bloque 3').toBeVisible();
  await expect(cta).toHaveAttribute('data-block', 'block3');
  await expect(cta).toHaveText('Continue to Block 3');
  await expect(cta).toHaveAttribute('href', href);
}

function audioFile(name: string): string {
  return path.resolve(process.cwd(), 'content', 'placement', 'audio', name);
}

/** `?/play` en la UI: 200 `{ok,audioUrl,playsLeft,playsUsed}` y botón/contador. */
async function playOnce(page: Page, expectedLeft: number): Promise<void> {
  const responsePromise = page.waitForResponse(
    (response) => response.url().includes('?/play') && response.request().method() === 'POST',
  );
  await page.locator('#listening-audio').click();
  const response = await responsePromise;
  expect(response.status(), '?/play 200').toBe(200);
  // El enhanced form recibe el ActionResult serializado por SvelteKit
  // (`{type:'success',status:200,data:<devalue>}`); no se parsea `data` (devalue):
  // se valida el resultado en el DOM (contador/audio) y que el payload lleve el data URL.
  const raw = (await response.json()) as { type?: string; status?: number; data?: unknown };
  expect(raw.type, '?/play result type').toBe('success');
  expect(raw.status, '?/play result status').toBe(200);
  expect(String(raw.data), '?/play payload con audio data URL').toContain('data:audio');
  await expect(page.locator('#listening-audio')).toHaveAttribute('data-plays-left', String(expectedLeft));
  await expect(page.locator('#listening-plays-left')).toHaveAttribute(
    'data-plays-left',
    String(expectedLeft),
  );
  await expect(page.locator('#listening-plays-left')).toHaveAttribute('role', 'status');
  await page.waitForTimeout(140);
}

/** Selecciona la primera opción de cada pregunta y espera su `?/answer`. */
async function answerListening(page: Page): Promise<string[]> {
  const questions = page.locator('#placement-listening fieldset[data-item-id]');
  const count = await questions.count();
  expect(count, 'preguntas del extracto').toBeGreaterThan(0);
  const itemIds: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const question = questions.nth(index);
    const itemId = await question.getAttribute('data-item-id');
    if (itemId) itemIds.push(itemId);
    const responsePromise = page.waitForResponse(
      (response) =>
        response.url().includes('?/answer') && response.request().method() === 'POST',
    );
    await question.locator('input[type="radio"]').first().check();
    const response = await responsePromise;
    expect(response.status(), `?/answer ${itemId ?? index}`).toBe(200);
  }
  await page.waitForTimeout(120);
  return itemIds;
}

/** Envía el extracto actual y espera a LX3 o a review. */
async function submitListening(page: Page, expected: 'LX3' | 'review'): Promise<void> {
  const responsePromise = page.waitForResponse(
    (response) => response.url().includes('?/submit') && response.request().method() === 'POST',
  );
  await page.locator('#listening-submit').click();
  const response = await responsePromise;
  expect([200, 303], '?/submit').toContain(response.status());
  if (expected === 'LX3') {
    await expect(page.locator('#placement-listening')).toHaveAttribute('data-extract', 'LX3');
    await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'block');
  } else {
    await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'review');
    await expect(page.locator('#placement-review')).toBeVisible();
  }
  await ready(page);
}

interface Stage2PartInfo {
  part: number;
  itemIds: string[];
}

/**
 * Responde una parte de Stage 2 desde el DOM: choice → primera opción;
 * open → texto genérico (sin claves; `skipIndex` deja una vacía para probar
 * que se permite). Devuelve `part` e `itemIds` (estructura, no contenido).
 */
async function answerStage2Part(
  page: Page,
  options: { skipIndex?: number } = {},
): Promise<Stage2PartInfo> {
  const part = Number(await page.locator('#placement-stage2').getAttribute('data-part'));
  const fieldsets = page.locator('#stage2-form fieldset[data-item-id]');
  const count = await fieldsets.count();
  const itemIds: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const fieldset = fieldsets.nth(index);
    const itemId = await fieldset.getAttribute('data-item-id');
    if (itemId) itemIds.push(itemId);
    if (options.skipIndex === index) continue;
    const type = await fieldset.getAttribute('data-item-type');
    if (type === 'choice') {
      const radios = fieldset.locator('input[type="radio"]');
      expect(await radios.count(), `parte ${part}: opciones choice`).toBe(4);
      await radios.first().check();
    } else {
      const input = fieldset
        .locator('textarea, input:not([type="radio"]):not([type="hidden"])')
        .first();
      await input.fill(part === 4 ? 'qa test words' : 'qa');
    }
  }
  return { part, itemIds };
}

async function saveStage2(page: Page, expectedPart: number | 'listening'): Promise<void> {
  await page.locator('#stage2-save').click();
  if (expectedPart === 'listening') {
    await expect(page, 'última parte → listening').toHaveURL(/\/app\/placement\/listening$/);
  } else {
    await expect(page.locator('#placement-stage2')).toHaveAttribute(
      'data-part',
      String(expectedPart),
    );
  }
  await ready(page);
}

async function pauseStage2(page: Page): Promise<void> {
  await page.locator('#stage2-pause').click();
  await expect(page, 'Pause → /app').toHaveURL(/\/app$/);
  await ready(page);
}

async function startBlock2(page: Page): Promise<void> {
  await expectBlock2Cta(page, { label: 'Start Block 2', href: STAGE2 });
  await page.locator('#placement-block2-cta').click();
  await expect(page).toHaveURL(/\/app\/placement\/stage2$/);
  await ready(page);
  await expect(page.locator('#placement-stage2')).toHaveAttribute('data-state', 'stage2');
  await expect(page.locator('#placement-stage2')).toHaveAttribute('data-part', '1');
  await expect(page.locator('#placement-stage2-title')).toHaveText(
    'Stage 2 · Use of English and Reading',
  );
  await expect(page.locator('#stage2-form')).toBeVisible();
}

async function expectNoStage2Keys(page: Page): Promise<void> {
  const html = await page.content();
  const data = await (await page.request.get('/app/placement/stage2/__data.json')).text();
  for (const [label, text] of [
    ['HTML', html],
    ['__data.json', data],
  ] as const) {
    expect(text, `${label} Stage2 sin claves/explicaciones`).not.toMatch(
      /acceptedAnswers|answer_text|answerIndex|answerText|"explanation"|"correctAnswer"/,
    );
  }
}

/** POST de una acción SvelteKit (`x-sveltekit-action`) para probar 409 directos. */
async function postAction(
  page: Page,
  url: string,
  form: Record<string, string>,
): Promise<{ status: number; text: string }> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.post(url, {
    headers: { origin, accept: 'application/json', 'x-sveltekit-action': 'true' },
    form,
  });
  const text = await response.text();
  // `fail(409)` con `x-sveltekit-action`: el estado real puede venir en el JSON.
  let status = response.status();
  try {
    const parsed = JSON.parse(text) as { status?: unknown };
    if (typeof parsed.status === 'number') status = parsed.status;
  } catch {
    // respuesta no JSON: se conserva el HTTP status
  }
  return { status, text };
}

/** Comprueba que las respuestas/puntuaciones de un `[data-review-extract]` no se exponen antes. */
function expectNoBlockAudioOrTranscript(html: string, data: string, transcriptSample: string): void {
  for (const [label, text] of [
    ['HTML bloque', html],
    ['__data.json bloque', data],
  ] as const) {
    expect(text, `${label}: sin data URL de audio`).not.toContain('data:audio');
    expect(text, `${label}: sin audio C-02`).not.toMatch(/lx1\.mp3|lx3\.mp3/);
    expect(text, `${label}: sin transcripción`).not.toContain(transcriptSample);
  }
}

test.describe.configure({ mode: 'serial' });

test.describe('H-401 · bloque 2: Stage 2, Listening ×2, review read-only y hub', () => {
  test('A: Stage 2 (ruta hard, C-02 partes 1–5) — reanudar/pausa/offline, sin claves/score/Reading 7, hub Start/Continue; axe/scroll', async ({
    browser,
  }) => {
    test.setTimeout(900_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-stage2`);
    try {
      await completeBlock1AndStage1(page, email, 'hard');
      const session = await placementSession(page);
      // El API H-107/H-108 conserva `nextStep: 'result'` tras el bloque 1; el hub
      // `/app` es quien ofrece el bloque 2 (contrato H-401 §2). El CTA se asertá abajo.
      expect(session.placement.completedBlocks, 'solo bloque 1 completado').toBe(1);
      await expect(page.locator('#placement-block2-cta')).toBeVisible();
      await expect(page.locator('#placement-block3-cta')).toHaveCount(0);
      const hubText = await page.locator('main#main-content').innerText();
      expect(hubText, 'hub no anuncia Reading 7').not.toMatch(/Reading Parts? 5, 7/);
      await expectNoScoreOrVerdict(page, 'hub tras bloque 1');

      await startBlock2(page);
      const started = await fetchPlacementBlock2(email);
      expect(started, 'sesión block=2 iniciada').toMatchObject({
        status: 'in_progress',
        stage2Route: 'hard',
      });
      expectBlock2Result(started!.result);
      expect(started!.result?.stage2?.route, 'stage2.route hard').toBe('hard');

      // ---------- Parte 1: 3 choice ×4 opciones; progreso dinámico 1/5 ----------
      await expect(page.locator('#stage2-progress')).toHaveAttribute('role', 'progressbar');
      await expect(page.locator('#stage2-progress')).toHaveAttribute('aria-valuemax', '5');
      await expect(page.locator('#stage2-progress')).toHaveAttribute('aria-valuenow', '1');
      await expect(page.locator('#placement-part-title')).toBeVisible();
      const part1 = await answerStage2Part(page);
      expect(part1.part).toBe(1);
      expect(part1.itemIds).toHaveLength(3);
      await expectNoStage2Keys(page);
      await saveStage2(page, 2);
      const afterPart1 = await fetchPlacementBlock2(email);
      expect(Object.keys(afterPart1!.result?.stage2?.answers ?? {}), 'parte 1 guardada').toHaveLength(3);
      expect(afterPart1!.result?.stage2?.currentPart).toBe(2);

      // ---------- Recarga: reanuda parte 2; respuestas de parte 1 siguen guardadas ----------
      await page.reload();
      await ready(page);
      await expect(page.locator('#placement-stage2')).toHaveAttribute('data-part', '2');
      await expect(page.locator('#stage2-progress')).toHaveAttribute('aria-valuenow', '2');
      const fieldsetsPart2 = page.locator('#stage2-form fieldset[data-item-id]');
      expect(await fieldsetsPart2.count(), 'parte 2: 3 open').toBe(3);
      for (let index = 0; index < 3; index += 1) {
        await expect(fieldsetsPart2.nth(index)).toHaveAttribute('data-item-type', 'open');
      }

      // ---------- Axe/scroll Stage 2 (parte 2 open) 320–1920 ----------
      await expectNoAxeViolations(page, 'H-401 Stage 2 @1280');
      await maybeShot(page, 'h401-stage2-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-401 Stage 2 @${width}`);
      }
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-401 Stage 2 @390');
      await maybeShot(page, 'h401-stage2-390');
      await setViewport(page, 1280);
      await page.goto(STAGE2);
      await ready(page);
      await expect(page.locator('#placement-stage2')).toHaveAttribute('data-part', '2');

      // ---------- Offline al guardar: error visible, se conserva lo escrito y se reintenta ----------
      const part2 = await answerStage2Part(page);
      expect(part2.itemIds).toHaveLength(3);
      await ctx.setOffline(true);
      await page.waitForTimeout(150);
      await page.locator('#stage2-save').click();
      await expect(page.locator('#stage2-error')).toBeVisible();
      await expect(page.locator('#stage2-error')).toContainText(
        "We couldn't save your answers. Try again.",
      );
      await expect(page.locator('#placement-stage2')).toHaveAttribute('data-state', 'error');
      await expect(page.locator('#placement-stage2')).toHaveAttribute('data-part', '2');
      const offlineFields = page.locator('#stage2-form fieldset[data-item-id]');
      for (let index = 0; index < 3; index += 1) {
        const value = await offlineFields
          .nth(index)
          .locator('input:not([type="radio"]):not([type="hidden"]), textarea')
          .first()
          .inputValue();
        expect(value, 'respuesta conservada offline').toBeTruthy();
      }
      expect(
        (await fetchPlacementBlock2(email))!.result?.stage2?.currentPart,
        'offline no avanza la parte',
      ).toBe(2);
      await ctx.setOffline(false);
      await page.waitForTimeout(200);
      await saveStage2(page, 3);
      await expect(page.locator('#placement-stage2')).toHaveAttribute('data-state', 'stage2');

      // ---------- Parte 3: open; última respuesta vacía permitida al guardar ----------
      const part3 = await answerStage2Part(page, { skipIndex: 2 });
      expect(part3.itemIds).toHaveLength(3);
      await saveStage2(page, 4);
      const afterPart3 = await fetchPlacementBlock2(email);
      expect(afterPart3!.result?.stage2?.answers?.[part3.itemIds[2]!] ?? '', 'vacía permitida').toBe('');
      expect(afterPart3!.result?.stage2?.currentPart).toBe(4);

      // ---------- Parte 4: 2 open; Pause guarda y vuelve al hub; Continue reanuda con respuestas ----------
      const fieldsetsPart4 = page.locator('#stage2-form fieldset[data-item-id]');
      expect(await fieldsetsPart4.count(), 'parte 4: 2 open').toBe(2);
      for (let index = 0; index < 2; index += 1) {
        await expect(fieldsetsPart4.nth(index)).toHaveAttribute('data-item-type', 'open');
      }
      const part4 = await answerStage2Part(page);
      expect(part4.itemIds).toHaveLength(2);
      await maybeShot(page, 'h401-stage2-1280');
      await pauseStage2(page);
      const afterPause = await fetchPlacementBlock2(email);
      expect(afterPause, 'pausa guarda parte 4 sin avanzar').toMatchObject({
        status: 'in_progress',
      });
      expect(afterPause!.result?.stage2?.currentPart).toBe(4);
      expect(Object.keys(afterPause!.result?.stage2?.answers ?? {}).length, 'respuestas 1–4').toBeGreaterThanOrEqual(10);
      await expectBlock2Cta(page, { label: 'Continue Block 2', href: STAGE2 });
      const sessionPaused = await placementSession(page);
      expect(sessionPaused.placement.completedBlocks, 'bloque 2 en curso').toBe(1);
      await page.locator('#placement-block2-cta').click();
      await expect(page).toHaveURL(/\/app\/placement\/stage2$/);
      await ready(page);
      await expect(page.locator('#placement-stage2')).toHaveAttribute('data-part', '4');
      const resumed = page.locator('#stage2-form fieldset[data-item-id]');
      for (let index = 0; index < 2; index += 1) {
        const value = await resumed
          .nth(index)
          .locator('textarea, input:not([type="radio"]):not([type="hidden"])')
          .first()
          .inputValue();
        expect(value, 'respuesta de parte 4 restaurada').toBe('qa test words');
      }

      // ---------- Guardar 4 → 5; parte 5 choice (Reading 5, 3 ítems) → 303 listening ----------
      await saveStage2(page, 5);
      const fieldsetsPart5 = page.locator('#stage2-form fieldset[data-item-id]');
      expect(await fieldsetsPart5.count(), 'parte 5: 3 choice').toBe(3);
      for (let index = 0; index < 3; index += 1) {
        await expect(fieldsetsPart5.nth(index)).toHaveAttribute('data-item-type', 'choice');
      }
      const part5 = await answerStage2Part(page);
      expect(part5.itemIds).toHaveLength(3);
      await expect(page.locator('#stage2-progress')).toHaveAttribute('aria-valuenow', '5');
      await saveStage2(page, 'listening');
      await expect(page).toHaveURL(/\/app\/placement\/listening$/);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'block');
      expect(await page.locator('#placement-review').count(), 'sin review tras Stage 2').toBe(0);
      expect(
        (await page.locator('main#main-content').innerText()).includes('Block 2 saved.'),
        'sin “Block 2 saved.” tras Stage 2',
      ).toBe(false);

      // ---------- Sin score/pass-fail, sin claves; DB: 5 partes / 14 ítems, stage2 done; hub Continue→listening ----------
      await expectNoScoreOrVerdict(page, 'Listening block');
      const done = await fetchPlacementBlock2(email);
      expect(done, 'Stage 2 entregado; listening aún no').toMatchObject({
        status: 'in_progress',
        stage2Route: 'hard',
      });
      expectBlock2Result(done!.result);
      expect(Object.keys(done!.result?.stage2?.answers ?? {}), '14 ítems C-02 (1–5)').toHaveLength(14);
      expect(done!.result?.stage2?.submittedAt, 'stage2.submittedAt').toBeTruthy();
      expect(done!.result?.listening?.submittedAt ?? null, 'listening sin entregar').toBeNull();
      expect(done!.result?.stage2?.currentPart, 'última parte 5').toBe(5);
      const sessionDone = await placementSession(page);
      expect(sessionDone.placement.completedBlocks, 'bloque 2 aún no completado').toBe(1);
      await page.goto('/app');
      await ready(page);
      await expectBlock2Cta(page, { label: 'Continue Block 2', href: LISTENING });
      await expect(page.locator('#placement-block3-cta')).toHaveCount(0);
      const hubDoneText = await page.locator('main#main-content').innerText();
      expect(hubDoneText, 'hub no anuncia Reading 7').not.toMatch(/Reading Parts? 5, 7/);

      // ---------- Axe/scroll Stage 2 (390/1280/1920) y hub ----------
      await page.goto(STAGE2);
      await ready(page);
      // Stage 2 ya entregado → redirige a Listening.
      await expect(page).toHaveURL(/\/app\/placement\/listening$/);
      await setViewport(page, 390);
      await page.goto('/app');
      await ready(page);
      await expectNoAxeViolations(page, 'H-401 hub block 2 @390');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-401 hub block 2 @${width}`);
      }
      await setViewport(page, 1280);
      await maybeShot(page, 'h401-hub-block2-1280');
      // Stage2 ya no es accesible; la axe de Stage 2 se cubre en el test C (antes de entregar).
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('B: Listening LX1/LX3 ×2 con 3.ª 409 no_plays_left, offline sin consumo, autosave/submit, review read-only/velocidad/reload, Continue y hub completed; observaciones/estimates/CU-59 idempotentes; axe/scroll', async ({
    browser,
  }) => {
    test.setTimeout(900_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-listening`);
    try {
      await completeBlock1AndStage1(page, email, 'easy');
      await expectBlock2Cta(page, { label: 'Start Block 2', href: STAGE2 });
      await startBlock2(page);

      // Stage 2 ruta easy (RN-44): 5 partes, última → listening.
      const started = await fetchPlacementBlock2(email);
      expect(started, 'ruta easy (7/12)').toMatchObject({ status: 'in_progress', stage2Route: 'easy' });
      expect(started!.result?.stage2?.route).toBe('easy');
      const estimateRowsBeforeBlock2 = await fetchEstimateRows(email);
      let lastPart = 0;
      for (let part = 1; part <= 5; part += 1) {
        await expect(page.locator('#placement-stage2')).toHaveAttribute('data-part', String(part));
        const answered = await answerStage2Part(page);
        lastPart = answered.part;
        if (part < 5) {
          await saveStage2(page, part + 1);
        } else {
          await saveStage2(page, 'listening');
        }
      }
      expect(lastPart).toBe(5);
      await expect(page).toHaveURL(/\/app\/placement\/listening$/);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'block');
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-extract', 'LX1');

      // ---------- Bloque LX1: sin transcript/velocidad, sin audio URL en load/__data.json ----------
      await expect(page.locator('#placement-listening-title')).toHaveText('Listening');
      await expect(page.locator('#listening-audio')).toBeVisible();
      await expect(page.locator('#listening-audio')).toHaveText('Play extract');
      await expect(page.locator('#listening-audio')).toHaveAttribute('data-plays-left', '2');
      await expect(page.locator('#listening-plays-left')).toHaveText(/Plays left: 2/);
      await expect(page.locator('#listening-transcript')).toHaveCount(0);
      await expect(page.locator('#listening-review-play-LX1')).toHaveCount(0);
      await expect(page.locator('#listening-review-seek-LX1')).toHaveCount(0);
      await expect(page.locator('#placement-review')).toHaveCount(0);
      expect(await page.locator('#placement-listening details').count(), 'sin <details>').toBe(0);
      const blockHtml = await page.content();
      const blockData = await (await page.request.get('/app/placement/listening/__data.json')).text();
      for (const [label, text] of [
        ['HTML bloque', blockHtml],
        ['__data.json bloque', blockData],
      ] as const) {
        expect(text, `${label}: sin data URL de audio antes de play`).not.toContain('data:audio');
        expect(text, `${label}: sin audio C-02 antes de play`).not.toMatch(/lx1\.mp3|lx3\.mp3/);
      }
      expect(await page.locator('#placement-listening audio[src]').count(), 'audio sin src antes de play').toBe(0);

      // ---------- Axe/scroll del bloque Listening (320–1920) ----------
      await expectNoAxeViolations(page, 'H-401 Listening block @1280');
      await maybeShot(page, 'h401-listening-block-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-401 Listening block @${width}`);
      }
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-401 Listening block @390');
      await setViewport(page, 1280);

      // ---------- Offline: no llama a ?/play (no consume) y muestra Try again ----------
      await ctx.setOffline(true);
      await page.waitForTimeout(200);
      await page.locator('#listening-audio').click();
      await expect(page.locator('#listening-audio-error'), 'offline alert').toBeVisible();
      await expect(page.locator('#listening-audio-error')).toContainText(
        'Audio needs a connection.',
      );
      await expect(page.locator('#listening-audio-retry')).toHaveText('Try again');
      await expect(page.locator('#listening-audio')).toHaveAttribute('data-plays-left', '2');
      await expect(page.locator('#listening-plays-left')).toHaveText(/Plays left: 2/);
      expect(
        (await fetchPlacementBlock2(email))!.result?.listening?.plays?.LX1 ?? 0,
        'offline no consume reproducción',
      ).toBe(0);
      await ctx.setOffline(false);
      await page.waitForTimeout(250);
      const retryPromise = page.waitForResponse(
        (response) => response.url().includes('?/play') && response.request().method() === 'POST',
      );
      await page.locator('#listening-audio-retry').click();
      const retryResponse = await retryPromise;
      expect(retryResponse.status(), 'Try again → ?/play 200').toBe(200);
      await expect(page.locator('#listening-audio')).toHaveAttribute('data-plays-left', '1');
      await expect(page.locator('#listening-audio')).toHaveText('Play again');
      await expect(page.locator('#listening-plays-left')).toHaveText(/1 play left|Plays left: 1/);
      const audioSrc = await page
        .locator('#placement-listening audio')
        .first()
        .evaluate((element) => element.getAttribute('src') ?? '');
      expect(audioSrc, 'audio blob URL tras play (CSP media-src blob:)').toMatch(/^blob:/);
      // Regresión: la CSP (`media-src 'self' blob:`) bloqueaba el data URL y el
      // audio quedaba mudo con MEDIA_ERR_SRC_NOT_SUPPORTED; debe decodificar.
      await expect
        .poll(
          () =>
            page
              .locator('#placement-listening audio')
              .first()
              .evaluate((element) => {
                const a = element as HTMLAudioElement;
                return a.error ? `error:${a.error.code}` : a.readyState >= 2 ? 'ok' : 'loading';
              }),
          { timeout: 8_000 },
        )
        .toBe('ok');
      expect(
        (await fetchPlacementBlock2(email))!.result?.listening?.plays?.LX1,
        'plays LX1 = 1',
      ).toBe(1);

      // ---------- 2.ª reproducción: agotado, disabled “No plays left”; recarga no resetea ----------
      await playOnce(page, 0);
      await expect(page.locator('#listening-audio')).toHaveText('No plays left');
      await expect(page.locator('#listening-audio')).toBeDisabled();
      await expect(page.locator('#listening-plays-left')).toHaveText(/No plays left/);
      await page.reload();
      await ready(page);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-extract', 'LX1');
      await expect(page.locator('#listening-audio')).toHaveAttribute('data-plays-left', '0');
      await expect(page.locator('#listening-audio')).toHaveText('No plays left');
      await expect(page.locator('#listening-audio')).toBeDisabled();
      await expect(page.locator('#listening-plays-left')).toHaveText(/No plays left/);
      expect(
        (await fetchPlacementBlock2(email))!.result?.listening?.plays?.LX1,
        'recarga no resetea plays',
      ).toBe(2);
      // 3.ª directa (aunque el botón esté disabled) → 409 no_plays_left; sin reset.
      const thirdPlay = await postAction(page, `${LISTENING}?/play`, { extractId: 'LX1' });
      expect(thirdPlay.status, '3.ª reproducción → 409').toBe(409);
      expect(thirdPlay.text, '409 no_plays_left').toContain('no_plays_left');
      expect(
        (await fetchPlacementBlock2(email))!.result?.listening?.plays?.LX1,
        '3.ª no incrementa',
      ).toBe(2);

      // ---------- ?/answer autosave; ?/submit LX1 → LX3 ----------
      const lx1ItemIds = await answerListening(page);
      expect(lx1ItemIds.length, 'LX1: 2 preguntas').toBe(2);
      const afterLx1Answers = await fetchPlacementBlock2(email);
      expect(Object.keys(afterLx1Answers!.result?.listening?.answers ?? {}).length, 'autosave LX1').toBe(2);
      expect(afterLx1Answers!.result?.listening?.submittedExtracts ?? [], 'LX1 aún sin submit').toEqual([]);
      await submitListening(page, 'LX3');
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-extract', 'LX3');
      const afterLx1 = await fetchPlacementBlock2(email);
      expect(afterLx1!.result?.listening?.submittedExtracts, 'LX1 entregado').toContain('LX1');
      expect(afterLx1!.result?.listening?.submittedAt ?? null, 'aún no review').toBeNull();

      // ---------- Antes de LX3 no se entra a review (?review=1 → bloque, sin transcript/velocidad) ----------
      await page.goto(`${LISTENING}?review=1`);
      await ready(page);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'block');
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-extract', 'LX3');
      await expect(page.locator('#placement-review')).toHaveCount(0);
      await expect(page.locator('#listening-transcript')).toHaveCount(0);
      await expect(page.locator('#listening-review-play-LX1')).toHaveCount(0);
      await expect(page.locator('#listening-review-seek-LX1')).toHaveCount(0);
      await expect(page.locator('#listening-audio')).toBeVisible();
      await page.goto(LISTENING);
      await ready(page);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-extract', 'LX3');

      // ---------- LX3: 4 preguntas, 2 reproducciones, autosave/submit → review ----------
      await expect(page.locator('#listening-audio')).toHaveAttribute('data-plays-left', '2');
      await expect(page.locator('#listening-audio')).toHaveText('Play extract');
      await playOnce(page, 1);
      await playOnce(page, 0);
      await expect(page.locator('#listening-audio')).toBeDisabled();
      await expect(page.locator('#listening-audio')).toHaveText('No plays left');
      const lx3ItemIds = await answerListening(page);
      expect(lx3ItemIds.length, 'LX3: 4 preguntas').toBe(4);
      await submitListening(page, 'review');
      await expect(page.locator('#placement-review')).toBeVisible();
      await expect(page.locator('#listening-review-status')).toBeVisible();
      await expect(page.locator('#listening-review-status')).toHaveText('Block 2 saved.');
      await expect(page.locator('#listening-review-status')).toHaveAttribute('role', 'status');
      await expect(page.locator('#placement-review-title')).toHaveText('Listening review');

      // ---------- Review: transcript visible (plano), 2 extractos, read-only, sin Pause ----------
      await expect(page.locator('[data-review-extract]')).toHaveCount(2);
      await expect(page.locator('#listening-transcript')).toBeVisible();
      await expect(page.locator('#listening-transcript-2')).toBeVisible();
      const transcriptText = await page.locator('#listening-transcript').innerText();
      expect(transcriptText.trim().length, 'transcript visible no vacío').toBeGreaterThan(20);
      expect(await page.locator('#placement-review details').count(), 'transcript no <details>').toBe(0);
      const reviewHtml = await page.content();
      // H-313: la transcripción de review lleva nombres de hablante en
      // <strong> y turnos separados; el texto ya no es un nodo plano en el
      // HTML. Se comprueba sobre el texto del HTML sin etiquetas (mismo
      // contenido, con los nombres y turnos que pinta la revisión).
      const reviewTextHtml = reviewHtml
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        // H-314 envuelve cada palabra en <button data-word>; quitar etiquetas
        // sin insertar espacios conserva la puntuación y los espacios reales
        // del texto (con espacio se rompería "dishes." / "palabra,").
        .replace(/<[^>]+>/g, '')
        .replace(/&(?:#39|apos);/gi, "'")
        .replace(/&amp;/gi, '&')
        .replace(/\s+/g, ' ')
        .trim();
      // El final del último turno es texto corrido (sin el nombre del
      // hablante ni etiquetas en medio); se usa como sonda estable.
      expect(reviewTextHtml, 'review con transcript').toContain(
        transcriptText.replace(/\s+/g, ' ').trim().slice(-24),
      );
      expectNoBlockAudioOrTranscript(blockHtml, blockData, transcriptText.trim().slice(0, 40));
      await expect(
        page.locator('#placement-review fieldset[data-item-id]'),
        '6 preguntas read-only',
      ).toHaveCount(6);
      const readOnlyRadios = page.locator('#placement-review fieldset[data-item-id] input[type="radio"]');
      expect(await readOnlyRadios.count(), '6 preguntas × 4 opciones read-only').toBe(24);
      for (let index = 0; index < 24; index += 1) {
        await expect(readOnlyRadios.nth(index), `opción ${index} disabled`).toBeDisabled();
      }
      const checkedReadOnly = page.locator('#placement-review fieldset[data-item-id] input[type="radio"]:checked');
      expect(await checkedReadOnly.count(), '6 respuestas marcadas').toBe(6);
      expect(await page.locator('#listening-review-status').getByRole('button').count()).toBe(0);
      // Sin Pause en review (solo el enlace Continue a writing).
      expect(
        await page.locator('#placement-review #stage2-pause, #placement-review #listening-submit').count(),
        'sin Pause/Submit en review',
      ).toBe(0);

      // ---------- Velocidades 0.75×/1×/1.25×; Play/Pause y Start again sin límite; playbackRate ----------
      // H-401 bis (#237): reproductor nuevo por extracto; los IDs viejos se retiraron.
      const speed1 = page.locator('#listening-review-speed-LX1');
      const speed2 = page.locator('#listening-review-speed-LX3');
      const reviewAudio1 = page.locator('#listening-review-audio-LX1');
      const reviewAudio2 = page.locator('#listening-review-audio-LX3');
      await expect(speed1).toHaveValue('1');
      await expect(speed2).toHaveValue('1');
      const optionValues = await speed1.locator('option').evaluateAll((options) =>
        options.map((option) => (option as HTMLOptionElement).value),
      );
      expect(optionValues, 'velocidades').toEqual(['0.75', '1', '1.25']);
      await speed1.selectOption('0.75');
      await page.locator('#listening-review-play-LX1').click();
      await page.waitForTimeout(180);
      await expect(reviewAudio1).toHaveAttribute('src', /^blob:/);
      expect(
        await reviewAudio1.evaluate((element) => (element as HTMLAudioElement).error?.code ?? null),
        'audio de review decodifica',
      ).toBeNull();
      expect(
        await reviewAudio1.evaluate((element) => (element as HTMLAudioElement).playbackRate),
        'playbackRate 0.75',
      ).toBe(0.75);
      // Sin límite: varios Start again en review no deshabilitan ni devuelven 409.
      for (let click = 0; click < 2; click += 1) {
        await page.locator('#listening-review-start-again-LX1').click();
        await page.waitForTimeout(100);
      }
      await expect(page.locator('#listening-review-play-LX1')).toBeEnabled();
      await expect(page.locator('#listening-audio-error')).toHaveCount(0);
      await speed2.selectOption('1.25');
      await page.locator('#listening-review-play-LX3').click();
      await page.waitForTimeout(180);
      expect(
        await reviewAudio2.evaluate((element) => (element as HTMLAudioElement).playbackRate),
        'playbackRate 1.25',
      ).toBe(1.25);

      // ---------- ?/answer, ?/submit, ?/play directos en review → 409 invalid_state; respuestas no cambian ----------
      for (const [label, target] of [
        ['?/answer', `${LISTENING}?/answer`],
        ['?/submit', `${LISTENING}?/submit`],
        ['?/play', `${LISTENING}?/play`],
      ] as const) {
        const result = await postAction(
          page,
          target,
          label === '?/answer'
            ? { extractId: 'LX1', itemId: lx1ItemIds[0]!, option: '2' }
            : { extractId: 'LX3' },
        );
        expect(result.status, `${label} en review → 409`).toBe(409);
        expect(result.text, `${label} invalid_state`).toContain('invalid_state');
      }
      const beforeReload = await fetchPlacementBlock2(email);
      expect(Object.keys(beforeReload!.result?.listening?.answers ?? {}).length, '6 respuestas').toBe(6);
      expect(beforeReload!.result?.listening?.answers?.[lx1ItemIds[0]!], 'respuesta original intacta').toBe('0');

      // ---------- DB: completed, plays 2/2, review, C-02 14+6; observaciones σ9/σ12, estimates, plan ----------
      expect(beforeReload, 'bloque 2 completed').toMatchObject({ status: 'completed' });
      expect(beforeReload!.completedAt, 'completed_at').toBeTruthy();
      expectBlock2Result(beforeReload!.result);
      expect(beforeReload!.result?.stage2?.route).toBe('easy');
      expect(Object.keys(beforeReload!.result?.stage2?.answers ?? {})).toHaveLength(14);
      expect(beforeReload!.result?.stage2?.submittedAt).toBeTruthy();
      expect(beforeReload!.result?.listening?.plays, 'plays 2/2').toEqual({ LX1: 2, LX3: 2 });
      expect(beforeReload!.result?.listening?.answers, '6 respuestas').toHaveProperty(lx3ItemIds[0]!);
      expect(beforeReload!.result?.listening?.submittedExtracts, 'extractos entregados').toEqual([
        'LX1',
        'LX3',
      ]);
      expect(beforeReload!.result?.listening?.submittedAt).toBeTruthy();
      expect(await countPlacementBlockForEmail(email, 2), '1 sesión block=2').toBe(1);
      expect(await countPlacementBlockForEmail(email, 3), 'sin block 3').toBe(0);

      // Observaciones σ9/σ12 del bloque 2: 3 filas (reading/uoe σ9, listening σ12),
      // ref_id = sesión block=2, occurred_at = listening.submittedAt, conversion-v1.
      const block2Observations = await fetchPlacementObservationsForRef(email, beforeReload!.id);
      expect(block2Observations.map((row) => row.skill), 'obs bloque 2: 3 skills').toEqual([
        'listening',
        'reading',
        'use_of_english',
      ]);
      const byObsSkill = Object.fromEntries(block2Observations.map((row) => [row.skill, row]));
      expect(byObsSkill.reading, 'reading σ9').toMatchObject({ sd: 9, rawMax: 9, belowScale: false });
      expect(byObsSkill.use_of_english, 'UoE σ9').toMatchObject({ sd: 9, rawMax: 10, belowScale: false });
      expect(byObsSkill.listening, 'listening σ12').toMatchObject({ sd: 12, rawMax: 6 });
      for (const row of block2Observations) {
        expect(row.source, 'source placement').toBe('placement');
        expect(row.refId, 'ref_id block2').toBe(beforeReload!.id);
        expect(row.conversionVersion, 'conversion_version').toBe('conversion-v1');
        expect(new Date(row.occurredAt).toISOString(), 'occurred_at = listening.submittedAt').toBe(
          new Date(String(beforeReload!.result?.listening?.submittedAt)).toISOString(),
        );
      }
      const obsBefore = await fetchPlacementObservationCounts(email);
      expect(obsBefore.some((row) => row.sd === 9 && row.n >= 1), 'observación Stage2 σ9').toBe(true);
      expect(obsBefore.some((row) => row.sd === 12 && row.n >= 1), 'observación Listening σ12').toBe(true);
      // Estimates: 5 filas nuevas (todas las skills) con computed_at común, además de las de bloque 1.
      const estimateRowsAfterBlock2 = await fetchEstimateRows(email);
      expect(
        estimateRowsAfterBlock2.length,
        '5 estimates nuevas al entregar LX3',
      ).toBe(estimateRowsBeforeBlock2.length + 5);
      const newEstimates = estimateRowsAfterBlock2.slice(estimateRowsBeforeBlock2.length);
      expect(new Set(newEstimates.map((row) => row.skill)), '5 skills estimadas').toEqual(
        new Set(['reading', 'use_of_english', 'writing', 'listening', 'speaking']),
      );
      expect(new Set(newEstimates.map((row) => row.computedAt)).size, 'computed_at común').toBe(1);
      for (const row of newEstimates) {
        expect(row.modelVersion, 'model_version').toBe('estimate-v1');
      }
      const estimatesBefore = await fetchEstimates(email);
      expect(estimatesBefore.listening, 'estimate de listening').toBeTruthy();
      expect(estimatesBefore.listening?.source, 'listening estimate source placement').toBe('placement');
      const planBefore = await fetchPlanOutcome(email);
      expect(planBefore.snapshots.length, 'plan provisional CU-59').toBeGreaterThanOrEqual(1);
      const snapshotIdsBefore = planBefore.snapshots.map((snapshot) => snapshot.id);

      // ---------- Recarga en review mantiene transcript, respuestas y velocidad ----------
      await page.reload();
      await ready(page);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'review');
      await expect(page.locator('#placement-review')).toBeVisible();
      await expect(page.locator('#listening-review-status')).toHaveText('Block 2 saved.');
      await expect(page.locator('#listening-transcript')).toBeVisible();
      await expect(page.locator('#listening-transcript-2')).toBeVisible();
      expect(await page.locator('#placement-review fieldset[data-item-id] input[type="radio"]:checked').count()).toBe(6);
      expect(await page.locator('#placement-review fieldset[data-item-id] input[type="radio"]:disabled').count()).toBe(24);
      await expect(page.locator('#listening-review-speed-LX1'), 'velocidad 0.75 persiste').toHaveValue('0.75');
      await expect(page.locator('#listening-review-speed-LX3'), 'velocidad 1.25 persiste').toHaveValue('1.25');
      await expect(page.locator('#listening-transcript')).toContainText(transcriptText.trim().slice(0, 20));

      // ---------- Idempotencia: re-submit directo 409; observaciones/estimates/plan no se duplican ----------
      const resubmit = await postAction(page, `${LISTENING}?/submit`, { extractId: 'LX3' });
      expect(resubmit.status, 're-submit LX3 → 409').toBe(409);
      expect(resubmit.text).toContain('invalid_state');
      await page.reload();
      await ready(page);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'review');
      const obsAfter = await fetchPlacementObservationCounts(email);
      expect(obsAfter, 'observaciones sin duplicar').toEqual(obsBefore);
      expect((await fetchPlacementObservationsForRef(email, beforeReload!.id)).length, '3 obs bloque 2 tras reload').toBe(3);
      expect((await fetchEstimateRows(email)).length, 'sin 5 estimates extra tras reload').toBe(
        estimateRowsAfterBlock2.length,
      );
      const estimatesAfter = await fetchEstimates(email);
      expect(estimatesAfter.listening?.mean, 'estimates estables').toBe(estimatesBefore.listening?.mean);
      expect(estimatesAfter.listening?.lo).toBe(estimatesBefore.listening?.lo);
      expect(estimatesAfter.listening?.hi).toBe(estimatesBefore.listening?.hi);
      const planAfter = await fetchPlanOutcome(email);
      expect(planAfter.snapshots.map((snapshot) => snapshot.id), 'CU-59 idempotente').toEqual(
        snapshotIdsBefore,
      );

      // ---------- Continue to Block 3 → href a writing (NO navegar; H-402); hub completed ----------
      const continueLink = page.locator('#placement-continue-block3');
      await expect(continueLink).toHaveText('Continue to Block 3');
      await expect(continueLink).toHaveAttribute('href', WRITING);
      await page.goto('/app');
      await ready(page);
      await expectBlock2Cta(page, { label: 'Review Block 2', href: LISTENING });
      await expectBlock3Cta(page, WRITING);
      // `completedBlocks=2`/`nextStep='block3'` se reflejan en el hub (`#placement-block3-cta`
      // y Review Block 2); el API de H-107/H-108 no cambia de forma en H-401.
      await expectNoScoreOrVerdict(page, 'hub completed');
      await expect(page.locator('#placement-review')).toHaveCount(0);

      // ---------- Axe/scroll: Listening block/review y hub ----------
      await page.goto(LISTENING);
      await ready(page);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'review');
      await maybeShot(page, 'h401-listening-review-1280');
      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-401 Listening review @1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-401 Listening review @${width}`);
      }
      await setViewport(page, 390);
      await maybeShot(page, 'h401-listening-review-390');
      await expectNoAxeViolations(page, 'H-401 Listening review @390');
      await setViewport(page, 1280);
      await page.goto('/app');
      await ready(page);
      await maybeShot(page, 'h401-hub-completed-1280');
      await expectNoAxeViolations(page, 'H-401 hub completed @1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-401 hub completed @${width}`);
      }
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('C: guards/roles/privacidad — sin bloque 1 no hay Stage 2/Listening ni CTA; admin/tutor 403; anónimo sign-in; C-02 audio intacto y c1 audio sin cambios; sin claves/score', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctxLearner = await browser.newContext();
    const ctxOther = await browser.newContext();
    const ctxAdmin = await browser.newContext();
    const ctxTutor = await browser.newContext();
    const ctxAnon = await browser.newContext();
    contexts.push(ctxLearner, ctxOther, ctxAdmin, ctxTutor, ctxAnon);
    const page = await ctxLearner.newPage();
    const pageOther = await ctxOther.newPage();
    const pageAdmin = await ctxAdmin.newPage();
    const pageTutor = await ctxTutor.newPage();
    const pageAnon = await ctxAnon.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-guards`);
    const emailOther = await createInvitedAccount('learner', `${CAMPAIGN}-other`);
    const emailAdmin = await createInvitedAccount('admin', `${CAMPAIGN}-admin`);
    const emailTutor = await createInvitedAccount('tutor', `${CAMPAIGN}-tutor`);
    try {
      // C-02 pregrabado (sin grabación del alumno) y c1 audio sin cambios (288 en local;
      // el baseline de CI puede ser 0/1: se captura antes en vez de fijar 288).
      const audioBefore = await countEncounterAudio();
      for (const name of ['lx1.mp3', 'lx3.mp3']) {
        const file = audioFile(name);
        expect(fs.existsSync(file), `C-02 ${name} existe`).toBe(true);
        expect(fs.statSync(file).size, `C-02 ${name} no vacío`).toBeGreaterThan(1000);
      }
      expect(audioBefore, 'audio C-08 baseline capturado').toBeGreaterThanOrEqual(0);

      // Learner sin bloque 1: no hay acceso a Stage 2/Listening; el hub no ofrece bloque 2.
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await signInFreshLearner(page, email);
      // Sin bloque 1, el guard devuelve al paso pendiente del bloque 1 (perfil/vocab/
      // stage1), nunca a Stage 2/Listening (auth: `block1_incomplete`).
      await page.goto(STAGE2);
      await ready(page);
      await expect(page, 'Stage 2 sin bloque 1 → bloque 1').toHaveURL(
        /\/app\/placement\/(profile|vocab|stage1)$/,
      );
      await expect(page.locator('#placement-stage2')).toHaveCount(0);
      await page.goto(LISTENING);
      await ready(page);
      await expect(page, 'Listening sin bloque 1 → bloque 1').toHaveURL(
        /\/app\/placement\/(profile|vocab|stage1)$/,
      );
      await expect(page.locator('#placement-listening')).toHaveCount(0);
      await page.goto('/app');
      await ready(page);
      await expect(page.locator('#placement-block2-cta'), 'sin CTA bloque 2 sin bloque 1').toHaveCount(0);
      await expect(page.locator('#placement-block3-cta')).toHaveCount(0);
      const freshHtml = await page.content();
      for (const forbidden of ['data:audio', 'lx1.mp3', 'lx3.mp3', 'transcript']) {
        expect(freshHtml, `hub inicial sin ${forbidden}`).not.toContain(forbidden);
      }
      await expectNoScoreOrVerdict(page, 'hub inicial');

      // El otro learner (B) no ve datos de A; sus propias rutas exigen su bloque 1.
      await signInFreshLearner(pageOther, emailOther);
      await pageOther.goto(LISTENING);
      await ready(pageOther);
      await expect(pageOther, 'B sin bloque 1 → su bloque 1').toHaveURL(
        /\/app\/placement\/(profile|vocab|stage1)$/,
      );
      const otherHtml = await pageOther.content();
      expect(otherHtml, 'B no ve Placement de A').not.toContain(email);
      expect(await pageOther.locator('#placement-listening').count(), 'B sin listening').toBe(0);
      const otherSession = await placementSession(pageOther);
      expect(otherSession.placement.completedBlocks, 'B completedBlocks 0').toBe(0);

      // Admin/tutor: 403 en Stage 2, Listening y hub; sin bloque 2.
      for (const [label, target, targetEmail] of [
        ['admin', pageAdmin, emailAdmin],
        ['tutor', pageTutor, emailTutor],
      ] as const) {
        await signInWithMagicLink(target, targetEmail);
        await ready(target);
        for (const route of [STAGE2, LISTENING]) {
          const response = await target.goto(route);
          await ready(target);
          expect(response?.status(), `${label} ${route} → 403`).toBe(403);
          expect(await target.locator('#placement-stage2').count(), `${label} sin Stage2`).toBe(0);
          expect(await target.locator('#placement-listening').count(), `${label} sin Listening`).toBe(0);
        }
        const hubResponse = await target.goto('/app');
        await ready(target);
        expect(hubResponse?.status(), `${label} /app → 403`).toBe(403);
        expect(await target.locator('#placement-block2-cta').count(), `${label} sin CTA`).toBe(0);
      }

      // Anónimo: SignIn, sin Stage 2/Listening.
      for (const route of [STAGE2, LISTENING]) {
        await pageAnon.goto(route);
        await ready(pageAnon);
        await expect(pageAnon, `anónimo ${route} → sign-in`).toHaveURL(/\/sign-in/);
        expect(await pageAnon.locator('#placement-stage2').count()).toBe(0);
        expect(await pageAnon.locator('#placement-listening').count()).toBe(0);
        expect(await pageAnon.locator('#placement-review').count()).toBe(0);
      }

      // Axe/scroll del hub inicial y Stage 1 (sin bloque 2) — sin regresiones de layout.
      await setViewport(page, 1280);
      await page.goto('/app');
      await ready(page);
      await expectNoAxeViolations(page, 'H-401 hub inicial @1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-401 hub inicial @${width}`);
      }
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-401 hub inicial @390');
      await setViewport(page, 1280);
      expect(await countEncounterAudio(), 'c1 audio sin cambios (H-210/C-08 intacto)').toBe(audioBefore);
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });
});

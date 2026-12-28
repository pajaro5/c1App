import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { countEncounterAudio } from './helpers/h401-db';
import {
  cleanupPlacementWritingForEmail,
  countPlacementBlock3,
  countPlacementBlock4,
  fetchPlacementWriting,
  setWritingRemaining,
  type C1StructureRef,
} from './helpers/h402-db';
import {
  completeBlock1AndBlock2ToHub,
  continueFromHubToWriting,
  grantLlmTransfer,
  ready,
} from './helpers/h402-flow';
import {
  cleanupWritingArtifactsForEmail,
  fetchEvaluationById,
  fetchEvaluationByAttempt,
  fetchWritingAttemptsForEmail,
  fakeWritingWorkerEnv,
  realWritingWorkerEnv,
  runWritingEvaluationsOnce,
} from './helpers/h411-db';
import { startFakeWritingLlm, type FakeWritingLlm, type FakeWritingResponse } from './helpers/h411-eval';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';

/**
 * H-402 · QA e2e de `/app/placement/writing` (CU-02f; `placement.md` §7,
 * `8d51efb`; estructuras C-07 `5cea5e0`): escribir y ver el resultado en la
 * misma ruta, PW-1 150–180, timer de servidor 25 min **sin autoenvío**, motor
 * H-411 (2 + 3.ª corrida, pending/retry, partial, Low confidence),
 * `llm_transfer` (`not_authorized` → consentir → retry), bandas 0–5 sin
 * total/score/σ/pass-fail, estructuras C1 deterministas usadas/evitadas
 * (13 detectables, 11 W1), bloque 3 `in_progress` (sin “Block 3 saved.”/
 * H-404), `Continue to Speaking` → `/app/placement/speaking` (href; H-403 no
 * implementado), hub intacto.
 *
 * Preludio real H-401 (bloque 1 + Stage 2 + Listening/review) → hub
 * `Continue to Block 3` → Writing. **Sin autoevaluación H-411** (bandas en
 * cuanto completed/partial; `self_assessment=null`). Sin copiar ítems/claves/
 * consigna/ensayos a mensajes: los ensayos son texto genérico con marcador
 * runtime; el prompt/notas se leen del DOM.
 *
 * Split: la integración de auth (c1_test) cubre motor/estructuras/timer/DB/
 * guards/A-B; este e2e cubre UI/flujo real, timer/pausa/recarga/time-up,
 * longitud, offline, not_authorized→retry, bandas/Low confidence/estructuras,
 * pending/partial/3.ª, Continue, hub, axe y privacidad.
 *
 * Baseline c1: e2e 0, block 3 e2e 0, audio 288, calibración real de Pablo (1
 * run) intacta. `.env` local puede estar AI_MODE=real → override
 * `AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK=''`; no se toca `.env`.
 */

const CAMPAIGN = 'h402';
const WRITING = '/app/placement/writing';
const SPEAKING = '/app/placement/speaking';

const ESSAY_WORDS = [
  'Public',
  'transport',
  'plays',
  'an',
  'important',
  'role',
  'in',
  'modern',
  'cities',
  'because',
  'it',
  'reduces',
  'traffic',
  'and',
  'pollution',
  'while',
  'giving',
  'people',
  'a',
  'reliable',
  'way',
  'to',
  'travel',
  'every',
  'day',
  'without',
  'depending',
  'on',
  'private',
  'cars'
];

/** Ensayo genérico de exactamente `count` palabras con un marcador runtime. */
function buildEssay(marker: string, count: number): string {
  return Array.from({ length: count }, (_, index) =>
    index === 0 ? marker : ESSAY_WORDS[index % ESSAY_WORDS.length],
  ).join(' ');
}

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H402_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

/** Copys que contienen “pass or fail” / “score” y no son veredictos visibles. */
function stripWritingCopy(text: string): string {
  return text
    .replace(/There is no pass or fail\./gi, '')
    .replace(/AI evaluation · not an official score/gi, '')
    .replace(/no pass or fail/gi, '')
    // H-316: el `what` de una prioridad puede citar el motivo del feedback
    // ("Band 3 for content."); no es un total/veredicto ni una banda global.
    .replace(/\bBand \d+ for [a-z_]+\./gi, '');
}

async function expectNoScoreOrVerdict(page: Page, screen: string): Promise<void> {
  const text = await page.locator('main#main-content').innerText();
  expect(stripWritingCopy(text), `${screen}: sin total/score/pass/fail/Provisional`).not.toMatch(
    /\b(pass|fail|score|band|aprobado|reprobado|provisional)\b/i,
  );
  expect(text, `${screen}: sin σ`).not.toMatch(/σ\s*(?:15|10)\b/);
}

/** Escribe el borrador en `#writing-draft` y espera a que el contador lo refleje. */
async function fillDraft(page: Page, text: string, words: number): Promise<void> {
  await page.locator('#writing-draft').fill(text);
  await expect(page.locator('#writing-wordcount')).toContainText(`Words: ${words} of 150–180`);
}

/** Guarda con `#writing-save` (manual) y espera a que `?/save` persista el borrador. */
async function saveDraft(page: Page, email: string, text: string): Promise<void> {
  await page.locator('#writing-save').click();
  await expect
    .poll(async () => (await fetchPlacementWriting(email))?.result?.writing?.draft ?? '', {
      timeout: 8_000,
    })
    .toBe(text);
  await page.waitForTimeout(120);
}

/** `?/submit` y espera al estado de la raíz (misma ruta; 303 → load). */
async function submitToState(page: Page, state: string | RegExp): Promise<void> {
  await page.locator('#writing-submit').click();
  await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', state, {
    timeout: 15_000,
  });
  await ready(page);
}

async function runWorker(
  page: Page,
  env: Record<string, string>,
  marker: string,
): Promise<{ requests?: number }> {
  const worker = await runWritingEvaluationsOnce(env);
  expect(worker.status, `worker writing-evaluations exit 0 (${worker.output.slice(-300)})`).toBe(0);
  expect(worker.output, 'worker sin texto del alumno').not.toContain(marker);
  await page.reload();
  await ready(page);
  return {};
}

async function startFake(responses: FakeWritingResponse[]): Promise<FakeWritingLlm> {
  return startFakeWritingLlm({ responses });
}

/** `?/submit` directo con `x-sveltekit-action` (idempotencia/estado). */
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
  let status = response.status();
  try {
    const parsed = JSON.parse(text) as { status?: unknown };
    if (typeof parsed.status === 'number') status = parsed.status;
  } catch {
    // no JSON: HTTP status
  }
  return { status, text };
}

function expectStructureShape(
  structures: C1StructureRef[] | undefined,
  label: string,
): C1StructureRef[] {
  expect(Array.isArray(structures), `${label} array`).toBe(true);
  const list = structures ?? [];
  for (const structure of list) {
    expect(Object.keys(structure).sort(), `${label} shape exacto`).toEqual([
      'code',
      'group',
      'name',
      'seedOrder'
    ]);
    expect(typeof structure.code).toBe('string');
    expect(typeof structure.name).toBe('string');
    expect(structure.name.length).toBeGreaterThan(0);
    expect(['string', 'number'], `${label} group tipo`).toContain(typeof structure.group);
    expect(typeof structure.seedOrder).toBe('number');
  }
  const seedOrders = list.map((structure) => structure.seedOrder);
  expect(seedOrders, `${label} orden seedOrder`).toEqual([...seedOrders].sort((a, b) => a - b));
  return list;
}

/** Comprueba que las listas visibles coinciden con las guardadas en `result`. */
async function expectStructures(
  page: Page,
  email: string,
  options: { allowEmptyUsed?: boolean; allowEmptyAvoided?: boolean } = {},
): Promise<{ used: C1StructureRef[]; avoided: C1StructureRef[] }> {
  const row = await fetchPlacementWriting(email);
  expect(row, 'sesión block=3').toBeTruthy();
  const used = expectStructureShape(row!.result?.writing?.structuresUsed, 'used');
  const avoided = expectStructureShape(row!.result?.writing?.structuresAvoided, 'avoided');
  expect(used.length, 'used ≤ 13').toBeLessThanOrEqual(13);
  expect(avoided.length, 'avoided ≤ 11').toBeLessThanOrEqual(11);
  const usedCodes = new Set(used.map((structure) => structure.code));
  for (const structure of avoided) {
    expect(usedCodes.has(structure.code), `avoided ${structure.code} no está en used`).toBe(false);
  }
  // H-316: el detalle de estructuras vive detrás de More; sin "Group N" y sin
  // la lista larga de estructuras no usadas.
  const more = page.locator('#placement-more');
  await expect(more).toBeVisible();
  if (!(await more.evaluate((el) => (el as HTMLDetailsElement).open)) && (await more.locator('summary').count()) > 0) {
    await more.locator('summary').first().click();
  }
  if (!options.allowEmptyUsed && used.length === 0) {
    await expect(page.locator('#placement-structures-used')).toContainText('None detected.');
  }
  // DOM = DB (mismo orden y códigos); los nombres visibles no son claves de ítems.
  const domUsed = await page
    .locator('#placement-structures-used [data-structure-code]')
    .evaluateAll((items) => items.map((item) => item.getAttribute('data-structure-code')));
  expect(domUsed, 'DOM used = DB used').toEqual(used.map((structure) => structure.code));
  await expect(page.locator('#placement-structures-used')).toContainText('Structures you used');
  await expect(page.locator('#placement-structures-avoided')).toHaveCount(0);
  await expect(more).not.toContainText(/Group \d/);
  return { used, avoided };
}

/** Bandas visibles: 4 criterios 0–5 (o sin banda en partial) y label exacto. */
async function expectBands(
  page: Page,
  expected: { criteria: string[]; noEvidence?: string[] },
): Promise<void> {
  await expect(page.locator('#writing-ai-label')).toHaveText('AI evaluation · not an official score');
  await expect(page.locator('#placement-bands')).toBeVisible();
  const items = page.locator('#placement-bands [data-criterion]');
  await expect(items).toHaveCount(4);
  const criteria = await items.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('data-criterion')),
  );
  expect(new Set(criteria), '4 criterios').toEqual(new Set(expected.criteria));
  const noEvidence = new Set(expected.noEvidence ?? []);
  for (const criterion of expected.criteria) {
    const item = page.locator(`#placement-bands [data-criterion="${criterion}"]`);
    if (noEvidence.has(criterion)) {
      await expect(item).toHaveAttribute('data-no-evidence', 'true');
      await expect(item).not.toHaveAttribute('data-band', /^[0-5]$/);
      await expect(item).toContainText('Not enough evidence yet');
    } else {
      const band = await item.getAttribute('data-band');
      expect(band, `${criterion} banda 0–5`).toMatch(/^[0-5]$/);
      await expect(item).toHaveAttribute('data-no-evidence', 'false');
      await expect(item.locator('[data-band]')).toHaveText(String(band));
    }
  }
  // Sin total/score/pass-fail/Provisional/σ en el resultado; el label sí contiene "score".
  await expectNoScoreOrVerdict(page, 'Writing result');
  expect(await page.locator('#writing-low-confidence').count(), 'Low confidence oculto/presente según estado').toBeLessThanOrEqual(1);
  if (await page.locator('#writing-low-confidence').count()) {
    await expect(page.locator('#writing-low-confidence')).toHaveText('Low confidence');
  }
}

test.describe.configure({ mode: 'serial' });

test.describe('H-402 · PlacementWriting: PW-1, timer 25 min, evaluación H-411, bandas y estructuras C1', () => {
  test('A: flujo real H-401 → Writing; ≥150; sin consentimiento not_authorized (0 LLM/job, sin bandas, estructuras) → consentir + retry → completed/Low confidence/bandas/estructuras; Continue/hub/axe', async ({
    browser,
  }) => {
    test.setTimeout(900_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-writing-a`);
    const stamp = Date.now().toString(36).slice(-6);
    const marker = `h402essa${stamp}`;
    const essay = buildEssay(marker, 160);
    try {
      const audioBefore = await countEncounterAudio();
      await completeBlock1AndBlock2ToHub(page, email, 'hard');
      // Hub H-401 intacto: Review Block 2 + Continue to Block 3 → Writing.
      await expect(page.locator('#placement-block2-cta')).toHaveText('Review Block 2');
      const block2Text = await page.locator('main#main-content').innerText();
      expect(block2Text, 'hub sin “Block 3 saved.”').not.toContain('Block 3 saved.');
      await continueFromHubToWriting(page);

      // ---------- Pantalla de escritura: prompt/notas, borrador, contador, timer, sin autoevaluación ----------
      await expect(page.locator('#placement-writing-title')).toHaveText('Writing · short essay');
      await expect(page.locator('#writing-prompt')).toBeVisible();
      await expect(page.locator('#writing-prompt')).not.toBeEmpty();
      await expect(page.locator('#writing-draft')).toBeVisible();
      await expect(page.locator('#writing-wordcount')).toContainText('Words: 0 of 150–180');
      await expect(page.locator('#writing-hint')).toHaveText('Write at least 150 words.');
      await expect(page.locator('#writing-timer')).toHaveAttribute('role', 'timer');
      await expect(page.locator('#writing-timer')).toHaveAttribute('aria-label', /^Time left: \d+ minutes \d+ seconds$/);
      expect(await page.locator('#writing-timer').getAttribute('aria-live'), 'timer sin aria-live').toBeNull();
      await expect(page.locator('#writing-timer')).toHaveAttribute('data-state', 'running');
      await expect(page.locator('#writing-time-up')).toHaveCount(0);
      expect(await page.locator('#writing-form input[name="attemptId"]').inputValue(), 'attemptId hidden').toMatch(
        /^[0-9a-f-]{36}$/i,
      );
      const attemptId = await page.locator('#writing-form input[name="attemptId"]').inputValue();
      expect(await page.locator('[action="?/self-assessment"]').count(), 'sin autoevaluación').toBe(0);
      expect(await page.locator('#result-self-assessment').count(), 'sin Result H-411').toBe(0);
      await expectNoScoreOrVerdict(page, 'Writing (edición)');

      await fillDraft(page, essay, 160);
      await expect(page.locator('#writing-hint')).toHaveText('Within the target length.');
      await maybeShot(page, 'h402-writing-1280');

      // ---------- ?/submit sin llm_transfer → not_authorized: Attempt+texto, 0 LLM/0 job, sin bandas ----------
      await submitToState(page, 'not_authorized');
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-attempt-id', attemptId);
      await expect(page.locator('#writing-not-authorized')).toBeVisible();
      await expect(page.locator('#writing-not-authorized')).toContainText(
        'AI evaluation is off. You can still save your essay.',
      );
      await maybeShot(page, 'h402-writing-not-authorized-1280');
      await expect(page.locator('#placement-writing-status')).toContainText(
        'AI evaluation is off. You can still save your essay.',
      );
      await expect(page.locator('#placement-bands')).toHaveCount(0);
      await expect(page.locator('#writing-ai-label')).toHaveCount(0);
      await expect(page.locator('#writing-low-confidence')).toHaveCount(0);
      await expect(page.locator('#writing-partial')).toHaveCount(0);
      await expect(page.locator('#placement-continue-speaking')).toHaveAttribute('href', SPEAKING);
      const attemptsAfterNoConsent = await fetchWritingAttemptsForEmail(email);
      expect(attemptsAfterNoConsent, 'Attempt writing guardado sin consentimiento').toHaveLength(1);
      const evaluationAfterNoConsent = await fetchEvaluationByAttempt(attemptId);
      expect(evaluationAfterNoConsent?.status, 'evaluation not_authorized').toBe('not_authorized');
      expect(evaluationAfterNoConsent?.selfAssessment, 'sin autoevaluación').toBeNull();
      expect(evaluationAfterNoConsent?.kind, 'kind writing').toBe('writing');
      expect(evaluationAfterNoConsent?.taskRef, 'task_ref PW-1').toBe('PW-1');
      const structuresNoConsent = await expectStructures(page, email);
      expect(structuresNoConsent.avoided.length, 'avoided W1').toBeLessThanOrEqual(11);
      const block3NoConsent = await fetchPlacementWriting(email);
      expect(block3NoConsent, 'bloque 3 in_progress').toMatchObject({ status: 'in_progress' });
      expect(block3NoConsent!.result?.version, 'result.version').toBe(1);
      expect(block3NoConsent!.result?.scoringVersion, 'scoringVersion').toBe('placement-block3-v1');
      expect(block3NoConsent!.result?.writing?.attemptId).toBe(attemptId);
      expect(block3NoConsent!.result?.writing?.evaluationId).toBe(evaluationAfterNoConsent?.id);
      expect(block3NoConsent!.result?.writing?.submittedAt, 'submittedAt').toBeTruthy();
      expect(block3NoConsent!.result?.writing?.draft, 'texto guardado').toBe(essay);
      await page.goto('/app');
      await ready(page);
      await expect(page.locator('#placement-block2-cta')).toHaveText('Review Block 2');
      await expect(page.locator('#placement-block3-cta')).toHaveText('Continue to Block 3');
      expect((await page.locator('main#main-content').innerText()).includes('Block 3 saved.'), 'hub sin Block 3 saved.').toBe(false);
      await expectNoScoreOrVerdict(page, 'hub con bloque 3 en curso');

      // ---------- Idempotencia: segundo ?/submit con mismo attemptId no duplica Attempt/eval/estructuras ----------
      const again = await postAction(page, `${WRITING}?/submit`, { attemptId, text: essay });
      expect([200, 303], 're-submit idempotente').toContain(again.status);
      expect(await fetchWritingAttemptsForEmail(email), 'sin Attempt duplicado').toHaveLength(1);
      expect(await fetchEvaluationByAttempt(attemptId), 'misma evaluation').toBeTruthy();

      // ---------- Consentir llm_transfer → retry → queued/running → worker fake → completed ----------
      await page.goto(WRITING);
      await ready(page);
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', 'not_authorized');
      await expect(page.locator('#writing-retry')).toHaveCount(0);
      await grantLlmTransfer(page);
      await page.goto(WRITING);
      await ready(page);
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', 'not_authorized');
      await expect(page.locator('#writing-retry')).toBeVisible();
      await page.locator('#writing-retry').click();
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', /^(queued|running)$/);
      await ready(page);
      const fake = await startFake([{ mode: 'valid', bands: [4, 4, 4, 4] }]);
      try {
        await runWorker(page, fakeWritingWorkerEnv(), marker);
        await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', 'completed');
        await expect(page.locator('#placement-writing-status')).toContainText('Your feedback is ready.');
        await expect(page.locator('#writing-ai-label')).toHaveText(
          'AI evaluation · not an official score',
        );
        await expect(page.locator('#writing-low-confidence')).toHaveText('Low confidence');
        await expectBands(page, {
          criteria: ['content', 'communicative_achievement', 'organisation', 'language'],
        });
        await expect(page.locator('#writing-partial')).toHaveCount(0);
        await expect(page.locator('#writing-not-authorized')).toHaveCount(0);
        const completedStructures = await expectStructures(page, email);
        expect(
          completedStructures.used.map((structure) => structure.code),
          'estructuras deterministas (usadas)',
        ).toEqual(structuresNoConsent.used.map((structure) => structure.code));
        expect(
          completedStructures.avoided.map((structure) => structure.code),
          'estructuras deterministas (evitadas)',
        ).toEqual(structuresNoConsent.avoided.map((structure) => structure.code));
        // Continue to Speaking: href; NO se navega (H-403 no implementado).
        await expect(page.locator('#placement-continue-speaking')).toHaveText('Continue to Speaking');
        await expect(page.locator('#placement-continue-speaking')).toHaveAttribute('href', SPEAKING);
        await expect(page.locator('#writing-back')).toHaveText('Back to placement');
        await expect(page.locator('#writing-back')).toHaveAttribute('href', '/app');
        expect(await page.locator('#writing-pause').count(), 'sin Pause en resultado').toBe(0);
        await expectNoScoreOrVerdict(page, 'Writing completed');
        const completedEval = await fetchEvaluationById(evaluationAfterNoConsent!.id);
        expect(completedEval?.status, 'evaluation completed').toBe('completed');
        expect(completedEval?.selfAssessment, 'self_assessment null (sin autoevaluación)').toBeNull();
        expect(completedEval?.lowConfidence, 'Low confidence por calibración').toBe(true);
        expect(completedEval?.lowConfidenceSource).toBe('calibration');
        expect(await countPlacementBlock3(email), '1 sesión block=3').toBe(1);
        expect(await countPlacementBlock4(email), 'sin bloque 4').toBe(0);
        expect((await fetchPlacementWriting(email))?.status, 'bloque 3 no se completa').toBe(
          'in_progress',
        );
        expect((await fetchWritingAttemptsForEmail(email)).length, '1 Attempt').toBe(1);
        expect(await countEncounterAudio(), 'c1 audio sin cambios').toBe(audioBefore);

        // Hub intacto tras completed: Review Block 2 + Continue to Block 3; sin Block 3 saved/Go starting point.
        await page.goto('/app');
        await ready(page);
        await expect(page.locator('#placement-block2-cta')).toHaveText('Review Block 2');
        await expect(page.locator('#placement-block3-cta')).toHaveText('Continue to Block 3');
        const hubText = await page.locator('main#main-content').innerText();
        expect(hubText, 'hub sin “Block 3 saved.”').not.toContain('Block 3 saved.');
        expect(hubText, 'hub sin “Go to your starting point”').not.toContain(
          'Go to your starting point',
        );
        await expectNoScoreOrVerdict(page, 'hub tras Writing');

        // ---------- Axe/scroll Writing (edición) y resultado ----------
        await page.goto(WRITING);
        await ready(page);
        await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', 'completed');
        await maybeShot(page, 'h402-writing-result-1280');
        await expectNoAxeViolations(page, 'H-402 Writing result @1280');
        for (const width of [320, 390, 768, 1280, 1920]) {
          await expectNoHorizontalOverflow(page, width, `H-402 Writing result @${width}`);
        }
        await setViewport(page, 390);
        await maybeShot(page, 'h402-writing-result-390');
        await expectNoAxeViolations(page, 'H-402 Writing result @390');
        await setViewport(page, 1280);
      } finally {
        await fake.close().catch(() => undefined);
      }
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupWritingArtifactsForEmail(email).catch(() => undefined);
      await cleanupPlacementWritingForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('B: timer/pausa→/app/recarga/time-up sin autoenvío/>180 tras deadline/offline; <150 no envía; pending→retry→3.ª dispersa/Low confidence; estructuras; axe', async ({
    browser,
  }) => {
    test.setTimeout(900_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-writing-b`);
    const stamp = Date.now().toString(36).slice(-6);
    const marker = `h402essb${stamp}`;
    const shortEssay = buildEssay(`${marker}short`, 100);
    const longEssay = buildEssay(`${marker}long`, 190);
    const onlineEssay = `${longEssay} offline`;
    const fakes: FakeWritingLlm[] = [];
    try {
      await completeBlock1AndBlock2ToHub(page, email, 'hard');
      await grantLlmTransfer(page);
      await page.goto('/app');
      await ready(page);
      await continueFromHubToWriting(page);

      // ---------- Timer visible (role=timer, sin aria-live por segundo); <150 no envía ----------
      await expect(page.locator('#writing-timer')).toHaveAttribute('role', 'timer');
      await expect(page.locator('#writing-timer')).toHaveAttribute('data-state', 'running');
      const initialRemaining = Number(await page.locator('#writing-timer').getAttribute('data-remaining-ms'));
      expect(initialRemaining, 'timer 25 min').toBeGreaterThan(20 * 60_000);
      expect(initialRemaining).toBeLessThanOrEqual(25 * 60_000);
      expect(await page.locator('#writing-timer').getAttribute('aria-live'), 'timer sin aria-live').toBeNull();
      await page.waitForTimeout(1_300);
      const tickedRemaining = Number(await page.locator('#writing-timer').getAttribute('data-remaining-ms'));
      expect(tickedRemaining, 'timer corre').toBeLessThan(initialRemaining);
      await fillDraft(page, shortEssay, 100);
      await expect(page.locator('#writing-hint')).toHaveText('Write at least 150 words.');
      await page.locator('#writing-submit').click();
      await expect(page.locator('#writing-error')).toContainText('Write at least 150 words.');
      expect(await fetchWritingAttemptsForEmail(email), '<150 no crea Attempt').toHaveLength(0);
      const block3Short = await fetchPlacementWriting(email);
      expect(block3Short!.result?.writing?.evaluationId ?? null, '<150 no crea evaluation').toBeNull();
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', /^(writing|error)$/);

      // ---------- >180 permitido; Pause guarda+detiene y va a /app; hub Continue reanuda con restante ----------
      await fillDraft(page, longEssay, 190);
      await expect(page.locator('#writing-hint')).toHaveText('Over the target length. You can still submit.');
      await page.waitForTimeout(700);
      await page.locator('#writing-pause').click();
      await expect(page, 'Pause → /app').toHaveURL(/\/app$/);
      await ready(page);
      const paused = await fetchPlacementWriting(email);
      expect(paused!.result?.writing?.pausedAt, 'pausedAt guardado').toBeTruthy();
      expect(paused!.result?.writing?.draft, 'borrador guardado al pausar').toBe(longEssay);
      const pausedRemaining = Number(paused!.result?.writing?.remainingMs);
      expect(pausedRemaining, 'restante guardado >0').toBeGreaterThan(0);
      expect(pausedRemaining).toBeLessThan(25 * 60_000);
      await expect(page.locator('#placement-block3-cta')).toHaveText('Continue to Block 3');
      await page.locator('#placement-block3-cta').click();
      await expect(page).toHaveURL(/\/app\/placement\/writing$/);
      await ready(page);
      await expect(page.locator('#writing-draft')).toHaveValue(longEssay);
      await expect(page.locator('#writing-timer')).toHaveAttribute('data-state', 'running');
      const resumedRemaining = Number(await page.locator('#writing-timer').getAttribute('data-remaining-ms'));
      expect(resumedRemaining, 'reanuda con el restante, no 25:00').toBeLessThanOrEqual(pausedRemaining + 2_000);
      expect(resumedRemaining, 'reanuda >0').toBeGreaterThan(0);

      // Recarga: conserva restante y borrador (no reinicia a 25:00 ni lo pierde).
      await page.reload();
      await ready(page);
      await expect(page.locator('#writing-draft')).toHaveValue(longEssay);
      const reloadedRemaining = Number(await page.locator('#writing-timer').getAttribute('data-remaining-ms'));
      expect(reloadedRemaining, 'recarga conserva restante').toBeLessThanOrEqual(resumedRemaining + 2_000);
      expect(reloadedRemaining).toBeGreaterThan(0);
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', 'writing');

      // ---------- Offline: conserva el borrador en el dispositivo y lo guarda al recuperar ----------
      await ctx.setOffline(true);
      await page.waitForTimeout(200);
      await fillDraft(page, onlineEssay, 191);
      await page.locator('#writing-save').click();
      await page.waitForTimeout(250);
      await expect(page.locator('#writing-draft')).toHaveValue(onlineEssay);
      expect(
        (await fetchPlacementWriting(email))!.result?.writing?.draft,
        'offline no persiste en servidor',
      ).toBe(longEssay);
      // Submit offline → #writing-error, conserva texto, no crea Attempt/eval.
      await page.locator('#writing-submit').click();
      await expect(page.locator('#writing-error')).toContainText(
        "We couldn't save your answers. Try again.",
      );
      await expect(page.locator('#writing-draft')).toHaveValue(onlineEssay);
      expect(await fetchWritingAttemptsForEmail(email), 'offline no crea Attempt').toHaveLength(0);
      await ctx.setOffline(false);
      await page.waitForTimeout(300);
      await expect(page.locator('#writing-draft')).toHaveValue(onlineEssay);
      await saveDraft(page, email, onlineEssay);

      // ---------- Time-up: deadline/remaining a 0; aviso role=status; SIN autoenvío; se puede seguir y enviar ----------
      await setWritingRemaining(email, 0);
      await page.reload();
      await ready(page);
      await expect(page.locator('#writing-timer')).toHaveAttribute('data-state', 'expired');
      await expect(page.locator('#writing-time-up')).toBeVisible();
      await expect(page.locator('#writing-time-up')).toHaveAttribute('role', 'status');
      await expect(page.locator('#writing-time-up')).toContainText(
        "Time's up. You can keep writing and submit when you're ready.",
      );
      await page.waitForTimeout(600);
      expect(await fetchWritingAttemptsForEmail(email), 'time-up: sin autoenvío (Attempt)').toHaveLength(0);
      expect(
        (await fetchPlacementWriting(email))!.result?.writing?.evaluationId ?? null,
        'time-up: sin autoenvío (evaluation)',
      ).toBeNull();
      // Se puede seguir escribiendo y enviar tras el deadline (>180).
      await fillDraft(page, longEssay, 190);
      await expect(page.locator('#writing-hint')).toHaveText('Over the target length. You can still submit.');
      await expect(page.locator('#writing-time-up')).toBeVisible();
      await maybeShot(page, 'h402-writing-time-up-1280');

      // ---------- Submit tras deadline → queued → worker proveedor caído → pending → retry → 3.ª dispersa → completed/Low confidence ----------
      const downFake = await startFake([{ mode: 'provider-error' }]);
      fakes.push(downFake);
      await page.locator('#writing-submit').click();
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', /^(queued|running)$/);
      await ready(page);
      await runWorker(page, realWritingWorkerEnv(downFake.url), marker);
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', 'pending');
      await expect(page.locator('#placement-writing-status')).toContainText(
        "We couldn't finish checking your writing. Your writing is safe; try again.",
      );
      await expect(page.locator('#placement-bands')).toHaveCount(0);
      await expect(page.locator('#writing-ai-label')).toHaveCount(0);
      await expect(page.locator('#writing-low-confidence')).toHaveCount(0);
      await expect(page.locator('#writing-retry')).toBeVisible();
      await maybeShot(page, 'h402-writing-pending-1280');
      const pendingStructures = await expectStructures(page, email);
      expect(pendingStructures.avoided.length, 'estructuras visibles en pending').toBeLessThanOrEqual(11);
      const pendingRow = await fetchPlacementWriting(email);
      const evaluationId = pendingRow!.result?.writing?.evaluationId;
      expect(evaluationId, 'evaluation creada').toBeTruthy();
      expect((await fetchEvaluationById(evaluationId!))?.status, 'evaluation pending').toBe('pending');

      // Retry → queued → worker con 2 corridas divergentes + 3.ª → mediana/Low confidence dispersión.
      await page.locator('#writing-retry').click();
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', /^(queued|running)$/);
      await ready(page);
      const divergenceFake = await startFake([
        { mode: 'valid', bands: [5, 5, 5, 5] },
        { mode: 'valid', bands: [2, 2, 2, 2] },
        { mode: 'valid', bands: [4, 4, 4, 4] },
      ]);
      fakes.push(divergenceFake);
      await runWorker(page, realWritingWorkerEnv(divergenceFake.url), marker);
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', 'completed');
      expect(divergenceFake.requests, '3 corridas (tercera por dispersión)').toHaveLength(3);
      await expect(page.locator('#writing-low-confidence')).toHaveText('Low confidence');
      await expectBands(page, {
        criteria: ['content', 'communicative_achievement', 'organisation', 'language'],
      });
      const retried = await fetchEvaluationById(evaluationId!);
      expect(retried?.status, 'evaluation completed tras retry').toBe('completed');
      expect(retried?.lowConfidence, 'Low confidence por dispersión').toBe(true);
      expect(['dispersion', 'both'], 'lowConfidenceSource dispersión/both').toContain(
        retried?.lowConfidenceSource ?? '',
      );
      expect(Array.isArray(retried?.runs) ? (retried!.runs as unknown[]).length : 0, 'runs=3').toBe(3);
      expect(await fetchWritingAttemptsForEmail(email), '1 Attempt pese a retry/3.ª').toHaveLength(1);
      await expect(page.locator('#placement-continue-speaking')).toHaveAttribute('href', SPEAKING);
      await expect(page.locator('#writing-back')).toHaveAttribute('href', '/app');
      expect((await fetchPlacementWriting(email))?.status, 'bloque 3 in_progress').toBe('in_progress');
      expect(await countPlacementBlock4(email), 'sin bloque 4').toBe(0);
      const finalStructures = await expectStructures(page, email);
      expect(
        finalStructures.used.map((structure) => structure.code),
        'estructuras no cambian al reintentar',
      ).toEqual(pendingStructures.used.map((structure) => structure.code));
      await expectNoScoreOrVerdict(page, 'Writing completed (dispersión)');

      // ---------- Axe/scroll resultado (pantalla de resultado incluye bandas+estructuras) ----------
      await maybeShot(page, 'h402-writing-result-dispersion-1280');
      await expectNoAxeViolations(page, 'H-402 Writing result (dispersión) @1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-402 Writing result (dispersión) @${width}`);
      }
    } finally {
      for (const fake of fakes) await fake.close().catch(() => undefined);
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupWritingArtifactsForEmail(email).catch(() => undefined);
      await cleanupPlacementWritingForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('C: partial sin evidencia (bandas disponibles + Not enough evidence yet); guards/roles/A-B/privacidad; sin autoevaluación; Continue y hub intactos; axe', async ({
    browser,
  }) => {
    test.setTimeout(900_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    const ctxOther = await browser.newContext();
    const ctxAdmin = await browser.newContext();
    const ctxTutor = await browser.newContext();
    const ctxAnon = await browser.newContext();
    contexts.push(ctx, ctxOther, ctxAdmin, ctxTutor, ctxAnon);
    const page = await ctx.newPage();
    const pageOther = await ctxOther.newPage();
    const pageAdmin = await ctxAdmin.newPage();
    const pageTutor = await ctxTutor.newPage();
    const pageAnon = await ctxAnon.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-writing-c`);
    const emailOther = await createInvitedAccount('learner', `${CAMPAIGN}-writing-other`);
    const emailAdmin = await createInvitedAccount('admin', `${CAMPAIGN}-writing-admin`);
    const emailTutor = await createInvitedAccount('tutor', `${CAMPAIGN}-writing-tutor`);
    const stamp = Date.now().toString(36).slice(-6);
    const marker = `h402essc${stamp}`;
    const essay = buildEssay(marker, 160);
    const fakes: FakeWritingLlm[] = [];
    try {
      const audioBefore = await countEncounterAudio();
      await completeBlock1AndBlock2ToHub(page, email, 'hard');
      await grantLlmTransfer(page);
      await page.goto('/app');
      await ready(page);
      await continueFromHubToWriting(page);
      await fillDraft(page, essay, 160);

      // ---------- partial: language sin evidencia → 3 bandas + Not enough evidence yet ----------
      const fake = await startFake([
        { mode: 'no-evidence', criterion: 'language', bands: [4, 4, 4, 4] },
      ]);
      fakes.push(fake);
      await page.locator('#writing-submit').click();
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', /^(queued|running)$/);
      await ready(page);
      await runWorker(page, realWritingWorkerEnv(fake.url), marker);
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', 'partial');
      await expect(page.locator('#placement-writing-status')).toContainText('Your feedback is ready.');
      await expect(page.locator('#writing-partial')).toBeVisible();
      await expect(page.locator('#writing-partial')).toContainText("Some criteria don't have enough evidence yet.");
      await expectBands(page, {
        criteria: ['content', 'communicative_achievement', 'organisation', 'language'],
        noEvidence: ['language'],
      });
      await expect(page.locator('#writing-low-confidence')).toHaveText('Low confidence');
      await expect(page.locator('#writing-ai-label')).toHaveText('AI evaluation · not an official score');
      const structures = await expectStructures(page, email);
      expect(structures.avoided.length).toBeLessThanOrEqual(11);
      const row = await fetchPlacementWriting(email);
      const evaluationId = row!.result?.writing?.evaluationId;
      const evaluation = await fetchEvaluationById(evaluationId!);
      expect(evaluation?.status, 'evaluation partial').toBe('partial');
      expect(evaluation?.selfAssessment, 'sin autoevaluación').toBeNull();
      expect(evaluation?.lowConfidence, 'Low confidence').toBe(true);
      expect(await page.locator('#placement-continue-speaking').count(), 'Continue a Speaking visible en partial').toBe(1);
      await expect(page.locator('#placement-continue-speaking')).toHaveAttribute('href', SPEAKING);
      await maybeShot(page, 'h402-writing-result-partial-1280');
      await expectNoScoreOrVerdict(page, 'Writing partial');
      expect(await page.locator('#result-self-assessment').count(), 'sin Result H-411').toBe(0);
      expect(await page.locator('[action="?/self-assessment"]').count(), 'sin ?/self-assessment').toBe(0);
      const selfAssess = await postAction(page, `${WRITING}?/self-assessment`, { score: '3' });
      expect(selfAssess.status, '?/self-assessment no existe').toBeGreaterThanOrEqual(400);
      expect((await fetchEvaluationById(evaluationId!))?.selfAssessment, 'self_assessment null').toBeNull();
      // Hub intacto; bloque 3 no se completa; sin H-404.
      await page.goto('/app');
      await ready(page);
      await expect(page.locator('#placement-block2-cta')).toHaveText('Review Block 2');
      await expect(page.locator('#placement-block3-cta')).toHaveText('Continue to Block 3');
      const hubText = await page.locator('main#main-content').innerText();
      expect(hubText, 'sin “Block 3 saved.”').not.toContain('Block 3 saved.');
      expect(hubText, 'sin “Go to your starting point”').not.toContain('Go to your starting point');
      await expectNoScoreOrVerdict(page, 'hub tras partial');
      expect((await fetchPlacementWriting(email))?.status, 'bloque 3 in_progress').toBe('in_progress');
      expect(await countPlacementBlock3(email), '1 sesión block=3').toBe(1);
      expect(await countPlacementBlock4(email), 'sin bloque 4').toBe(0);

      // ---------- Guards: learner sin bloque 2 → paso pendiente; admin/tutor 403; anónimo sign-in ----------
      await setViewport(page, 1280);
      await pageOther.setViewportSize({ width: 1280, height: 900 });
      await signInWithMagicLink(pageOther, emailOther);
      await ready(pageOther);
      await pageOther.goto(WRITING);
      await ready(pageOther);
      await expect(pageOther, 'Writing sin bloque 1/2 → paso pendiente').toHaveURL(
        /\/app\/placement\/(profile|stage1|stage2|listening)$/,
      );
      await expect(pageOther.locator('#placement-writing')).toHaveCount(0);
      await pageOther.goto('/app');
      await ready(pageOther);
      await expect(pageOther.locator('#placement-block2-cta')).toHaveCount(0);
      const otherSession = await pageOther.request.get('/api/v1/placement/session');
      expect(otherSession.status()).toBe(200);
      const otherBody = await otherSession.text();
      expect(otherBody, 'B no ve el texto/estructuras de A').not.toContain(marker);
      expect(otherBody, 'B no ve evaluación de A').not.toContain(String(evaluationId));
      const otherHtml = await pageOther.content();
      expect(otherHtml, 'B no ve el ensayo de A').not.toContain(marker);

      for (const [label, target, targetEmail] of [
        ['admin', pageAdmin, emailAdmin],
        ['tutor', pageTutor, emailTutor],
      ] as const) {
        await signInWithMagicLink(target, targetEmail);
        await ready(target);
        const response = await target.goto(WRITING);
        await ready(target);
        expect(response?.status(), `${label} Writing → 403`).toBe(403);
        expect(await target.locator('#placement-writing').count(), `${label} sin Writing`).toBe(0);
        const targetHtml = await target.content();
        expect(targetHtml, `${label} no ve el ensayo`).not.toContain(marker);
        expect(targetHtml, `${label} no ve la evaluación`).not.toContain(String(evaluationId));
      }
      await pageAnon.goto(WRITING);
      await ready(pageAnon);
      await expect(pageAnon, 'anónimo Writing → sign-in').toHaveURL(/\/sign-in/);
      expect(await pageAnon.locator('#placement-writing').count()).toBe(0);

      // ---------- Privacidad del dueño: sin claves/ítems/PII; texto solo dueño; Continue/Back; axe ----------
      await page.goto(WRITING);
      await ready(page);
      await expect(page.locator('#placement-writing')).toHaveAttribute('data-state', 'partial');
      const more = page.locator('#placement-more');
      await expect(more).toBeVisible();
      if (!(await more.evaluate((el) => (el as HTMLDetailsElement).open))) {
        await more.locator('summary').first().click();
      }
      await expect(page.locator('#placement-structures-used')).toBeVisible();
      await expect(page.locator('#placement-structures-avoided')).toHaveCount(0);
      await expect(page.locator('#placement-feedback-link')).toBeVisible();
      await expect(page.locator('#placement-continue-speaking')).toHaveAttribute('href', SPEAKING);
      await expect(page.locator('#writing-back')).toHaveAttribute('href', '/app');
      expect(await page.locator('#writing-pause').count(), 'sin Pause en resultado').toBe(0);
      const ownerHtml = await page.content();
      for (const forbidden of ['acceptedAnswers', 'answer_text', 'answerIndex', 'correctAnswer']) {
        expect(ownerHtml, `Writing sin ${forbidden}`).not.toContain(forbidden);
      }
      expect(ownerHtml, 'sin clave LLM').not.toMatch(/test-key-h411|AZURE_SPEECH/);
      const ownerData = await (await page.request.get(`${WRITING}/__data.json`)).text();
      expect(ownerData, 'data del dueño con evaluación/estructuras').toContain('structuresUsed');
      expect(ownerData, 'data del dueño con evaluation').toContain('evaluation');
      expect(ownerData, 'data sin clave LLM').not.toMatch(/test-key-h411|AZURE_SPEECH/);
      // El ensayo es del dueño; no se muestra en admin/tutor/otro (ya comprobado arriba).
      await expectNoAxeViolations(page, 'H-402 Writing partial @1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-402 Writing partial @${width}`);
      }
      await setViewport(page, 390);
      await maybeShot(page, 'h402-writing-result-partial-390');
      await expectNoAxeViolations(page, 'H-402 Writing partial @390');
      await setViewport(page, 1280);
      // Hub intacto y sin bloque 4; c1 audio 288.
      await page.goto('/app');
      await ready(page);
      await expect(page.locator('#placement-block3-cta')).toBeVisible();
      expect(await countEncounterAudio(), 'c1 audio sin cambios').toBe(audioBefore);
    } finally {
      for (const fake of fakes) await fake.close().catch(() => undefined);
      for (const context of contexts) await context.close().catch(() => undefined);
      for (const emailItem of [email, emailOther, emailAdmin, emailTutor]) {
        await cleanupWritingArtifactsForEmail(emailItem).catch(() => undefined);
        await cleanupPlacementWritingForEmail(emailItem).catch(() => undefined);
      }
      await cleanupE2eAccounts();
    }
  });
});

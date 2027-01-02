import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { fetchAttemptsForSense, fetchCaptureItemDetail } from './helpers/h304-db';
import {
  cleanupH307ForEmail,
  countReviewLogsForEmail,
  fetchSentenceFeedbackForEmail
} from './helpers/h307-db';
import {
  grantLlmTransfer,
  onboard,
  openFirstEncounter,
  postAction,
  submitOwnSentenceByFailure,
  waitOwnSentenceOutcome
} from './helpers/h307-flow';
import {
  H307_LLM_BASE_URL,
  startFakeH307Llm,
  type FakeH307Llm
} from './helpers/h307-llm';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';

/**
 * H-309 · e2e de la historia (`ajustes-pruebas-r2.md` §1–2, RN-99/RN-97):
 * tip de naturalidad en `sentence-feedback-v2`, Try again tras minor/incorrect
 * (máx. 2), campo editable solo con la frase del alumno, Attempt append-only
 * `first_encounter_retry` (sin FSRS/dominio/bandas/plan), Good use en reintento
 * correct y servidor que rechaza el tercero.
 *
 * Harness: `playwright.config.ts` arranca el 2.º dev web (5174) con
 * `AI_MODE=real` + `DEEPSEEK_BASE_URL=http://127.0.0.1:5117` + clave `test`;
 * este spec arranca el HTTP falso de `h307-llm.ts` (v2 con `tip`). Sin LLM real
 * ni claves reales. Los datos son sintéticos; nunca se imprimen ítems/frases.
 */
// Permite ejecutar contra el servidor propio 5174 (E2E_BASE_URL=5174) sin saltar;
// sigue saltando en smoke externo (PROD_URL u otro E2E_BASE_URL).
const OWN_BASE = 'http://localhost:5174';
const externalBase = (process.env.E2E_BASE_URL ?? '').replace(/\/+$/, '');
const EXTERNAL = Boolean(process.env.PROD_URL) || (Boolean(externalBase) && externalBase !== OWN_BASE);
const CAMPAIGN = 'h309';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

test.use({ baseURL: 'http://localhost:5174' });
test.describe.configure({ mode: 'serial' });

let fake: FakeH307Llm;

const createdEmails: string[] = [];

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H309_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

async function account(label: string): Promise<string> {
  const email = await createInvitedAccount('learner', label);
  createdEmails.push(email);
  return email;
}

async function expectTarget44(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  expect(box, `${selector} visible con caja`).toBeTruthy();
  expect(box!.height, `${selector} alto ≥44`).toBeGreaterThanOrEqual(44);
  expect(box!.width, `${selector} ancho ≥44`).toBeGreaterThanOrEqual(44);
}

async function cleanupEmail(email: string): Promise<void> {
  await cleanupH307ForEmail(email).catch(() => undefined);
}

test.describe('H-309 · Try again + tip (sentence-feedback-v2)', () => {
  test.beforeAll(async () => {
    if (!EXTERNAL) fake = await startFakeH307Llm();
    expect(H307_LLM_BASE_URL).toContain('127.0.0.1:5117');
  });

  test.afterAll(async () => {
    if (!EXTERNAL) await fake?.close();
    await cleanupE2eAccounts().catch(() => undefined);
  });

  test.beforeEach(async () => {
    test.skip(EXTERNAL, 'H-309 e2e usa el 2.º server local 5174 + HTTP falso 5117; no smoke externo');
    fake.reset();
    createdEmails.length = 0;
  });

  test('A: minor + Tip → Try again (campo = frase del alumno, nunca texto IA) → correct (Good use + Tip); 2 Attempts append-only, sin FSRS/plan; axe', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await account(`${CAMPAIGN}-a`);
    const stamp = Date.now().toString(36).slice(-6);
    const sentence = `They decided to give up the plan after lunch ${stamp}.`;
    const retrySentence = `They decided to give up the plan after lunch quickly ${stamp}.`;
    const tip = { fragment: 'after lunch', note: '"after lunch" is more natural at the end.' };
    const retryTip = { fragment: 'after lunch', note: '"after lunch" sounds more natural at the end.' };
    try {
      await onboard(page, email);
      await grantLlmTransfer(page);
      const beforeReviews = await countReviewLogsForEmail(email);
      const { handle } = await openFirstEncounter(page);
      expect(handle.attemptId).toMatch(UUID);

      fake.queue({ mode: 'valid', verdict: 'minor', example: null, tip });
      await submitOwnSentenceByFailure(page, sentence);
      await waitOwnSentenceOutcome(page, 'result');
      const section = page.locator('#encounter-sentence-feedback');
      await expect(section).toHaveAttribute('data-state', 'result');
      await expect(page.locator('#sentence-feedback-verdict')).toHaveAttribute('data-verdict', 'minor');
      await expect(page.locator('#sentence-feedback-verdict')).toHaveText('Almost there');
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(sentence);
      await expect(page.locator('#sentence-feedback-explanation')).not.toHaveText('');
      await expect(page.locator('#sentence-feedback-example')).toHaveCount(0);
      // Tip aparte, con título Tip, fragmento literal y nota; no cambia veredicto.
      await expect(page.locator('#sentence-feedback-tip')).toBeVisible();
      await expect(page.locator('#sentence-feedback-tip-title')).toHaveText('Tip');
      await expect(page.locator('#sentence-feedback-tip-fragment')).toContainText(tip.fragment);
      await expect(page.locator('#sentence-feedback-tip-note')).toHaveText(tip.note);
      await expect(page.locator('#sentence-feedback-tip')).not.toContainText('Check this');

      // DB: 1 Attempt inicial + 1 feedback con tip v2; sin ReviewLogs.
      const rowsBefore = await fetchSentenceFeedbackForEmail(email);
      expect(rowsBefore).toHaveLength(1);
      expect(rowsBefore[0]).toMatchObject({
        attemptId: handle.attemptId,
        status: 'done',
        verdict: 'minor',
        tipFragment: tip.fragment,
        tipNote: tip.note,
        retryOf: null,
        retryIndex: 0
      });
      expect(rowsBefore[0]!.promptVersion).toMatch(/^sentence-feedback@v2\+/);
      expect(await countReviewLogsForEmail(email)).toBe(beforeReviews);

      // Try again visible + Continue; el editor aún no está abierto.
      // Nota 49: con minor NO hay reescritura directa; Try again + Continue.
      await expect(page.locator('#sentence-feedback-rewrite')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-try-again')).toBeVisible();
      await expect(page.locator('#sentence-feedback-retry-form')).toHaveCount(0);
      await expect(page.locator('#encounter-sentence-feedback-continue')).toBeVisible();
      await expectNoAxeViolations(page, 'H-309 minor + Tip @1280');
      await setViewport(page, 390);
      await expectNoHorizontalOverflow(page, 390, 'H-309 minor + Tip @390');
      await expectNoAxeViolations(page, 'H-309 minor + Tip @390');
      await setViewport(page, 1280);
      await expectTarget44(page, '#sentence-feedback-try-again');
      await expectTarget44(page, '#encounter-sentence-feedback-continue');
      await maybeShot(page, 'h309-minor-tip-1280');

      // Nota 49: con minor, Cancel y Escape cierran el editor y devuelven a Try again.
      await page.locator('#sentence-feedback-try-again').click();
      await expect(page.locator('#sentence-feedback-retry-cancel')).toBeVisible();
      await page.locator('#sentence-feedback-retry-cancel').click();
      await expect(page.locator('#sentence-feedback-retry-form')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-try-again')).toBeVisible();
      await page.locator('#sentence-feedback-try-again').click();
      await expect(page.locator('#sentence-feedback-retry-cancel')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('#sentence-feedback-retry-form')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-try-again')).toBeVisible();
      await page.locator('#sentence-feedback-try-again').click();
      const retryField = page.locator('#sentence-feedback-retry-sentence');
      await expect(retryField).toBeVisible();
      // El campo se rellena con la frase del alumno, nunca con explicación/tip/IA.
      await expect(retryField).toHaveValue(sentence);
      const fieldValue = await retryField.inputValue();
      expect(fieldValue).not.toContain('Almost there');
      expect(fieldValue).not.toContain(tip.note);
      await expect(page.locator('#sentence-feedback-retry-form')).toHaveAttribute(
        'action',
        '?/retry-sentence-feedback'
      );
      await expect(page.locator('#sentence-feedback-retry-submit')).toBeVisible();
      await expectNoAxeViolations(page, 'H-309 retry form @1280');
      await maybeShot(page, 'h309-retry-form-1280');

      await retryField.fill(retrySentence);
      fake.queue({ mode: 'valid', verdict: 'correct', example: null, tip: retryTip });
      await page.locator('#sentence-feedback-retry-submit').click();
      await expect(section).toHaveAttribute('data-verdict', 'correct', { timeout: 30_000 });
      await expect(page.locator('#sentence-feedback-verdict')).toHaveText('Good use');
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(retrySentence);
      await expect(page.locator('#sentence-feedback-tip-fragment')).toContainText(retryTip.fragment);
      await expect(page.locator('#sentence-feedback-tip-note')).toHaveText(retryTip.note);
      // Reintento correct: no hay más Try again; solo Continue.
      await expect(page.locator('#sentence-feedback-try-again')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-retry-form')).toHaveCount(0);
      await expect(page.locator('#encounter-sentence-feedback-continue')).toBeVisible();
      await expectNoAxeViolations(page, 'H-309 Good use @1280');
      await setViewport(page, 390);
      await expectNoHorizontalOverflow(page, 390, 'H-309 Good use @390');
      await expectNoAxeViolations(page, 'H-309 Good use @390');
      await setViewport(page, 1280);
      await maybeShot(page, 'h309-good-use-1280');

      // DB: 2 Attempts append-only (inicial intacto + retry) y 2 feedbacks; sin FSRS/plan.
      const attempts = await fetchAttemptsForSense(email, handle.senseId);
      expect(attempts.map((a) => a.activityType)).toEqual(['first_encounter', 'first_encounter_retry']);
      expect(attempts[0]!.response, 'Attempt inicial intacto').toMatchObject({ personalSentence: sentence });
      expect(attempts[1]!.response, 'frase del reintento en el Attempt nuevo').toMatchObject({
        personalSentence: retrySentence,
        retryOf: handle.attemptId,
        retryIndex: 1
      });
      expect(attempts[1]!.result).toMatchObject({
        firstEncounterRetry: true,
        retryOf: handle.attemptId,
        retryIndex: 1,
        personalSentence: retrySentence
      });
      const rows = await fetchSentenceFeedbackForEmail(email);
      expect(rows).toHaveLength(2);
      const retryRow = rows.find((row) => row.retryIndex === 1);
      expect(retryRow, 'fila del reintento').toMatchObject({
        status: 'done',
        verdict: 'correct',
        retryOf: handle.attemptId,
        tipFragment: retryTip.fragment,
        tipNote: retryTip.note
      });
      expect(retryRow!.attemptId).not.toBe(handle.attemptId);
      expect(rows.find((row) => row.retryIndex === 0), 'fila inicial intacta').toMatchObject({
        verdict: 'minor',
        retryOf: null
      });
      expect(rows.some((row) => JSON.stringify(row).includes(retrySentence) || JSON.stringify(row).includes(sentence))).toBe(
        false
      );
      const items = await fetchCaptureItemDetail(email, handle.senseId);
      expect(items, '1 learner_item de la acepción').toHaveLength(1);
      expect(items[0]).toMatchObject({ masteryState: 'noticed' });
      expect(items[0]!.productiveFsrs, 'sin productiva').toBeNull();
      expect(await countReviewLogsForEmail(email), 'sin ReviewLogs').toBe(beforeReviews);
      expect(fake.requests, '2 llamadas al LLM (inicial + reintento)').toHaveLength(2);
      expect(fake.requests[1]!.learnerSentence, 'la 2.ª llamada usa la frase reescrita por el alumno').toContain(retrySentence);
    } finally {
      await cleanupEmail(email);
      for (const c of contexts) await c.close().catch(() => undefined);
    }
  });

  test('B: máximo 2 reintentos → solo Continue; tercer intento directo 409 no_more_retries y sin Attempt extra; axe', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await account(`${CAMPAIGN}-b`);
    const stamp = Date.now().toString(36).slice(-6);
    const sentence = `They decided to give up the plan after lunch ${stamp}.`;
    const retry1 = `They decided to give up the plan after lunch early ${stamp}.`;
    const retry2 = `They decided to give up the plan after lunch late ${stamp}.`;
    try {
      await onboard(page, email);
      await grantLlmTransfer(page);
      const beforeReviews = await countReviewLogsForEmail(email);
      const { handle } = await openFirstEncounter(page);
      fake.queue({ mode: 'valid', verdict: 'minor', example: null });
      await submitOwnSentenceByFailure(page, sentence);
      await waitOwnSentenceOutcome(page, 'result');
      const section = page.locator('#encounter-sentence-feedback');
      await expect(section).toHaveAttribute('data-verdict', 'minor');
      await expect(page.locator('#sentence-feedback-tip')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-try-again')).toBeVisible();

      // Reintento 1: incorrect.
      await page.locator('#sentence-feedback-try-again').click();
      await page.locator('#sentence-feedback-retry-sentence').fill(retry1);
      fake.queue({ mode: 'valid', verdict: 'incorrect', example: null });
      await page.locator('#sentence-feedback-retry-submit').click();
      await expect(section).toHaveAttribute('data-verdict', 'incorrect', { timeout: 30_000 });
      await expect(page.locator('#sentence-feedback-verdict')).toHaveText('Check this');
      // Nota 49: incorrect muestra la reescritura directa, sin Try again, con la
      // frase del alumno (nunca texto de la IA) y Check again.
      await expect(page.locator('#sentence-feedback-try-again')).toHaveCount(0);
      const directRewrite = page.locator('#sentence-feedback-rewrite');
      await expect(directRewrite).toBeVisible();
      await expect(directRewrite).toHaveAttribute('data-rewrite-direct', 'true');
      await expect(page.locator('#sentence-feedback-retry-cancel')).toHaveCount(0);
      const directField = page.locator('#sentence-feedback-retry-sentence');
      await expect(directField).toHaveValue(retry1);
      await expect(directRewrite).toContainText('Write the corrected sentence');
      await expect(page.locator('#sentence-feedback-retry-submit')).toHaveText('Check again');

      // Reintento 2: minor; se agotan los 2 reintentos (sin Try again directo).
      await directField.fill(retry2);
      fake.queue({ mode: 'valid', verdict: 'minor', example: null });
      await page.locator('#sentence-feedback-retry-submit').click();
      await expect(section).toHaveAttribute('data-verdict', 'minor', { timeout: 30_000 });
      await expect(section).toHaveAttribute('data-state', 'result');
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(retry2);
      await expect(page.locator('#sentence-feedback-try-again')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-retry-form')).toHaveCount(0);
      await expect(page.locator('#encounter-sentence-feedback-continue')).toBeVisible();
      await expectNoAxeViolations(page, 'H-309 límite 2 reintentos @1280');
      await setViewport(page, 390);
      await expectNoHorizontalOverflow(page, 390, 'H-309 límite 2 reintentos @390');
      await expectNoAxeViolations(page, 'H-309 límite 2 reintentos @390');
      await setViewport(page, 1280);
      await maybeShot(page, 'h309-retry-limit-1280');

      const attempts = await fetchAttemptsForSense(email, handle.senseId);
      expect(attempts.map((a) => a.activityType)).toEqual([
        'first_encounter',
        'first_encounter_retry',
        'first_encounter_retry'
      ]);
      const rows = await fetchSentenceFeedbackForEmail(email);
      expect(rows.map((row) => row.retryIndex).sort()).toEqual([0, 1, 2]);
      const retry2Row = rows.find((row) => row.retryIndex === 2)!;
      expect(retry2Row).toMatchObject({
        attemptId: attempts[2]!.id,
        verdict: 'minor',
        retryOf: handle.attemptId
      });

      // Tercero directo (aunque la UI ya no lo ofrece): 409 y sin Attempt/fila extra.
      const thirdAttemptId = crypto.randomUUID();
      const third = await postAction(page, '/app/practice/session?/retry-sentence-feedback', {
        attemptId: thirdAttemptId,
        parentAttemptId: retry2Row.attemptId,
        sentence: retry1
      });
      expect(third.actionStatus, `tercer reintento 409 (${third.httpStatus})`).toBe(409);
      expect(third.text).toContain('no_more_retries');
      const attemptsAfter = await fetchAttemptsForSense(email, handle.senseId);
      expect(attemptsAfter, 'sin Attempt del tercero').toHaveLength(3);
      expect(attemptsAfter.some((a) => a.id === thirdAttemptId)).toBe(false);
      const rowsAfter = await fetchSentenceFeedbackForEmail(email);
      expect(rowsAfter, 'sin feedback del tercero').toHaveLength(3);
      expect(await countReviewLogsForEmail(email)).toBe(beforeReviews);
      expect(fake.requests, '3 llamadas al LLM (inicial + 2 reintentos)').toHaveLength(3);
    } finally {
      await cleanupEmail(email);
      for (const c of contexts) await c.close().catch(() => undefined);
    }
  });

  test('C: incorrect inicial → reescritura directa (sin Try again; prefill del alumno; Check again) → correct Good use; Continue visible', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await account(`${CAMPAIGN}-c`);
    const stamp = Date.now().toString(36).slice(-6);
    const sentence = `They decided to give up the plan after lunch ${stamp}.`;
    const corrected = `They decided to give up the plan quickly after lunch ${stamp}.`;
    try {
      await onboard(page, email);
      await grantLlmTransfer(page);
      const { handle } = await openFirstEncounter(page);
      fake.queue({ mode: 'valid', verdict: 'incorrect', example: null });
      await submitOwnSentenceByFailure(page, sentence);
      await waitOwnSentenceOutcome(page, 'result');
      const section = page.locator('#encounter-sentence-feedback');
      await expect(section).toHaveAttribute('data-state', 'result');
      await expect(page.locator('#sentence-feedback-verdict')).toHaveAttribute('data-verdict', 'incorrect');
      await expect(page.locator('#sentence-feedback-verdict')).toHaveText('Check this');
      // Nota 49: sin Try again; reescritura directa y campo = frase del alumno.
      await expect(page.locator('#sentence-feedback-try-again')).toHaveCount(0);
      const rewrite = page.locator('#sentence-feedback-rewrite');
      await expect(rewrite).toBeVisible();
      await expect(rewrite).toHaveAttribute('data-rewrite-direct', 'true');
      await expect(page.locator('#sentence-feedback-retry-cancel')).toHaveCount(0);
      const field = page.locator('#sentence-feedback-retry-sentence');
      await expect(field).toBeVisible();
      await expect(field).toHaveValue(sentence);
      await expect(field).not.toHaveValue(/Check this|Almost there|Good use/);
      await expect(rewrite).toContainText('Write the corrected sentence');
      await expect(page.locator('#sentence-feedback-retry-submit')).toHaveText('Check again');
      await expect(page.locator('#sentence-feedback-retry-form')).toHaveAttribute(
        'action',
        '?/retry-sentence-feedback'
      );
      await expect(page.locator('#encounter-sentence-feedback-continue')).toBeVisible();
      await expect(page.locator('#encounter-sentence-feedback-continue')).toHaveAttribute(
        'href',
        '/app/practice/session'
      );
      await expectNoAxeViolations(page, 'H-309 direct rewrite @1280');

      fake.queue({ mode: 'valid', verdict: 'correct', example: null });
      await field.fill(corrected);
      await page.locator('#sentence-feedback-retry-submit').click();
      await expect(section).toHaveAttribute('data-verdict', 'correct', { timeout: 30_000 });
      await expect(page.locator('#sentence-feedback-verdict')).toHaveText('Good use');
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(corrected);
      await expect(page.locator('#sentence-feedback-try-again')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-rewrite')).toHaveCount(0);
      await expect(page.locator('#encounter-sentence-feedback-continue')).toBeVisible();
      await expectNoAxeViolations(page, 'H-309 direct rewrite Good use @1280');

      const attempts = await fetchAttemptsForSense(email, handle.senseId);
      expect(attempts.map((a) => a.activityType)).toEqual(['first_encounter', 'first_encounter_retry']);
      expect(attempts[0]!.response).toMatchObject({ personalSentence: sentence });
      expect(attempts[1]!.response).toMatchObject({
        personalSentence: corrected,
        retryOf: handle.attemptId,
        retryIndex: 1
      });
      const rows = await fetchSentenceFeedbackForEmail(email);
      expect(rows).toHaveLength(2);
      expect(rows.find((row) => row.retryIndex === 0)).toMatchObject({ verdict: 'incorrect', retryOf: null });
      expect(rows.find((row) => row.retryIndex === 1)).toMatchObject({ verdict: 'correct', retryOf: handle.attemptId });
      expect(fake.requests, '2 llamadas (inicial + check again)').toHaveLength(2);
      expect(fake.requests[1]!.learnerSentence).toContain(corrected);
    } finally {
      await cleanupEmail(email);
      for (const c of contexts) await c.close().catch(() => undefined);
    }
  });
});

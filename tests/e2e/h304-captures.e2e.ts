import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  fillEncounterAnswer,
  submitEncounter,
} from './helpers/encounter';
import { fetchEncounterAudit } from './helpers/encounter-db';
import {
  cleanupEncounterAuditForEmail,
  cleanupH304Books,
  cleanupH304LearnerData,
  deleteCaptureCards,
  deleteC07ItemsForEmail,
  fetchAttemptsForSense,
  fetchCaptureCard,
  fetchCaptureItemDetail,
  fetchFirstEncounterPendingForEmail,
  localDay,
  nextLocalDay,
  setPendingFor,
  seedHighValueCaptureRuntime,
  seedSameSenseCapture,
} from './helpers/h304-db';
import {
  CAPTURE_CARD_FAKE_KEY,
  runCaptureCardWorker,
  startFakeCaptureLlm,
  type FakeCaptureLlm,
} from './helpers/h304-cards';
import {
  deferPracticeItemsForEmail,
  fetchC07Catalog,
  seedC07Noticed,
} from './helpers/h305-db';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';
import { cleanupRuntimeLexical, fetchContextsForEmail } from './helpers/triage-db';

/**
 * H-304 · QA e2e de la ficha de captura y FirstEncounter de captura (card #208,
 * CU-31; contrato `15330bc`, `primer-encuentro.md` §6, RN-01/RN-02/RN-69):
 * - **Generación worker-first** (job `capture-card`, `pnpm worker --
 *   --capture-cards --once`): on-demand **solo encola** y sirve mínima
 *   (`minimalReason:'not_ready'`), nunca LLM en la request; HTTP falso de
 *   DeepSeek devuelve una ficha `capture-card-v1` (§5.1) y se espía que el LLM
 *   recibe **solo** `{chunk, definition, category}` (nunca la frase del libro,
 *   el título, learner, captureId, senseId ni ids); éxito → ficha compartida
 *   `content.encounter_cards` `source='ai'`/`status='unreviewed'`/
 *   `content_version='capture-card-v1'`, sin `example_context`/frase; la UI
 *   muestra `AI-generated card` + `Report a problem` + `#encounter-context
 *   [data-context-kind="book"]` con la frase del **dueño** y familia/partners.
 * - **Mínima privada**: sin consentimiento (`no_consent`, 0 llamadas/job,
 *   aunque exista ficha compartida), 2 fallos del worker (`not_ready`,
 *   2 peticiones inválidas, sin ficha) o ficha `reported` (`reported`): `Minimal
 *   card` (`#encounter-minimal`), definición + frase del libro + Now You con
 *   hueco; sin AI/report/familia/partners/ejemplo/metáfora/imagen/audio.
 * - **Now You → noticed**: intento `first_encounter`/familia `production`, sin
 *   reprogramar FSRS; `captured→noticed` con receptiva; contexto `book`
 *   reutilizado (`source=captureId`, 1, frase privada); familia/partners de la
 *   ficha; nunca `produced_*`; idempotencia (1 intento/contexto/ítem).
 * - **RN-01 pending** (`learner.first_encounter_pending`, 0020): con
 *   `newEnteredToday` lleno (10) el ítem **sigue `captured`**, Attempt
 *   registrado, sin FSRS; `?/first-encounter` devuelve `{pendingTomorrow:true,
 *   pendingFor}` **sin redirect**; `#encounter-pending` + `#encounter-continue`;
 *   sin cupo al día siguiente sigue pending; con cupo se promueve primero a
 *   `noticed` + receptiva (FSRS) y se borra el pending; no se repite
 *   FirstEncounter; entra en la cola.
 * - **Report** (`?/report` `learnerItemId`): generada AI unreviewed → `reported`
 *   (deja de mostrarse para todos; ítem sigue `captured`; todos pasan a mínima
 *   `reported`; no se regenera); auditoría `content.encounter_reported` sin
 *   PII/frase; la mínima no reporta (`#encounter-report` ausente).
 * - **A/B/privacidad**: B con la misma acepción runtime y consentimiento ve la
 *   ficha generada compartida **sin** la frase de A (su `#encounter-context` es
 *   su propia frase); sin consentimiento ve mínima; admin/tutor/auditoría/
 *   `__data.json` ajeno/URL sin la frase de A.
 * - **Axe/teclado/320–1920** en ficha AI, mínima y pending; PHaVE H-207 y
 *   H-305/C-07 intactos (regresiones aparte).
 *
 * Sin clave real DeepSeek ni ítems/claves del banco: el HTTP falso lee el
 * `{chunk, definition, category}` de la petición y devuelve una ficha sintética;
 * los tokens/frases de libro son fixtures únicos del test. El worker corre con
 * `AI_MODE=real` + base HTTP falsa; la app/dev sigue en `AI_MODE=fake` (on-demand
 * solo encola). Capturas high_value no-PHaVE: fixture directa equivalente al
 * alta H-303 (acepción runtime + ítem `captured` + contexto `book`).
 */

const APP_DB = process.env.DATABASE_URL;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createdEmails: string[] = [];
const createdBookIds: string[] = [];
const createdSenseIds: string[] = [];
const createdTokens: string[] = [];

function stamp(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

async function account(role: 'learner' | 'admin' | 'tutor', label: string): Promise<string> {
  const email = await createInvitedAccount(role, label);
  createdEmails.push(email);
  return email;
}

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H304_SCREENSHOT_DIR;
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

function captureWorkerEnv(baseUrl: string): Record<string, string> {
  return {
    ...process.env,
    DATABASE_URL: APP_DB!,
    AI_MODE: 'real',
    LLM_PROVIDER: 'deepseek',
    DEEPSEEK_API_KEY: CAPTURE_CARD_FAKE_KEY,
    DEEPSEEK_BASE_URL: baseUrl,
    LLM_MODEL: 'deepseek-flash',
    LLM_RETRY_BASE_MS: '1',
    LLM_TIMEOUT_RUBRIC_MS: '5000',
    LLM_TIMEOUT_SHORT_MS: '2000',
  };
}

/** Concede `llm_transfer` por el flujo real (`/consent/llm` → "I agree"). */
async function grantLlmTransfer(page: Page): Promise<void> {
  await page.goto('/consent/llm');
  await ready(page);
  await expect(page.locator('#llm-consent')).toBeVisible();
  await expect(page.locator('#llm-consent-accept')).toHaveText('I agree');
  await page.locator('#llm-consent-accept').click();
  await expect(page).toHaveURL(/\/account$/);
  await ready(page);
}

async function onboard(page: Page, email: string): Promise<void> {
  // `completeBlock1ToToday` ya hace `signInFreshLearner` (H-305 D); no se
  // duplica el sign-in.
  await completeBlock1ToToday(page, email);
  await deferPracticeItemsForEmail(email);
  await ready(page);
}

interface EncounterHandle {
  senseId: string;
  learnerItemId: string;
  captureId: string | null;
  attemptId: string;
}

/** Espera la ficha de captura (sin `data-card-id`; usa `data-sense-id`). */
async function waitCaptureEncounter(page: Page): Promise<EncounterHandle> {
  const article = page.locator('article.first-encounter');
  await expect(article).toBeVisible({ timeout: 30_000 });
  await expect(article).toHaveAttribute('data-encounter-source', 'capture');
  await expect(article.locator('input[name="attemptId"]').first()).toHaveValue(UUID);
  const articleSense = await article.getAttribute('data-sense-id');
  const captureId = await article.getAttribute('data-capture-id');
  const learnerItemId = await article.locator('input[name="learnerItemId"]').first().inputValue();
  const attemptId = await article.locator('input[name="attemptId"]').first().inputValue();
  if (!articleSense) throw new Error('La ficha de captura no expone data-sense-id');
  if (!learnerItemId || !attemptId) throw new Error('Ficha de captura sin learnerItemId/attemptId');
  return { senseId: articleSense, learnerItemId, captureId, attemptId };
}

/**
 * Tras enviar el Now You (o reportar): siguiente ficha/actividad/cierre o
 * estado `pending` de RN-01 (sin redirect). No usa `data-card-id` (captura).
 */
async function waitAfterEncounterSubmit(
  page: Page,
  previousSenseId: string,
): Promise<'pending' | 'next' | 'activity' | 'close'> {
  let outcome: 'pending' | 'next' | 'activity' | 'close' | null = null;
  await expect
    .poll(
      async () => {
        const pendingVisible = await page
          .locator('#encounter-pending')
          .isVisible()
          .catch(() => false);
        if (pendingVisible) {
          outcome = 'pending';
          return 'pending';
        }
        const closeHeading = page.locator('#session-close-title');
        const closeVisible =
          (await closeHeading.first().isVisible().catch(() => false)) ||
          (await page
            .getByRole('heading', { level: 1, name: 'Well done', exact: true })
            .first()
            .isVisible()
            .catch(() => false));
        if (closeVisible) {
          outcome = 'close';
          return 'close';
        }
        const fe = page.locator('article.first-encounter');
        if ((await fe.count().catch(() => 0)) > 0) {
          const sense = await fe.first().getAttribute('data-sense-id').catch(() => null);
          const attempt = await fe
            .first()
            .locator('input[name="attemptId"]')
            .first()
            .inputValue()
            .catch(() => '');
          if (sense && sense !== previousSenseId && UUID.test(attempt)) {
            outcome = 'next';
            return 'next';
          }
        }
        if ((await page.locator('article.activity').count().catch(() => 0)) > 0) {
          outcome = 'activity';
          return 'activity';
        }
        return 'waiting';
      },
      { timeout: 20_000 },
    )
    .not.toBe('waiting');
  if (!outcome) throw new Error('waitAfterEncounterSubmit sin estado');
  return outcome;
}

/** Responde un FirstEncounter con 2 fallos → reveal → copia exacta. */
async function answerEncounterByFailure(
  page: Page,
): Promise<'pending' | 'next' | 'activity' | 'close'> {
  const article = page.locator('article.first-encounter');
  await expect(article).toBeVisible();
  const previousSense = (await article.getAttribute('data-sense-id')) ?? '';
  const feedback = article.locator('#encounter-feedback');
  // 1.er fallo. Si el submit cae antes de hidratar (form nativo → recarga), el
  // intento sigue en 1/2: se reintenta el fallo (mismo estado de cliente).
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
    await settleUi(page);
    await fillEncounterAnswer(page, 'not the missing words');
    await submitEncounter(page);
    await expect(feedback.locator('.alert__title')).toHaveText('Not quite');
    const attemptText = await article
      .locator('#encounter-attempt')
      .innerText()
      .catch(() => '');
    if (attemptText.trim() === 'Attempt 2 of 2') break;
    await page.waitForTimeout(150);
  }
  await expect(article.locator('#encounter-attempt')).toHaveText('Attempt 2 of 2');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
    await settleUi(page);
    await fillEncounterAnswer(page, 'still not the missing words');
    await submitEncounter(page);
    if (await article.locator('#encounter-reveal').isVisible().catch(() => false)) break;
    await page.waitForTimeout(150);
  }
  const reveal = article.locator('#encounter-reveal');
  await expect(reveal, 'tras 2 fallos se muestra la respuesta').toBeVisible();
  const answer = (await article.locator('#encounter-reveal-answer').innerText()).trim();
  expect(answer.length, 'respuesta revelada no vacía').toBeGreaterThan(0);
  await fillEncounterAnswer(page, 'not the revealed answer');
  await submitEncounter(page);
  await expect(article.locator('#encounter-error')).toContainText('Type the answer exactly as shown.');
  await fillEncounterAnswer(page, `${answer}.`);
  await submitEncounter(page);
  return await waitAfterEncounterSubmit(page, previousSense);
}

/** Responde los 4 FirstEncounter PHaVE iniciales (H-207) y vuelve a práctica. */
async function passPhaveFirstEncounters(page: Page, count = 4): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await page.goto('/app/practice/session');
    await ready(page);
    await expect(
      page.locator('article.first-encounter[data-encounter-source="phave"]'),
      `FirstEncounter PHaVE ${index + 1}/${count}`,
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('article.first-encounter').locator('input[name="attemptId"]').first()).toHaveValue(
      UUID,
    );
    await answerEncounterByFailure(page);
  }
  await page.goto('/app/practice/session');
  await ready(page);
}

/** Reporta la ficha de captura AI (diálogo H-207) probando Escape/Cancel. */
async function reportCaptureCard(
  page: Page,
  options: { testEscapeAndCancel?: boolean } = {},
): Promise<void> {
  const reportButton = page.locator('#encounter-report');
  await expect(reportButton, 'Report a problem en ficha AI').toBeVisible();
  await reportButton.click();
  const confirm = page.locator('#encounter-report-confirm');
  await expect(confirm).toBeVisible();
  await expect(confirm).toHaveAttribute('role', 'group');
  await expect(page.locator('#encounter-report-title')).toHaveText('Report this card?');
  await expect(page.locator('#encounter-report-cancel')).toBeFocused();
  if (options.testEscapeAndCancel) {
    await page.keyboard.press('Escape');
    await expect(confirm).toHaveCount(0);
    await expect(reportButton).toBeFocused();
    await reportButton.click();
    await expect(confirm).toBeVisible();
    await page.locator('#encounter-report-cancel').click();
    await expect(confirm).toHaveCount(0);
    await expect(reportButton).toBeFocused();
    await reportButton.click();
    await expect(confirm).toBeVisible();
  }
  await page.locator('#encounter-report-submit').click();
  await expect(confirm).toHaveCount(0, { timeout: 20_000 });
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(200);
}

async function bodyAndData(page: Page, route: string): Promise<{ html: string; data: string }> {
  const navigation = await page.goto(route);
  expect(navigation?.status(), `${route} responde`).toBeLessThan(400);
  await ready(page);
  const html = await page.content();
  const dataResponse = await page.request.get(`${route}/__data.json`);
  const data = (await dataResponse.text()).slice(0, 500_000);
  return { html, data };
}

test.describe.configure({ mode: 'serial' });

test.describe('H-304 · ficha de captura, FirstEncounter, Now You, familia, report y RN-01 pending', () => {
  test('A: generación worker-first (HTTP falso/payload 3 campos), mínima sin consentimiento/2 fallos, Now You→noticed/contexto/familia, report→reported, A/B y privacidad', async ({
    browser,
  }) => {
    test.setTimeout(900_000);
    expect(APP_DB, 'DATABASE_URL').toBeTruthy();
    const contexts: BrowserContext[] = [];
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    const emails: string[] = [];
    const books: string[] = [];
    const senseIds: string[] = [];
    const tokens: string[] = [];
    const s = stamp();
    const tokenG = `qah304g${s}`;
    const tokenC = tokenG;
    const tokenB = tokenG;
    const tokenF = `qah304f${s}`;
    const sentenceG = `They were ${tokenG} to sign the agreement.`;
    const sentenceC = `The committee seemed ${tokenC} after the long debate.`;
    const sentenceB = `She felt ${tokenB} before the interview.`;
    const sentenceF = `The manager was ${tokenF} to change the plan.`;
    const definition = 'unwilling and hesitant to do something';

    const emailG = await account('learner', 'h304-captures-g');
    const emailC = await account('learner', 'h304-captures-c');
    const emailB = await account('learner', 'h304-captures-b');
    const emailF = await account('learner', 'h304-captures-f');
    const emailAdmin = await account('admin', 'h304-captures-admin');
    const emailTutor = await account('tutor', 'h304-captures-tutor');
    emails.push(emailG, emailC, emailB, emailF, emailAdmin, emailTutor);

    try {
      // ================= G: generación worker-first + Now You → noticed =================
      await onboard(page, emailG);
      await grantLlmTransfer(page);
      const seededG = await seedHighValueCaptureRuntime(emailG, {
        token: tokenG,
        sentence: sentenceG,
        definition,
      });
      books.push(seededG.bookId);
      senseIds.push(seededG.senseId);
      tokens.push(tokenG);

      // On-demand: 4 FirstEncounter PHaVE primero; la captura sirve mínima
      // `not_ready` y solo encola (sin LLM en la request).
      await passPhaveFirstEncounters(page);
      const pendingG = await waitCaptureEncounter(page);
      expect(pendingG.senseId, 'sense de la captura G').toBe(seededG.senseId);
      const root = page.locator('article.first-encounter');
      await expect(root).toHaveAttribute('data-card-source', 'minimal');
      await expect(root).toHaveAttribute('data-generation-state', 'minimal');
      await expect(root).toHaveAttribute('data-minimal-reason', 'not_ready');
      await expect(root).toHaveAttribute('data-pending-tomorrow', 'false');
      await expect(root).toHaveAttribute('data-capture-id', seededG.captureId);
      await expect(root).toHaveAttribute('data-learner-item', seededG.learnerItemId);
      await expect(page.locator('#encounter-minimal')).toHaveText('Minimal card');
      await expect(page.locator('#encounter-ai')).toHaveCount(0);
      await expect(page.locator('#encounter-report')).toHaveCount(0);
      await expect(page.locator('#encounter-family')).toHaveCount(0);
      await expect(page.locator('#encounter-partners')).toHaveCount(0);
      const ctxMinG = page.locator('#encounter-context');
      await expect(ctxMinG).toHaveAttribute('data-context-kind', 'book');
      await expect(ctxMinG).toContainText(sentenceG);
      await expect(page.locator('#now-you-sentence')).toContainText('____');
      expect(await fetchCaptureCard(seededG.senseId), 'sin ficha antes del worker').toBeNull();

      // Worker con HTTP falso: una petición, solo {chunk, definition, category}.
      const fakeValid: FakeCaptureLlm = await startFakeCaptureLlm({ mode: 'valid' });
      try {
        expect(fakeValid.requests, 'on-demand no llamó al LLM').toHaveLength(0);
        const worker = await runCaptureCardWorker(captureWorkerEnv(fakeValid.url));
        expect(worker.status, 'worker capture-card exit 0').toBe(0);
        expect(fakeValid.requests, 'una petición al LLM').toHaveLength(1);
        const request = fakeValid.requests[0]!;
        expect(request.method).toBe('POST');
        expect(request.url).toMatch(/\/chat\/completions$/);
        expect(String(request.headers.authorization ?? '')).toBe(`Bearer ${CAPTURE_CARD_FAKE_KEY}`);
        expect(String(request.headers['content-type'] ?? '')).toContain('application/json');
        expect(request.body.model).toBe('deepseek-flash');
        expect(request.body.temperature).toBe(0.2);
        expect(request.body.response_format).toEqual({ type: 'json_object' });
        expect(request.body.stream).toBe(false);
        const messages = request.body.messages as Array<{ role?: string; content?: string }>;
        expect(Array.isArray(messages), 'messages').toBe(true);
        expect(messages.length, 'system + user').toBeGreaterThanOrEqual(2);
        expect(messages.some((m) => m.role === 'system'), 'system').toBe(true);
        expect(messages.some((m) => m.role === 'user'), 'user').toBe(true);
        expect(Object.keys(request.input ?? {}).sort(), 'input LLM solo 3 campos').toEqual([
          'category',
          'chunk',
          'definition',
        ]);
        expect(request.input?.chunk, 'chunk').toBe(tokenG);
        expect(request.input?.category, 'categoría').toBe('adjective');
        expect(request.input?.definition, 'definición').toBe(definition);
        for (const forbidden of [sentenceG, seededG.bookTitle, tokenG, emailG]) {
          // El token/chunk SÍ puede ir como chunk; la frase, el título, el email y los ids no.
          if (forbidden === tokenG) continue;
          expect(request.promptText, `prompt sin ${forbidden.slice(0, 22)}`).not.toContain(forbidden);
          expect(request.rawBody, `body sin ${forbidden.slice(0, 22)}`).not.toContain(forbidden);
        }
        for (const forbidden of [seededG.captureId, seededG.senseId, seededG.learnerItemId, seededG.lexicalItemId, emailG]) {
          expect(request.promptText).not.toContain(forbidden);
          expect(request.rawBody).not.toContain(forbidden);
        }
        expect(worker.output, 'worker sin clave').not.toContain(CAPTURE_CARD_FAKE_KEY);
        expect(worker.output, 'worker sin frase privada').not.toContain(sentenceG);
      } finally {
        await fakeValid.close();
      }

      // Ficha compartida: ai/unreviewed/capture-card-v1, sin frase ni PII.
      const cardG = await fetchCaptureCard(seededG.senseId);
      expect(cardG, 'ficha generada en content.encounter_cards').toBeTruthy();
      expect(cardG).toMatchObject({
        source: 'ai',
        status: 'unreviewed',
        contentVersion: 'capture-card-v1',
        exampleContext: null,
        ipa: null,
        usagePct: null,
        imageKey: null,
        audioKey: null,
      });
      expect(cardG!.form).toBe(tokenG);
      expect(cardG!.definition).toBe(definition);
      expect(cardG!.partners.length, 'partners 2–3').toBeGreaterThanOrEqual(2);
      expect(cardG!.family, 'family de la ficha').toEqual(expect.arrayContaining(['reluctance', 'reluctantly']));
      const cardJson = JSON.stringify(cardG);
      expect(cardJson, 'ficha sin frase del libro').not.toContain(sentenceG);
      expect(cardJson, 'ficha sin título del libro').not.toContain(seededG.bookTitle);
      expect(cardJson, 'ficha sin learner/email').not.toContain(emailG);

      // Recargar: la siguiente carga usa la ficha lista (AI-generated + report).
      await page.goto('/app/practice/session');
      await ready(page);
      const readyG = await waitCaptureEncounter(page);
      expect(readyG.senseId).toBe(seededG.senseId);
      await expect(root).toHaveAttribute('data-card-source', 'ai');
      await expect(root).toHaveAttribute('data-card-status', 'unreviewed');
      await expect(root).toHaveAttribute('data-generation-state', 'ready');
      // En ficha lista no hay motivo de mínima (Svelte puede renderizar "null").
      await expect(root).not.toHaveAttribute(
        'data-minimal-reason',
        /^(no_consent|not_ready|reported|llm_unavailable)$/,
      );
      await expect(root).toHaveAttribute('data-pending-tomorrow', 'false');
      await expect(page.locator('#encounter-minimal')).toHaveCount(0);
      await expect(page.locator('#encounter-ai')).toHaveText('AI-generated card');
      await expect(page.locator('#encounter-report')).toBeVisible();
      await expect(page.locator('#encounter-context')).toHaveAttribute('data-context-kind', 'book');
      await expect(page.locator('#encounter-context')).toContainText(sentenceG);
      await expect(page.locator('#encounter-form')).toHaveText(tokenG);
      await expect(page.locator('#encounter-definition')).toContainText(definition);
      await expect(page.locator('#encounter-other-register')).toBeVisible();
      await expect(page.locator('#encounter-partners')).toBeVisible();
      await expect(page.locator('#encounter-family')).toContainText('reluctance');
      await expect(page.locator('#encounter-ipa')).toHaveCount(0);
      await expect(page.locator('#encounter-usage')).toHaveCount(0);
      await expect(page.locator('#encounter-audio')).toHaveCount(0);
      await expect(page.locator('#encounter-image')).toHaveCount(0);
      const ownerHtml = await page.content();
      expect(ownerHtml, 'ficha AI sin clave').not.toContain(CAPTURE_CARD_FAKE_KEY);
      expect(ownerHtml, 'URL sin frase').not.toContain(encodeURIComponent(sentenceG));
      expect(page.url()).not.toContain('qah304');

      // Axe/scroll/teclado en la ficha AI de captura.
      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-304 ficha AI @1280');
      await maybeShot(page, 'h304-ai-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-304 ficha AI @${width}`);
      }
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-304 ficha AI @390');
      await maybeShot(page, 'h304-ai-390');
      await setViewport(page, 1280);

      // Now You → noticed (nunca produced_*), contexto book reutilizado y familia.
      const gOutcome = await answerEncounterByFailure(page);
      expect(['next', 'activity', 'close'], `avance tras completar G (${gOutcome})`).toContain(gOutcome);
      const itemG = await fetchCaptureItemDetail(emailG, seededG.senseId);
      expect(itemG, 'ítem de la captura G').toHaveLength(1);
      expect(itemG[0]).toMatchObject({
        masteryState: 'noticed',
        origin: 'capture',
        captureId: seededG.captureId,
      });
      expect(['produced_cued', 'produced_free', 'transferred']).not.toContain(itemG[0]!.masteryState);
      expect(itemG[0]!.receptiveFsrs, 'receptiva creada al pasar a noticed').toBeTruthy();
      expect(itemG[0]!.productiveFsrs, 'productiva null (no produced_*)').toBeNull();
      expect(itemG[0]!.receptiveFsrs, 'receptiva con reps').toMatchObject({ reps: expect.any(Number) });
      const attemptsG = await fetchAttemptsForSense(emailG, seededG.senseId);
      expect(attemptsG, '1 intento first_encounter').toHaveLength(1);
      expect(attemptsG[0]).toMatchObject({ activityType: 'first_encounter', family: 'production' });
      expect(attemptsG[0]!.result?.pendingTomorrow, 'G no pending').not.toBe(true);
      const contextsG = await fetchContextsForEmail(emailG);
      const bookCtxG = contextsG.filter((ctx) => ctx.source === seededG.captureId);
      expect(bookCtxG, 'contexto book único source=captureId').toHaveLength(1);
      expect(bookCtxG[0]).toMatchObject({ kind: 'book', text: sentenceG, source: seededG.captureId });
      expect(contextsG.filter((ctx) => ctx.kind === 'book'), '1 contexto book (sin duplicar)').toHaveLength(1);
      // Idempotencia: recargar no repite FirstEncounter ni duplica item/contexto/intento.
      await page.goto('/app/practice/session');
      await ready(page);
      await expect(
        page.locator(`article.first-encounter[data-sense-id="${seededG.senseId}"]`),
        'G ya no repite FirstEncounter',
      ).toHaveCount(0);
      expect(await fetchCaptureItemDetail(emailG, seededG.senseId)).toHaveLength(1);
      expect((await fetchContextsForEmail(emailG)).filter((ctx) => ctx.kind === 'book')).toHaveLength(1);
      expect(await fetchAttemptsForSense(emailG, seededG.senseId)).toHaveLength(1);

      // ================= C: misma acepción, SIN consentimiento → mínima privada =================
      await onboard(page, emailC);
      const seededC = await seedSameSenseCapture(emailC, {
        senseId: seededG.senseId,
        token: tokenC,
        sentence: sentenceC,
      });
      books.push(seededC.bookId);
      await passPhaveFirstEncounters(page);
      const feC = await waitCaptureEncounter(page);
      expect(feC.senseId).toBe(seededG.senseId);
      await expect(root).toHaveAttribute('data-card-source', 'minimal');
      await expect(root).toHaveAttribute('data-generation-state', 'minimal');
      await expect(root).toHaveAttribute('data-minimal-reason', 'no_consent');
      await expect(page.locator('#encounter-minimal')).toHaveText('Minimal card');
      await expect(page.locator('#encounter-minimal')).toBeFocused();
      await expect(page.locator('#encounter-ai')).toHaveCount(0);
      await expect(page.locator('#encounter-report')).toHaveCount(0);
      await expect(page.locator('#encounter-family')).toHaveCount(0);
      await expect(page.locator('#encounter-partners')).toHaveCount(0);
      await expect(page.locator('#encounter-other-register')).toHaveCount(0);
      await expect(page.locator('#encounter-context')).toHaveAttribute('data-context-kind', 'book');
      await expect(page.locator('#encounter-context')).toContainText(sentenceC);
      await expect(page.locator('#encounter-context'), 'C no ve la frase de G').not.toContainText(sentenceG);
      await expect(page.locator('#encounter-definition')).toContainText(definition);
      await expect(page.locator('#now-you-sentence')).toContainText('____');
      const cData = await page.request.get('/app/practice/session/__data.json');
      const cDataText = await cData.text();
      expect(cDataText, 'data C sin frase de G').not.toContain(sentenceG);
      expect(await page.content(), 'HTML C sin frase de G').not.toContain(sentenceG);
      const cardBeforeReport = await fetchCaptureCard(seededG.senseId);
      expect(cardBeforeReport?.status, 'compartida sigue unreviewed hasta report').toBe('unreviewed');
      const itemC = await fetchCaptureItemDetail(emailC, seededG.senseId);
      expect(itemC, 'C ítem captured').toHaveLength(1);
      expect(itemC[0]!.masteryState).toBe('captured');
      expect(itemC[0]!.receptiveFsrs).toBeNull();

      // ================= B: misma acepción CON consentimiento → compartida sin frase de G =================
      await onboard(page, emailB);
      await grantLlmTransfer(page);
      const seededB = await seedSameSenseCapture(emailB, {
        senseId: seededG.senseId,
        token: tokenB,
        sentence: sentenceB,
      });
      books.push(seededB.bookId);
      await passPhaveFirstEncounters(page);
      const feB = await waitCaptureEncounter(page);
      expect(feB.senseId).toBe(seededG.senseId);
      await expect(root).toHaveAttribute('data-card-source', 'ai');
      await expect(root).toHaveAttribute('data-card-status', 'unreviewed');
      await expect(root).toHaveAttribute('data-generation-state', 'ready');
      await expect(page.locator('#encounter-ai')).toHaveText('AI-generated card');
      await expect(page.locator('#encounter-report')).toBeVisible();
      await expect(page.locator('#encounter-minimal')).toHaveCount(0);
      await expect(page.locator('#encounter-context')).toHaveAttribute('data-context-kind', 'book');
      await expect(page.locator('#encounter-context')).toContainText(sentenceB);
      await expect(page.locator('#encounter-context'), 'B no ve la frase de G').not.toContainText(sentenceG);
      await expect(page.locator('#encounter-family')).toContainText('reluctance');
      expect(await page.content(), 'HTML B sin frase de G').not.toContain(sentenceG);
      expect((await (await page.request.get('/app/practice/session/__data.json')).text()), 'data B sin frase de G').not.toContain(
        sentenceG,
      );
      expect(page.url()).not.toContain('qah304');

      // Report de la compartida (Escape/Cancel + submit) → reported, audit sin PII/frase.
      await reportCaptureCard(page, { testEscapeAndCancel: true });
      const cardReported = await fetchCaptureCard(seededG.senseId);
      expect(cardReported?.status, 'ficha compartida reported').toBe('reported');
      const itemB = await fetchCaptureItemDetail(emailB, seededG.senseId);
      expect(itemB, 'B ítem sigue captured').toHaveLength(1);
      expect(itemB[0]!.masteryState).toBe('captured');
      expect(itemB[0]!.receptiveFsrs).toBeNull();
      const attemptsB = await fetchAttemptsForSense(emailB, seededG.senseId);
      expect(attemptsB, 'report no registra intento').toHaveLength(0);
      const audit = await fetchEncounterAudit(emailB);
      expect(audit, 'auditoría encounter_reported').toHaveLength(1);
      expect(audit[0]!.action).toBe('content.encounter_reported');
      const auditJson = JSON.stringify(audit);
      expect(auditJson, 'audit sin frase').not.toContain(sentenceG);
      expect(auditJson, 'audit sin frase B').not.toContain(sentenceB);
      expect(auditJson, 'audit sin email').not.toContain(emailB);
      expect(auditJson, 'audit sin clave').not.toContain(CAPTURE_CARD_FAKE_KEY);
      expect(auditJson, 'audit sin texto del libro').not.toMatch(/qah304/);
      // Auditoría H-207: solo ids internos (snake_case) y card_id null; sin
      // frase/email/clave (el `learner_id` es un UUID interno, no PII).
      expect(audit[0]!.details, 'audit solo ids internos y card_id null').toMatchObject({
        card_id: null,
        sense_id: seededG.senseId,
      });
      expect(JSON.stringify(audit[0]!.details), 'audit sin frase/email').not.toMatch(/qah304/);
      expect(JSON.stringify(audit[0]!.details)).not.toContain(emailB);
      expect(audit[0]!.subjectId, 'subject = senseId').toBe(seededG.senseId);

      // Tras reportar: B y C reciben mínima `reported`; G (ya noticed) no repite FE.
      await page.goto('/app/practice/session');
      await ready(page);
      await waitCaptureEncounter(page);
      await expect(root).toHaveAttribute('data-card-source', 'minimal');
      await expect(root).toHaveAttribute('data-minimal-reason', 'reported');
      await expect(page.locator('#encounter-minimal')).toHaveText('Minimal card');
      await expect(page.locator('#encounter-ai')).toHaveCount(0);
      await expect(page.locator('#encounter-report')).toHaveCount(0);
      await expect(page.locator('#encounter-family')).toHaveCount(0);
      await expect(page.locator('#encounter-context')).toContainText(sentenceB);
      await expect(page.locator('#encounter-context')).not.toContainText(sentenceG);
      await expect(page.locator('#now-you-sentence')).toContainText('____');
      await expectNoAxeViolations(page, 'H-304 mínima reported @1280');
      await maybeShot(page, 'h304-minimal-reported-1280');

      // C con la compartida reportada → mínima `reported` (aunque no consintió).
      // La página estaba firmada como B: volver a entrar como C.
      await signInWithMagicLink(page, emailC);
      await ready(page);
      await page.goto('/app/practice/session');
      await ready(page);
      await waitCaptureEncounter(page);
      await expect(root).toHaveAttribute('data-card-source', 'minimal');
      // C no consintió: el gateway prioriza `no_consent`; con la ficha reportada
      // igualmente ve la mínima (nunca la AI ni report); B (con consentimiento)
      // ve `reported`. Ambos casos: mínima privada con su propia frase.
      await expect(root).toHaveAttribute('data-minimal-reason', /^(no_consent|reported)$/);
      await expect(page.locator('#encounter-minimal')).toHaveText('Minimal card');
      await expect(page.locator('#encounter-ai')).toHaveCount(0);
      await expect(page.locator('#encounter-report')).toHaveCount(0);
      await expect(page.locator('#encounter-family')).toHaveCount(0);
      await expect(page.locator('#encounter-context')).toContainText(sentenceC);
      await expect(page.locator('#encounter-context')).not.toContainText(sentenceG);
      await expect(page.locator('#encounter-context')).not.toContainText(sentenceB);
      expect((await fetchCaptureItemDetail(emailC, seededG.senseId))[0]!.masteryState).toBe('captured');

      // El worker no regenera una ficha reportada (0 llamadas) y no crea otra.
      const fakeAfterReport = await startFakeCaptureLlm({ mode: 'valid' });
      try {
        const worker = await runCaptureCardWorker(captureWorkerEnv(fakeAfterReport.url));
        expect(worker.status, 'worker tras reported exit 0').toBe(0);
        expect(fakeAfterReport.requests, 'reported no se regenera').toHaveLength(0);
      } finally {
        await fakeAfterReport.close();
      }
      expect((await fetchCaptureCard(seededG.senseId))?.status).toBe('reported');

      // Privacidad: admin/tutor no ven la frase de G ni de B; audit sin frase.
      await page.goto('/account');
      await ready(page);
      await signInWithMagicLink(page, emailAdmin);
      const adminPage = await bodyAndData(page, '/admin');
      for (const forbidden of [sentenceG, sentenceB, sentenceC]) {
        expect(adminPage.html, 'HTML admin sin frase').not.toContain(forbidden);
        expect(adminPage.data, 'data admin sin frase').not.toContain(forbidden);
      }
      expect(adminPage.html).not.toContain(CAPTURE_CARD_FAKE_KEY);
      await signInWithMagicLink(page, emailTutor);
      const tutorPage = await bodyAndData(page, '/account');
      for (const forbidden of [sentenceG, sentenceB, sentenceC]) {
        expect(tutorPage.html, 'HTML tutor sin frase').not.toContain(forbidden);
        expect(tutorPage.data, 'data tutor sin frase').not.toContain(forbidden);
      }

      // ================= F: 2 fallos del worker → mínima (not_ready) y completion =================
      await onboard(page, emailF);
      await grantLlmTransfer(page);
      const seededF = await seedHighValueCaptureRuntime(emailF, {
        token: tokenF,
        sentence: sentenceF,
        definition,
      });
      books.push(seededF.bookId);
      senseIds.push(seededF.senseId);
      tokens.push(tokenF);
      await passPhaveFirstEncounters(page);
      await waitCaptureEncounter(page);
      await expect(root).toHaveAttribute('data-card-source', 'minimal');
      await expect(root).toHaveAttribute('data-minimal-reason', 'not_ready');
      const fakeInvalid = await startFakeCaptureLlm({ mode: 'invalid-definition-always' });
      try {
        expect(fakeInvalid.requests, 'on-demand no llama al LLM (F)').toHaveLength(0);
        const worker = await runCaptureCardWorker(captureWorkerEnv(fakeInvalid.url));
        expect(worker.status, 'worker con 2 fallos exit 0').toBe(0);
        expect(fakeInvalid.requests, '2 intentos (1 reintento) con ficha inválida').toHaveLength(2);
        for (const attempt of fakeInvalid.requests) {
          expect(Object.keys(attempt.input ?? {}).sort()).toEqual(['category', 'chunk', 'definition']);
          expect(attempt.promptText).not.toContain(sentenceF);
          expect(attempt.promptText).not.toContain(seededF.bookTitle);
          expect(attempt.promptText).not.toContain(emailF);
          expect(attempt.promptText).not.toContain(seededF.captureId);
        }
        expect(worker.output, 'worker sin frase F').not.toContain(sentenceF);
        expect(worker.output, 'worker sin clave').not.toContain(CAPTURE_CARD_FAKE_KEY);
      } finally {
        await fakeInvalid.close();
      }
      expect(await fetchCaptureCard(seededF.senseId), '2 fallos → sin ficha').toBeNull();
      await page.goto('/app/practice/session');
      await ready(page);
      await waitCaptureEncounter(page);
      await expect(root).toHaveAttribute('data-card-source', 'minimal');
      await expect(root).toHaveAttribute('data-generation-state', 'minimal');
      await expect(root).toHaveAttribute('data-minimal-reason', /^(not_ready|llm_unavailable)$/);
      await expect(page.locator('#encounter-minimal')).toHaveText('Minimal card');
      await expect(page.locator('#encounter-ai')).toHaveCount(0);
      await expect(page.locator('#encounter-report')).toHaveCount(0);
      await expect(page.locator('#encounter-family')).toHaveCount(0);
      await expect(page.locator('#encounter-partners')).toHaveCount(0);
      await expect(page.locator('#encounter-context')).toHaveAttribute('data-context-kind', 'book');
      await expect(page.locator('#encounter-context')).toContainText(sentenceF);
      await expect(page.locator('#encounter-other-register')).toHaveCount(0);
      await expect(page.locator('#encounter-metaphor')).toHaveCount(0);
      await expect(page.locator('#encounter-image')).toHaveCount(0);
      await expect(page.locator('#encounter-audio')).toHaveCount(0);
      await expect(page.locator('#encounter-ipa')).toHaveCount(0);
      await expect(root.locator('input[name="attemptId"]').first()).toHaveValue(UUID);
      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-304 mínima 2 fallos @1280');
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-304 mínima 2 fallos @390');
      await maybeShot(page, 'h304-minimal-390');
      await setViewport(page, 1280);
      const fOutcome = await answerEncounterByFailure(page);
      expect(['next', 'activity', 'close'], `avance tras completar F (${fOutcome})`).toContain(fOutcome);
      const itemF = await fetchCaptureItemDetail(emailF, seededF.senseId);
      expect(itemF).toHaveLength(1);
      expect(itemF[0]).toMatchObject({ masteryState: 'noticed', origin: 'capture', captureId: seededF.captureId });
      expect(['produced_cued', 'produced_free', 'transferred']).not.toContain(itemF[0]!.masteryState);
      expect(itemF[0]!.receptiveFsrs, 'receptiva F').toBeTruthy();
      expect(itemF[0]!.productiveFsrs).toBeNull();
      const attemptsF = await fetchAttemptsForSense(emailF, seededF.senseId);
      expect(attemptsF, '1 intento F').toHaveLength(1);
      expect(attemptsF[0]).toMatchObject({ activityType: 'first_encounter', family: 'production' });
      const contextsF = (await fetchContextsForEmail(emailF)).filter((ctx) => ctx.source === seededF.captureId);
      expect(contextsF, 'contexto book de F (sin duplicar)').toHaveLength(1);
      expect(contextsF[0]).toMatchObject({ kind: 'book', text: sentenceF });
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
      for (const email of emails) {
        await cleanupEncounterAuditForEmail(email).catch(() => undefined);
        await cleanupH304LearnerData(email).catch(() => undefined);
        await deleteC07ItemsForEmail(email).catch(() => undefined);
      }
      await cleanupE2eAccounts().catch(() => undefined);
      await cleanupH304Books(books).catch(() => undefined);
      await deleteCaptureCards(senseIds).catch(() => undefined);
      await cleanupRuntimeLexical(tokens).catch(() => undefined);
    }
  });

  test('B: RN-01 pending — 10 nuevos hoy → captura sigue captured + pending mañana; sin cupo sigue pending; con cupo se promueve a noticed+FSRS y entra en la cola sin repetir FirstEncounter', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    expect(APP_DB, 'DATABASE_URL').toBeTruthy();
    const contexts: BrowserContext[] = [];
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    const emails: string[] = [];
    const books: string[] = [];
    const senseIds: string[] = [];
    const tokens: string[] = [];
    const s = stamp();
    const token = `qah304e${s}`;
    const sentence = `They were ${token} to accept the new schedule.`;
    const definition = 'unwilling and hesitant to do something';
    const email = await account('learner', 'h304-captures-e');
    emails.push(email);
    try {
      await onboard(page, email);
      await grantLlmTransfer(page);
      const seeded = await seedHighValueCaptureRuntime(email, { token, sentence, definition });
      books.push(seeded.bookId);
      senseIds.push(seeded.senseId);
      tokens.push(token);

      // RN-01 lleno: 4 PHaVE (semilla) + C-07 sembrados (10+ en cola) = tope 10.
      const catalog = await fetchC07Catalog();
      const frames = catalog.frames
        .filter((frame) => frame.wave === 1)
        .sort((a, b) => a.seedOrder - b.seedOrder)
        .slice(0, 10);
      const structures = [...catalog.structures]
        .sort((a, b) => a.groupNo - b.groupNo || a.seedOrder - b.seedOrder)
        .slice(0, 4);
      expect(frames, 'marcos ola 1').toHaveLength(10);
      expect(structures, 'estructuras').toHaveLength(4);
      const yesterday = new Date(Date.now() - 24 * 3600_000).toISOString();
      await seedC07Noticed(email, {
        frames: frames.map((frame) => frame.frameId),
        structures: structures.map((structure) => structure.code),
        createdAt: yesterday,
      });

      // 4 FirstEncounter PHaVE primero; después la captura (mínima not_ready:
      // consentimiento sí, sin worker; on-demand solo encola).
      await passPhaveFirstEncounters(page);
      await waitCaptureEncounter(page);
      const root = page.locator('article.first-encounter');
      await expect(root).toHaveAttribute('data-card-source', 'minimal');
      await expect(root).toHaveAttribute('data-minimal-reason', 'not_ready');
      await expect(root).toHaveAttribute('data-pending-tomorrow', 'false');
      await expect(page.locator('#encounter-minimal')).toHaveText('Minimal card');

      // Completar con RN-01 lleno: pendingTomorrow sin redirect, ítem captured.
      const outcome = await answerEncounterByFailure(page);
      expect(outcome, 'RN-01 lleno → pending (sin redirect)').toBe('pending');
      const pendingPanel = page.locator('#encounter-pending');
      await expect(pendingPanel).toBeVisible();
      await expect(pendingPanel).toHaveAttribute('role', 'status');
      await expect(pendingPanel).toContainText('Pending for tomorrow');
      await expect(pendingPanel).toContainText(
        "Saved. Today's new-item limit is full, so this item joins your review tomorrow.",
      );
      await expect(page.locator('#encounter-continue')).toBeVisible();
      await expect(root).toHaveAttribute('data-pending-tomorrow', 'true');
      await expect(root).toHaveAttribute('data-pending-for', nextLocalDay());
      await expect(page.locator('#now-you')).toHaveCount(0);
      await expect(page.locator('#encounter-answer-form')).toHaveCount(0);
      await expect(pendingPanel).toBeFocused();
      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-304 pending RN-01 @1280');
      await maybeShot(page, 'h304-pending-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-304 pending @${width}`);
      }
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-304 pending RN-01 @390');
      await maybeShot(page, 'h304-pending-390');
      await setViewport(page, 1280);

      // Ítem sigue captured, Attempt FE registrado, sin FSRS/noticed, fila pending.
      const itemPending = await fetchCaptureItemDetail(email, seeded.senseId);
      expect(itemPending, 'ítem E').toHaveLength(1);
      expect(itemPending[0]).toMatchObject({ masteryState: 'captured', captureId: seeded.captureId });
      expect(itemPending[0]!.receptiveFsrs, 'pending sin receptiva').toBeNull();
      expect(itemPending[0]!.productiveFsrs, 'pending sin productiva').toBeNull();
      const attemptsPending = await fetchAttemptsForSense(email, seeded.senseId);
      expect(attemptsPending, 'Attempt first_encounter registrado').toHaveLength(1);
      expect(attemptsPending[0]).toMatchObject({ activityType: 'first_encounter', family: 'production' });
      expect(attemptsPending[0]!.result?.pendingTomorrow).toBe(true);
      const pendingRows = await fetchFirstEncounterPendingForEmail(email);
      expect(pendingRows, 'fila first_encounter_pending').toHaveLength(1);
      expect(pendingRows[0]).toMatchObject({
        learnerItemId: seeded.learnerItemId,
        attemptId: attemptsPending[0]!.id,
        pendingFor: nextLocalDay(),
      });
      expect((await fetchContextsForEmail(email)).filter((ctx) => ctx.kind === 'book'), 'contexto book existente').toHaveLength(
        1,
      );
      expect(await fetchCaptureCard(seeded.senseId), 'pending sin ficha generada').toBeNull();

      // Continuar: recarga práctica; C-07 disponible, pero la captura no se repite.
      await page.locator('#encounter-continue').click();
      await ready(page);
      await expect(
        page.locator(`article.first-encounter[data-sense-id="${seeded.senseId}"]`),
        'pending no repite FirstEncounter',
      ).toHaveCount(0);
      expect((await fetchFirstEncounterPendingForEmail(email))[0]?.pendingFor).toBe(nextLocalDay());

      // Sin cupo al día siguiente (pending_for a ayer, 10 nuevos aún): sigue pending.
      await setPendingFor(email, seeded.learnerItemId, localDay(-1));
      await page.goto('/app/practice/session');
      await ready(page);
      await expect(page.locator('article.activity')).toBeVisible({ timeout: 20_000 });
      const itemStill = await fetchCaptureItemDetail(email, seeded.senseId);
      expect(itemStill[0]!.masteryState, 'sin cupo → sigue captured').toBe('captured');
      expect(itemStill[0]!.receptiveFsrs, 'sin cupo → sin FSRS').toBeNull();
      expect(await fetchFirstEncounterPendingForEmail(email), 'pending se conserva').toHaveLength(1);
      expect(await fetchAttemptsForSense(email, seeded.senseId), 'sin intento duplicado').toHaveLength(1);

      // Con cupo: liberar C-07 (los 10 nuevos de hoy) y recargar → promueve primero.
      await deleteC07ItemsForEmail(email);
      await page.goto('/app/practice/session');
      await ready(page);
      const itemPromoted = await fetchCaptureItemDetail(email, seeded.senseId);
      expect(itemPromoted, 'ítem promovido').toHaveLength(1);
      expect(itemPromoted[0]).toMatchObject({ masteryState: 'noticed', origin: 'capture', captureId: seeded.captureId });
      expect(['produced_cued', 'produced_free', 'transferred']).not.toContain(itemPromoted[0]!.masteryState);
      expect(itemPromoted[0]!.receptiveFsrs, 'receptiva good al promover').toBeTruthy();
      expect(itemPromoted[0]!.productiveFsrs, 'productiva null').toBeNull();
      expect((itemPromoted[0]!.receptiveFsrs as { reps?: number }).reps, 'receptiva con reps>0').toBeGreaterThan(0);
      expect(await fetchFirstEncounterPendingForEmail(email), 'pending borrada').toHaveLength(0);
      expect(await fetchAttemptsForSense(email, seeded.senseId), '1 solo intento').toHaveLength(1);
      expect((await fetchContextsForEmail(email)).filter((ctx) => ctx.kind === 'book'), 'contexto único').toHaveLength(1);
      // No se repite FirstEncounter; entra en la cola de nuevos.
      await expect(
        page.locator(`article.first-encounter[data-sense-id="${seeded.senseId}"]`),
        'promovido no repite FirstEncounter',
      ).toHaveCount(0);
      // Los 4 PHaVE nuevos ya se sirvieron hoy; tras promover la captura y sin
      // C-07 no queda turno: cierre o actividad (nunca otro FE de la captura).
      await expect(page.locator('#session-close-title, article.activity').first()).toBeVisible({
        timeout: 20_000,
      });
      const queueResponse = await page.request.get('/api/v1/plan/queue');
      expect(queueResponse.ok(), 'GET /api/v1/plan/queue').toBe(true);
      const queueBody = (await queueResponse.json()) as {
        queue?: { newItems?: Array<Record<string, unknown>>; firstEncounters?: Array<Record<string, unknown>> };
        newItems?: Array<Record<string, unknown>>;
        firstEncounters?: Array<Record<string, unknown>>;
      };
      const queue = queueBody.queue ?? queueBody;
      // El promovido ya es `noticed` con receptiva FSRS (no vuelve como
      // FirstEncounter; su próxima revisión la agenda FSRS).
      expect(queue.firstEncounters ?? [], 'promovido no aparece como FirstEncounter').toHaveLength(0);
      const allQueueItems = [
        ...(queue.newItems ?? []),
        ...((queue as { reviews?: Array<Record<string, unknown>> }).reviews ?? []),
      ];
      // Si el FSRS lo deja para otro día, no está hoy en la cola; nunca como FE.
      for (const entry of allQueueItems) {
        expect(entry.senseId, 'promovido sin FE repetido en la cola').not.toBe(seeded.senseId);
      }
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
      for (const emailItem of emails) {
        await cleanupEncounterAuditForEmail(emailItem).catch(() => undefined);
        await deleteC07ItemsForEmail(emailItem).catch(() => undefined);
        await cleanupH304LearnerData(emailItem).catch(() => undefined);
      }
      await cleanupE2eAccounts().catch(() => undefined);
      await cleanupH304Books(books).catch(() => undefined);
      await deleteCaptureCards(senseIds).catch(() => undefined);
      await cleanupRuntimeLexical(tokens).catch(() => undefined);
    }
  });
});

test.afterAll(async () => {
  for (const email of createdEmails) {
    await cleanupEncounterAuditForEmail(email).catch(() => undefined);
  }
  await cleanupE2eAccounts();
  await cleanupH304Books(createdBookIds).catch(() => undefined);
  await deleteCaptureCards(createdSenseIds).catch(() => undefined);
  await cleanupRuntimeLexical(createdTokens).catch(() => undefined);
});

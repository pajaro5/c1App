import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { submitEncounter, failTwiceRevealAndCopy } from './helpers/encounter';
import {
  cleanupEncounterAuditForEmail,
  deleteCaptureCards,
  deleteC07ItemsForEmail,
  fetchAttemptsForSense,
  fetchCaptureItemDetail,
  cleanupH304Books,
  seedHighValueCaptureRuntime,
} from './helpers/h304-db';
import {
  cleanupH307ForEmail,
  countReviewLogsForEmail,
  fetchReportedSentenceFeedback,
  fetchSentenceFeedbackAudit,
  fetchSentenceFeedbackByAttempt,
  fetchSentenceFeedbackForEmail,
  fetchSentenceFeedbackLedger,
} from './helpers/h307-db';
import {
  continueFromFeedback,
  encounterFormFields,
  grantLlmTransfer,
  onboard,
  openFirstEncounter,
  postAction,
  prepareOwnSentence,
  ready,
  submitOwnSentenceByFailure,
  waitOwnSentenceOutcome,
  type OwnEncounterHandle,
} from './helpers/h307-flow';
import {
  H307_LLM_BASE_URL,
  startFakeH307Llm,
  type FakeH307Llm,
} from './helpers/h307-llm';
import { fetchC07Catalog, seedC07Noticed } from './helpers/h305-db';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';

/**
 * H-307 · QA e2e de `sentence_feedback` (corrección al momento de la frase
 * propia; `primer-encuentro.md` §5.5/§5.5.1, RN-97/RN-69, CU-31, ADR-016).
 *
 * **Harness**: 5173 sigue en fake; `playwright.config.ts` arranca un segundo
 * dev server en **5174** con `AI_MODE=real` + `LLM_PROVIDER=deepseek` +
 * `DEEPSEEK_BASE_URL=http://127.0.0.1:5117` + `DEEPSEEK_API_KEY=test` +
 * `SENTENCE_FEEDBACK_TIMEOUT_MS=1200`; este spec usa
 * `test.use({ baseURL: 'http://localhost:5174' })` y arranca el HTTP falso de
 * `helpers/h307-llm.ts` en 5117 (`beforeAll`). **Sin LLM real**: base local y
 * clave `test`; el fake responde `correct|minor|incorrect`, `example` null o
 * presente, 500, JSON inválido, reescritura (5+ palabras), salida inválida y
 * timeout. Si `E2E_BASE_URL`/`PROD_URL` está definido, el spec se salta
 * (smoke sin 5174).
 *
 * **A-G** usan FirstEncounter **PHaVE (H-207)** (misma acción `?/first-encounter`
 * y misma tarjeta que captura; H-307 aplica a ambas); **G** usa una captura
 * H-304 con `pendingTomorrow` (RN-01 lleno: 0 LLM/0 feedback, frase guardada).
 * Para la frase propia se recorren 2 fallos → reveal → copia exacta (sin
 * ítems/claves del banco) y se rellena `#encounter-own-sentence` (≤300).
 *
 * Sin autoevaluación; H-307 no reescribe la frase: la pantalla muestra la frase
 * tal cual, veredicto con icono+texto (`Good use`/`Almost there`/`Check this`),
 * explicación, ejemplo opcional (`Example: …`, oculto si null), Continue y
 * Report. Fallo/timeout/sin red → aviso + Continue, sin reintento posterior;
 * sin consentimiento → 0 llamada/0 ledger + nota Account; `incorrect` no cambia
 * FSRS/dominio/noticed (1 Attempt `first_encounter`, sin ReviewLogs). Ledger
 * `purpose='sentence_feedback'` sin texto; report → admin `#admin-sentence-
 * feedback` sin frase/email/PII; auditoría solo ids.
 *
 * Regresiones H-304/H-207/H-108 y H-401/H-402/H-411/H-412/H-233/signin/a11y/
 * pwa se ejecutan aparte; `c1` audio 288 y calibración real intactas.
 */

// Permite ejecutar contra el servidor propio 5174 (E2E_BASE_URL=5174) sin saltar;
// sigue saltando en smoke externo (PROD_URL u otro E2E_BASE_URL).
const OWN_BASE = 'http://localhost:5174';
const externalBase = (process.env.E2E_BASE_URL ?? '').replace(/\/+$/, '');
const EXTERNAL = Boolean(process.env.PROD_URL) || (Boolean(externalBase) && externalBase !== OWN_BASE);
const CAMPAIGN = 'h307';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

test.use({ baseURL: 'http://localhost:5174' });
test.describe.configure({ mode: 'serial' });

let fake: FakeH307Llm;

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H307_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

const createdEmails: string[] = [];

async function account(role: 'learner' | 'admin' | 'tutor', label: string): Promise<string> {
  const email = await createInvitedAccount(role, label);
  createdEmails.push(email);
  return email;
}

/** Palabras de una frase, normalizadas (para la regla de no reescritura 5+). */
function wordsOf(text: string): string[] {
  return (text.toLowerCase().replace(/[’]/g, "'").match(/[a-z0-9]+(?:'[a-z0-9]+)?/g) ?? []);
}

function hasRepeatedRun(sentence: string, output: string, minRun = 5): boolean {
  const sentenceWords = wordsOf(sentence);
  const outputWords = wordsOf(output);
  if (sentenceWords.length < minRun || outputWords.length < minRun) return false;
  const runs = new Set<string>();
  for (let i = 0; i + minRun <= sentenceWords.length; i += 1) {
    runs.add(sentenceWords.slice(i, i + minRun).join(' '));
  }
  for (let i = 0; i + minRun <= outputWords.length; i += 1) {
    if (runs.has(outputWords.slice(i, i + minRun).join(' '))) return true;
  }
  return false;
}

/** Frase propia de exactamente `target` caracteres (sin espacios finales). */
function sentenceOfLength(target: number, marker: string): string {
  let text = `They decided to check ${marker}`;
  while (text.length < target - 8) text += ' and plan';
  text += ' today';
  while (text.length < target - 4) text += ' ok';
  text = text.slice(0, target);
  if (text.endsWith(' ')) text = `${text.slice(0, target - 1)}x`;
  return text;
}

async function expectTarget44(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  expect(box, `${selector} visible con caja`).toBeTruthy();
  expect(box!.height, `${selector} alto ≥44`).toBeGreaterThanOrEqual(44);
  expect(box!.width, `${selector} ancho ≥44`).toBeGreaterThanOrEqual(44);
}

function expectNoRewriting(ownSentence: string, explanation: string, example: string | null): void {
  expect(hasRepeatedRun(ownSentence, explanation), 'explanation no repite 5+ palabras de la frase').toBe(
    false,
  );
  if (example) {
    expect(hasRepeatedRun(ownSentence, example), 'example no repite 5+ palabras de la frase').toBe(
      false,
    );
  }
}

/** Aserción DB tras un feedback guardado: Attempt/noticed/ReviewLogs intactos. */
async function expectFirstEncounterSaved(
  email: string,
  handle: OwnEncounterHandle,
  ownSentence: string,
  beforeReviewLogs: number,
): Promise<void> {
  const attempts = await fetchAttemptsForSense(email, handle.senseId);
  expect(attempts, '1 Attempt first_encounter').toHaveLength(1);
  expect(attempts[0]).toMatchObject({ activityType: 'first_encounter', family: 'production' });
  expect(JSON.stringify(attempts[0]!.response), 'frase guardada en el Attempt').toContain(
    ownSentence,
  );
  const items = await fetchCaptureItemDetail(email, handle.senseId);
  expect(items, '1 learner_item de la acepción').toHaveLength(1);
  expect(items[0], 'pasa a noticed').toMatchObject({ masteryState: 'noticed' });
  expect(items[0]!.receptiveFsrs, 'receptiva creada al pasar a noticed').toBeTruthy();
  expect(items[0]!.productiveFsrs, 'productiva null (no produced_*)').toBeNull();
  expect(await countReviewLogsForEmail(email), 'sin ReviewLogs (no reprograma FSRS)').toBe(
    beforeReviewLogs,
  );
}

test.describe('H-307 · sentence_feedback: frase propia, veredictos, fallback/consent, report/admin, pending', () => {
  test.beforeAll(async () => {
    if (!EXTERNAL) fake = await startFakeH307Llm();
    expect(H307_LLM_BASE_URL).toContain('127.0.0.1:5117');
  });

  test.afterAll(async () => {
    if (!EXTERNAL) await fake?.close();
    await cleanupE2eAccounts().catch(() => undefined);
  });

  test.beforeEach(async () => {
    test.skip(EXTERNAL, 'H-307 e2e usa el 2.º server local 5174 + HTTP falso 5117; no smoke externo');
    fake.reset();
    createdEmails.length = 0;
  });

  test('A: consentido + incorrect → (checking) → Check this/ejemplo/Continue; frase tal cual, sin reescritura; FSRS/noticed intactos; ledger/DB; axe', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await account('learner', `${CAMPAIGN}-a`);
    // Marcador no derivable del email/UUID (el email e2e lleva Date.now base36 y
    // admin lista cuentas); así el assert de admin HTML detecta solo fugas de frase.
    const stamp = randomUUID().slice(0, 6).toUpperCase();
    const sentence = `They decided to give up the plan after lunch ${stamp}.`;
    const example = 'We should use this expression in a different situation next week.';
    try {
      await onboard(page, email);
      await grantLlmTransfer(page);
      const beforeReview = await countReviewLogsForEmail(email);
      const { handle } = await openFirstEncounter(page);
      expect(handle.attemptId).toMatch(UUID);
      expect(handle.source).toBe('phave');
      await expect(page.locator('#encounter-own-sentence')).toHaveAttribute('maxlength', '300');

      // Respuesta lenta (700 ms) para observar `checking` antes de `result`.
      fake.queue({ mode: 'delay', delayMs: 700, then: { mode: 'valid', verdict: 'incorrect', example } });
      await submitOwnSentenceByFailure(page, sentence);
      await expect(page.locator('#encounter-sentence-feedback')).toHaveAttribute(
        'data-state',
        'checking',
        { timeout: 5_000 },
      );
      await expect(page.locator('#sentence-feedback-loading')).toBeVisible();
      await expect(page.locator('#sentence-feedback-loading')).toHaveAttribute('role', 'status');
      await expect(page.locator('#sentence-feedback-loading')).toHaveText('Checking your sentence…');
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(sentence);
      await expect(page.locator('#encounter-sentence-feedback-continue')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-report')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-verdict')).toHaveCount(0);

      await waitOwnSentenceOutcome(page, 'result');
      const section = page.locator('#encounter-sentence-feedback');
      await expect(section).toHaveAttribute('data-state', 'result');
      await expect(section).toHaveAttribute('data-reported', 'false');
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(sentence);
      const verdict = page.locator('#sentence-feedback-verdict');
      await expect(verdict).toHaveAttribute('data-verdict', 'incorrect');
      await expect(verdict).toHaveAttribute('role', 'status');
      await expect(verdict).toHaveText('Check this');
      expect(await verdict.locator('[aria-hidden="true"]').count(), 'icono decorativo + texto').toBeGreaterThanOrEqual(
        1,
      );
      const explanation = (await page.locator('#sentence-feedback-explanation').innerText()).trim();
      expect(explanation.length, 'explicación no vacía').toBeGreaterThan(0);
      expect(explanation.length, 'explanation ≤240').toBeLessThanOrEqual(240);
      expect(example.length, 'example ≤160').toBeLessThanOrEqual(160);
      await expect(page.locator('#sentence-feedback-example')).toContainText('Example:');
      await expect(page.locator('#sentence-feedback-example')).toContainText(example);
      await expect(page.locator('#sentence-feedback-consent')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-fallback')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-loading')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-reported')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-report')).toBeVisible();
      await expect(page.locator('#encounter-sentence-feedback-continue')).toHaveAttribute(
        'href',
        '/app/practice/session',
      );
      await expect(page.locator('#encounter-sentence-feedback-continue')).toHaveText('Continue');
      // Nota 49: con incorrect la reescritura se pide directamente, sin Try again;
      // el campo parte de la frase del alumno; Check again y Continue (saltar).
      await expect(page.locator('#sentence-feedback-rewrite')).toBeVisible();
      await expect(page.locator('#sentence-feedback-rewrite')).toHaveAttribute('data-rewrite-direct', 'true');
      await expect(page.locator('#sentence-feedback-try-again')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-retry-cancel')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-retry-sentence')).toHaveValue(sentence);
      await expect(page.locator('#sentence-feedback-rewrite')).toContainText('Write the corrected sentence');
      await expect(page.locator('#sentence-feedback-retry-form')).toHaveAttribute('action', '?/retry-sentence-feedback');
      await expect(page.locator('#sentence-feedback-retry-submit')).toHaveText('Check again');
      // Nunca frase reescrita: solo la frase del alumno; explicación/ejemplo no
      // repiten 5+ palabras y no contienen el marcador.
      await expect(page.locator('#sentence-feedback-sentence')).toHaveCount(1);
      expect(explanation, 'explanation sin marcador de la frase').not.toContain(stamp);
      expect(example, 'example sin marcador de la frase').not.toContain(stamp);
      expectNoRewriting(sentence, explanation, example);
      expect(explanation.toLowerCase().startsWith(fake.requests[0]!.chunk.toLowerCase()), 'explanation empieza por el chunk').toBe(true);
      expect(await page.locator('#encounter-sentence-feedback').innerText(), 'no hay frase corregida extra').not.toMatch(
        /your sentence should be|rewritten sentence|corrected version|here is the corrected/i,
      );

      // DB: Attempt/noticed/FSRS/ReviewLogs; feedback sin frase; ledger sin texto.
      await expectFirstEncounterSaved(email, handle, sentence, beforeReview);
      const rows = await fetchSentenceFeedbackForEmail(email);
      expect(rows, '1 fila sentence_feedback').toHaveLength(1);
      const row = rows[0]!;
      expect(row, 'fila done + veredicto').toMatchObject({
        attemptId: handle.attemptId,
        senseId: handle.senseId,
        status: 'done',
        verdict: 'incorrect',
        explanation,
        example,
        reported: false,
        reportedAt: null,
      });
      expect(Object.keys(row), 'fila sin columna de frase').not.toContain('sentence');
      expect(JSON.stringify(row), 'fila sin la frase del alumno').not.toContain(sentence);
      expect(row.promptVersion, 'prompt_version').toMatch(/^sentence-feedback/);
      const ledger = await fetchSentenceFeedbackLedger(email);
      expect(ledger, '1 fila ledger sentence_feedback').toHaveLength(1);
      expect(ledger[0], 'ledger ok sin texto').toMatchObject({ purpose: 'sentence_feedback', status: 'ok' });
      expect(JSON.stringify(ledger), 'ledger sin frase').not.toContain(sentence);
      expect(JSON.stringify(ledger), 'ledger sin marcador').not.toContain(stamp);
      expect(fake.requests, '1 llamada al LLM').toHaveLength(1);
      expect(fake.requests[0]!.authorization, 'key test (no real)').toBe('Bearer test');
      expect(fake.requests[0]!.model, 'modelo deepseek-flash').toBe('deepseek-flash');

      // Continue → /app/practice/session; recargar no re-sirve el feedback ni llama otra vez.
      await expectTarget44(page, '#encounter-sentence-feedback-continue');
      await expectTarget44(page, '#sentence-feedback-report');
      await setViewport(page, 1280);
      await maybeShot(page, 'h307-result-1280');
      await expectNoAxeViolations(page, 'H-307 result incorrect @1280');
      for (const width of [390, 1280]) {
        await expectNoHorizontalOverflow(page, width, `H-307 result incorrect @${width}`);
      }
      await setViewport(page, 390);
      await maybeShot(page, 'h307-result-390');
      await expectNoAxeViolations(page, 'H-307 result incorrect @390');
      await setViewport(page, 1280);
      await continueFromFeedback(page);
      await expect(page.locator('#encounter-sentence-feedback')).toHaveCount(0);
      await page.reload();
      await ready(page);
      await expect(page.locator('#encounter-sentence-feedback')).toHaveCount(0);
      await page.goto('/app/practice/session');
      await ready(page);
      await expect(page.locator('#encounter-sentence-feedback')).toHaveCount(0);
      expect(fake.requests, 'recargar/continuar no repite la llamada').toHaveLength(1);
      expect(await fetchSentenceFeedbackForEmail(email), 'fila persiste').toHaveLength(1);
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupH307ForEmail(email).catch(() => undefined);
      await cleanupEncounterAuditForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('B: minor + example null + frase de 300 chars; >300 → 400 too_long antes de Attempt; sin reescritura; DB/ledger', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await account('learner', `${CAMPAIGN}-b`);
    // Marcador no derivable del email/UUID (el email e2e lleva Date.now base36 y
    // admin lista cuentas); así el assert de admin HTML detecta solo fugas de frase.
    const stamp = randomUUID().slice(0, 6).toUpperCase();
    const sentence300 = sentenceOfLength(300, stamp);
    expect(sentence300.length, 'frase de exactamente 300 chars').toBe(300);
    try {
      await onboard(page, email);
      await grantLlmTransfer(page);
      const beforeReview = await countReviewLogsForEmail(email);
      const { handle } = await openFirstEncounter(page);

      // >300 por POST directo: 400 `too_long` antes de guardar Attempt/feedback.
      const fields = await encounterFormFields(page);
      const tooLong = await postAction(page, '/app/practice/session?/first-encounter', {
        ...fields,
        nowYou: 'not the missing words',
        nowYouAttempts: '1',
        copied: '0',
        latencyMs: '0',
        personalSentence: 'a'.repeat(301),
      });
      expect(tooLong.actionStatus, '>300 → 400').toBe(400);
      expect(tooLong.text, 'error too_long').toContain('too_long');
      expect(await fetchAttemptsForSense(email, handle.senseId), '>300 no crea Attempt').toHaveLength(0);
      expect(await fetchSentenceFeedbackForEmail(email), '>300 no crea feedback').toHaveLength(0);
      expect(fake.requests, '>300 no llama al LLM').toHaveLength(0);
      await expect(page.locator('#encounter-sentence-feedback')).toHaveCount(0);

      // 300 chars exactos por UI → minor, example null (no se pinta `#sentence-feedback-example`).
      fake.queue({ mode: 'valid', verdict: 'minor', example: null });
      const { handle: handle2, fields: fields2 } = await prepareOwnSentence(page, sentence300);
      expect(handle2.attemptId).toBe(handle.attemptId);
      await expect(page.locator('#encounter-own-sentence')).toHaveValue(sentence300);
      await submitEncounter(page);
      await waitOwnSentenceOutcome(page, 'result');
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(sentence300);
      await expect(page.locator('#sentence-feedback-verdict')).toHaveAttribute('data-verdict', 'minor');
      await expect(page.locator('#sentence-feedback-verdict')).toHaveText('Almost there');
      await expect(page.locator('#sentence-feedback-explanation')).not.toBeEmpty();
      await expect(page.locator('#sentence-feedback-example')).toHaveCount(0);
      expect(await page.locator('#sentence-feedback-consent').count()).toBe(0);
      const explanation = (await page.locator('#sentence-feedback-explanation').innerText()).trim();
      expectNoRewriting(sentence300, explanation, null);
      expect(explanation, 'explanation sin marcador').not.toContain(stamp);
      await expectTarget44(page, '#encounter-sentence-feedback-continue');
      await expectNoAxeViolations(page, 'H-307 result minor @1280');
      await maybeShot(page, 'h307-result-minor-1280');

      await expectFirstEncounterSaved(email, handle2, sentence300, beforeReview);
      const rows = await fetchSentenceFeedbackForEmail(email);
      expect(rows, '1 fila').toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'done', verdict: 'minor', example: null, explanation });
      expect(fake.requests, '1 llamada').toHaveLength(1);
      expect(fake.requests[0]!.chunk).toBeTruthy();
      const ledger = await fetchSentenceFeedbackLedger(email);
      expect(ledger).toHaveLength(1);
      expect(JSON.stringify(ledger), 'ledger sin marcador').not.toContain(stamp);

      // Idempotencia: reenviar el mismo attempt devuelve el mismo feedback y 0 llamada.
      const again = await postAction(page, '/app/practice/session?/first-encounter', {
        ...fields2,
        personalSentence: sentence300,
      });
      expect(again.actionStatus, `reenvío mismo attempt 200 (${again.httpStatus} ${again.text.slice(0, 200)}; fields=${JSON.stringify({ ...fields2, personalSentence: sentence300.slice(0, 20) })})`).toBe(200);
      expect(again.text, 'misma data sentenceFeedback').toContain('sentenceFeedback');
      expect(again.text, 'mismo veredicto').toContain('minor');
      expect(fake.requests, 'reenvío no llama otra vez').toHaveLength(1);
      expect(await fetchSentenceFeedbackForEmail(email), 'sin fila duplicada').toHaveLength(1);
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(sentence300);
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupH307ForEmail(email).catch(() => undefined);
      await cleanupEncounterAuditForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('C: sin llm_transfer → consent 0 llamada/0 ledger + nota y Account; Attempt/noticed igual; report 409; Continue; axe', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await account('learner', `${CAMPAIGN}-c`);
    // Marcador no derivable del email/UUID (el email e2e lleva Date.now base36 y
    // admin lista cuentas); así el assert de admin HTML detecta solo fugas de frase.
    const stamp = randomUUID().slice(0, 6).toUpperCase();
    const sentence = `She looked forward to the meeting after work ${stamp}.`;
    try {
      await onboard(page, email);
      // Sin conceder llm_transfer.
      const beforeReview = await countReviewLogsForEmail(email);
      const { handle } = await openFirstEncounter(page);
      fake.queue({ mode: 'valid', verdict: 'correct', example: null });
      await submitOwnSentenceByFailure(page, sentence);
      const state = await waitOwnSentenceOutcome(page, 'consent');
      expect(state).toBe('consent');
      await expect(page.locator('#encounter-sentence-feedback')).toHaveAttribute('data-state', 'consent');
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(sentence);
      const consent = page.locator('#sentence-feedback-consent');
      await expect(consent).toBeVisible();
      await expect(consent).toHaveAttribute('role', 'status');
      await expect(consent).toContainText(
        'Turn on AI feedback in Account to get your sentences checked.',
      );
      const accountLink = consent.getByRole('link', { name: 'Account', exact: true });
      await expect(accountLink).toHaveAttribute('href', '/account');
      await expect(page.locator('#sentence-feedback-verdict')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-explanation')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-example')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-report')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-fallback')).toHaveCount(0);
      await expect(page.locator('#encounter-sentence-feedback-continue')).toHaveAttribute(
        'href',
        '/app/practice/session',
      );

      // 0 LLM, 0 ledger; Attempt/noticed/FSRS/ReviewLogs igual que con veredicto.
      expect(fake.requests, 'sin consentimiento: 0 llamada').toHaveLength(0);
      expect(await fetchSentenceFeedbackLedger(email), '0 filas ledger').toHaveLength(0);
      const rows = await fetchSentenceFeedbackForEmail(email);
      expect(rows, '1 fila not_authorized').toHaveLength(1);
      expect(rows[0]).toMatchObject({
        attemptId: handle.attemptId,
        status: 'not_authorized',
        verdict: null,
        explanation: null,
        example: null,
        failureCode: null,
        reported: false,
      });
      expect(JSON.stringify(rows[0]), 'fila sin frase').not.toContain(sentence);
      await expectFirstEncounterSaved(email, handle, sentence, beforeReview);
      await expectTarget44(page, '#encounter-sentence-feedback-continue');

      // Report de una fila not_authorized → 409 not_reportable.
      const report = await postAction(page, '/app/practice/session?/report-sentence-feedback', {
        attemptId: handle.attemptId,
      });
      expect(report.actionStatus, 'report en consent → 409').toBe(409);
      expect(report.text, 'not_reportable').toContain('not_reportable');
      expect((await fetchSentenceFeedbackByAttempt(handle.attemptId))?.reported, 'sigue sin reportar').toBe(
        false,
      );

      await setViewport(page, 1280);
      await maybeShot(page, 'h307-consent-1280');
      await expectNoAxeViolations(page, 'H-307 consent @1280');
      for (const width of [390, 1280]) {
        await expectNoHorizontalOverflow(page, width, `H-307 consent @${width}`);
      }
      await setViewport(page, 390);
      await maybeShot(page, 'h307-consent-390');
      await expectNoAxeViolations(page, 'H-307 consent @390');
      await setViewport(page, 1280);
      await continueFromFeedback(page);
      await page.reload();
      await ready(page);
      await expect(page.locator('#encounter-sentence-feedback')).toHaveCount(0);
      expect(fake.requests, 'recargar no llama').toHaveLength(0);
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupH307ForEmail(email).catch(() => undefined);
      await cleanupEncounterAuditForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('D: fallback 500 (2 llamadas, nunca provider caído silencioso) / timeout (1, sin reintento) → aviso+Continue, sin retry posterior; failure_code/ledger; report 409; axe', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await account('learner', `${CAMPAIGN}-d`);
    // Marcador no derivable del email/UUID (el email e2e lleva Date.now base36 y
    // admin lista cuentas); así el assert de admin HTML detecta solo fugas de frase.
    const stamp = randomUUID().slice(0, 6).toUpperCase();
    const sentences = [
      `He gave up the idea after the first meeting ${stamp}.`,
      `They looked forward to the weekend after the exam ${stamp}.`,
    ];
    const fallbackCopy = "We saved your sentence. We couldn't check it this time.";
    try {
      await onboard(page, email);
      await grantLlmTransfer(page);
      const beforeReview = await countReviewLogsForEmail(email);

      // ---- 1) 500 en 2 llamadas (reintento interno) → fallback provider_error ----
      await openFirstEncounter(page);
      fake.queue(
        { mode: 'http_error', status: 500 },
        { mode: 'http_error', status: 500 },
      );
      const { handle: h1, fields: f1 } = await prepareOwnSentence(page, sentences[0]!);
      await submitEncounter(page);
      await waitOwnSentenceOutcome(page, 'fallback');
      await expect(page.locator('#encounter-sentence-feedback')).toHaveAttribute('data-state', 'fallback');
      const fallback = page.locator('#sentence-feedback-fallback');
      await expect(fallback).toBeVisible();
      await expect(fallback).toHaveAttribute('role', 'status');
      await expect(fallback).toHaveText(fallbackCopy);
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(sentences[0]!);
      await expect(page.locator('#sentence-feedback-verdict')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-explanation')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-example')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-report')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-consent')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-loading')).toHaveCount(0);
      await expect(page.locator('#encounter-sentence-feedback-continue')).toHaveAttribute('href', '/app/practice/session');
      await expect(page.getByRole('button', { name: /try again|retry/i })).toHaveCount(0);
      expect(fake.requests, '500 + reintento = 2 llamadas').toHaveLength(2);
      await expectFirstEncounterSaved(email, h1, sentences[0]!, beforeReview);
      let rows = await fetchSentenceFeedbackForEmail(email);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        attemptId: h1.attemptId,
        status: 'failed',
        verdict: null,
        explanation: null,
        example: null,
        reported: false,
      });
      expect(['network', 'provider_error'], '500 → failure_code network/provider_error').toContain(
        rows[0]!.failureCode,
      );
      let ledger = await fetchSentenceFeedbackLedger(email);
      expect(ledger, '2 filas ledger error').toHaveLength(2);
      expect(ledger.every((role) => role.purpose === 'sentence_feedback' && role.status === 'error')).toBe(
        true,
      );
      expect(JSON.stringify(ledger), 'ledger sin frase').not.toContain(sentences[0]!);

      // Reenviar mismo attempt → devuelve fallback SIN llamar; report → 409.
      const resend = await postAction(page, '/app/practice/session?/first-encounter', {
        ...f1,
        personalSentence: sentences[0]!,
      });
      expect(resend.actionStatus, 'reenvío fallback 200').toBe(200);
      expect(resend.text, 'misma data fallback').toContain('sentenceFeedback');
      expect(resend.text, 'fallback persistido').toContain('fallback');
      expect(fake.requests, 'sin reintento posterior').toHaveLength(2);
      const report = await postAction(page, '/app/practice/session?/report-sentence-feedback', {
        attemptId: h1.attemptId,
      });
      expect(report.actionStatus, 'report en fallback → 409').toBe(409);
      expect(report.text).toContain('not_reportable');
      await maybeShot(page, 'h307-fallback-1280');
      await expectNoAxeViolations(page, 'H-307 fallback @1280');
      await expectTarget44(page, '#encounter-sentence-feedback-continue');
      await continueFromFeedback(page);

      // ---- 2) timeout (presupuesto 1200 ms; el HTTP falso tarda 3 s) → 1 llamada, timeout ----
      await openFirstEncounter(page);
      const beforeTimeoutRequests = fake.requests.length;
      fake.queue({
        mode: 'delay',
        delayMs: 3_000,
        then: { mode: 'valid', verdict: 'correct', example: null },
      });
      const { handle: h2 } = await prepareOwnSentence(page, sentences[1]!);
      await submitEncounter(page);
      await waitOwnSentenceOutcome(page, 'fallback');
      await expect(page.locator('#sentence-feedback-fallback')).toHaveText(fallbackCopy);
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(sentences[1]!);
      expect(fake.requests.length - beforeTimeoutRequests, 'timeout no reintenta: 1 llamada').toBe(1);
      await expectFirstEncounterSaved(email, h2, sentences[1]!, beforeReview);
      rows = await fetchSentenceFeedbackForEmail(email);
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({ attemptId: h2.attemptId, status: 'failed', failureCode: 'timeout' });
      ledger = await fetchSentenceFeedbackLedger(email);
      expect(ledger, '2 + 1 = 3 filas ledger').toHaveLength(3);
      for (const sentence of sentences.slice(0, 2)) {
        expect(JSON.stringify(ledger), 'ledger sin frases').not.toContain(sentence);
      }
      expect(rows.every((row) => !row.reported), 'ningún fallback reportado').toBe(true);
      expect(fake.requests.length, 'total 3 llamadas (2+1)').toBe(3);
      await setViewport(page, 390);
      await expectNoHorizontalOverflow(page, 390, 'H-307 fallback @390');
      await expectNoAxeViolations(page, 'H-307 fallback @390');
      await setViewport(page, 1280);
      await continueFromFeedback(page);
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupH307ForEmail(email).catch(() => undefined);
      await cleanupEncounterAuditForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('E: Report a problem → Reported. → admin #admin-sentence-feedback (sin frase/PII); auditoría ids; idempotente; A/B/roles', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    const ctxAdmin = await browser.newContext();
    const ctxTutor = await browser.newContext();
    const ctxOther = await browser.newContext();
    const ctxAnon = await browser.newContext();
    contexts.push(ctx, ctxAdmin, ctxTutor, ctxOther, ctxAnon);
    const page = await ctx.newPage();
    const pageAdmin = await ctxAdmin.newPage();
    const pageTutor = await ctxTutor.newPage();
    const pageOther = await ctxOther.newPage();
    const pageAnon = await ctxAnon.newPage();
    const email = await account('learner', `${CAMPAIGN}-e`);
    const emailAdmin = await account('admin', `${CAMPAIGN}-e-admin`);
    const emailTutor = await account('tutor', `${CAMPAIGN}-e-tutor`);
    const emailOther = await account('learner', `${CAMPAIGN}-e-other`);
    // Marcador no derivable del email/UUID (el email e2e lleva Date.now base36 y
    // admin lista cuentas); así el assert de admin HTML detecta solo fugas de frase.
    const stamp = randomUUID().slice(0, 6).toUpperCase();
    const sentence = `They put off the decision until the following week ${stamp}.`;
    const example = 'We should use this expression in a different situation next week.';
    let attemptId = '';
    try {
      // Admin antes de reportar: sección vacía.
      await signInWithMagicLink(pageAdmin, emailAdmin);
      await ready(pageAdmin);
      const adminNav = await pageAdmin.goto('/admin');
      expect(adminNav?.status()).toBeLessThan(400);
      await ready(pageAdmin);
      await expect(pageAdmin.locator('#admin-sentence-feedback')).toBeVisible();
      await expect(pageAdmin.locator('#admin-sentence-feedback')).toContainText(
        'No reported sentence feedback.',
      );
      await expect(pageAdmin.locator('[data-sentence-feedback-report]')).toHaveCount(0);

      await onboard(page, email);
      await grantLlmTransfer(page);
      const { handle } = await openFirstEncounter(page);
      attemptId = handle.attemptId;
      fake.queue({
        mode: 'valid',
        verdict: 'incorrect',
        example,
      });
      await submitOwnSentenceByFailure(page, sentence);
      await waitOwnSentenceOutcome(page, 'result');
      await expect(page.locator('#sentence-feedback-verdict')).toHaveAttribute('data-verdict', 'incorrect');
      const explanation = (await page.locator('#sentence-feedback-explanation').innerText()).trim();
      expect(explanation.length, 'explicación no vacía').toBeGreaterThan(0);
      expectNoRewriting(sentence, explanation, example);
      await expect(page.locator('#sentence-feedback-example')).toContainText(example);

      // Report: confirmación propia (Escape/Cancel) y envío.
      const reportButton = page.locator('#sentence-feedback-report');
      await expect(reportButton).toBeVisible();
      await reportButton.click();
      const confirm = page.locator('#sentence-feedback-report-confirm');
      await expect(confirm).toBeVisible();
      await expect(page.locator('#sentence-feedback-report-cancel')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(confirm).toHaveCount(0);
      await expect(reportButton).toBeFocused();
      await reportButton.click();
      await expect(confirm).toBeVisible();
      await page.locator('#sentence-feedback-report-cancel').click();
      await expect(confirm).toHaveCount(0);
      await expect(reportButton).toBeFocused();
      await reportButton.click();
      await expect(confirm).toBeVisible();
      await page.locator('#sentence-feedback-report-submit').click();
      await expect(page.locator('#sentence-feedback-reported')).toHaveText('Reported.', {
        timeout: 20_000,
      });
      await expect(page.locator('#sentence-feedback-reported')).toHaveAttribute('role', 'status');
      await expect(page.locator('#encounter-sentence-feedback')).toHaveAttribute('data-state', 'reported');
      await expect(page.locator('#encounter-sentence-feedback')).toHaveAttribute('data-reported', 'true');
      await expect(page.locator('#sentence-feedback-report')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-report-error')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-verdict')).toHaveAttribute('data-verdict', 'incorrect');
      await expect(page.locator('#sentence-feedback-explanation')).toHaveText(explanation);
      await expect(page.locator('#sentence-feedback-example')).toContainText(example);
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(sentence);

      const row = await fetchSentenceFeedbackByAttempt(attemptId);
      expect(row, 'fila reportada').toMatchObject({
        status: 'done',
        verdict: 'incorrect',
        explanation,
        example,
        reported: true,
      });
      expect(row?.reportedAt, 'reported_at').toBeTruthy();
      expect(JSON.stringify(row), 'fila sin frase').not.toContain(sentence);
      const audit = await fetchSentenceFeedbackAudit(email);
      expect(audit, '1 auditoría sentence_feedback.reported').toHaveLength(1);
      expect(audit[0]!.action).toBe('sentence_feedback.reported');
      expect(audit[0]!.actorId, 'actor learner').toBeTruthy();
      expect(audit[0]!.subjectId, 'subject uuid (id interno)').toMatch(UUID);
      expect(audit[0]!.details, 'detalles solo ids').toBeTruthy();
      const auditJson = JSON.stringify(audit);
      expect(auditJson, 'audit sin frase').not.toContain(sentence);
      expect(auditJson, 'audit sin marcador').not.toContain(stamp);
      expect(auditJson, 'audit sin email').not.toContain(email);
      expect(auditJson, 'audit sin clave').not.toContain('test-key-h307');
      expect(fake.requests, 'report no llama al LLM').toHaveLength(1);

      // Idempotencia: segundo report directo → 200, sin segunda auditoría.
      const again = await postAction(page, '/app/practice/session?/report-sentence-feedback', {
        attemptId,
      });
      expect(again.actionStatus, 'report idempotente 200').toBe(200);
      expect(again.text).toMatch(/reported/);
      expect(await fetchSentenceFeedbackAudit(email), 'sigue 1 auditoría').toHaveLength(1);

      // Admin: ve la corrección reportada, sin frase/email/PII.
      const reported = await fetchReportedSentenceFeedback();
      const adminRow = reported.find((item) => item.attemptId === attemptId);
      expect(adminRow, 'admin ve la fila reportada').toMatchObject({
        senseId: handle.senseId,
        verdict: 'incorrect',
        explanation,
        example,
      });
      expect(JSON.stringify(adminRow), 'admin row sin frase').not.toContain(sentence);
      expect(JSON.stringify(reported), 'reported sin email').not.toContain(email);
      await pageAdmin.reload();
      await ready(pageAdmin);
      const adminSection = pageAdmin.locator('#admin-sentence-feedback');
      await expect(adminSection).toBeVisible();
      await expect(adminSection).not.toContainText('No reported sentence feedback.');
      const adminItem = adminSection.locator(`[data-sentence-feedback-report][data-attempt-id="${attemptId}"]`);
      await expect(adminItem).toBeVisible();
      await expect(adminItem).toHaveAttribute('data-sense-id', handle.senseId);
      await expect(adminItem).toHaveAttribute('data-verdict', 'incorrect');
      await expect(adminItem).toContainText(explanation);
      await expect(adminItem).toContainText(example);
      const adminText = await pageAdmin.locator('main#main-content').innerText();
      expect(adminText, 'admin sin frase').not.toContain(sentence);
      expect(adminText, 'admin sin marcador').not.toContain(stamp);
      // El panel admin puede listar cuentas (email) en su consola de usuarios;
      // la sección de sentence feedback y su payload NO deben llevar email.
      const adminSectionText = await adminSection.innerText();
      expect(adminSectionText, 'sección sentence feedback sin frase').not.toContain(sentence);
      expect(adminSectionText, 'sección sentence feedback sin marcador').not.toContain(stamp);
      expect(adminSectionText, 'sección sentence feedback sin email').not.toContain(email);
      const adminHtml = await pageAdmin.content();
      expect(adminHtml, 'admin HTML sin frase').not.toContain(sentence);
      expect(adminHtml, 'admin HTML sin marcador').not.toContain(stamp);
      const adminDataRes = await pageAdmin.request.get('/admin/__data.json');
      expect(adminDataRes.status()).toBeLessThan(400);
      const adminData = await adminDataRes.text();
      expect(adminData, 'admin data sin frase').not.toContain(sentence);
      expect(adminData, 'admin data sin marcador').not.toContain(stamp);
      await setViewport(pageAdmin, 1280);
      await expectNoAxeViolations(pageAdmin, 'H-307 admin sentence feedback @1280');

      // A/B y roles: otro learner no ve la frase; no puede reportar; admin/tutor
      // no entran en /app/practice/session; learner/tutor no entran en /admin; anónimo → sign-in.
      await signInWithMagicLink(pageOther, emailOther);
      await ready(pageOther);
      await pageOther.goto('/app/practice/session');
      await ready(pageOther);
      const otherHtml = await pageOther.content();
      expect(otherHtml, 'B no ve la frase de A').not.toContain(sentence);
      expect(otherHtml, 'B no ve el feedback de A').not.toContain(explanation);
      const otherData = await (await pageOther.request.get('/app/practice/session/__data.json')).text();
      expect(otherData, 'B data sin frase de A').not.toContain(sentence);
      expect(otherData, 'B data sin feedback de A').not.toContain(explanation);
      const otherReport = await postAction(pageOther, '/app/practice/session?/report-sentence-feedback', {
        attemptId,
      });
      expect(otherReport.actionStatus, 'report ajeno → 409').toBe(409);
      expect(otherReport.text).toContain('not_reportable');
      expect((await fetchSentenceFeedbackByAttempt(attemptId))?.reported, 'A sigue reportada').toBe(
        true,
      );
      expect(await fetchSentenceFeedbackAudit(email), 'report ajeno no audita').toHaveLength(1);

      await signInWithMagicLink(pageTutor, emailTutor);
      await ready(pageTutor);
      const tutorPractice = await pageTutor.goto('/app/practice/session');
      await ready(pageTutor);
      expect(tutorPractice?.status(), 'tutor /app/practice/session → 403').toBe(403);
      const tutorAdmin = await pageTutor.goto('/admin');
      await ready(pageTutor);
      expect(tutorAdmin?.status(), 'tutor /admin → 403').toBe(403);

      const adminPractice = await pageAdmin.goto('/app/practice/session');
      await ready(pageAdmin);
      expect(adminPractice?.status(), 'admin /app/practice/session → 403').toBe(403);

      const learnerAdmin = await page.goto('/admin');
      await ready(page);
      expect(learnerAdmin?.status(), 'learner /admin → 403').toBe(403);

      await pageAnon.goto('/app/practice/session');
      await ready(pageAnon);
      await expect(pageAnon, 'anónimo /app/practice/session → sign-in').toHaveURL(/\/sign-in/);
      await pageAnon.goto('/admin');
      await ready(pageAnon);
      await expect(pageAnon, 'anónimo /admin → sign-in').toHaveURL(/\/sign-in/);

      // La tarjeta no desaparece para A: Continue sigue y el feedback no se re-sirve
      // tras continuar/recargar; 1 sola llamada total.
      await page.goto('/app/practice/session');
      await ready(page);
      await expect(page.locator('#encounter-sentence-feedback')).toHaveCount(0);
      expect(fake.requests, 'solo 1 llamada en toda la prueba').toHaveLength(1);
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      for (const item of [email, emailAdmin, emailTutor, emailOther]) {
        await cleanupH307ForEmail(item).catch(() => undefined);
        await cleanupEncounterAuditForEmail(item).catch(() => undefined);
      }
      await cleanupE2eAccounts();
    }
  });

  test('F: offline antes de guardar → #encounter-error conserva la frase (NO fallback); online → result; recarga/reenvío no re-sirve ni llama; axe', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await account('learner', `${CAMPAIGN}-f`);
    // Marcador no derivable del email/UUID (el email e2e lleva Date.now base36 y
    // admin lista cuentas); así el assert de admin HTML detecta solo fugas de frase.
    const stamp = randomUUID().slice(0, 6).toUpperCase();
    const sentence = `They came up with a better plan after the meeting ${stamp}.`;
    try {
      await onboard(page, email);
      await grantLlmTransfer(page);
      const beforeReview = await countReviewLogsForEmail(email);
      const { handle } = await openFirstEncounter(page);
      fake.queue({ mode: 'valid', verdict: 'correct', example: null });
      const { handle: prepared, fields } = await prepareOwnSentence(page, sentence);
      expect(prepared.attemptId).toBe(handle.attemptId);

      await ctx.setOffline(true);
      await page.waitForTimeout(200);
      await page.locator('#encounter-submit').click();
      await expect(page.locator('#encounter-error')).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('#encounter-error')).toContainText(/couldn't/i);
      await expect(page.locator('#encounter-own-sentence')).toHaveValue(sentence);
      await expect(page.locator('#encounter-sentence-feedback')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-fallback')).toHaveCount(0);
      await expect(page.locator('#encounter-sentence-feedback-continue')).toHaveCount(0);
      expect(await fetchAttemptsForSense(email, handle.senseId), 'offline no crea Attempt').toHaveLength(0);
      expect(await fetchSentenceFeedbackForEmail(email), 'offline no crea feedback').toHaveLength(0);
      expect(fake.requests, 'offline no llama al LLM').toHaveLength(0);

      await ctx.setOffline(false);
      await page.waitForTimeout(300);
      await page.locator('#encounter-submit').click();
      await waitOwnSentenceOutcome(page, 'result');
      await expect(page.locator('#sentence-feedback-sentence')).toHaveText(sentence);
      await expect(page.locator('#sentence-feedback-verdict')).toHaveAttribute('data-verdict', 'correct');
      await expect(page.locator('#sentence-feedback-verdict')).toHaveText('Good use');
      await expect(page.locator('#sentence-feedback-example')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-fallback')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-consent')).toHaveCount(0);
      expect(fake.requests, '1 llamada tras recuperar').toHaveLength(1);
      await expectFirstEncounterSaved(email, prepared, sentence, beforeReview);

      // Reenvío del mismo attempt → misma data, 0 llamada; no re-sirve.
      const again = await postAction(page, '/app/practice/session?/first-encounter', {
        ...fields,
        personalSentence: sentence,
      });
      expect(again.actionStatus, 'reenvío mismo attempt 200').toBe(200);
      expect(again.text, 'misma data').toContain('sentenceFeedback');
      expect(again.text, 'correct').toContain('correct');
      expect(fake.requests, 'reenvío no llama').toHaveLength(1);

      await setViewport(page, 1280);
      await maybeShot(page, 'h307-result-correct-1280');
      await expectNoAxeViolations(page, 'H-307 result correct @1280');
      for (const width of [390, 1280]) {
        await expectNoHorizontalOverflow(page, width, `H-307 result correct @${width}`);
      }
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-307 result correct @390');
      await setViewport(page, 1280);
      await continueFromFeedback(page);
      await page.reload();
      await ready(page);
      await expect(page.locator('#encounter-sentence-feedback')).toHaveCount(0);
      expect(fake.requests, 'recargar no re-sirve ni llama').toHaveLength(1);
      expect(await fetchSentenceFeedbackForEmail(email), 'fila única persiste').toHaveLength(1);
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupH307ForEmail(email).catch(() => undefined);
      await cleanupEncounterAuditForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });

  test('G: captura H-304 con RN-01 lleno → pendingTomorrow con frase: 0 LLM/0 feedback/0 ledger; Attempt guardado, ítem captured; Continue; sin feedback', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await account('learner', `${CAMPAIGN}-g`);
    // Marcador no derivable del email/UUID (el email e2e lleva Date.now base36 y
    // admin lista cuentas); así el assert de admin HTML detecta solo fugas de frase.
    const stamp = randomUUID().slice(0, 6).toUpperCase();
    const token = `qah307g${stamp}`;
    const bookSentence = `They were ${token} to accept the new schedule.`;
    const ownSentence = `She gave in to the pressure after the long week ${stamp}.`;
    const definition = 'unwilling and hesitant to do something';
    const books: string[] = [];
    const senses: string[] = [];
    try {
      await onboard(page, email);
      await grantLlmTransfer(page);
      const seeded = await seedHighValueCaptureRuntime(email, {
        token,
        sentence: bookSentence,
        definition,
      });
      books.push(seeded.bookId);
      senses.push(seeded.senseId);

      // RN-01 lleno: 10 marcos C-07 notados ayer + 4 PHaVE; la captura queda pending.
      const catalog = await fetchC07Catalog();
      const frames = catalog.frames
        .filter((frame) => frame.wave === 1)
        .sort((a, b) => a.seedOrder - b.seedOrder)
        .slice(0, 10);
      const structures = [...catalog.structures]
        .sort((a, b) => a.groupNo - b.groupNo || a.seedOrder - b.seedOrder)
        .slice(0, 4);
      expect(frames).toHaveLength(10);
      expect(structures).toHaveLength(4);
      const yesterday = new Date(Date.now() - 24 * 3600_000).toISOString();
      await seedC07Noticed(email, {
        frames: frames.map((frame) => frame.frameId),
        structures: structures.map((structure) => structure.code),
        createdAt: yesterday,
      });

      // 4 FirstEncounter PHaVE (sin frase propia) → siguiente es la captura.
      // Los 3 primeros avanzan a otra ficha PHaVE; el 4.º avanza a la captura
      // (sin `data-card-id`), que no entiende `waitForEncounterAdvance` de H-207.
      for (let index = 0; index < 3; index += 1) {
        await page.goto('/app/practice/session');
        await ready(page);
        await expect(
          page.locator('article.first-encounter[data-encounter-source="phave"]'),
          `FirstEncounter PHaVE ${index + 1}/4`,
        ).toBeVisible({ timeout: 30_000 });
        await failTwiceRevealAndCopy(page);
      }
      await page.goto('/app/practice/session');
      await ready(page);
      await expect(
        page.locator('article.first-encounter[data-encounter-source="phave"]'),
        'FirstEncounter PHaVE 4/4',
      ).toBeVisible({ timeout: 30_000 });
      await prepareOwnSentence(page, '');
      await submitEncounter(page);
      const capture = page.locator('article.first-encounter[data-encounter-source="capture"]');
      await expect(capture).toBeVisible({ timeout: 30_000 });
      await ready(page);
      await expect(capture).toHaveAttribute('data-generation-state', 'minimal');
      await expect(capture).toHaveAttribute('data-pending-tomorrow', 'false');
      await expect(capture.locator('#encounter-own-sentence')).toBeVisible();

      fake.reset();
      const { handle } = await prepareOwnSentence(page, ownSentence);
      await submitEncounter(page);
      const state = await waitOwnSentenceOutcome(page, 'pending');
      expect(state).toBe('pending');
      const pending = page.locator('#encounter-pending');
      await expect(pending).toBeVisible();
      await expect(pending).toHaveAttribute('role', 'status');
      await expect(pending).toContainText('Pending for tomorrow');
      await expect(page.locator('#encounter-sentence-feedback')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-fallback')).toHaveCount(0);
      await expect(page.locator('#sentence-feedback-consent')).toHaveCount(0);
      await expect(page.locator('#encounter-continue')).toBeVisible();

      // 0 LLM / 0 ledger / 0 feedback; frase guardada en Attempt; ítem sigue captured.
      expect(fake.requests, 'pending no llama al LLM').toHaveLength(0);
      expect(await fetchSentenceFeedbackLedger(email), 'pending 0 ledger').toHaveLength(0);
      expect(await fetchSentenceFeedbackForEmail(email), 'pending 0 feedback').toHaveLength(0);
      const attempts = await fetchAttemptsForSense(email, handle.senseId);
      expect(attempts, 'Attempt first_encounter con frase').toHaveLength(1);
      expect(JSON.stringify(attempts[0]!.response), 'frase guardada en Attempt').toContain(ownSentence);
      expect(attempts[0]!.result?.pendingTomorrow, 'Attempt pendingTomorrow').toBe(true);
      const items = await fetchCaptureItemDetail(email, handle.senseId);
      expect(items, '1 ítem').toHaveLength(1);
      expect(items[0]).toMatchObject({ masteryState: 'captured' });
      expect(items[0]!.receptiveFsrs, 'sin receptiva aún').toBeNull();
      const report = await postAction(page, '/app/practice/session?/report-sentence-feedback', {
        attemptId: handle.attemptId,
      });
      expect(report.actionStatus, 'no reportable en pending').toBe(409);
      expect(report.text).toContain('not_reportable');

      await page.locator('#encounter-continue').click();
      await expect(page).toHaveURL(/\/app\/practice\/session$/);
      await ready(page);
      await expect(page.locator('#encounter-sentence-feedback')).toHaveCount(0);
      expect(fake.requests, 'seguir/recargar no llama').toHaveLength(0);
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupEncounterAuditForEmail(email).catch(() => undefined);
      await cleanupH307ForEmail(email).catch(() => undefined);
      await deleteC07ItemsForEmail(email).catch(() => undefined);
      await deleteCaptureCards(senses).catch(() => undefined);
      await cleanupH304Books(books).catch(() => undefined);
      await cleanupE2eAccounts();
    }
  });
});

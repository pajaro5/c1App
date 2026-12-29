import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  answerKeyOf,
  assertH501TestDb,
  cleanupH501ForEmail,
  countH501Remnants,
  createH501Learner,
  evidenceOf,
  fetchH501Attempts,
  fetchH501Sets,
  makeH501Passage,
  questionAt,
  questionsOfType,
  seedH501Chapter,
  seedH501LlmConsent,
  wrongOptionFor,
  type H501ChapterFixture,
  type H501Question,
  type H501SetRow
} from './helpers/h501-db';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { cleanupReadingForEmail } from './helpers/reading-db';
import { signInWithMagicLink } from './helpers/placement';
import { settleUi } from './helpers/signin';

/**
 * H-501 · Preguntas del capítulo (`lectura-escritura.md` §3, CU-32/CU-42,
 * RN-16/RN-17/RN-88, H-501).
 *
 * Ejecución:
 * - **CI** (`process.env.CI`): servidor global del job (`http://localhost:5173`)
 *   y BD efímera `c1` del job e2e (sin `E2E_BASE_URL`).
 * - **Local**: SOLO con `E2E_BASE_URL` propio (p. ej. `http://localhost:5186`) y
 *   `DATABASE_URL=c1_test`; nunca 5173 ni `c1` (Pablo está probando allí).
 *   Sin servidor propio o con puerto 5173, los tests se saltan.
 * Textos 100% sintéticos; no se imprimen pasajes, claves, ítems ni PII.
 *
 * Casos:
 * A. Dueño con capítulo terminado + `llm_transfer` (aprendiz sembrado en BD,
 *    sin bloque 1/placement): entrada por Reader (`#reader-questions`), generación fake, preguntas sin claves/evidencia antes de
 *    responder, inferencia incorrecta + Why? (mark/evidencia/explicación),
 *    literal incorrecta + corrección fake + Why?, crítica con follow-up y
 *    contraargumento (Attempt W1, sin Reading), axe/overflow 320/390/1280 y
 *    teclado básico (tabs con flechas, radio con Space).
 * B. RN-88: `H501_DISCARD_ONCE` (se descarta una inferencia por el segundo
 *    respondedor y se regenera una vez; quedan 6) y `H501_ALWAYS_DISCARD`
 *    (la marcada no aparece; quedan 4 válidas).
 * C. Sin `llm_transfer`: `needs_consent` + enlace a /consent/llm?returnTo + banco, 0 sets/0 Attempts.
 *    ReadingNow (que exige bloque 1) no se cubre: H-501 no depende de placement.
 * D. `H501_FAIL`: `failed` + banco + `failure_code='comprehension_generation_failed'`.
 * E. Acceso: otro aprendiz no ve el capítulo/preguntas ni el pasaje.
 * F. axe/overflow/teclado (en A) y reorder en pasaje largo (Reading Part 7, RUE7).
 * G. Limpieza en `afterAll`: sets/answers/Attempts/books/finishes a 0.
 *
 * Fake de H-501: 3 literales (RUE8), 2 inferencias (RUE5), 1 crítica (W1);
 * las preguntas se guardan con `answerKey`/`evidence` en BD, nunca en el load
 * de la página; `H501_BLIND_MISMATCH` marca la inferencia que el check ciego
 * falla. No hay HTTP falso ni llamadas reales (AI_MODE=fake en el 5186).
 */
const BASE = (process.env.E2E_BASE_URL ?? '').replace(/\/+$/, '');
const BASE_PORT = BASE ? new URL(BASE).port : '';
const IS_CI = Boolean(process.env.CI);
const HAS_OWN_SERVER = Boolean(BASE) && BASE_PORT !== '5173';
// CI: servidor global 5173 (o E2E_BASE_URL si el job lo aporta). Local: solo
// servidor propio; nunca 5173/c1.
const TARGET_BASE = IS_CI
  ? HAS_OWN_SERVER
    ? BASE
    : 'http://localhost:5173'
  : HAS_OWN_SERVER
    ? BASE
    : 'http://localhost:5186';
const RUN = IS_CI || HAS_OWN_SERVER;

test.skip(
  !RUN,
  'H-501 e2e en local solo con E2E_BASE_URL propio (5186) y DATABASE_URL=c1_test; en CI usa 5173/c1 efímera'
);
test.use({ baseURL: TARGET_BASE });
test.describe.configure({ mode: 'serial', timeout: 240_000 });

test.beforeAll(() => {
  if (!RUN) return;
  assertH501TestDb();
});

const createdEmails: string[] = [];

async function account(label: string): Promise<string> {
  const email = await createInvitedAccount('learner', label);
  createdEmails.push(email);
  return email;
}

/**
 * Aprendiz e2e directamente en BD (rol learner verificado), sin placement ni
 * bloque 1 (H-501 no depende de H-233). El login es magic link real; la
 * privacidad la acepta `signInWithMagicLink`; `llm_transfer` se siembra en BD.
 */
async function directLearner(
  page: Page,
  label: string,
  options: { llm?: boolean } = {}
): Promise<string> {
  const email = await account(label);
  await createH501Learner(email);
  if (options.llm !== false) await seedH501LlmConsent(email);
  await signInWithMagicLink(page, email);
  await settleUi(page);
  return email;
}

async function openFromReader(page: Page, fixture: H501ChapterFixture): Promise<void> {
  await page.goto(`/app/read/${fixture.bookId}/${fixture.chapterId}`);
  await settleUi(page);
  const link = page.locator('#reader-questions');
  await expect(link).toBeVisible({ timeout: 30_000 });
  await link.click();
  await expect(page).toHaveURL(
    new RegExp(`/app/read/${fixture.bookId}/${fixture.chapterId}/questions$`)
  );
  await settleUi(page);
}

async function waitState(page: Page, state: string): Promise<void> {
  await expect(page.locator('#comprehension')).toHaveAttribute('data-state', state, {
    timeout: 60_000
  });
}

async function setFor(email: string, chapterId: string): Promise<H501SetRow> {
  const sets = await fetchH501Sets(email);
  const set = sets.find((candidate) => candidate.chapterId === chapterId);
  if (!set) throw new Error('No hay comprehension_set para el capítulo e2e');
  return set;
}

async function openTab(page: Page, type: string): Promise<void> {
  await page.locator(`#comprehension-tab-${type}`).click();
  await expect(page.locator('#comprehension-question')).toHaveAttribute('data-type', type);
  await expect(page.locator('#comprehension-stem')).toBeVisible();
}

async function activeIndex(page: Page): Promise<number> {
  const raw = await page.locator('#comprehension-question').getAttribute('data-index');
  const index = Number(raw);
  if (!Number.isInteger(index) || index < 0) throw new Error('Índice de pregunta inválido');
  return index;
}

async function answerVisible(page: Page, verdict: string): Promise<void> {
  await expect(page.locator('#comprehension-feedback')).toHaveAttribute('data-verdict', verdict, {
    timeout: 30_000
  });
  await expect(page.locator('#comprehension-feedback')).toBeVisible();
}

/** Antes de responder no hay claves/evidencia ni explicación en load/HTML/UI. */
async function expectNoSecretsBeforeAnswer(
  page: Page,
  set: H501SetRow,
  urlPath: string
): Promise<void> {
  const evidence = set.questions.flatMap((_, index) => evidenceOf(questionAt(set, index)));
  // Solo la sección de preguntas: tras navegar desde Reader, el HTML completo
  // puede conservar el script SSR de Reader (el dueño sí puede ver su pasaje);
  // lo que no debe llevar claves/evidencia es la pregunta ni su load.
  const visibleText = await page.locator('#comprehension').innerText();
  const html = await page.locator('#comprehension').evaluate((element) => element.outerHTML);
  for (const span of evidence) {
    expect(visibleText, 'texto visible sin evidencia antes de responder').not.toContain(span);
    expect(html, 'HTML sin evidencia antes de responder').not.toContain(span);
  }
  const dataRes = await page.request.get(`${new URL(page.url()).origin}${urlPath}/__data.json`);
  expect(dataRes.status()).toBeLessThan(400);
  const data = await dataRes.text();
  for (const forbidden of ['"answerKey"', '"answer_key"', '"evidence"', '"explanation"', '"correctOrder"']) {
    expect(data, `load sin ${forbidden} antes de responder`).not.toContain(forbidden);
  }
  for (const span of evidence) {
    expect(data, 'load sin evidencia antes de responder').not.toContain(span);
  }
  await expect(page.locator('#comprehension-feedback')).toHaveCount(0);
  await expect(page.locator('#comprehension-why-panel')).toHaveCount(0);
}

/** Abre Why? (con teclado si se pide) y comprueba mark/evidencia + explicación. */
async function openWhyAndCheck(
  page: Page,
  email: string,
  questionIndex: number,
  viaKeyboard = false
): Promise<void> {
  const why = page.locator('#comprehension-why');
  await expect(why).toBeVisible();
  if (viaKeyboard) {
    await why.focus();
    await page.keyboard.press('Enter');
  } else {
    await why.click();
  }
  const panel = page.locator('#comprehension-why-panel');
  await expect(panel).toBeVisible();
  const attempts = await fetchH501Attempts(email);
  const answered = attempts.find((attempt) => attempt.questionIndex === questionIndex);
  if (!answered) throw new Error('Sin respuesta H-501 para Why?');
  const marks = (await panel.locator('mark').allInnerTexts()).map((text) =>
    text.replace(/\s+/g, ' ').trim()
  );
  expect(marks.length, 'Why? con evidencia resaltada').toBeGreaterThan(0);
  const evidence = Array.isArray(answered.evidence) ? answered.evidence.map(String) : [];
  if (evidence.length > 0) {
    const markText = marks.join(' ');
    expect(
      evidence.some(
        (span) => span.trim().length > 0 && (markText.includes(span.trim()) || span.includes(markText))
      ),
      'Why? con la evidencia guardada en la respuesta'
    ).toBe(true);
  }
  const panelText = (await panel.innerText()).replace(/\s+/g, ' ');
  if (answered.explanation.trim().length > 0) {
    expect(panelText, 'Why? con explicación').toContain(answered.explanation.trim());
  }
}

/** Ordena los párrafos del reorder al orden correcto (answerKey) con los botones. */
async function arrangeReorder(page: Page, question: H501Question): Promise<void> {
  const raw = answerKeyOf(question);
  const target = raw
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (target.length < 2) throw new Error('Pregunta reorder sin answerKey');
  const readIds = async (): Promise<string[]> =>
    page
      .locator('#comprehension-reorder [data-paragraph-id]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-paragraph-id') ?? ''));
  for (let position = 0; position < target.length; position += 1) {
    for (let guard = 0; guard < 12; guard += 1) {
      const ids = await readIds();
      if (ids[position] === target[position]) break;
      const current = ids.indexOf(target[position] ?? '');
      if (current < 0) throw new Error('Párrafo del reorder no encontrado');
      const movingUp = current > position;
      const selector = movingUp
        ? `#comprehension-move-up-${current}`
        : `#comprehension-move-down-${current}`;
      await page.locator(selector).click();
      // Un clic mueve el párrafo un solo paso; se espera ese paso antes de seguir.
      await expect
        .poll(async () => (await readIds()).indexOf(target[position] ?? ''), { timeout: 10_000 })
        .toBe(movingUp ? current - 1 : current + 1);
    }
    await expect
      .poll(async () => (await readIds())[position], { timeout: 10_000 })
      .toBe(target[position]);
  }
}

test.afterAll(async () => {
  if (!RUN) return;
  const emails = [...createdEmails];
  for (const email of emails) {
    await cleanupH501ForEmail(email).catch(() => undefined);
    await cleanupReadingForEmail(email).catch(() => undefined);
  }
  await cleanupE2eAccounts();
  const remnants = await countH501Remnants(emails);
  expect(remnants, 'c1_test sin restos H-501 tras la limpieza').toEqual({
    sets: 0,
    answers: 0,
    attempts: 0,
    finishes: 0,
    books: 0
  });
});

test.describe('H-501 · preguntas del capítulo', () => {
  test('A: dueño con consentimiento → Reader, generación, respuestas + Why?, crítica y axe/teclado', async ({
    page
  }) => {
    const email = await directLearner(page, 'h501-a');
    const fixture = await seedH501Chapter(email, {
      passage: makeH501Passage({ marker: 'H501_DISCARD_ONCE' })
    });

    // Entrada 1: Reader → #reader-questions.
    await openFromReader(page, fixture);
    await waitState(page, 'ready');
    await expect(page.locator('#comprehension-title')).toBeVisible();

    const set = await setFor(email, fixture.chapterId);
    expect(set.questions, 'H501_DISCARD_ONCE: 6 preguntas finales').toHaveLength(6);
    expect(set.generationAttempts, 'una regeneración').toBe(2);
    expect(questionsOfType(set, 'literal'), 'literales').toHaveLength(3);
    expect(questionsOfType(set, 'inference'), 'inferencias').toHaveLength(2);
    expect(questionsOfType(set, 'critical'), 'crítica').toHaveLength(1);
    expect(
      set.questions.map((_, index) => questionAt(set, index).stem).join(' '),
      'sin la inferencia marcada H501_BLIND_MISMATCH'
    ).not.toContain('H501_BLIND_MISMATCH');
    const discarded = set.discarded.filter(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        (entry as { type?: string }).type === 'inference' &&
        Array.isArray((entry as { reasons?: unknown[] }).reasons) &&
        (entry as { reasons?: unknown[] }).reasons!.includes('blind_answer_mismatch')
    );
    expect(discarded, 'RN-88: inferencia descartada por el segundo respondedor').toHaveLength(1);
    expect(
      questionsOfType(set, 'inference')
        .map((question) => answerKeyOf(question))
        .sort(),
      'quedan inferencias válidas con clave B y C (la B marcada se regenera)'
    ).toEqual(['B', 'C']);

    // Reabrir desde Reader (mismo set, sin regenerar). ReadingNow exige bloque 1
    // (placement) y H-501 no depende de él; la entrada cubierta es Reader.
    const before = (await fetchH501Sets(email)).length;
    await openFromReader(page, fixture);
    await waitState(page, 'ready');
    expect((await fetchH501Sets(email)).length, 'no se duplica el set').toBe(before);
    expect((await setFor(email, fixture.chapterId)).generationAttempts).toBe(2);

    // Sin claves/evidencia antes de responder.
    const questionsUrl = new URL(page.url()).pathname;
    await expectNoSecretsBeforeAnswer(page, set, questionsUrl);

    // F: sin overflow ni axe a 320/390/1280 mientras hay preguntas.
    for (const width of [320, 390, 1280]) {
      await expectNoHorizontalOverflow(page, width, 'H-501 preguntas');
      await expectNoAxeViolations(page, `H-501 preguntas @${width}`);
    }
    await setViewport(page, 1280);

    // Teclado: tablist con flecha derecha (literal → inference) y radio con Space.
    await page.locator('#comprehension-tab-literal').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#comprehension-question')).toHaveAttribute('data-type', 'inference');
    await expect(page.locator('#comprehension-tab-inference')).toBeFocused();
    const inferenceIndex = await activeIndex(page);
    const inferenceQuestion = questionAt(set, inferenceIndex);
    const wrongLetter = wrongOptionFor(inferenceQuestion);
    await page.locator(`#comprehension-option-${wrongLetter}`).focus();
    await page.keyboard.press('Space');
    await expect(page.locator(`#comprehension-option-${wrongLetter}`)).toBeChecked();
    await page.locator('#comprehension-submit').click();
    await answerVisible(page, 'incorrect');
    await openWhyAndCheck(page, email, inferenceIndex, true);
    await expectNoAxeViolations(page, 'H-501 Why? @1280');

    // Literal incorrecta: corrección fake + Why?.
    await openTab(page, 'literal');
    const literalIndex = await activeIndex(page);
    await page.locator('#comprehension-answer').fill('Zebra moonlight tractor.');
    await page.locator('#comprehension-submit').click();
    await answerVisible(page, 'incorrect');
    await openWhyAndCheck(page, email, literalIndex);

    // Crítica: no se puntúa; follow-up + contraargumento; Attempt Writing, no Reading.
    await openTab(page, 'critical');
    await page.locator('#comprehension-answer').fill(
      'The first idea is convincing because the plan sounds practical and clear.'
    );
    await page.locator('#comprehension-submit').click();
    await answerVisible(page, 'ungraded');
    await expect(page.locator('#comprehension-critical-followup')).toBeVisible();
    await expect(page.locator('#comprehension-critical-counterpoint')).toBeVisible();

    // BD: respuestas y Attempts con ExamTarget; sin Reading en la crítica.
    const attempts = await fetchH501Attempts(email);
    expect(attempts, '3 respuestas registradas').toHaveLength(3);
    const inferenceAttempt = attempts.find((attempt) => attempt.questionType === 'inference');
    const literalAttempt = attempts.find((attempt) => attempt.questionType === 'literal');
    const criticalAttempt = attempts.find((attempt) => attempt.questionType === 'critical');
    expect(inferenceAttempt, 'Attempt inferencia').toBeDefined();
    expect(literalAttempt, 'Attempt literal').toBeDefined();
    expect(criticalAttempt, 'Attempt crítica').toBeDefined();
    expect(inferenceAttempt).toMatchObject({
      examPart: 'RUE5',
      verdict: 'incorrect',
      activityType: 'comprehension',
      answer: wrongLetter
    });
    expect(literalAttempt).toMatchObject({
      examPart: 'RUE8',
      verdict: 'incorrect',
      activityType: 'comprehension',
      answer: 'Zebra moonlight tractor.'
    });
    expect(criticalAttempt).toMatchObject({
      examPart: 'W1',
      verdict: 'ungraded',
      activityType: 'comprehension',
      track: 'productive'
    });
    expect(criticalAttempt!.examPart, 'crítica sin Reading').not.toMatch(/^R/);
    expect(criticalAttempt!.followUp, 'follow-up de la crítica').toBeTruthy();
    expect(criticalAttempt!.counterpoint, 'contraargumento de la crítica').toBeTruthy();
    for (const attempt of attempts) {
      expect(attempt.subskillCodes.length, 'ExamTarget con subdestreza').toBeGreaterThan(0);
      expect(attempt.examItemId, 'sin exam_item').toBeNull();
    }
  });

  test('B1: RN-88 con H501_DISCARD_ONCE — se descarta una inferencia y se regenera una vez', async ({
    page
  }) => {
    const email = await directLearner(page, 'h501-b1');
    const fixture = await seedH501Chapter(email, {
      passage: makeH501Passage({ marker: 'H501_DISCARD_ONCE' })
    });
    await openFromReader(page, fixture);
    await waitState(page, 'ready');
    const set = await setFor(email, fixture.chapterId);
    expect(set.questions).toHaveLength(6);
    expect(set.generationAttempts).toBe(2);
    expect(questionsOfType(set, 'inference')).toHaveLength(2);
    const inferenceStems = questionsOfType(set, 'inference').map((question) => question.stem);
    expect(inferenceStems.join(' ')).not.toContain('H501_BLIND_MISMATCH');
    expect(
      inferenceStems.filter((stem) => stem.includes('H501_BLIND_MISMATCH')),
      'la inferencia marcada no aparece en la vista final'
    ).toHaveLength(0);
    const mismatches = set.discarded.filter((entry) => {
      if (!entry || typeof entry !== 'object') return false;
      const reasons = (entry as { reasons?: unknown[] }).reasons;
      return Array.isArray(reasons) && reasons.includes('blind_answer_mismatch');
    });
    expect(mismatches.length, 'descarte por el segundo respondedor').toBeGreaterThanOrEqual(1);
    expect(
      questionsOfType(set, 'inference')
        .map((question) => answerKeyOf(question))
        .sort()
    ).toEqual(['B', 'C']);
  });

  test('B2: RN-88 con H501_ALWAYS_DISCARD — la marcada no aparece y quedan 4 válidas', async ({
    page
  }) => {
    const email = await directLearner(page, 'h501-b2');
    const fixture = await seedH501Chapter(email, {
      passage: makeH501Passage({ marker: 'H501_ALWAYS_DISCARD' })
    });
    await openFromReader(page, fixture);
    await waitState(page, 'ready');
    const set = await setFor(email, fixture.chapterId);
    expect(set.questions.length, 'quedan 4 válidas (>=3)').toBe(4);
    expect(set.generationAttempts, 'se regenera una vez').toBe(2);
    expect(
      set.questions.map((_, index) => questionAt(set, index).stem).join(' '),
      'la inferencia marcada no aparece'
    ).not.toContain('H501_BLIND_MISMATCH');
    const mismatches = set.discarded.filter((entry) => {
      if (!entry || typeof entry !== 'object') return false;
      const reasons = (entry as { reasons?: unknown[] }).reasons;
      return Array.isArray(reasons) && reasons.includes('blind_answer_mismatch');
    });
    expect(mismatches.length, 'descartes de inferencia').toBeGreaterThanOrEqual(1);
    await expect(page.locator('#comprehension-tab-inference')).toHaveCount(0);
  });

  test('C: sin llm_transfer — needs_consent + enlace a AI feedback + banco, 0 sets y 0 Attempts', async ({ page }) => {
    const email = await directLearner(page, 'h501-c', { llm: false });
    const fixture = await seedH501Chapter(email, { passage: makeH501Passage() });
    await openFromReader(page, fixture);
    await waitState(page, 'needs_consent');
    await expect(page.locator('#comprehension-consent')).toBeVisible();
    await expect(page.locator('#comprehension-connection')).toHaveCount(0);
    const consentLink = page.locator('#comprehension-consent-link');
    await expect(consentLink).toBeVisible();
    await expect(consentLink).toHaveAttribute('href', /\/consent\/llm\?returnTo=/);
    await expect(page.locator('#comprehension-bank-link')).toBeVisible();
    await expect(page.locator('#comprehension-preparing')).toHaveCount(0);
    expect(await fetchH501Sets(email), 'sin consentimiento no se genera set').toHaveLength(0);
    expect(await fetchH501Attempts(email), 'sin Attempts H-501').toHaveLength(0);
    await expectNoAxeViolations(page, 'H-501 consentimiento @1280');
  });

  test('D: H501_FAIL — failed + banco y failure_code comprehension_generation_failed', async ({
    page
  }) => {
    const email = await directLearner(page, 'h501-d');
    const fixture = await seedH501Chapter(email, {
      passage: makeH501Passage({ marker: 'H501_FAIL' })
    });
    await openFromReader(page, fixture);
    await waitState(page, 'failed');
    await expect(page.locator('#comprehension-failed')).toBeVisible();
    await expect(page.locator('#comprehension-bank-link')).toBeVisible();
    const set = await setFor(email, fixture.chapterId);
    expect(set.status).toBe('failed');
    expect(set.failureCode).toBe('comprehension_generation_failed');
    expect(set.generationAttempts, 'se regenera una vez').toBe(2);
    expect(set.questions.length, 'menos de 3 válidas').toBeLessThan(3);
    expect(await fetchH501Attempts(email), 'sin respuestas').toHaveLength(0);
    await expectNoAxeViolations(page, 'H-501 failed @1280');
  });

  test('E: acceso — otro aprendiz no ve el capítulo/preguntas ni el pasaje', async ({ browser }) => {
    const ctxA = await browser.newContext({ baseURL: TARGET_BASE });
    const ctxB = await browser.newContext({ baseURL: TARGET_BASE });
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    try {
      const emailA = await directLearner(pageA, 'h501-e-a');
      const fixture = await seedH501Chapter(emailA, { passage: makeH501Passage() });
      await openFromReader(pageA, fixture);
      await waitState(pageA, 'ready');
      const setA = await setFor(emailA, fixture.chapterId);
      const evidence = setA.questions.flatMap((_, index) => evidenceOf(questionAt(setA, index)));
      expect(evidence.length, 'A tiene evidencia en su set').toBeGreaterThan(0);

      const emailB = await account('h501-e-b');
      await createH501Learner(emailB);
      await signInWithMagicLink(pageB, emailB);
      const questionsUrl = `${TARGET_BASE}/app/read/${fixture.bookId}/${fixture.chapterId}/questions`;
      const res = await pageB.goto(questionsUrl);
      const status = res?.status() ?? 0;
      const body = await pageB.content();
      expect(
        status === 404 || !pageB.url().endsWith('/questions'),
        `B no accede a preguntas ajenas (status ${status})`
      ).toBe(true);
      expect(body, 'sin pasaje ajeno').not.toContain('H501SYN');
      expect(body, 'sin evidencia ajena').not.toContain(evidence[0] ?? 'H501SYN');
      expect(body, 'sin título de libro ajeno').not.toContain(fixture.bookTitle);
      const readerRes = await pageB.goto(`${TARGET_BASE}/app/read/${fixture.bookId}/${fixture.chapterId}`);
      expect(
        (readerRes?.status() ?? 0) === 404 || !pageB.url().endsWith(`/${fixture.chapterId}`),
        'B no accede al capítulo ajeno'
      ).toBe(true);
      expect(await pageB.content(), 'sin pasaje en Reader ajeno').not.toContain('H501SYN');
      expect(await fetchH501Sets(emailB), 'B no genera sets').toHaveLength(0);
      expect(await fetchH501Attempts(emailB), 'B no tiene Attempts H-501').toHaveLength(0);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('F/reorder: pasaje largo (>=1200 palabras, >=4 párrafos) — Reading Part 7 y Attempt RUE7', async ({
    page
  }) => {
    const email = await directLearner(page, 'h501-long');
    const passage = makeH501Passage({ long: true });
    expect(passage.trim().split(/\s+/).length, 'pasaje largo >=1200').toBeGreaterThanOrEqual(1200);
    expect(passage.split(/\n\s*\n/).length, '>=4 párrafos').toBeGreaterThanOrEqual(4);
    const fixture = await seedH501Chapter(email, { passage });
    await openFromReader(page, fixture);
    await waitState(page, 'ready');
    const set = await setFor(email, fixture.chapterId);
    expect(set.questions, '6 base + reorder').toHaveLength(7);
    expect(questionsOfType(set, 'reorder'), 'tarea reorder de Part 7').toHaveLength(1);
    await expect(page.locator('#comprehension-tab-reorder')).toBeVisible();
    await openTab(page, 'reorder');
    const reorderIndex = await activeIndex(page);
    const reorderQuestion = questionAt(set, reorderIndex);
    await expect(page.locator('#comprehension-reorder')).toBeVisible();
    await expect(page.locator('#comprehension-move-up-0')).toBeDisabled();
    await arrangeReorder(page, reorderQuestion);
    await page.locator('#comprehension-submit').click();
    await answerVisible(page, 'correct');
    await expect(page.locator('#comprehension-correct-order')).toHaveCount(0);
    const attempts = await fetchH501Attempts(email);
    expect(attempts, '1 Attempt reorder').toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      questionType: 'reorder',
      examPart: 'RUE7',
      verdict: 'correct',
      activityType: 'comprehension'
    });
    expect(attempts[0]!.subskillCodes.some((code) => code.startsWith('RUE7.')), 'subdestreza RUE7').toBe(
      true
    );
    expect(attempts[0]!.correctOrder, 'orden correcto guardado').toBeTruthy();
    await expectNoAxeViolations(page, 'H-501 reorder @1280');
  });
});

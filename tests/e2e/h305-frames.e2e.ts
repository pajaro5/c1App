import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { fetchCaptureAuditForEmail } from './helpers/captures-db';
import {
  cleanupChapterFinishesForEmail,
  deferPracticeItemsForEmail,
  fetchC07Catalog,
  fetchC07ItemsForEmail,
  fetchChapterFinishesForEmail,
  markC07ProducedFree,
  seedC07Noticed,
  setC07CreatedAt,
  type C07FrameCatalogRow,
  type C07ItemRow,
  type C07StructureCatalogRow,
} from './helpers/h305-db';
import { failTwiceRevealAndCopy, waitForFirstEncounter } from './helpers/encounter';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import { nextAfterFeedback, readPracticeProgress } from './helpers/practice';
import { fetchAttemptsDb, fetchReviewLogsDb } from './helpers/practice-db';
import { fetchBooksDb, fetchChaptersDb } from './helpers/reading-db';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';
import { fetchContextsForEmail } from './helpers/triage-db';

/**
 * H-305 · QA e2e de C-07 (marcos/estructuras): fin de capítulo, “Spot it”,
 * noticing, RN-93, 7 días, estructuras por grupos, RN-01 y turno nuevo C-07.
 *
 * Contratos: `funciones-estructuras.md` §1–8 (v1.1, docs-v0.8.48; task-93),
 * backlog H-305 (CU-45; RN-93/94/95; RN-01), `srs.md §5.3`,
 * `ontologia.md §1.2–1.3`; lead: todos los marcos elegibles notician y la
 * cola de mañana aplica RN-01; C-07 se sirve como nuevo (sin FirstEncounter,
 * sin pistas, MC de 4 opciones; `frame_recognition`/`structure_recognition`).
 *
 * - **A (fin de capítulo + Spot it + noticing)**: pasaje sintético con
 *   `example` de 4 marcos de ola 1 (runtime `frames.yaml`); tras terminar,
 *   `#reader-spot-it` muestra los marcos elegibles no sembrados con frase,
 *   `<mark>` y etiqueta; pasan a `noticed` (`origin='core'`, sin `produced_*`,
 *   `productive_fsrs=null`), contexto `book` con `source=chapterId` y frase
 *   ≤400; snapshot `chapter_finishes`; idempotencia (reload/segundo POST);
 *   Reading now `data-finished="true"` + badge `Finished`; foco; privacidad
 *   (`phrase` solo en load del dueño; sin `"sentence":`; `/app`/B/admin/tutor/
 *   audit sin marcadores); axe/scroll 320–1920.
 * - **B (vacío/offline/error/roles)**: capítulo sin marcos → vacío honesto y
 *   sin ítems; offline → `#reader-finish-hint` y botón deshabilitado; error de
 *   red → alerta, botón re-habilitado, sin Spot it falso; reintento OK;
 *   B/admin/tutor: finish/Reader ajenos 404/no-2xx, sin frase ni marcadores.
 * - **C (RN-93/7 días/estructuras/import/RN-01)** y **D (turno C-07)** se
 *   añaden con el contrato final de auth/ui (cola/practice).
 *
 * Sin ítems/claves del banco: ejemplos C-07 leídos en runtime de
 * `content/functions/frames.yaml`; pasajes/notas sintéticos `qah305…`; frase
 * de ejemplo + marcador sintético para comprobar privacidad. `afterAll`
 * borra `learner.chapter_finishes` de las cuentas propias (sin FK) y
 * `cleanupE2eAccounts`; el resto cae con learner/ítem.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const createdEmails: string[] = [];

async function account(role: 'learner' | 'admin' | 'tutor', label: string): Promise<string> {
  const email = await createInvitedAccount(role, label);
  createdEmails.push(email);
  return email;
}

test.afterAll(async () => {
  for (const email of createdEmails) {
    await cleanupChapterFinishesForEmail(email).catch(() => undefined);
  }
  await cleanupE2eAccounts();
});

async function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H305_SCREENSHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true });
}

async function ready(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(200);
}

interface FrameMaterial {
  id: string;
  functionId: string;
  wave: number;
  detect: string;
  example: string;
}

/**
 * Marcos de ola 1 con `example`+`detect` (runtime `content/functions/frames.yaml`):
 * se prefieren 4 funciones distintas (contrast, cause, addition, emphasis) para
 * que el fallback de 7 días (1 como máximo) no los deje sin noticing.
 */
async function readFrameCandidates(): Promise<FrameMaterial[]> {
  const yaml = await import('yaml');
  const doc = yaml.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'content/functions/frames.yaml'), 'utf8'),
  ) as { frames?: Array<Record<string, unknown>> };
  const frames = (doc.frames ?? []).map((entry) => ({
    id: typeof entry.id === 'string' ? entry.id : '',
    functionId: typeof entry.function === 'string' ? entry.function : '',
    wave: typeof entry.wave === 'number' ? entry.wave : 0,
    detect: typeof entry.detect === 'string' ? entry.detect : '',
    example: typeof entry.example === 'string' ? entry.example : '',
  }));
  const preferred = [
    'fr-contrast-whereas',
    'fr-cause-given-that',
    'fr-addition-furthermore',
    'fr-emphasis-above-all',
  ];
  const picked: FrameMaterial[] = [];
  for (const id of preferred) {
    const frame = frames.find((candidate) => candidate.id === id);
    if (frame && frame.wave === 1 && frame.example && frame.detect) picked.push(frame);
  }
  for (const frame of frames) {
    if (picked.length >= 4) break;
    if (
      frame.wave === 1 &&
      frame.example &&
      frame.detect &&
      !picked.some((candidate) => candidate.id === frame.id)
    ) {
      picked.push(frame);
    }
  }
  if (picked.length < 2) throw new Error('No se encontraron marcos C-07 de ola 1 para el e2e');
  return picked;
}

/** Añade un marcador sintético dentro de la frase de ejemplo (privacidad). */
function withMarker(example: string, marker: string): string {
  const trimmed = example.trim();
  if (/[.!?]$/.test(trimmed)) return `${trimmed.slice(0, -1)} ${marker}${trimmed.slice(-1)}`;
  return `${trimmed} ${marker}.`;
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Pasaje sintético ≥170 palabras con los ejemplos de marco (con marcador). */
function buildPassage(frames: Array<{ example: string }>, stamp: string): string {
  const parts = frames.map((frame) => withMarker(frame.example, `qah305f${stamp}`));
  let passage = parts.join(' ');
  while (countWords(passage) < 170) {
    passage += ` The reader keeps plain words for calm study qah305p${stamp}.`;
  }
  if (countWords(passage) > 3000) throw new Error('Pasaje sintético demasiado largo');
  return passage;
}

/** Pasaje sin marcos (solo texto llano; sin detect/patterns C-07). */
function buildPlainPassage(stamp: string): string {
  let passage = `The reader keeps plain words for calm study qah305p${stamp}.`;
  while (countWords(passage) < 170) {
    passage += ` The reader keeps plain words for calm study qah305p${stamp}.`;
  }
  return passage;
}

interface SeededReader {
  email: string;
  bookId: string;
  chapterId: string;
  readerPath: string;
  passage: string;
}

async function waitReadingList(page: Page): Promise<void> {
  await expect(page.locator('#reading-library')).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(150);
}

async function openBookForm(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if ((await page.locator('#reading-book-form').count()) > 0) break;
    await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined);
    await settleUi(page);
    await page.locator('#reading-add-book').click();
    if (await page.locator('#reading-book-form').isVisible().catch(() => false)) break;
    await page.waitForTimeout(200);
  }
  await expect(page.locator('#reading-book-form')).toBeVisible();
}

async function openChapterForm(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if ((await page.locator('#reading-chapter-form').count()) > 0) break;
    await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined);
    await settleUi(page);
    await page.locator('#reading-add-chapter').click();
    if (await page.locator('#reading-chapter-form').isVisible().catch(() => false)) break;
    await page.waitForTimeout(200);
  }
  await expect(page.locator('#reading-chapter-form')).toBeVisible();
}

async function addChapter(
  page: Page,
  email: string,
  bookId: string,
  number: number,
  title: string,
  passage: string,
): Promise<{ chapterId: string; readerPath: string }> {
  await page.goto('/app/read');
  await waitReadingList(page);
  await openChapterForm(page);
  await page.locator('#reading-chapter-book').selectOption(bookId);
  await page.locator('#reading-chapter-number').fill(String(number));
  await page.locator('#reading-chapter-title').fill(title);
  await page.locator('#reading-chapter-passage').fill(passage);
  await page.locator('#reading-chapter-submit').click();
  await expect(page.locator('#reading-notice')).toHaveText('Chapter added.');
  const chapter = await expect
    .poll(async () => (await fetchChaptersDb(email)).find((row) => row.bookId === bookId && row.number === number), {
      timeout: 15_000,
    })
    .toBeTruthy()
    .then(
      async () =>
        (await fetchChaptersDb(email)).find((row) => row.bookId === bookId && row.number === number)!,
    );
  await waitReadingList(page);
  return { chapterId: chapter.id, readerPath: `/app/read/${bookId}/${chapter.id}` };
}

async function seedReader(
  page: Page,
  email: string,
  stamp: string,
  passage: string,
  tag: string,
): Promise<SeededReader> {
  await completeBlock1ToToday(page, email);
  await page.goto('/app/read');
  await waitReadingList(page);
  const bookTitle = `QA H305 qah305t${stamp}-${tag}`;
  await openBookForm(page);
  await page.locator('#reading-book-title').fill(bookTitle);
  await page.locator('#reading-book-submit').click();
  await expect(page.locator('#reading-notice')).toHaveText('Book added.');
  const book = await expect
    .poll(async () => (await fetchBooksDb(email)).find((row) => row.title === bookTitle), {
      timeout: 15_000,
    })
    .toBeTruthy()
    .then(async () => (await fetchBooksDb(email)).find((row) => row.title === bookTitle)!);
  await waitReadingList(page);
  await openChapterForm(page);
  await page.locator('#reading-chapter-book').selectOption(book.id);
  await page.locator('#reading-chapter-number').fill('1');
  await page.locator('#reading-chapter-title').fill(`QA H305 Chapter qah305t${stamp}-${tag}`);
  await page.locator('#reading-chapter-passage').fill(passage);
  await page.locator('#reading-chapter-submit').click();
  await expect(page.locator('#reading-notice')).toHaveText('Chapter added.');
  const chapter = await expect
    .poll(async () => (await fetchChaptersDb(email)).find((row) => row.bookId === book.id), {
      timeout: 15_000,
    })
    .toBeTruthy()
    .then(async () => (await fetchChaptersDb(email)).find((row) => row.bookId === book.id)!);
  await waitReadingList(page);
  return {
    email,
    bookId: book.id,
    chapterId: chapter.id,
    readerPath: `/app/read/${book.id}/${chapter.id}`,
    passage,
  };
}

async function openReader(page: Page, readerPath: string): Promise<void> {
  await page.goto(readerPath);
  await ready(page);
  await expect(page.locator('#reader')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#reader-page-text')).toBeVisible();
  await expect(page.locator('#reader-finish-chapter')).toBeVisible();
}

interface FinishResponse {
  chapterFinished?: boolean;
  spotIt?: Array<{
    frameId: string;
    senseId?: string;
    functionId: string;
    functionLabel: string;
    phrase: string;
    match: { start: number; end: number };
    wave: number;
    noticedAt?: string | null;
  }>;
}

/** Termina el capítulo con el botón real y devuelve la respuesta JSON. */
async function finishByClick(page: Page): Promise<{ status: number; body: FinishResponse }> {
  const responsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      /\/api\/v1\/reading\/chapters\/[^/]+\/finish$/.test(new URL(response.url()).pathname),
    { timeout: 30_000 },
  );
  await page.locator('#reader-finish-chapter').click();
  const response = await responsePromise;
  const body = (await response.json().catch(() => ({}))) as FinishResponse;
  return { status: response.status(), body };
}

function spotItem(page: Page, frameId: string) {
  return page.locator(`li.spot-it__item[data-frame-id="${frameId}"]`);
}

/** Marcos detectados y sin sembrar antes del finish (los que deben noticiar). */
function expectedUnsown(
  frames: FrameMaterial[],
  before: Array<{ frameId: string | null }>,
): FrameMaterial[] {
  const already = new Set(before.map((item) => item.frameId).filter(Boolean));
  return frames.filter((frame) => !already.has(frame.id));
}

interface QueueC07Entry {
  kind: 'new';
  itemType?: 'frame' | 'structure';
  learnerItemId?: string;
  senseId?: string | null;
  structureId?: string | null;
  frameId?: string | null;
  code?: string | null;
  label?: string;
  functionId?: string | null;
  functionLabel?: string | null;
  wave?: number | null;
  group?: number | null;
  origin?: string;
  unserved?: boolean;
  newlySeeded?: boolean;
  [key: string]: unknown;
}

interface QueueView {
  newItems: Array<Record<string, unknown>>;
  firstEncounters?: Array<Record<string, unknown>>;
  counts: { new: number };
  newAllowed: boolean;
}

async function fetchQueue(page: Page): Promise<QueueView> {
  const response = await page.request.get('/api/v1/plan/queue');
  expect(response.status(), 'GET /api/v1/plan/queue 200').toBe(200);
  const body = (await response.json()) as { queue?: QueueView };
  expect(body.queue, 'queue en respuesta').toBeTruthy();
  return body.queue!;
}

function c07Queue(queue: QueueView): QueueC07Entry[] {
  return queue.newItems.filter(
    (entry) => entry.itemType === 'frame' || entry.itemType === 'structure',
  ) as QueueC07Entry[];
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function itemsBySense(items: C07ItemRow[]): Map<string, C07ItemRow> {
  const map = new Map<string, C07ItemRow>();
  for (const item of items) if (item.senseId) map.set(item.senseId, item);
  return map;
}

function frameUnlocked(
  frame: C07FrameCatalogRow,
  catalog: { frames: C07FrameCatalogRow[] },
  bySense: Map<string, C07ItemRow>,
): boolean {
  if (frame.wave === 1) return true;
  const wave1 = catalog.frames.filter(
    (candidate) => candidate.functionId === frame.functionId && candidate.wave === 1,
  );
  return (
    wave1.length === 2 &&
    wave1.every((candidate) =>
      ['produced_free', 'transferred'].includes(bySense.get(candidate.senseId)?.masteryState ?? ''),
    )
  );
}

/**
 * Siguiente elegible del fallback de 7 días según el contrato de auth:
 * marcos por orden de catálogo (`function_order`, `seed_order`) con RN-93
 * (ola 2 solo si los 2 de ola 1 están `produced_free`/`transferred`); si no
 * quedan marcos, estructuras por grupo/`seed_order`.
 */
function nextFallbackExpected(
  catalog: { frames: C07FrameCatalogRow[]; structures: C07StructureCatalogRow[] },
  items: C07ItemRow[],
): { kind: 'frame'; frame: C07FrameCatalogRow } | { kind: 'structure'; structure: C07StructureCatalogRow } | null {
  const bySense = itemsBySense(items);
  const byStructure = new Map(
    items.filter((item) => item.structureId).map((item) => [item.structureId!, item]),
  );
  const frame = catalog.frames.find(
    (candidate) => !bySense.has(candidate.senseId) && frameUnlocked(candidate, catalog, bySense),
  );
  if (frame) return { kind: 'frame', frame };
  const structure = [...catalog.structures]
    .sort((a, b) => a.groupNo - b.groupNo || a.seedOrder - b.seedOrder)
    .find((candidate) => !byStructure.has(candidate.structureId));
  return structure ? { kind: 'structure', structure } : null;
}

interface C07TurnPlan {
  itemType: 'frame' | 'structure';
  c07Id: string;
  /** Marco correcto (frame) o ejemplos de la estructura (structure). */
  correctText?: string;
  correctSet?: string[];
  wrong: boolean;
}

interface C07TurnResult {
  kind: string;
  activityId: string;
  learnerItemId: string;
  correctOption: string;
  chosen: string;
  feedback: string;
  alertTitle: string;
}

/**
 * Lee los invariantes de un turno C-07 antes de responder y lo contesta con
 * los controles reales (radio + Check). No usa cardId/C-08.
 */
async function answerC07Turn(page: Page, plan: C07TurnPlan): Promise<C07TurnResult> {
  const article = page.locator('article.activity');
  await expect(article).toBeVisible();
  const expectedKind = plan.itemType === 'frame' ? 'frame_recognition' : 'structure_recognition';
  const kind = String(await article.getAttribute('data-activity'));
  expect(kind, 'kind C-07').toBe(expectedKind);
  await expect(article).toHaveAttribute('data-item-type', plan.itemType);
  await expect(article).toHaveAttribute('data-c07-id', plan.c07Id);
  await expect(page.locator('article.first-encounter')).toHaveCount(0);
  await expect(page.locator('#encounter-answer-form')).toHaveCount(0);
  await expect(page.locator('.activity__feedback')).toHaveCount(0);
  expect(await article.getAttribute('data-card-id'), 'C-07 sin cardId C-08').toBeNull();
  await expect(article.locator('input[name="cardId"]')).toHaveCount(0);
  await expect(page.locator('#practice-feedback')).toHaveCount(0);
  const instruction = normalizeText(await article.locator('.activity__instruction').innerText());
  expect(instruction, 'instrucción C-07').toBe(
    plan.itemType === 'frame' ? 'Choose the frame that fits.' : 'Choose the sentence that uses it.',
  );
  await expect(article.locator('fieldset.activity__options')).toHaveCount(1);
  await expect(article.locator('.activity__options label.option')).toHaveCount(4);
  await expect(article.locator('.activity__options input[type="radio"]')).toHaveCount(4);
  await expect(article.locator('input[name="response"]:checked')).toHaveCount(0);
  for (const forbidden of ['.activity__hint', '.activity__definition', '.activity__context']) {
    await expect(article.locator(forbidden), `C-07 sin ${forbidden}`).toHaveCount(0);
  }
  const articleText = await article.innerText();
  for (const marker of ['now_you', 'acceptedLemmas', 'PHV-', 'detect']) {
    expect(articleText, `C-07 sin ${marker} antes de responder`).not.toContain(marker);
  }
  const html = await page.content();
  expect(html, 'C-07: sin claves de respuesta antes de enviar').not.toMatch(
    /"(expected|acceptedLemmas|correctIndex|correctOption|correct|wave|group|detect)"\s*:/,
  );
  const options = (await article.locator('.activity__options .option__text').allInnerTexts()).map(
    normalizeText,
  );
  expect(options, '4 opciones C-07').toHaveLength(4);
  expect(new Set(options).size, 'opciones distintas').toBe(4);
  const correctSet = (plan.correctSet ?? (plan.correctText ? [plan.correctText] : [])).map(normalizeText);
  const correctIndexes = options
    .map((option, index) => (correctSet.includes(option) ? index : -1))
    .filter((index) => index >= 0);
  expect(correctIndexes, 'opción correcta presente en las 4').toHaveLength(1);
  const correctIndex = correctIndexes[0]!;
  let chosenIndex: number;
  if (plan.wrong) {
    const wrongIndex = options.findIndex((option) => !correctSet.includes(option));
    expect(wrongIndex, 'distractor disponible').toBeGreaterThanOrEqual(0);
    chosenIndex = wrongIndex;
  } else {
    chosenIndex = correctIndex;
  }
  const activityId = await article.locator('input[name="activityId"]').first().inputValue();
  const learnerItemId = await article.locator('input[name="learnerItemId"]').first().inputValue();
  expect(activityId, 'activityId C-07').not.toBe('');
  expect(learnerItemId, 'learnerItemId C-07').not.toBe('');
  await article.locator('.activity__options label.option').nth(chosenIndex).click();
  await expect(article.locator(`input[name="response"][value="${chosenIndex}"]`)).toBeChecked();
  await article.getByRole('button', { name: 'Check', exact: true }).click();
  const feedback = page.locator('#practice-feedback');
  await expect(feedback).toBeVisible();
  await expect(feedback).toHaveAttribute('role', 'status');
  await expect(feedback).toHaveAttribute('aria-live', 'polite');
  const alertTitle = normalizeText(await feedback.locator('.alert__title').innerText());
  expect(alertTitle, 'feedback C-07').toBe(plan.wrong ? 'Not quite' : 'Correct');
  const result: C07TurnResult = {
    kind,
    activityId,
    learnerItemId,
    correctOption: options[correctIndex]!,
    chosen: options[chosenIndex]!,
    feedback: normalizeText(await feedback.innerText()),
    alertTitle,
  };
  return result;
}

test.describe('H-305 · marcos/estructuras (C-07): fin de capítulo, Spot it, noticing, RN-93, 7 días, RN-01 y turno C-07', () => {
  test('A: fin de capítulo → Spot it (marcos elegibles), noticing, contextos book, snapshot, idempotencia, Reading now, privacidad, axe/scroll', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const stamp = Date.now().toString(36);
    const frames = await readFrameCandidates();
    const passage = buildPassage(frames, stamp);
    const contexts: BrowserContext[] = [];
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    const email = await account('learner', 'h305-frames-a');
    try {
      const seeded = await seedReader(page, email, stamp, passage, 'a');
      await openReader(page, seeded.readerPath);

      // Estado inicial: capítulo sin terminar, sin Spot it.
      await expect(page.locator('#reader')).toHaveAttribute('data-finished', 'false');
      await expect(page.locator('#reader-finish-chapter')).toBeEnabled();
      await expect(page.locator('#reader-finish-chapter')).toHaveAttribute('data-finished', 'false');
      await expect(page.locator('#reader-finish-chapter')).toHaveText('Finish chapter');
      await expect(page.locator('#reader-spot-it')).toHaveCount(0);
      await expect(page.locator('#reader-spot-it-empty')).toHaveCount(0);

      // Fallback 7 días puede haber sembrado ya 1 marco al abrir Today/Reader:
      // solo notician los marcos detectados que siguen sin sembrar.
      const itemsBefore = await fetchC07ItemsForEmail(email);
      const expected = expectedUnsown(frames, itemsBefore);
      expect(expected.length, 'marcos elegibles sin sembrar').toBeGreaterThanOrEqual(2);
      const expectedIds = expected.map((frame) => frame.id);
      const beforeContexts = await fetchContextsForEmail(email);

      const finished = await finishByClick(page);
      expect(finished.status, 'POST finish 200').toBe(200);
      expect(finished.body.chapterFinished, 'chapterFinished true').toBe(true);
      const spot = finished.body.spotIt ?? [];
      expect(
        spot.map((frame) => frame.frameId).sort(),
        'Spot it = marcos detectados sin sembrar',
      ).toEqual([...expectedIds].sort());

      // UI Spot it: sección, foco, estado, botón deshabilitado.
      const spotSection = page.locator('#reader-spot-it');
      await expect(spotSection).toBeVisible({ timeout: 15_000 });
      await expect(spotSection).toHaveAttribute('data-chapter-finished', 'true');
      await expect(page.locator('#reader-spot-it-title')).toHaveText('Spot it');
      await expect(page.locator('#reader-spot-it-title')).toBeFocused();
      await expect(page.locator('#reader-finish-status')).toHaveText('Chapter finished.');
      await expect(page.locator('#reader')).toHaveAttribute('data-finished', 'true');
      await expect(page.locator('#reader-finish-chapter')).toBeDisabled();
      await expect(page.locator('#reader-finish-chapter')).toHaveText('Chapter finished');
      await expect(page.locator('#reader-finish-chapter')).toHaveAttribute('data-finished', 'true');
      await expect(page.locator('#reader-spot-it-empty')).toHaveCount(0);
      await expect(page.locator('#reader-spot-it-list li.spot-it__item')).toHaveCount(expected.length);

      const spotsById = new Map(spot.map((frame) => [frame.frameId, frame]));
      for (const frame of expected) {
        const item = spotItem(page, frame.id);
        await expect(item, `Spot it de ${frame.id}`).toBeVisible();
        await expect(item).toHaveAttribute('data-function', frame.functionId);
        await expect(item).toHaveAttribute('data-wave', '1');
        await expect(item).toHaveAttribute('data-noticed', 'true');
        const payload = spotsById.get(frame.id)!;
        expect(payload, `payload de ${frame.id}`).toBeTruthy();
        expect(payload.senseId, `senseId de ${frame.id}`).toBeTruthy();
        expect(payload.functionId).toBe(frame.functionId);
        expect(payload.functionLabel.trim().length, `functionLabel de ${frame.id}`).toBeGreaterThan(2);
        expect(payload.wave).toBe(1);
        expect(payload.noticedAt, `noticedAt de ${frame.id}`).toBeTruthy();
        expect(payload.phrase, `frase de ${frame.id}`).toContain(`qah305f${stamp}`);
        expect(payload.match.end).toBeGreaterThan(payload.match.start);
        expect(payload.match.end).toBeLessThanOrEqual(payload.phrase.length);
        await expect(item.locator('.spot-it__sentence')).toContainText(`qah305f${stamp}`);
        await expect(item.locator('mark.spot-it__match')).toHaveText(
          payload.phrase.slice(payload.match.start, payload.match.end),
        );
        await expect(item.locator('.spot-it__label')).toContainText('Spot it:');
        await expect(item.locator('.spot-it__label')).toContainText(
          payload.functionLabel.replace(/^spot\s+it\s*:\s*/i, ''),
        );
        await expect(item.locator('.spot-it__when')).toContainText('New tomorrow');
        await expect(item.locator('.spot-it__when')).toContainText(
          'Joins your review as new tomorrow.',
        );
        await expect(item.locator('.spot-it__label')).not.toContainText('Spot it: Spot it:');
      }

      // BD: ítems noticed (sin produced_*), sin duplicar; contextos book/source=chapterId.
      const itemsAfter = await fetchC07ItemsForEmail(email);
      const newItems = itemsAfter.filter((item) => !itemsBefore.some((before) => before.id === item.id));
      expect(newItems, 'ítems C-07 nuevos = marcos detectados').toHaveLength(expected.length);
      for (const frame of expected) {
        const item = itemsAfter.find((row) => row.frameId === frame.id)!;
        expect(item, `ítem de ${frame.id}`).toBeTruthy();
        expect(item, `ítem ${frame.id}`).toMatchObject({
          masteryState: 'noticed',
          origin: 'core',
          captureId: null,
          productiveFsrs: null,
        });
        expect(item.receptiveFsrs, `tarjeta receptiva de ${frame.id}`).not.toBeNull();
        expect(item.senseId, `senseId del ítem ${frame.id}`).toBe(spotsById.get(frame.id)!.senseId);
        expect(item.structureId).toBeNull();
      }
      for (const item of newItems) {
        expect(item.masteryState, 'noticing no crea produced_*').toBe('noticed');
        expect(['produced_cued', 'produced_free', 'transferred']).not.toContain(item.masteryState);
      }
      expect(itemsAfter.filter((item) => item.frameId === null), 'sin estructuras por noticing').toHaveLength(0);
      expect(new Set(itemsAfter.map((item) => item.senseId)).size, 'sin duplicar acepción').toBe(
        itemsAfter.length,
      );

      const contextsAfter = await fetchContextsForEmail(email);
      const bookContexts = contextsAfter.filter(
        (entry) => entry.kind === 'book' && entry.source === seeded.chapterId,
      );
      expect(bookContexts, 'contextos book (1 por marco noticiado)').toHaveLength(expected.length);
      const bookByItem = new Map(bookContexts.map((entry) => [entry.learnerItemId, entry]));
      for (const frame of expected) {
        const item = itemsAfter.find((row) => row.frameId === frame.id)!;
        const payload = spotsById.get(frame.id)!;
        const contextRow = bookByItem.get(item.id);
        expect(contextRow, `contexto book de ${frame.id}`).toBeTruthy();
        expect(contextRow!.text.length, `texto ≤400 de ${frame.id}`).toBeLessThanOrEqual(400);
        expect(contextRow!.text, `texto = frase (≤400) de ${frame.id}`).toBe(
          payload.phrase.length <= 400
            ? payload.phrase
            : payload.phrase.slice(0, 400).trimEnd(),
        );
      }
      expect(contextsAfter.length - beforeContexts.length, 'solo contextos de los marcos nuevos').toBe(
        expected.length,
      );

      // Snapshot privado `learner.chapter_finishes` (idempotente, 1 por capítulo).
      const finishes = await fetchChapterFinishesForEmail(email, seeded.chapterId);
      expect(finishes, '1 snapshot chapter_finishes').toHaveLength(1);
      expect(finishes[0]!.frames, 'frames del snapshot').toHaveLength(expected.length);
      expect(
        finishes[0]!.frames.map((frame) => String((frame as Record<string, unknown>).frameId)).sort(),
      ).toEqual([...expectedIds].sort());

      // Recarga: persiste chapterFinished/Spot it, sin re-detectar ni duplicar.
      await openReader(page, seeded.readerPath);
      await expect(page.locator('#reader')).toHaveAttribute('data-finished', 'true');
      await expect(page.locator('#reader-spot-it')).toHaveAttribute('data-chapter-finished', 'true');
      await expect(page.locator('#reader-spot-it-list li.spot-it__item')).toHaveCount(expected.length);
      await expect(page.locator('#reader-finish-chapter')).toBeDisabled();
      await expect(page.locator('#reader-finish-chapter')).toHaveText('Chapter finished');
      await expect(page.locator('#reader-finish-status')).toHaveText('Chapter finished.');
      expect(await fetchC07ItemsForEmail(email), 'recarga no crea ítems').toHaveLength(
        itemsAfter.length,
      );
      expect(await fetchContextsForEmail(email), 'recarga no crea contextos').toHaveLength(
        contextsAfter.length,
      );
      expect(await fetchChapterFinishesForEmail(email), 'recarga no duplica snapshot').toHaveLength(1);

      // Idempotencia de la API: segundo POST → mismo snapshot, sin efectos.
      const second = await page.request.post(`/api/v1/reading/chapters/${seeded.chapterId}/finish`);
      expect(second.status(), 'segundo finish 200').toBe(200);
      const secondBody = (await second.json()) as FinishResponse;
      expect(secondBody.chapterFinished, 'segundo finish chapterFinished').toBe(true);
      expect(
        (secondBody.spotIt ?? []).map((frame) => frame.frameId).sort(),
        'segundo finish mismo snapshot',
      ).toEqual([...expectedIds].sort());
      expect(await fetchC07ItemsForEmail(email), 'segundo finish no crea ítems').toHaveLength(
        itemsAfter.length,
      );
      expect(await fetchContextsForEmail(email), 'segundo finish no crea contextos').toHaveLength(
        contextsAfter.length,
      );

      // Reading now: capítulo Finished + enlace al Reader, sin frase/pasaje.
      await page.goto('/app/read');
      await waitReadingList(page);
      const chapterLi = page.locator(`li.reading-chapter[data-chapter-id="${seeded.chapterId}"]`);
      await expect(chapterLi).toHaveAttribute('data-finished', 'true');
      await expect(chapterLi.locator('.reading-chapter__badge')).toHaveText('Finished');
      await expect(chapterLi.locator('a.reading-chapter__link')).toHaveAttribute(
        'href',
        seeded.readerPath,
      );

      // Privacidad: frase/marcos solo en el load del dueño y en la respuesta del POST.
      expect(page.url()).not.toContain('qah305');
      // SvelteKit serializa el load con devalue (índices): las claves están,
      // el valor `true`/array vive en `data`; la UI y la BD ya confirman el valor.
      const readerData = await (await page.request.get(`${seeded.readerPath}/__data.json`)).text();
      expect(readerData, 'Reader dueño con chapterFinished').toContain('"chapterFinished":');
      expect(readerData, 'Reader dueño con spotIt').toContain('"spotIt":');
      expect(readerData, 'Reader dueño con phrase').toContain('"phrase":');
      expect(readerData, 'Reader dueño con marcador del pasaje').toContain(`qah305f${stamp}`);
      expect(readerData, 'Reader sin sentence').not.toContain('"sentence":');
      expect(readerData, 'Reader sin captures').not.toContain('"captures"');
      expect(readerData, 'Reader sin contexts').not.toContain('"contexts":');
      const appData = await (await page.request.get('/app/read/__data.json')).text();
      expect(appData, '/app sin pasaje/frase').not.toContain(`qah305f${stamp}`);
      expect(appData, '/app sin marcador de pasaje').not.toContain(`qah305p${stamp}`);
      expect(appData, '/app sin spotIt').not.toContain('"spotIt"');
      expect(appData, '/app sin phrase').not.toContain('"phrase":');
      const listText = await page.locator('#reading-library').innerText();
      expect(listText, 'Reading now sin frase/pasaje').not.toContain(`qah305f${stamp}`);
      expect(listText, 'Reading now sin marcador de pasaje').not.toContain(`qah305p${stamp}`);
      const audit = await fetchCaptureAuditForEmail(email);
      expect(JSON.stringify(audit), 'auditoría sin frase/pasaje').not.toContain('qah305');

      // Axe/scroll: Reader terminado con Spot it.
      await openReader(page, seeded.readerPath);
      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-305 Spot it @1280');
      await maybeShot(page, 'h305-spot-it-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-305 Spot it @${width}`);
      }
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-305 Spot it @390');
      await maybeShot(page, 'h305-spot-it-390');
      await setViewport(page, 1920);
      await expectNoAxeViolations(page, 'H-305 Spot it @1920');
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });

  test('B: vacío honesto, offline/error, reintento y roles/ajenos (B/admin/tutor) sin frase ni marcadores', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const stamp = Date.now().toString(36);
    const frames = await readFrameCandidates();
    const contrast = frames.find((frame) => frame.id === 'fr-contrast-whereas') ?? frames[0]!;
    const contexts: BrowserContext[] = [];
    const { context: contextA, page: pageA } = await (async () => {
      const ctx = await browser.newContext();
      contexts.push(ctx);
      return { context: ctx, page: await ctx.newPage() };
    })();
    const pageB = await (async () => {
      const ctx = await browser.newContext();
      contexts.push(ctx);
      return ctx.newPage();
    })();
    const pageAdmin = await (async () => {
      const ctx = await browser.newContext();
      contexts.push(ctx);
      return ctx.newPage();
    })();
    const pageTutor = await (async () => {
      const ctx = await browser.newContext();
      contexts.push(ctx);
      return ctx.newPage();
    })();
    const emailA = await account('learner', 'h305-frames-b');
    const emailB = await account('learner', 'h305-frames-b2');
    const emailAdmin = await account('admin', 'h305-frames-admin');
    const emailTutor = await account('tutor', 'h305-frames-tutor');
    try {
      // --- Capítulo 1 sin marcos: terminar por teclado → vacío honesto ---
      const seededEmpty = await seedReader(pageA, emailA, stamp, buildPlainPassage(stamp), 'empty');
      await openReader(pageA, seededEmpty.readerPath);
      const itemsBefore = await fetchC07ItemsForEmail(emailA);
      const contextsBefore = await fetchContextsForEmail(emailA);
      await pageA.locator('#reader-finish-chapter').focus();
      const responsePromise = pageA.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          /\/api\/v1\/reading\/chapters\/[^/]+\/finish$/.test(new URL(response.url()).pathname),
        { timeout: 30_000 },
      );
      await pageA.keyboard.press('Enter');
      const emptyResponse = await responsePromise;
      expect(emptyResponse.status(), 'finish vacío 200').toBe(200);
      const emptyBody = (await emptyResponse.json()) as FinishResponse;
      expect(emptyBody.chapterFinished, 'finish vacío chapterFinished').toBe(true);
      expect(emptyBody.spotIt ?? [], 'finish vacío sin marcos').toHaveLength(0);
      await expect(pageA.locator('#reader-spot-it')).toHaveAttribute('data-chapter-finished', 'true');
      const empty = pageA.locator('#reader-spot-it-empty');
      await expect(empty).toBeVisible();
      await expect(empty).toHaveAttribute('data-empty', 'true');
      await expect(empty).toHaveText('No frames spotted in this chapter.');
      await expect(pageA.locator('#reader-spot-it-list')).toHaveCount(0);
      await expect(pageA.locator('li.spot-it__item')).toHaveCount(0);
      await expect(pageA.locator('#reader-finish-status')).toHaveText('Chapter finished.');
      await expect(pageA.locator('#reader-finish-chapter')).toBeDisabled();
      await expect(pageA.locator('#reader-finish-chapter')).toHaveText('Chapter finished');
      await expect(pageA.locator('#reader')).toHaveAttribute('data-finished', 'true');
      const finishesEmpty = await fetchChapterFinishesForEmail(emailA, seededEmpty.chapterId);
      expect(finishesEmpty, 'snapshot vacío').toHaveLength(1);
      expect(finishesEmpty[0]!.frames, 'frames vacío').toEqual([]);
      expect(await fetchC07ItemsForEmail(emailA), 'vacío no crea ítems').toHaveLength(
        itemsBefore.length,
      );
      expect(await fetchContextsForEmail(emailA), 'vacío no crea contextos').toHaveLength(
        contextsBefore.length,
      );
      await openReader(pageA, seededEmpty.readerPath);
      await expect(pageA.locator('#reader-spot-it-empty')).toHaveAttribute('data-empty', 'true');
      const again = await pageA.request.post(
        `/api/v1/reading/chapters/${seededEmpty.chapterId}/finish`,
      );
      expect(again.status(), 'finish vacío idempotente 200').toBe(200);
      expect(((await again.json()) as FinishResponse).spotIt ?? []).toHaveLength(0);

      // --- Capítulo 2 con marco: offline deshabilitado; error de red; reintento ---
      const chapter2 = await addChapter(
        pageA,
        emailA,
        seededEmpty.bookId,
        2,
        `QA H305 Chapter qah305t${stamp}-two`,
        buildPassage([contrast], stamp),
      );
      await openReader(pageA, chapter2.readerPath);
      await expect(pageA.locator('#reader-finish-chapter')).toBeEnabled();
      await contextA.setOffline(true);
      await expect(pageA.locator('#reader-finish-hint')).toBeVisible({ timeout: 15_000 });
      await expect(pageA.locator('#reader-finish-hint')).toHaveText('Connect to finish this chapter.');
      await expect(pageA.locator('#reader-finish-chapter')).toBeDisabled();
      await contextA.setOffline(false);
      await expect(pageA.locator('#reader-finish-hint')).toHaveCount(0, { timeout: 15_000 });
      await expect(pageA.locator('#reader-finish-chapter')).toBeEnabled();

      const beforeOfflineFailure = await fetchChapterFinishesForEmail(emailA, chapter2.chapterId);
      expect(beforeOfflineFailure).toHaveLength(0);
      const routePattern = `**/api/v1/reading/chapters/${chapter2.chapterId}/finish`;
      await pageA.route(routePattern, (route) => route.abort());
      await pageA.locator('#reader-finish-chapter').click();
      const errorBox = pageA.locator('#reader-finish-error');
      await expect(errorBox).toBeVisible({ timeout: 15_000 });
      await expect(errorBox).toHaveAttribute('role', 'alert');
      await expect(errorBox).toContainText("We couldn't finish this chapter. Please try again.");
      await expect(pageA.locator('#reader')).toHaveAttribute('data-finished', 'false');
      await expect(pageA.locator('#reader-spot-it')).toHaveCount(0);
      await expect(pageA.locator('#reader-finish-chapter')).toBeEnabled();
      expect(await fetchChapterFinishesForEmail(emailA, chapter2.chapterId), 'error no termina').toHaveLength(
        0,
      );
      await pageA.unroute(routePattern);
      const retry = await finishByClick(pageA);
      expect(retry.status, 'reintento finish 200').toBe(200);
      expect(retry.body.chapterFinished).toBe(true);
      const retriedIds = (retry.body.spotIt ?? []).map((frame) => frame.frameId);
      expect(retriedIds.length, 'reintento con marco').toBeGreaterThanOrEqual(1);
      await expect(pageA.locator('#reader-spot-it')).toHaveAttribute('data-chapter-finished', 'true');
      await expect(pageA.locator('#reader-finish-error')).toHaveCount(0);
      await expect(pageA.locator('#reader-finish-chapter')).toBeDisabled();

      // --- B/admin/tutor: sin frase, marcador ni acceso al finish de A ---
      await completeBlock1ToToday(pageB, emailB);
      await pageB.goto('/app/read');
      await ready(pageB);
      for (const target of ['/app', '/app/read/__data.json', '/app/read']) {
        const response = await pageB.request.get(target);
        const text = await response.text();
        expect(text, `B ${target} sin marcadores de A`).not.toContain('qah305');
      }
      const foreignReader = await pageB.goto(seededEmpty.readerPath);
      expect(foreignReader?.status(), 'Reader ajeno → 404').toBe(404);
      await expect(pageB.locator('#reader')).toHaveCount(0);
      expect(await pageB.locator('body').innerText()).not.toContain('qah305');
      const foreignFinish = await pageB.request.post(
        `/api/v1/reading/chapters/${chapter2.chapterId}/finish`,
      );
      expect(foreignFinish.status(), 'finish ajeno → 404').toBe(404);
      const foreignFinishText = await foreignFinish.text();
      expect(foreignFinishText).not.toContain('qah305');
      const pullB = await pageB.request.get('/api/v1/sync/pull?cursor=0');
      expect(pullB.status(), 'pull de B 200').toBe(200);
      expect(await pullB.text(), 'pull de B sin marcadores de A').not.toContain('qah305');

      await signInWithMagicLink(pageAdmin, emailAdmin);
      await expect(pageAdmin).toHaveURL(/\/admin$/);
      for (const target of ['/admin', '/admin/__data.json', '/account', '/account/__data.json']) {
        const text = await (await pageAdmin.request.get(target)).text();
        expect(text, `admin ${target} sin marcadores`).not.toContain('qah305');
      }
      const adminFinish = await pageAdmin.request.post(
        `/api/v1/reading/chapters/${chapter2.chapterId}/finish`,
      );
      expect(adminFinish.status(), 'admin finish no permitido').not.toBe(200);
      expect(await adminFinish.text()).not.toContain('qah305');
      const adminReader = await pageAdmin.goto(seededEmpty.readerPath);
      expect(adminReader?.status(), 'admin Reader ajeno').not.toBe(200);
      expect(await pageAdmin.locator('body').innerText()).not.toContain('qah305');
      await signInWithMagicLink(pageTutor, emailTutor);
      await expect(pageTutor).toHaveURL(/\/account$/);
      for (const target of ['/account', '/account/__data.json']) {
        const text = await (await pageTutor.request.get(target)).text();
        expect(text, `tutor ${target} sin marcadores`).not.toContain('qah305');
      }
      const tutorFinish = await pageTutor.request.post(
        `/api/v1/reading/chapters/${chapter2.chapterId}/finish`,
      );
      expect(tutorFinish.status(), 'tutor finish no permitido').not.toBe(200);
      expect(await tutorFinish.text()).not.toContain('qah305');
      const auditA = await fetchCaptureAuditForEmail(emailA);
      expect(JSON.stringify(auditA), 'auditoría sin frase/marcador').not.toContain('qah305');
      const auditB = await fetchCaptureAuditForEmail(emailB);
      expect(JSON.stringify(auditB), 'auditoría de B sin marcadores de A').not.toContain('qah305');

      // --- Reader terminado con marcador (capítulo 2) en 390: axe ---
      await openReader(pageA, chapter2.readerPath);
      await setViewport(pageA, 390);
      await expectNoAxeViolations(pageA, 'H-305 Spot it (B) @390');
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });

  test('C: C-07 importado (40/19/13; 2+2 olas; 3 cohesión), RN-93 ola 2 bloqueada/desbloqueada, noticing y fallback de 7 días (marcos → estructuras por grupo/seed_order)', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const stamp = Date.now().toString(36);
    const contexts: BrowserContext[] = [];
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    const email = await account('learner', 'h305-frames-c');
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 3600_000).toISOString();
    try {
      // --- Catálogo C-07 importado (BD real) ---
      const catalog = await fetchC07Catalog();
      expect(catalog.frames, '40 marcos').toHaveLength(40);
      expect(catalog.structures, '19 estructuras').toHaveLength(19);
      expect(catalog.patternCount, '13 patrones').toBe(13);
      const byFunction = new Map<string, C07FrameCatalogRow[]>();
      for (const frame of catalog.frames) {
        const list = byFunction.get(frame.functionId) ?? [];
        list.push(frame);
        byFunction.set(frame.functionId, list);
      }
      expect(byFunction.size, '10 funciones').toBe(10);
      for (const [functionId, list] of byFunction) {
        expect(list, `${functionId}: 4 marcos`).toHaveLength(4);
        expect(list.filter((frame) => frame.wave === 1), `${functionId}: 2 ola 1`).toHaveLength(2);
        expect(list.filter((frame) => frame.wave === 2), `${functionId}: 2 ola 2`).toHaveLength(2);
        for (const frame of list) {
          expect(frame.use.length, `use RN-95 de ${frame.frameId}`).toBeGreaterThanOrEqual(1);
          for (const use of frame.use) {
            expect(['essay', 'report_proposal', 'review', 'email_letter', 'speaking']).toContain(use);
          }
          expect(frame.register.length, `register de ${frame.frameId}`).toBeGreaterThanOrEqual(1);
          expect(frame.frame.length, `texto de ${frame.frameId}`).toBeGreaterThan(0);
          expect(frame.example.length, `ejemplo de ${frame.frameId}`).toBeGreaterThan(0);
        }
      }
      expect(catalog.frames.every((frame) => /^fr-/.test(frame.frameId)), 'ids fr-…').toBe(true);
      expect(
        new Set(catalog.frames.map((frame) => frame.frameId)).size,
        'frameId únicos',
      ).toBe(40);
      expect(
        catalog.structures.filter((structure) => structure.layer === 'cohesion').map((s) => s.code).sort(),
        '3 estructuras de cohesión',
      ).toEqual(['GS.COH.ELLIPSIS', 'GS.COH.REF', 'GS.COH.SUBST']);
      expect(new Set(catalog.structures.map((s) => s.groupNo)), 'grupos 1–4').toEqual(
        new Set([1, 2, 3, 4]),
      );
      expect(catalog.structures.slice(0, 3).map((s) => s.code), 'cohesión primero (grupo 1)').toEqual([
        'GS.COH.REF',
        'GS.COH.SUBST',
        'GS.COH.ELLIPSIS',
      ]);
      expect(
        catalog.structures.map((s) => s.code),
        'orden por grupo/seed_order',
      ).toEqual(
        [...catalog.structures].sort((a, b) => a.groupNo - b.groupNo || a.seedOrder - b.seedOrder).map((s) => s.code),
      );

      // --- RN-93: ola 2 detectada pero bloqueada (ola 1 aún no produced_free) ---
      const contrastW1 = catalog.frames.find((frame) => frame.frameId === 'fr-contrast-whereas')!;
      const contrastW2 = catalog.frames.find((frame) => frame.frameId === 'fr-contrast-unlike')!;
      expect(contrastW1.wave).toBe(1);
      expect(contrastW2.wave).toBe(2);
      expect(contrastW2.functionId).toBe(contrastW1.functionId);

      const seeded = await seedReader(page, email, stamp, buildPassage([contrastW1, contrastW2], stamp), 'c');
      await openReader(page, seeded.readerPath);
      const finished1 = await finishByClick(page);
      expect(finished1.status, 'finish capítulo 1').toBe(200);
      expect(
        (finished1.body.spotIt ?? []).map((frame) => frame.frameId),
        'solo ola 1 noticia; ola 2 bloqueada',
      ).toEqual([contrastW1.frameId]);
      let items = await fetchC07ItemsForEmail(email);
      expect(items.find((item) => item.frameId === contrastW1.frameId), 'ola 1 noticed').toMatchObject({
        masteryState: 'noticed',
        origin: 'core',
        productiveFsrs: null,
      });
      expect(items.some((item) => item.frameId === contrastW2.frameId), 'ola 2 no noticia').toBe(false);

      // Capítulo 2 con la ola 2: sigue bloqueada (ola 1 solo noticed, no produced_free).
      const chapter2 = await addChapter(
        page,
        email,
        seeded.bookId,
        2,
        `QA H305 qah305t${stamp}-c2`,
        buildPassage([contrastW2], stamp),
      );
      await openReader(page, chapter2.readerPath);
      const finished2 = await finishByClick(page);
      expect(finished2.status, 'finish capítulo 2').toBe(200);
      expect(finished2.body.spotIt ?? [], 'ola 2 sigue bloqueada').toHaveLength(0);
      await expect(page.locator('#reader-spot-it-empty')).toHaveAttribute('data-empty', 'true');
      items = await fetchC07ItemsForEmail(email);
      expect(items.some((item) => item.frameId === contrastW2.frameId), 'ola 2 no noticia (aún)').toBe(false);
      expect(
        await fetchChapterFinishesForEmail(email, chapter2.chapterId),
        'snapshot vacío del capítulo 2',
      ).toHaveLength(1);

      // Ola 1 completa en produced_free → se desbloquea la ola 2.
      await markC07ProducedFree(email, {
        frames: ['fr-contrast-whereas', 'fr-contrast-on-the-other-hand'],
      });
      items = await fetchC07ItemsForEmail(email);
      for (const code of ['fr-contrast-whereas', 'fr-contrast-on-the-other-hand']) {
        expect(
          items.find((item) => item.frameId === code)?.masteryState,
          `${code} produced_free`,
        ).toBe('produced_free');
      }
      const chapter3 = await addChapter(
        page,
        email,
        seeded.bookId,
        3,
        `QA H305 qah305t${stamp}-c3`,
        buildPassage([contrastW2], stamp),
      );
      await openReader(page, chapter3.readerPath);
      const finished3 = await finishByClick(page);
      expect(finished3.status, 'finish capítulo 3').toBe(200);
      expect(
        (finished3.body.spotIt ?? []).map((frame) => frame.frameId),
        'ola 2 desbloqueada noticia',
      ).toEqual([contrastW2.frameId]);
      items = await fetchC07ItemsForEmail(email);
      const w2Item = items.find((item) => item.frameId === contrastW2.frameId);
      expect(w2Item, 'ola 2 noticed').toMatchObject({
        masteryState: 'noticed',
        origin: 'core',
        productiveFsrs: null,
      });
      const bookCtx3 = (await fetchContextsForEmail(email)).filter(
        (entry) => entry.kind === 'book' && entry.source === chapter3.chapterId,
      );
      expect(bookCtx3, 'contexto book de la ola 2').toHaveLength(1);
      expect(bookCtx3[0]!.learnerItemId).toBe(w2Item!.id);
      expect(bookCtx3[0]!.text).toContain(`qah305f${stamp}`);
      const finishes3 = await fetchChapterFinishesForEmail(email, chapter3.chapterId);
      expect(finishes3[0]!.frames, 'snapshot capítulo 3').toHaveLength(1);

      // --- Fallback 7 días: marcos primero (por catálogo/seed_order, RN-93) ---
      const setAllC07Old = async (): Promise<void> => {
        const all = await fetchC07ItemsForEmail(email);
        await setC07CreatedAt(
          email,
          all.map((item) => item.id),
          eightDaysAgo,
        );
      };
      await setAllC07Old();
      const beforeFrameFallback = await fetchC07ItemsForEmail(email);
      const expectedFrameFallback = nextFallbackExpected(catalog, beforeFrameFallback);
      if (!expectedFrameFallback || expectedFrameFallback.kind !== 'frame') {
        throw new Error('Se esperaba un fallback de marco');
      }
      await fetchQueue(page);
      const afterFrameFallback = await fetchC07ItemsForEmail(email);
      const frameFallbackNew = afterFrameFallback.filter(
        (item) => !beforeFrameFallback.some((before) => before.id === item.id),
      );
      expect(frameFallbackNew, '1 marco sembrado por fallback').toHaveLength(1);
      const fallbackFrame = catalog.frames.find(
        (frame) => frame.senseId === frameFallbackNew[0]!.senseId,
      )!;
      expect(fallbackFrame.frameId, 'siguiente marco del orden (7 días)').toBe(
        expectedFrameFallback.frame.frameId,
      );
      const expectedFrame = expectedFrameFallback.frame;
      expect(frameFallbackNew[0]).toMatchObject({
        frameId: expectedFrame.frameId,
        masteryState: 'noticed',
        origin: 'core',
        captureId: null,
        productiveFsrs: null,
      });
      const frameFallbackCtx = (await fetchContextsForEmail(email)).filter(
        (entry) => entry.learnerItemId === frameFallbackNew[0]!.id,
      );
      expect(frameFallbackCtx, 'contexto authentic del fallback de marco').toHaveLength(1);
      expect(frameFallbackCtx[0]).toMatchObject({
        kind: 'authentic',
        source: `frame-example:${expectedFrame.senseId}`,
      });
      expect(frameFallbackCtx[0]!.text).toBe((expectedFrame.example ?? '').slice(0, 400).trimEnd());

      // Máximo 1 fallback/día: otra lectura de cola el mismo día no siembra más.
      await fetchQueue(page);
      expect(await fetchC07ItemsForEmail(email), 'máx. 1 fallback/día').toHaveLength(
        afterFrameFallback.length,
      );
      const queueAfterFrameFallback = await fetchQueue(page);
      expect(
        c07Queue(queueAfterFrameFallback).some((entry) => entry.frameId === expectedFrame.frameId),
        'el fallback de hoy no se sirve hoy',
      ).toBe(false);

      // --- Fallback 7 días: cuando no quedan marcos, estructuras por grupo/seed_order ---
      await markC07ProducedFree(email, {
        frames: catalog.frames.map((frame) => frame.frameId),
      });
      await setAllC07Old();
      const beforeStructureFallback = await fetchC07ItemsForEmail(email);
      const expectedStructureFallback = nextFallbackExpected(catalog, beforeStructureFallback);
      if (!expectedStructureFallback || expectedStructureFallback.kind !== 'structure') {
        throw new Error('Se esperaba un fallback de estructura');
      }
      await fetchQueue(page);
      const afterStructureFallback = await fetchC07ItemsForEmail(email);
      const structureFallbackNew = afterStructureFallback.filter(
        (item) => !beforeStructureFallback.some((before) => before.id === item.id),
      );
      expect(structureFallbackNew, '1 estructura sembrada por fallback').toHaveLength(1);
      const firstStructure = expectedStructureFallback.structure;
      expect(firstStructure.code, 'primera estructura por grupo/seed_order').toBe('GS.COH.REF');
      expect(firstStructure.groupNo).toBe(1);
      expect(firstStructure.layer, 'cohesión primero').toBe('cohesion');
      expect(structureFallbackNew[0]).toMatchObject({
        structureId: firstStructure.structureId,
        code: 'GS.COH.REF',
        masteryState: 'noticed',
        origin: 'core',
        productiveFsrs: null,
      });
      const structureCtx = (await fetchContextsForEmail(email)).filter(
        (entry) => entry.learnerItemId === structureFallbackNew[0]!.id,
      );
      expect(structureCtx, 'contexto authentic del fallback de estructura').toHaveLength(1);
      expect(structureCtx[0]).toMatchObject({
        kind: 'authentic',
        source: `structure-example:${firstStructure.structureId}`,
      });
      expect(structureCtx[0]!.text).toBe(
        ((firstStructure.examples[0] ?? firstStructure.name) as string).slice(0, 400).trimEnd(),
      );

      // Siguiente estructura (otra vez 7 días): grupo 1/cohesión en orden.
      await setAllC07Old();
      const beforeStructureFallback2 = await fetchC07ItemsForEmail(email);
      const expectedStructureFallback2 = nextFallbackExpected(catalog, beforeStructureFallback2);
      if (!expectedStructureFallback2 || expectedStructureFallback2.kind !== 'structure') {
        throw new Error('Se esperaba un segundo fallback de estructura');
      }
      expect(expectedStructureFallback2.structure.code, 'segunda estructura del orden').toBe(
        'GS.COH.SUBST',
      );
      await fetchQueue(page);
      const afterStructureFallback2 = await fetchC07ItemsForEmail(email);
      const structureFallbackNew2 = afterStructureFallback2.filter(
        (item) => !beforeStructureFallback2.some((before) => before.id === item.id),
      );
      expect(structureFallbackNew2, '1 estructura más').toHaveLength(1);
      expect(structureFallbackNew2[0]).toMatchObject({
        code: 'GS.COH.SUBST',
        masteryState: 'noticed',
        origin: 'core',
        productiveFsrs: null,
      });
      expect(structureFallbackNew2[0]!.groupNo, 'grupo 1').toBe(1);
      await fetchQueue(page);
      expect(await fetchC07ItemsForEmail(email), 'máx. 1 fallback/día (estructuras)').toHaveLength(
        afterStructureFallback2.length,
      );
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });

  test('D: turno nuevo C-07 en Practice (frame_recognition/structure_recognition MC de 4, sin FirstEncounter/pistas, RN-01 compartido, orden marcos→estructuras, estados y intentos)', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    const email = await account('learner', 'h305-frames-d');
    try {
      const catalog = await fetchC07Catalog();
      const yesterday = new Date(Date.now() - 24 * 3600_000).toISOString();
      // RN-01 = 10 nuevos compartidos: la cola siembra 4 PHaVE (core, banda 2)
      // y caben 6 C-07. Se siembran 3 marcos de ola 1 (seedOrder) + 4
      // estructuras (grupo/seed_order): se sirven 3 marcos → 3 estructuras; la
      // 4.ª estructura queda `noticed` para otro día.
      const expectedFrames = catalog.frames
        .filter((frame) => frame.wave === 1)
        .sort((a, b) => a.seedOrder - b.seedOrder)
        .slice(0, 3);
      const expectedStructures = [...catalog.structures]
        .sort((a, b) => a.groupNo - b.groupNo || a.seedOrder - b.seedOrder)
        .slice(0, 4);
      const leftoverStructures = expectedStructures.slice(3);
      expect(expectedFrames).toHaveLength(3);
      expect(expectedStructures).toHaveLength(4);

      await completeBlock1ToToday(page, email);
      // Los repasos PHaVE de H-106 no vencen (due lejano); la cola siembra 4
      // PHaVE nuevos hoy (FirstEncounter, 4 cupos de RN-01) y caben 6 C-07.
      await deferPracticeItemsForEmail(email);
      await seedC07Noticed(email, {
        frames: expectedFrames.map((frame) => frame.frameId),
        structures: expectedStructures.map((structure) => structure.code),
        createdAt: yesterday,
      });
      await fetchQueue(page);
      const seededItems = await fetchC07ItemsForEmail(email);
      const itemBySense = new Map(
        seededItems.filter((item) => item.senseId).map((item) => [item.senseId!, item]),
      );
      const itemByStructure = new Map(
        seededItems.filter((item) => item.structureId).map((item) => [item.structureId!, item]),
      );

      // --- Cola: RN-01 compartido, orden marcos→estructuras, exceso fuera ---
      const queueBefore = await fetchQueue(page);
      expect(queueBefore.newAllowed, 'caben todos los vencidos (no hay)').toBe(true);
      expect(queueBefore.firstEncounters ?? [], '4 FirstEncounter PHaVE (no C-07)').toHaveLength(4);
      for (const turn of queueBefore.firstEncounters ?? []) {
        expect(turn.kind, 'FirstEncounter PHaVE').toBe('first_encounter');
        expect((turn as Record<string, unknown>).itemType, 'FirstEncounter sin itemType C-07').toBeUndefined();
      }
      const c07Before = c07Queue(queueBefore);
      const phaveNew = queueBefore.newItems.slice(0, queueBefore.newItems.length - c07Before.length);
      expect(phaveNew, 'PHaVE nuevos de hoy (4) ocupan RN-01').toHaveLength(4);
      for (const entry of phaveNew) {
        expect(entry.itemType, 'PHaVE sin itemType C-07').toBeUndefined();
        expect(entry.kind, 'PHaVE kind new').toBe('new');
      }
      expect(queueBefore.newItems.slice(-c07Before.length), 'C-07 después de PHaVE').toEqual(
        c07Before as unknown as Array<Record<string, unknown>>,
      );
      const expectedOrder = [
        ...expectedFrames.map((frame) => ({ itemType: 'frame' as const, c07Id: frame.frameId })),
        ...expectedStructures.slice(0, 3).map((structure) => ({
          itemType: 'structure' as const,
          c07Id: structure.code,
        })),
      ];
      expect(c07Before, 'C-07 nuevos = 10 - 4 PHaVE = 6').toHaveLength(6);
      expect(
        c07Before.map((entry) => ({ itemType: entry.itemType, c07Id: entry.frameId ?? entry.code })),
        'orden C-07: marcos (seedOrder) → estructuras (grupo/seed_order)',
      ).toEqual(expectedOrder);
      for (const entry of c07Before) {
        expect(entry.kind, 'kind new').toBe('new');
        expect(entry.unserved, 'unserved true').toBe(true);
        expect(entry.origin, 'origen seed_order').toBe('seed_order');
        expect(entry.newlySeeded, 'ya sembrado').toBe(false);
        expect(entry.learnerItemId, 'learnerItemId en cola').toBeTruthy();
        expect(entry.estimatedSeconds, 'estimación').toBeGreaterThan(0);
      }
      for (const frame of expectedFrames) {
        const entry = c07Before.find((candidate) => candidate.frameId === frame.frameId)!;
        expect(entry).toMatchObject({
          itemType: 'frame',
          frameId: frame.frameId,
          senseId: frame.senseId,
          functionId: frame.functionId,
          wave: 1,
          group: null,
          code: null,
        });
        expect(entry.learnerItemId).toBe(itemBySense.get(frame.senseId)!.id);
        expect(entry.label, 'label del marco').toBeTruthy();
        expect(entry.functionLabel, 'functionLabel del marco').toBeTruthy();
      }
      for (const structure of expectedStructures.slice(0, 3)) {
        const entry = c07Before.find((candidate) => candidate.code === structure.code)!;
        expect(entry).toMatchObject({
          itemType: 'structure',
          code: structure.code,
          structureId: structure.structureId,
          wave: null,
          group: structure.groupNo,
        });
        expect(entry.learnerItemId).toBe(itemByStructure.get(structure.structureId)!.id);
        expect(entry.label, 'label de la estructura').toBe(structure.name);
      }
      for (const leftover of leftoverStructures) {
        expect(
          c07Before.some((entry) => entry.code === leftover.code),
          `exceso RN-01 fuera de la cola: ${leftover.code}`,
        ).toBe(false);
      }
      expect(queueBefore.counts.new, 'RN-01: 4 PHaVE + 6 C-07 = 10 nuevos').toBe(10);

      // --- Practice: 6 turnos nuevos C-07, sin FirstEncounter ni PHaVE servido ---
      await page.goto('/app/today');
      await ready(page);
      const startSession = page.getByRole('link', { name: "Start today's session", exact: true });
      await expect(startSession, 'CTA de sesión').toBeVisible();
      await startSession.click();
      await expect(page).toHaveURL(/\/app\/practice\/session$/);
      // Sin repasos vencidos, la sesión empieza directamente por los 4
      // FirstEncounter PHaVE; los C-07 llegan después.
      await expect(page.locator('main .practice[data-phase="first_encounter"]')).toBeVisible({
        timeout: 20_000,
      });
      await ready(page);
      const progress = await readPracticeProgress(page);
      expect(progress.total, 'total = 4 PHaVE FirstEncounter + 6 C-07 (sin repasos)').toBe(10);

      // Primero los 4 FirstEncounter PHaVE (H-207 intacto); después los 6 C-07.
      const firstFe = await waitForFirstEncounter(page);
      expect(firstFe.cardId, 'FirstEncounter PHaVE con cardId C-08').toBeTruthy();
      for (let index = 0; index < 4; index += 1) {
        await failTwiceRevealAndCopy(page, {
          personalSentence: `I used the new phrase in my own sentence number ${index + 1} today.`,
        });
      }
      await expect(page.locator('article.first-encounter')).toHaveCount(0);
      await expect(page.locator('article.activity[data-activity="frame_recognition"]')).toBeVisible({
        timeout: 20_000,
      });

      // Axe/touch/scroll en el primer turno C-07 (MC).
      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-305 turno C-07 @1280');
      await maybeShot(page, 'h305-c07-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-305 turno C-07 @${width}`);
      }
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-305 turno C-07 @390');
      await maybeShot(page, 'h305-c07-390');
      await setViewport(page, 1280);

      const wrongTurnIndexes = new Set([1, 5]); // 2.º marco y 3.ª estructura (última servida): fallo
      const servedOrder = expectedOrder;
      const results: C07TurnResult[] = [];
      for (let index = 0; index < servedOrder.length; index += 1) {
        const served = servedOrder[index]!;
        const wrong = wrongTurnIndexes.has(index);
        let plan: C07TurnPlan;
        if (served.itemType === 'frame') {
          const frame = expectedFrames.find((candidate) => candidate.frameId === served.c07Id)!;
          plan = {
            itemType: 'frame',
            c07Id: frame.frameId,
            correctText: frame.frame,
            wrong,
          };
        } else {
          const structure = expectedStructures.find((candidate) => candidate.code === served.c07Id)!;
          plan = {
            itemType: 'structure',
            c07Id: structure.code,
            correctSet: structure.examples,
            wrong,
          };
        }
        const turn = await answerC07Turn(page, plan);
        expect(turn.learnerItemId, 'learnerItemId del turno').toBe(
          served.itemType === 'frame'
            ? itemBySense.get(expectedFrames.find((frame) => frame.frameId === served.c07Id)!.senseId)!.id
            : itemByStructure.get(
                expectedStructures.find((structure) => structure.code === served.c07Id)!.structureId,
              )!.id,
        );
        results.push(turn);
        if (served.itemType === 'frame') {
          const frame = expectedFrames.find((candidate) => candidate.frameId === served.c07Id)!;
          expect(turn.feedback, `feedback marco ${frame.frameId}`).toContain(`Example: ${frame.example}`);
          expect(turn.feedback).toContain(`Use: ${frame.use.join(', ')}`);
          expect(turn.feedback).toContain(`Register: ${frame.register.join(', ')}`);
          if (frame.note) expect(turn.feedback, 'nota del marco').toContain(frame.note);
          expect(turn.feedback, 'marco correcto en feedback').toContain(turn.correctOption);
          expect(turn.feedback, 'sin C-08/PHaVE').not.toContain('PHV-');
          if (wrong) expect(turn.feedback, 'fallo: opción correcta').toContain(`Answer: ${turn.correctOption}`);
        } else {
          const structure = expectedStructures.find((candidate) => candidate.code === served.c07Id)!;
          expect(turn.feedback, `feedback estructura ${structure.code}`).toContain(structure.name);
          expect(turn.feedback).toContain(structure.pattern);
          expect(turn.feedback).toContain(`Register: ${structure.register.join(', ')}`);
          expect(turn.feedback).toContain(`Example: ${turn.correctOption}`);
          if (structure.commonError) {
            expect(turn.feedback, 'common_error de la estructura').toContain(structure.commonError);
          }
          expect(turn.feedback, 'sin C-08/PHaVE').not.toContain('PHV-');
          if (wrong) expect(turn.feedback, 'fallo: opción correcta').toContain(`Answer: ${turn.correctOption}`);
        }
        const outcome = await nextAfterFeedback(page, turn.activityId);
        await expect(page.locator('article.first-encounter')).toHaveCount(0);
        await expect(page.locator('#encounter-answer-form')).toHaveCount(0);
        if (index < servedOrder.length - 1) {
          expect(outcome, 'siguiente turno C-07').toBe('next');
          await expect(page.locator('article.activity')).toBeVisible();
        } else {
          expect(outcome, 'cierre tras el último C-07').toBe('close');
        }
      }
      await expect(page.locator('#session-close-title')).toBeVisible();
      await expect(page.locator('article.first-encounter')).toHaveCount(0);

      // --- BD: intentos solo C-07/receptivos; ítems sin produced_*; fallo no borra ni sube ---
      const attempts = await fetchAttemptsDb(email);
      const c07Attempts = attempts.filter(
        (attempt) =>
          attempt.activityType === 'frame_recognition' ||
          attempt.activityType === 'structure_recognition',
      );
      expect(c07Attempts, '6 intentos C-07').toHaveLength(6);
      const nonC07Attempts = attempts.filter(
        (attempt) =>
          attempt.activityType !== 'frame_recognition' &&
          attempt.activityType !== 'structure_recognition',
      );
      expect(nonC07Attempts, 'solo los 4 FirstEncounter PHaVE').toHaveLength(4);
      for (const attempt of nonC07Attempts) {
        expect(attempt.activityType, 'PHaVE FirstEncounter intacto').toBe('first_encounter');
      }
      for (const attempt of c07Attempts) {
        expect(attempt.track, 'pista receptiva').toBe('receptive');
        expect(attempt.family, 'familia recognition').toBe('recognition');
        expect(attempt.learnerItemId, 'intento ligado al ítem C-07').toBeTruthy();
        expect(
          [...itemBySense.values(), ...itemByStructure.values()].some(
            (item) => item.id === attempt.learnerItemId,
          ),
          'intento de un ítem C-07 sembrado',
        ).toBe(true);
      }
      const logs = await fetchReviewLogsDb(email);
      const c07Ids = new Set([
        ...itemBySense.values(),
        ...itemByStructure.values(),
        ...expectedFrames.map((frame) => itemBySense.get(frame.senseId)!.id),
      ]);
      expect(
        logs.filter((log) => c07Ids.has(log.learnerItemId) && log.track === 'productive'),
        'sin revisión productiva C-07 en H-305',
      ).toHaveLength(0);

      const itemsAfter = await fetchC07ItemsForEmail(email);
      expect(itemsAfter.length, 'sin crear ni borrar ítems C-07').toBe(seededItems.length);
      for (const item of itemsAfter) {
        expect(
          ['produced_cued', 'produced_free', 'transferred'],
          `sin produced_* (${item.frameId ?? item.code})`,
        ).not.toContain(item.masteryState);
        expect(item.masteryState, 'noticed/recognized').toMatch(/^(noticed|recognized)$/);
        if (item.masteryState === 'noticed') {
          expect(item.productiveFsrs, 'noticed sin productiva').toBeNull();
        }
      }
      const frameByResult = new Map<string, C07TurnResult>();
      results.forEach((result, index) => {
        const served = servedOrder[index]!;
        frameByResult.set(served.c07Id, result);
      });
      for (const frame of expectedFrames) {
        const item = itemBySense.get(frame.senseId)!;
        const result = frameByResult.get(frame.frameId)!;
        const current = itemsAfter.find((candidate) => candidate.id === item.id)!;
        if (wrongTurnIndexes.has(results.findIndex((entry) => entry.activityId === result.activityId))) {
          expect(current.masteryState, `fallo no sube (${frame.frameId})`).toBe('noticed');
          expect(current.advanceDays, `fallo sin avance (${frame.frameId})`).toEqual([]);
        } else {
          expect(
            current.masteryState === 'recognized' || current.advanceDays.length > 0,
            `acierto avanza receptiva (${frame.frameId})`,
          ).toBe(true);
        }
      }
      for (const structure of expectedStructures.slice(0, 3)) {
        const item = itemByStructure.get(structure.structureId)!;
        const result = frameByResult.get(structure.code)!;
        const current = itemsAfter.find((candidate) => candidate.id === item.id)!;
        const isWrong = wrongTurnIndexes.has(
          results.findIndex((entry) => entry.activityId === result.activityId),
        );
        if (isWrong) {
          expect(current.masteryState, `fallo estructura no sube (${structure.code})`).toBe('noticed');
          expect(current.advanceDays, `fallo estructura sin avance (${structure.code})`).toEqual([]);
        } else {
          expect(
            current.masteryState === 'recognized' || current.advanceDays.length > 0,
            `acierto estructura avanza receptiva (${structure.code})`,
          ).toBe(true);
        }
      }
      for (const leftover of leftoverStructures) {
        const item = itemByStructure.get(leftover.structureId)!;
        const current = itemsAfter.find((candidate) => candidate.id === item.id)!;
        expect(current.masteryState, 'exceso RN-01 sigue noticed').toBe('noticed');
        expect(current.advanceDays, 'exceso sin intentos').toEqual([]);
        expect(
          c07Attempts.some((attempt) => attempt.learnerItemId === item.id),
          `exceso sin intento: ${leftover.code}`,
        ).toBe(false);
      }

      // --- Cola tras la sesión: los 6 C-07 servidos + 4 PHaVE ocupan RN-01; el exceso sigue fuera ---
      const queueAfter = await fetchQueue(page);
      const c07AfterServed = c07Queue(queueAfter);
      expect(c07AfterServed, '6 C-07 servidos hoy').toHaveLength(6);
      for (const entry of c07AfterServed) {
        expect(entry.unserved, 'servido hoy: unserved false').toBe(false);
        expect(entry.learnerItemId, 'servido con learnerItemId').toBeTruthy();
      }
      expect(c07AfterServed.filter((entry) => entry.itemType === 'frame'), '3 marcos').toHaveLength(3);
      expect(
        c07AfterServed.filter((entry) => entry.itemType === 'structure'),
        '3 estructuras',
      ).toHaveLength(3);
      for (const leftover of leftoverStructures) {
        expect(
          c07AfterServed.some((entry) => entry.code === leftover.code),
          `exceso no servido: ${leftover.code}`,
        ).toBe(false);
      }
      expect(queueAfter.counts.new, 'RN-01: 10 nuevos (4 PHaVE + 6 C-07)').toBe(10);
      expect(
        queueAfter.newItems.filter(
          (entry) => entry.itemType !== 'frame' && entry.itemType !== 'structure',
        ),
        '4 PHaVE nuevos de hoy siguen ocupando RN-01',
      ).toHaveLength(4);
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });
});

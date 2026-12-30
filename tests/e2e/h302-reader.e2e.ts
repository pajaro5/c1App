import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'yaml';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { fetchCaptureAuditForEmail, fetchCapturesForEmail } from './helpers/captures-db';
import { boxOf, expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { fetchBooksDb, fetchChaptersDb } from './helpers/reading-db';
import { completeBlock1ToToday } from './helpers/session';
import { signInWithMagicLink } from './helpers/placement';
import { settleUi } from './helpers/signin';

/**
 * H-302 · R2 · Lector con captura (`docs/specs/primer-encuentro.md` §3–4,
 * `lectura-escritura` CU-06/29/07/07a, RN-13/RN-69, ADR-010; card #206).
 *
 * Cubre el flujo real (content-dev: load/chunks/glosa C-11/captures; auth:
 * sync/Dexie; ui: Reader):
 * 1. **Reader online (A)**: enlace desde `Reading now`
 *    (`a.reading-chapter__link` → `/app/read/[bookId]/[chapterId]`), layout
 *    40rem, atribución visible (wordfreq/WordNet con enlaces y licencias),
 *    pasaje con chunks servidor-side (`data-kind="phave|frame"`) y toggle
 *    (`data-highlighted`), glosa contextual con **lematización C-11**
 *    (`hesitated` → lema `hesitate`; `glanced` → `glance`), foco/teclado
 *    (panel, Escape devuelve foco a la palabra), captura rápida (palabra y
 *    chunk) + **manual CU-07a** (validaciones de palabra/frase), sync
 *    (outbox → push → pull) y lista (`data-status="synced"`, glosa), contador,
 *    persistencia tras recarga, `sentence` nunca en URL/`__data.json`/lista/
 *    auditoría, axe 390/1280 y scroll 320–1920.
 * 2. **Offline → sync (C)**: Reader abierto online → `context.setOffline(true)`
 *    → tocar palabra: sin glosa (`#reader-gloss-offline`), guardar: aviso
 *    “Saved on this device…”, lista `pending` con `.reader-capture__pending`,
 *    sin fila en servidor; manual offline igual; al volver online el sync
 *    completa glosa/lemma/zipf (`data-status="synced"`, `.reader-capture__gloss`)
 *    y `content.captures` tiene las filas con id de cliente, `server_seq`,
 *    `sentence` privada.
 * 3. **Privacidad A/B + H-301 (A/B/admin/tutor)**: A captura con marcadores
 *    únicos (título/pasaje/frase/selección) vía manual; B no ve el libro, su
 *    Reader (`/app/read/...` de A) → 404, `/app`, `/app/__data.json` y su pull
 *    no llevan marcadores; el pull de A sí trae su captura/frase (propias); la
 *    frase no está en el `__data.json` del Reader, ni en `/app`, ni en la
 *    lista, ni en `audit_log`; admin/tutor no ven marcadores; `Reading now`
 *    conserva `#reading-now`/libros y el capítulo es un enlace al Reader.
 *
 * Sin ítems/claves del banco: el pasaje es **sintético** (`qah302…`); para los
 * chunks se leen en runtime un marco C-07 (`content/functions/frames.yaml`) y un
 * verbo PHaVE (`docs/referencias/phave/phave-list-2014.json`) sin copiarlos al
 * spec. Los marcadores de privacidad son sintéticos y no se imprimen en fallos.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

interface ChunkMaterial {
  frameExample: string;
  phaveVerb: string;
}

/** Lee en runtime un marco C-07 (con `detect`+`example`) y un verbo PHaVE. */
function loadChunkMaterial(): ChunkMaterial {
  const framesRaw = yaml.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'content/functions/frames.yaml'), 'utf8'),
  ) as { frames?: Array<{ detect?: string; example?: string }> };
  const frames = framesRaw.frames ?? [];
  const frameExample =
    frames.find(
      (frame) =>
        typeof frame.detect === 'string' &&
        frame.detect.trim().length > 0 &&
        typeof frame.example === 'string' &&
        frame.example.trim().split(/\s+/).length >= 4,
    )?.example?.trim() ?? '';
  if (!frameExample) throw new Error('No se encontró un marco C-07 con detect+example');
  const phaveRaw = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'docs/referencias/phave/phave-list-2014.json'), 'utf8'),
  ) as { verbs?: Array<{ verb?: string }> };
  const phaveVerb = (phaveRaw.verbs ?? [])
    .map((entry) => (typeof entry.verb === 'string' ? entry.verb.trim() : ''))
    .find((verb) => verb.length > 2);
  if (!phaveVerb) throw new Error('No se encontró un verbo PHaVE para el pasaje sintético');
  return { frameExample, phaveVerb };
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Pasaje sintético (≥150 palabras) con:
 * - un marco C-07 y un verbo PHaVE (para los chunks server-side),
 * - `hesitated` (lema `hesitate`) y `glanced` (lema `glance`) para C-11,
 * - un marcador de pasaje `qah302p<stamp>` y frases con `qah302s<stamp>`.
 */
function buildPassage(material: ChunkMaterial, stamp: string): string {
  const parts = [
    material.frameExample,
    `She hesitated qah302s1${stamp} before she answered.`,
    `He glanced at the qah302p${stamp} page and smiled.`,
    `They tried to ${material.phaveVerb} the plan after the meeting.`,
    'The reader keeps plain words for quiet practice and calm study.',
  ];
  let passage = parts.join(' ');
  while (wordCount(passage) < 170) {
    passage += ' The reader keeps plain words for quiet practice and calm study.';
  }
  if (wordCount(passage) > 3000) throw new Error('Pasaje sintético demasiado largo para H-301');
  return passage;
}

interface NewPage {
  context: BrowserContext;
  page: Page;
}

async function newPage(browser: Browser, contexts: BrowserContext[]): Promise<NewPage> {
  const context = await browser.newContext();
  contexts.push(context);
  return { context, page: await context.newPage() };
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

interface SeededReader {
  email: string;
  bookId: string;
  chapterId: string;
  readerPath: string;
  passage: string;
}

/** Learner con bloque 1 + libro/capítulo sintéticos (formularios de H-301). */
async function seedReader(
  page: Page,
  email: string,
  stamp: string,
  passage: string,
  titlePrefix = 'QA Reader',
): Promise<SeededReader> {
  await completeBlock1ToToday(page, email);
  await page.goto('/app/read');
  await waitReadingList(page);

  const bookTitle = `${titlePrefix} qah302t${stamp}`;
  await openBookForm(page);
  await expect(page.locator('#reading-book-title')).toBeFocused();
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
  await page.locator('#reading-chapter-title').fill(`QA Chapter qah302t${stamp}`);
  await page.locator('#reading-chapter-passage').fill(passage);
  await expect(page.locator('#reading-word-count')).toHaveText(/^\d+ words$/);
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

function wordButton(page: Page, word: string) {
  return page
    .locator('#reader-passage .reader__word')
    .filter({ hasText: new RegExp(`^${word}$`) })
    .first();
}

async function openReader(page: Page, readerPath: string): Promise<void> {
  await page.goto(readerPath);
  // En frío el Reader se hidrata después del HTML SSR: esperar networkidle +
  // settle + margen antes de pulsar palabras/toggle (si no, el click se pierde).
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(150);
  await expect(page.locator('#reader')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#reader-passage')).toBeVisible();
}

/** Abre el formulario manual (botón con handler JS; reintenta si aún no hidrató). */
async function openManual(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if ((await page.locator('#reader-manual-form').count()) > 0) break;
    await page.locator('#reader-manual-toggle').click();
    if (await page.locator('#reader-manual-form').isVisible().catch(() => false)) break;
    await page.waitForTimeout(200);
  }
  await expect(page.locator('#reader-manual-form')).toBeVisible();
  await expect(page.locator('#reader-manual-word')).toBeFocused();
}

/**
 * Encargo tanda 2: si la glosa trae 2–3 significados, los radios no vienen
 * preseleccionados y Save está deshabilitado hasta elegir. Elige el primero y
 * devuelve la glosa/senseId elegidos (para comprobar que se guardan en la captura).
 */
async function chooseFirstMeaning(page: Page): Promise<{ gloss: string; senseId: string | null }> {
  // Espera a que la glosa esté lista: durante "loading" Save aún no refleja
  // `needsMeaningChoice` y un clic podría quedar esperando a que se habilite.
  await expect(page.locator('#reader-gloss')).toBeVisible({ timeout: 15_000 });
  const radios = page.locator('input[name="reader-gloss-meaning"]');
  const count = await radios.count();
  const save = page.locator('#reader-save');
  if (count === 0) {
    await expect(save).toBeEnabled();
    return { gloss: '', senseId: null };
  }
  if (count > 1) {
    for (let i = 0; i < count; i += 1) await expect(radios.nth(i)).not.toBeChecked();
    await expect(save).toBeDisabled();
    await radios.first().check();
  }
  await expect(save).toBeEnabled();
  const gloss = ((await radios.first().locator('..').locator('.reader__meaning-text').innerText()) ?? '').trim();
  const senseId = (await radios.first().getAttribute('data-sense-id'))?.trim() || null;
  return { gloss, senseId };
}

async function waitSyncedCapture(page: Page, selection: string): Promise<void> {
  const item = page
    .locator('li.reader-capture[data-status="synced"]')
    .filter({ has: page.locator('.reader-capture__word', { hasText: selection }) })
    .first();
  await expect(item, `captura sincronizada "${selection}"`).toBeVisible({ timeout: 30_000 });
  await expect(item.locator('.reader-capture__gloss')).toBeVisible({ timeout: 10_000 });
}

function expectCapturePrivacy(
  rows: Array<{ action: string; details: unknown }>,
  stamp: string,
): void {
  // La frase/pasaje/selección privados solo viven en la fila (BD); nunca en
  // auditoría, URL, listados ni __data.json de otro.
  const audit = JSON.stringify(rows);
  expect(audit, 'auditoría sin frase privada').not.toContain('qah302s');
  expect(audit, 'auditoría sin pasaje').not.toContain(`qah302p${stamp}`);
  expect(audit, 'auditoría sin selección').not.toContain(`qah302c${stamp}`);
}

test.describe('H-302 · Reader, glosa C-11, chunks, captura y offline', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('A: enlace desde Reading now, atribución, chunks con toggle, glosa con lematización C-11, captura de palabra/chunk y manual con validaciones, sync y lista; sentence fuera de URL/__data.json/listas/auditoría; axe/scroll', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const stamp = Date.now().toString(36);
    const passage = buildPassage(loadChunkMaterial(), stamp);
    const contexts: BrowserContext[] = [];
    const { page } = await newPage(browser, contexts);
    try {
      const email = await createInvitedAccount('learner', 'h302-reader-a');
      const seeded = await seedReader(page, email, stamp, passage);

      // --- H-301: capítulo es enlace al Reader; #reading-library intacta ---
      await expect(page.locator('#reading-library')).toBeVisible();
      const chapterLink = page.locator(
        `li.reading-chapter[data-chapter-id="${seeded.chapterId}"] a.reading-chapter__link`,
      );
      await expect(chapterLink).toHaveCount(1);
      await expect(chapterLink).toHaveAttribute('href', seeded.readerPath);
      await expect(chapterLink).toContainText('Chapter 1');
      await expect(chapterLink.locator('.reading-chapter__read')).toHaveText('Read');
      await chapterLink.click();
      await settleUi(page);

      // --- Reader: cabecera, vuelta, atribución siempre visible y enlaces ---
      await expect(page).toHaveURL(new RegExp(`${seeded.readerPath.replace(/\//g, '\\/')}$`));
      await expect(page.locator('#reader')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('#reader-title')).toContainText('Chapter 1');
      await expect(page.locator('#reader-chapter-title')).toContainText(`QA Chapter qah302t${stamp}`);
      await expect(page.locator('#reader-book')).toContainText(`QA Reader qah302t${stamp}`);
      await expect(page.locator('#reader-back')).toHaveAttribute('href', '/app/read');
      await expect(page.locator('#reader-back')).toContainText('Reading now');
      await expect(page.locator('#reader-capture-count')).toHaveText('0 captures');
      await expect(page.locator('#reader-captures-empty')).toBeVisible();

      // Atribución obligatoria (wordfreq 3.1.1 CC BY-SA 4.0; Open English WordNet 2026 CC BY 4.0).
      await expect(page.locator('#reader-attribution')).toBeVisible();
      const wordfreq = page.locator('#reader-attr-wordfreq');
      await expect(wordfreq).toHaveText('wordfreq 3.1.1 (Robyn Speer), CC BY-SA 4.0');
      await expect(wordfreq).toHaveAttribute('href', 'https://github.com/rspeer/wordfreq');
      await expect(wordfreq).toHaveAttribute('target', '_blank');
      await expect(wordfreq).toHaveAttribute('rel', 'noopener noreferrer');
      const wordnet = page.locator('#reader-attr-wordnet');
      await expect(wordnet).toHaveText('Open English WordNet 2026, CC BY 4.0');
      await expect(wordnet).toHaveAttribute('href', 'https://github.com/globalwordnet/english-wordnet');
      await expect(wordnet).toHaveAttribute('target', '_blank');
      await expect(wordnet).toHaveAttribute('rel', 'noopener noreferrer');

      // --- Pasaje y chunks server-side: al menos 1 PHaVE y 1 marco C-07 ---
      await expect(page.locator('#reader-passage')).toContainText(`qah302p${stamp}`);
      const chunks = page.locator('#reader-passage .reader__chunk');
      const phaveChunks = page.locator('#reader-passage .reader__chunk[data-kind="phave"]');
      const frameChunks = page.locator('#reader-passage .reader__chunk[data-kind="frame"]');
      expect(await phaveChunks.count(), 'chunk PHaVE resaltado').toBeGreaterThanOrEqual(1);
      expect(await frameChunks.count(), 'chunk de marco C-07 resaltado').toBeGreaterThanOrEqual(1);
      const chunkCount = await chunks.count();
      for (let i = 0; i < chunkCount; i += 1) {
        await expect(chunks.nth(i)).toHaveAttribute('data-highlighted', 'true');
        await expect(chunks.nth(i)).toHaveAttribute('data-start', /^\d+$/);
        await expect(chunks.nth(i)).toHaveAttribute('data-end', /^\d+$/);
      }
      await expect(page.locator('#reader-highlight-hint')).toBeVisible();
      const toggle = page.locator('#reader-highlight-toggle');
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await expect(toggle).toHaveText('Hide highlights');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
      await expect(toggle).toHaveText('Show highlights');
      for (let i = 0; i < chunkCount; i += 1) {
        await expect(chunks.nth(i)).toHaveAttribute('data-highlighted', 'false');
      }
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      for (let i = 0; i < chunkCount; i += 1) {
        await expect(chunks.nth(i)).toHaveAttribute('data-highlighted', 'true');
      }

      // --- Layout 40rem + P2 #233 (sidebar 224 + rail 320 con las capturas) +
      // axe/scroll antes de interactuar ---
      await setViewport(page, 1280);
      await expect(page.locator('#learner-sidebar')).toBeVisible();
      const readerSidebar = await boxOf(page.locator('#learner-sidebar'), 'Reader sidebar');
      expect(readerSidebar.width, 'Reader sidebar 224').toBeGreaterThanOrEqual(210);
      expect(readerSidebar.width, 'Reader sidebar 224').toBeLessThanOrEqual(238);
      await expect(page.locator('#sidebar-read')).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('#sidebar-today')).not.toHaveAttribute('aria-current', 'page');
      // Las capturas viven en el rail (`#reader-rail` dentro de aside.shell__rail).
      await expect(page.locator('#reader-rail #reader-captures-empty')).toBeVisible();
      await expect(page.locator('#reader-rail #reader-captures-title')).toBeVisible();
      const readerMain = await page.locator('main#main-content').boundingBox();
      expect(readerMain?.width ?? 0, 'Reader main 640 a 1280').toBeGreaterThanOrEqual(630);
      expect(readerMain?.width ?? 0).toBeLessThanOrEqual(650);
      const readerBox = await boxOf(page.locator('#reader'), 'Reader 608');
      expect(readerBox.width, 'Reader 608 a 1280').toBeGreaterThanOrEqual(598);
      expect(readerBox.width, 'Reader 608 a 1280').toBeLessThanOrEqual(618);
      const railBox = await boxOf(page.locator('aside.shell__rail'), 'Reader rail');
      expect(railBox.width, 'Reader rail 320').toBeGreaterThanOrEqual(306);
      expect(railBox.width, 'Reader rail 320').toBeLessThanOrEqual(334);
      expect(railBox.x, 'rail a la derecha de main').toBeGreaterThan((readerMain?.x ?? 0) + 600);
      expect(
        await page.locator('aside.shell__rail').evaluate((el) => getComputedStyle(el).position),
        'Reader rail sticky a 1280',
      ).toBe('sticky');
      await expectNoAxeViolations(page, '/app/read (Reader) @1280');
      for (const width of [320, 390, 768, 1024, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `Reader @${width}`);
      }
      // 1024 (64–80rem): sidebar sí; el rail baja debajo de main (main 640).
      await setViewport(page, 1024);
      await expect(page.locator('#learner-sidebar')).toBeVisible();
      const main1024 = await boxOf(page.locator('main#main-content'), 'Reader main @1024');
      expect(main1024.width, 'Reader main 640 a 1024').toBeGreaterThanOrEqual(630);
      expect(main1024.width, 'Reader main 640 a 1024').toBeLessThanOrEqual(650);
      const rail1024 = await boxOf(page.locator('aside.shell__rail'), 'Reader rail @1024');
      expect(rail1024.y, 'rail debajo de main a 1024').toBeGreaterThan(
        main1024.y + main1024.height - 1,
      );
      await expectNoAxeViolations(page, '/app/read (Reader) @1024');
      // 768 y 390: sin sidebar; rail debajo de main.
      await setViewport(page, 768);
      await expect(page.locator('#learner-sidebar')).toHaveCount(0);
      const main768 = await boxOf(page.locator('main#main-content'), 'Reader main @768');
      const rail768 = await boxOf(page.locator('aside.shell__rail'), 'Reader rail @768');
      expect(rail768.y, 'rail debajo de main a 768').toBeGreaterThan(main768.y + main768.height - 1);
      await setViewport(page, 390);
      await expect(page.locator('#learner-sidebar')).toHaveCount(0);
      const main390 = await boxOf(page.locator('main#main-content'), 'Reader main @390');
      const rail390 = await boxOf(page.locator('aside.shell__rail'), 'Reader rail @390');
      expect(rail390.y, 'rail debajo de main a 390').toBeGreaterThan(main390.y + main390.height - 1);
      await expectNoAxeViolations(page, '/app/read (Reader) @390');
      await setViewport(page, 1280);

      // --- Palabra: glosa con lematización C-11 (hesitated → hesitate), lema/zipf/atribución ---
      await wordButton(page, 'hesitated').click();
      const panel = page.locator('#reader-capture-panel');
      await expect(panel).toBeVisible();
      await expect(panel).toBeFocused();
      await expect(page.locator('#reader-selected-text')).toHaveText('hesitated');
      await expect(page.locator('#reader-selected-kind')).toHaveText('word');
      await expect(page.locator('#reader-gloss')).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('#reader-gloss')).not.toHaveText('');
      await expect(page.locator('#reader-gloss')).not.toContainText('No gloss available');
      await expect(page.locator('#reader-lemma')).toHaveText('Lemma: hesitate');
      await expect(page.locator('#reader-zipf')).toContainText('3.79');
      await expect(page.locator('#reader-gloss-attribution')).toHaveText(
        'Open English WordNet 2026 · CC BY 4.0',
      );
      await expect(page.locator('#reader-zipf-attribution')).toHaveText(
        'Zipf: wordfreq 3.1.1 · CC BY-SA 4.0',
      );
      await expect(page.locator('#reader-save')).toHaveText('Save word');
      // Encargo tanda 2 · hasta 3 significados; si hay varios, los radios no
      // vienen preseleccionados y Save está deshabilitado hasta elegir
      // (hallazgo 29). “hesitated” puede tener un único significado: entonces no
      // hay radios y Save ya está habilitado. El caso multi-significado se
      // comprueba en chooseFirstMeaning (glanced/chunk) y en integración.
      const hesRadios = page.locator('input[name="reader-gloss-meaning"]');
      const hesCount = await hesRadios.count();
      expect(hesCount, 'significados de hesitated').toBeLessThanOrEqual(3);
      if (hesCount > 1) {
        await expect(page.locator('#reader-gloss-meanings')).toBeVisible();
        for (let i = 0; i < hesCount; i += 1) await expect(hesRadios.nth(i)).not.toBeChecked();
        await expect(page.locator('#reader-save')).toBeDisabled();
      } else {
        await expect(page.locator('#reader-save')).toBeEnabled();
      }
      // Escape cierra y devuelve el foco a la palabra pulsada.
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await expect(page.locator(':focus')).toContainText('hesitated');

      // --- Palabra: glanced → lema glance, zipf 3.17; guardar (un toque más) y sync ---
      await wordButton(page, 'glanced').click();
      await expect(panel).toBeVisible();
      await expect(page.locator('#reader-selected-text')).toHaveText('glanced');
      await expect(page.locator('#reader-gloss')).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('#reader-lemma')).toHaveText('Lemma: glance');
      // Dato C-11 de `glance` (lema): zipf 3.91 (no el de la forma flexionada).
      await expect(page.locator('#reader-zipf')).toContainText('3.91');
      const chosenGlanced = await chooseFirstMeaning(page);
      await page.locator('#reader-save').click();
      await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
      await expect(page.locator('#reader-capture-status')).toBeFocused();
      await expect(panel).toHaveCount(0);
      await waitSyncedCapture(page, 'glanced');
      await expect(page.locator('#reader-capture-count')).toHaveText('1 capture');
      await expect(page.locator('#reader-captures-empty')).toHaveCount(0);
      // La lista no muestra la frase/pasaje privados (solo selección y glosa).
      await expect(page.locator('#reader-captures')).not.toContainText(`qah302p${stamp}`);
      let rows = await fetchCapturesForEmail(email);
      const glanced = rows.find((row) => row.selection === 'glanced')!;
      expect(glanced, 'captura glanced en content.captures').toBeTruthy();
      expect(glanced).toMatchObject({
        chapterId: seeded.chapterId,
        selection: 'glanced',
        channel: 'manual',
        lemma: 'glance',
        // H-303: al sincronizar se calcula el triage sugerido (nunca final) y
        // la captura queda `triaged`; `new` solo es el estado local sin glosa.
        status: 'triaged',
        triageSuggested: 'high_value',
        triageReason: 'common_exam',
        triageRulesVersion: 'triage-v1',
        triageFinal: null,
        proposedChunk: null,
        chunkAccepted: null,
      });
      expect(glanced.gloss, 'glosa elegida y guardada en capture.created').toBe(chosenGlanced.gloss);
      if (chosenGlanced.senseId) expect(glanced.senseId, 'senseId PHaVE elegido').toBe(chosenGlanced.senseId);
      expect(glanced.zipf, 'zipf de glance (lema)').toBeCloseTo(3.91, 1);
      expect(glanced.serverSeq, 'server_seq asignado').toBeGreaterThan(0);
      expect(glanced.sentence, 'frase privada guardada').toContain(`qah302p${stamp}`);
      expect(wordCount(glanced.sentence ?? ''), 'frase ≤40 palabras').toBeLessThanOrEqual(40);
      expect(glanced.id, 'id UUID del cliente').toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(glanced.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/i);

      // --- Chunk: capturar la expresión completa (botón) y guardar ---
      const chunk = phaveChunks.first();
      const chunkText = ((await chunk.innerText()) ?? '').trim();
      expect(chunkText.length, 'texto del chunk PHaVE').toBeGreaterThan(2);
      await chunk.click();
      await expect(panel).toBeVisible();
      await expect(page.locator('#reader-selected-kind')).toHaveText('chunk');
      await expect(page.locator('#reader-selected-text')).toHaveText(chunkText);
      await expect(page.locator('#reader-save')).toHaveText('Save chunk');
      await chooseFirstMeaning(page);
      await page.locator('#reader-save').click();
      await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
      await waitSyncedCapture(page, chunkText);
      await expect(page.locator('#reader-capture-count')).toHaveText('2 captures');
      rows = await fetchCapturesForEmail(email);
      const chunkCapture = rows.find((row) => row.selection === chunkText)!;
      expect(chunkCapture, 'captura del chunk en content.captures').toBeTruthy();
      expect(chunkCapture).toMatchObject({
        chapterId: seeded.chapterId,
        selection: chunkText,
        channel: 'manual',
        status: 'triaged',
        triageSuggested: 'high_value',
        triageReason: 'core_list',
        triageRulesVersion: 'triage-v1',
        triageFinal: null,
        // H-302 no concede `llm_transfer`: el ChunkProposer no propone nada
        // (H-303 fake exige consentimiento activo); la regla 1 sigue siendo core_list.
        proposedChunk: null,
        chunkAccepted: null,
      });
      expect(chunkCapture.serverSeq).toBeGreaterThan(0);
      expect(chunkCapture.sentence, 'frase del chunk').toBeTruthy();
      expect(wordCount(chunkCapture.sentence ?? '')).toBeLessThanOrEqual(40);

      // --- Manual CU-07a: toggle/cancelar, validaciones y captura válida ---
      await openManual(page);
      const manualForm = page.locator('#reader-manual-form');
      // Cancelar devuelve foco al toggle.
      await page.locator('#reader-manual-cancel').click();
      await expect(manualForm).toHaveCount(0);
      await expect(page.locator('#reader-manual-toggle')).toBeFocused();

      await openManual(page);
      await expect(manualForm).toBeVisible();
      await page.locator('#reader-manual-submit').click();
      await expect(page.locator('#reader-manual-error')).toHaveText('Write the word or expression.');
      await expect(page.locator('#reader-manual-word')).toBeFocused();
      // >200 caracteres.
      await page.locator('#reader-manual-word').fill('q'.repeat(201));
      await page.locator('#reader-manual-submit').click();
      await expect(page.locator('#reader-manual-error')).toHaveText(
        'Keep it to 200 characters or fewer.',
      );
      // Frase >40 palabras.
      await page.locator('#reader-manual-word').fill('reluctant');
      const tooLongSentence = Array.from({ length: 41 }, (_, i) => `word${i}`).join(' ');
      await page.locator('#reader-manual-sentence').fill(tooLongSentence);
      await page.locator('#reader-manual-submit').click();
      await expect(page.locator('#reader-manual-error')).toHaveText(
        'Use at most 40 words in the sentence.',
      );
      await expect(page.locator('#reader-manual-sentence')).toBeFocused();
      // Válida: palabra C-11 conocida + frase sintética con marcador privado.
      const manualSentence = `He was reluctant qah302s2${stamp} to leave.`;
      await page.locator('#reader-manual-word').fill('reluctant');
      await page.locator('#reader-manual-sentence').fill(manualSentence);
      await expect(page.locator('#reader-manual-sentence-count')).toHaveText(
        `${wordCount(manualSentence)} / 40 words`,
      );
      await page.locator('#reader-manual-submit').click();
      await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
      await expect(manualForm).toHaveCount(0);
      await waitSyncedCapture(page, 'reluctant');
      await expect(page.locator('#reader-capture-count')).toHaveText('3 captures');
      rows = await fetchCapturesForEmail(email);
      expect(rows, '3 capturas en content.captures').toHaveLength(3);
      const manualCapture = rows.find((row) => row.selection === 'reluctant')!;
      expect(manualCapture, 'captura manual').toBeTruthy();
      expect(manualCapture).toMatchObject({
        chapterId: seeded.chapterId,
        selection: 'reluctant',
        sentence: manualSentence,
        channel: 'manual',
        lemma: 'reluctant',
        status: 'triaged',
        triageSuggested: 'high_value',
        triageReason: 'common_exam',
        triageRulesVersion: 'triage-v1',
        triageFinal: null,
        proposedChunk: null,
        chunkAccepted: null,
      });
      expect(manualCapture.gloss, 'glosa de captura manual').toBeTruthy();
      expect(manualCapture.serverSeq).toBeGreaterThan(0);

      // --- Privacidad: sentence/pasaje fuera de URL, __data.json, listas y auditoría ---
      expect(page.url()).not.toContain('qah302s');
      const appData = await page.request.get('/app/read/__data.json');
      const appDataText = await appData.text();
      expect(appDataText, 'lista de libros sin pasaje').not.toContain(`qah302p${stamp}`);
      expect(appDataText, 'lista de libros sin frases').not.toContain('qah302s');
      const readerData = await page.request.get(`${seeded.readerPath}/__data.json`);
      expect(readerData.status(), 'Reader __data.json').toBe(200);
      const readerDataText = await readerData.text();
      // El load del propio Reader SÍ lleva el pasaje (y la frase detectada es
      // substring del pasaje); lo que no debe existir es la clave `sentence` ni
      // `captures`/`selection` (la frase va solo en outbox/Dexie/POST de sync).
      expect(readerDataText, 'Reader data con pasaje propio').toContain(`qah302p${stamp}`);
      expect(readerDataText, 'Reader data sin clave sentence').not.toContain('"sentence":');
      expect(readerDataText, 'Reader data sin captures').not.toContain('"captures"');
      expect(readerDataText, 'Reader data sin selection').not.toContain('"selection":');
      const auditRows = await fetchCaptureAuditForEmail(email);
      expectCapturePrivacy(auditRows, stamp);

      // --- Recarga: la lista persiste y las capturas ya sincronizadas muestran glosa ---
      await page.reload();
      await settleUi(page);
      await expect(page.locator('#reader')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('li.reader-capture[data-status="synced"]')).toHaveCount(3, {
        timeout: 30_000,
      });
      await expect(page.locator('#reader-capture-count')).toHaveText('3 captures');
      await expect(
        page.locator('li.reader-capture[data-status="synced"] .reader-capture__gloss'),
      ).toHaveCount(3);
      // data-capture-status refleja el estado del registro (H-303: triaged).
      await expect(
        page.locator('li.reader-capture[data-status="synced"]').first(),
      ).toHaveAttribute('data-capture-status', 'triaged');
      await expect(page.locator('#reader-rejected-notice')).toHaveCount(0);

      // --- Vuelta a Reading now (encargo tanda 3: Read tiene pantalla propia) ---
      await page.locator('#reader-back').click();
      await expect(page).toHaveURL(/\/app\/read$/);
      await expect(page.locator('#reading-library')).toBeVisible();
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });

  test('C: captura offline (palabra y manual) sin glosa → Dexie/outbox pending; al volver online el sync completa glosa/lemma/zipf y content.captures; sentence fuera de URL/__data.json', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const stamp = Date.now().toString(36);
    const markerS2 = `qah302o2${stamp}`;
    const passage = buildPassage(loadChunkMaterial(), stamp);
    const contexts: BrowserContext[] = [];
    const { context, page } = await newPage(browser, contexts);
    try {
      const email = await createInvitedAccount('learner', 'h302-reader-c');
      const seeded = await seedReader(page, email, stamp, passage);
      await openReader(page, seeded.readerPath);
      await expect(page.locator('#reader-capture-count')).toHaveText('0 captures');

      // --- Offline: tocar palabra → sin glosa; guardar → pending ---
      await context.setOffline(true);
      await page.waitForTimeout(250);
      await wordButton(page, 'glanced').click();
      await expect(page.locator('#reader-capture-panel')).toBeVisible();
      await expect(page.locator('#reader-gloss-offline')).toHaveText(
        "You're offline. Save it now; the gloss will be added when you sync.",
      );
      await expect(page.locator('#reader-gloss')).toHaveCount(0);
      await page.locator('#reader-save').click();
      await expect(page.locator('#reader-capture-status')).toHaveText(
        'Saved on this device. The gloss will appear when you sync.',
      );
      const pendingItem = page
        .locator('li.reader-capture[data-status="pending"]')
        .filter({ hasText: 'glanced' })
        .first();
      await expect(pendingItem).toBeVisible();
      await expect(pendingItem.locator('.reader-capture__pending')).toHaveText(
        'Gloss will appear when you sync.',
      );
      await expect(pendingItem.locator('.reader-capture__gloss')).toHaveCount(0);
      const offlineRow = pendingItem;
      const offlineId = await offlineRow.getAttribute('data-capture-id');
      expect(offlineId, 'id UUID cliente en la lista').toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(await fetchCapturesForEmail(email), 'sin fila en servidor aún').toHaveLength(0);

      // --- Offline: captura manual (también encola) ---
      await openManual(page);
      await page.locator('#reader-manual-word').fill('reluctant');
      await page
        .locator('#reader-manual-sentence')
        .fill(`She was reluctant qah302o2${stamp} to answer.`);
      await page.locator('#reader-manual-submit').click();
      await expect(page.locator('#reader-capture-status')).toHaveText(
        'Saved on this device. The gloss will appear when you sync.',
      );
      await expect(page.locator('li.reader-capture[data-status="pending"]')).toHaveCount(2);
      await expect(page.locator('#reader-capture-count')).toHaveText('2 captures');
      expect(await fetchCapturesForEmail(email), 'manual offline sin fila aún').toHaveLength(0);

      // --- Volver online: sync automático → push/pull → glosa/lemma/zipf ---
      await context.setOffline(false);
      await waitSyncedCapture(page, 'glanced');
      await waitSyncedCapture(page, 'reluctant');
      await expect(page.locator('li.reader-capture[data-status="pending"]')).toHaveCount(0);
      const rows = await fetchCapturesForEmail(email);
      expect(rows, '2 capturas sincronizadas').toHaveLength(2);
      const glanced = rows.find((row) => row.selection === 'glanced')!;
      expect(glanced, 'captura offline de palabra').toMatchObject({
        chapterId: seeded.chapterId,
        selection: 'glanced',
        channel: 'manual',
        lemma: 'glance',
        status: 'triaged',
        triageSuggested: 'high_value',
        triageReason: 'common_exam',
        triageRulesVersion: 'triage-v1',
        triageFinal: null,
        proposedChunk: null,
        chunkAccepted: null,
      });
      expect(glanced.gloss, 'glosa completada tras sync').toBeTruthy();
      expect(glanced.zipf).toBeCloseTo(3.91, 1);
      expect(glanced.serverSeq).toBeGreaterThan(0);
      expect(glanced.sentence, 'frase privada de la captura offline').toContain(`qah302p${stamp}`);
      const manualCapture = rows.find((row) => row.selection === 'reluctant')!;
      expect(manualCapture, 'captura manual offline').toMatchObject({
        selection: 'reluctant',
        channel: 'manual',
        lemma: 'reluctant',
        status: 'triaged',
        triageSuggested: 'high_value',
        triageReason: 'common_exam',
        triageRulesVersion: 'triage-v1',
        triageFinal: null,
        proposedChunk: null,
        chunkAccepted: null,
      });
      expect(manualCapture.gloss, 'glosa de la manual tras sync').toBeTruthy();
      expect(manualCapture.sentence).toContain(markerS2);

      // sentence privada nunca en URL/__data.json/lista; auditoría sin frase.
      expect(page.url()).not.toContain('qah302o');
      const readerData = await page.request.get(`${seeded.readerPath}/__data.json`);
      const readerDataText = await readerData.text();
      expect(readerDataText, 'Reader data con pasaje propio').toContain(`qah302p${stamp}`);
      expect(readerDataText, 'Reader data sin clave sentence').not.toContain('"sentence":');
      expect(readerDataText, 'Reader data sin captures').not.toContain('"captures"');
      expect(readerDataText, 'Reader data sin selection').not.toContain('"selection":');
      expect(readerDataText, 'Reader data sin frase manual').not.toContain('qah302o');
      const listText = await page.locator('#reader-captures').innerText();
      expect(listText).not.toContain('qah302o');
      const audit = await fetchCaptureAuditForEmail(email);
      expect(JSON.stringify(audit)).not.toContain('qah302o');
      expect(JSON.stringify(audit)).not.toContain(`qah302p${stamp}`);
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });

  test('A/B/admin/tutor: privacidad de capturas y Reader ajeno (404), sentence solo del dueño; pull de A con su captura y de B sin marcadores; enlace de H-301', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const stamp = Date.now().toString(36);
    const markerWord = `qah302c${stamp}`;
    const markerSentence = `qah302s${stamp} stays private here.`;
    const passage = buildPassage(loadChunkMaterial(), stamp);
    const contexts: BrowserContext[] = [];
    const { page: pageA } = await newPage(browser, contexts);
    const { page: pageB } = await newPage(browser, contexts);
    const { page: pageAdmin } = await newPage(browser, contexts);
    const { page: pageTutor } = await newPage(browser, contexts);
    try {
      const emailA = await createInvitedAccount('learner', 'h302-reader-priv-a');
      const emailB = await createInvitedAccount('learner', 'h302-reader-priv-b');
      const seeded = await seedReader(pageA, emailA, stamp, passage);

      // H-301: capítulo enlazado al Reader; #reading-library/lista intactas.
      await expect(pageA.locator('#reading-library')).toBeVisible();
      await expect(pageA.locator('#reading-books li.reading-book')).toHaveCount(1);
      const link = pageA.locator(
        `li.reading-chapter[data-chapter-id="${seeded.chapterId}"] a.reading-chapter__link`,
      );
      await expect(link).toHaveAttribute('href', seeded.readerPath);
      await expect(link).toContainText('Chapter 1');
      await expect(link.locator('.reading-chapter__read')).toHaveText('Read');

      // A: captura manual con selección y frase marcadores (sin glosa C-11).
      await openReader(pageA, seeded.readerPath);
      await openManual(pageA);
      await pageA.locator('#reader-manual-word').fill(markerWord);
      await pageA.locator('#reader-manual-sentence').fill(markerSentence);
      await pageA.locator('#reader-manual-submit').click();
      await expect(pageA.locator('#reader-capture-status')).toHaveText('Saved.');
      await expect
        .poll(async () => (await fetchCapturesForEmail(emailA)).length, { timeout: 30_000 })
        .toBe(1);
      const captureA = (await fetchCapturesForEmail(emailA))[0]!;
      expect(captureA).toMatchObject({
        chapterId: seeded.chapterId,
        selection: markerWord,
        sentence: markerSentence,
        channel: 'manual',
        status: 'triaged',
        // Palabra desconocida (sin Zipf/glosa): regla 5 → book_only/book_specific.
        triageSuggested: 'book_only',
        triageReason: 'book_specific',
        triageRulesVersion: 'triage-v1',
        triageFinal: null,
        proposedChunk: null,
        chunkAccepted: null,
      });
      expect(captureA.serverSeq).toBeGreaterThan(0);

      // A: su propia frase no está en URL, __data.json del Reader, ni /app;
      // el pasaje propio sí está en el Reader y no en el listado /app.
      expect(pageA.url()).not.toContain('qah302');
      const readerData = await pageA.request.get(`${seeded.readerPath}/__data.json`);
      const readerDataText = await readerData.text();
      // El pasaje propio (y la frase detectada como substring) sí viajan en el
      // load del Reader; no así las claves `sentence`/`captures`/`selection`.
      expect(readerDataText, 'Reader propio con pasaje').toContain(`qah302p${stamp}`);
      expect(readerDataText, 'Reader data sin clave sentence').not.toContain('"sentence":');
      expect(readerDataText, 'Reader data sin capturas').not.toContain('"captures"');
      expect(readerDataText, 'Reader data sin selection').not.toContain('"selection":');
      const appDataA = await (await pageA.request.get('/app/read/__data.json')).text();
      expect(appDataA, '/app de A sin pasaje').not.toContain(`qah302p${stamp}`);
      expect(appDataA, '/app de A sin frase').not.toContain('qah302s');
      const appHtmlA = await (await pageA.request.get('/app/read')).text();
      expect(appHtmlA, '/app HTML de A sin pasaje').not.toContain(`qah302p${stamp}`);
      expect(appHtmlA, '/app HTML de A sin frase').not.toContain('qah302s');

      // Pull de A: su captura y su frase (solo del dueño); B no las ve.
      const pullA = await pageA.request.get('/api/v1/sync/pull?cursor=0');
      expect(pullA.status(), 'pull de A 200').toBe(200);
      const pullAText = await pullA.text();
      expect(pullAText, 'pull de A con su captura').toContain(markerWord);
      expect(pullAText, 'pull de A con su frase (dueño)').toContain('qah302s');
      expect(pullAText, 'pull de A con captures').toContain('"captures"');

      // B: su propio /app no ve el libro/pasaje/frase de A; Reader ajeno → 404.
      await completeBlock1ToToday(pageB, emailB);
      await pageB.goto('/app/read');
      await waitReadingList(pageB);
      await expect(pageB.locator('#reading-empty')).toBeVisible();
      await expect(pageB.locator('#reading-books')).toHaveCount(0);
      const appHtmlB = await (await pageB.request.get('/app/read')).text();
      expect(appHtmlB, '/app de B sin marcadores de A').not.toContain('qah302');
      const appDataB = await (await pageB.request.get('/app/read/__data.json')).text();
      expect(appDataB, '/app data de B sin marcadores de A').not.toContain('qah302');

      const foreignReader = await pageB.goto(seeded.readerPath);
      expect(foreignReader?.status(), 'Reader ajeno → 404').toBe(404);
      await expect(pageB.locator('#reader')).toHaveCount(0);
      const foreignBody = await pageB.locator('body').innerText();
      expect(foreignBody, 'Reader ajeno sin marcadores').not.toContain('qah302');
      expect(foreignBody, 'Reader ajeno sin pasaje de A').not.toContain(`qah302p${stamp}`);

      const pullB = await pageB.request.get('/api/v1/sync/pull?cursor=0');
      expect(pullB.status(), 'pull de B 200').toBe(200);
      const pullBText = await pullB.text();
      expect(pullBText, 'pull de B sin captura de A').not.toContain(markerWord);
      expect(pullBText, 'pull de B sin frase de A').not.toContain('qah302s');
      expect(pullBText, 'pull de B sin pasaje de A').not.toContain(`qah302p${stamp}`);

      // Admin y tutor: no ven marcadores de A en sus pantallas.
      const emailAdmin = await createInvitedAccount('admin', 'h302-reader-priv-admin');
      const emailTutor = await createInvitedAccount('tutor', 'h302-reader-priv-tutor');
      await signInWithMagicLink(pageAdmin, emailAdmin);
      await expect(pageAdmin).toHaveURL(/\/admin$/);
      for (const target of ['/admin', '/admin/__data.json', '/account']) {
        const response = await pageAdmin.request.get(target);
        const text = await response.text();
        expect(text, `admin ${target} sin marcadores de A`).not.toContain('qah302');
      }
      await signInWithMagicLink(pageTutor, emailTutor);
      await expect(pageTutor).toHaveURL(/\/account$/);
      for (const target of ['/account', '/account/__data.json']) {
        const response = await pageTutor.request.get(target);
        const text = await response.text();
        expect(text, `tutor ${target} sin marcadores de A`).not.toContain('qah302');
      }

      // Auditoría de A sin frase/selección/pasaje.
      const auditA = await fetchCaptureAuditForEmail(emailA);
      expect(JSON.stringify(auditA), 'auditoría sin frase privada').not.toContain('qah302s');
      expect(JSON.stringify(auditA), 'auditoría sin selección').not.toContain(markerWord);
      expect(JSON.stringify(auditA), 'auditoría sin pasaje').not.toContain(`qah302p${stamp}`);
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });
});

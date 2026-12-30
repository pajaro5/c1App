import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'yaml';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { fetchCaptureAuditForEmail, fetchCapturesForEmail } from './helpers/captures-db';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { fetchBooksDb, fetchChaptersDb } from './helpers/reading-db';
import { signInWithMagicLink } from './helpers/placement';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';
import {
  cleanupRuntimeLexical,
  countConfirmedHighValue,
  deleteAllEstimates,
  fetchCaptureItemsForEmail,
  fetchContextsForEmail,
  fetchLearnerItemsForEmail,
  fetchRuntimeLexical,
  seedConfirmedHighValueCaptures,
  setReadingEstimate,
} from './helpers/triage-db';

/**
 * H-303 · QA e2e de triage y propuesta de chunk (`primer-encuentro.md` §4,
 * docs-v0.8.47; Gherkin H-303; card #207; decisiones task-84 a–m).
 *
 * 1. **Reglas y flujo** (A): 5 palabras `reluctant`/`curious`/`hesitated`/
 *    `glanced` + un chunk PHaVE multi-acepción + un marco C-07 + un par de
 *    palabras frecuentes (`quiet practice`) en un pasaje sintético. Reglas
 *    1–6 con `triage_suggested`/`triage_reason`/`triage_rules_version`; C1+
 *    (Reading ≥180) vs no C1+ (fixture Reading 170 y sin estimaciones); fake
 *    ChunkProposer (`AI_MODE=fake`): multi-palabra → propone la selección;
 *    palabra suelta dentro de chunk PHaVE/C-07 de la frase → propone el chunk;
 *    aceptar/rechazar; `chunk_accepted`; PHaVE multi-acepción con selector sin
 *    marcar y `senseId`; ítem `captured` (nunca noticed) + contexto `book` al
 *    confirmar; reutilizar ítem/acepción PHaVE (contexto al existente, sin
 *    duplicar); no-PHaVE confirmada → `lexical_items`/`lexical_senses` runtime
 *    (`origin='capture'`, `pos`, sin frase) reutilizado si se repite;
 *    re-triage high→book prístino borra ítem/contexto y limpia ids (la
 *    acepción runtime se conserva); re-alta high recrea ítem/contexto;
 *    C-07 high confirmado queda `triaged` sin ítem/contexto (H-305) y cuenta
 *    RN-14; privacidad (`sentence`/contexto fuera de URL/`__data.json`/lista/
 *    audit), axe/scroll 320–1920.
 * 2. **RN-14 (B)**: 14 capturas confirmadas high sembradas + confirmar la 15.ª
 *    (sin aviso) + sugerir la 16.ª (sin aviso) + confirmar la 16.ª
 *    (`.reader-overload[role="status"]`, no bloqueante); bajar a Book-only
 *    descuenta (15, sin aviso) y borra ítem/contexto prístinos; re-alta high
 *    vuelve a 16 y muestra aviso; sugeridas no cuentan; `chapterHighValueCount`.
 * 3. **Offline→sync, pull.contexts, A/B/admin/tutor (C/D)**: captura offline
 *    → `pending` sin triage → sync: `triaged` + sugerencia, sin ítem/contexto;
 *    confirmar offline encola `capture.updated` y al volver online se aplica
 *    (ítem/contexto); segunda captura con frase larga (>400) → `contexts.text`
 *    truncado ≤400 en límite de palabra; `pull.contexts` del dueño con
 *    `{id,learnerItemId,kind,text,source,createdAt,serverSeq}`; B/admin/tutor
 *    sin `sentence`/contexto; B no ve el Reader de C (404); `audit_log` sin
 *    frase/contexto; `__data.json` sin claves `sentence`/`captures`/`contexts`;
 *    axe 390/1280/1920 y scroll 320–1920.
 *
 * Sin ítems/claves del banco: pasajes/frases sintéticos `qah303…`; las
 * palabras de reglas 4/6 se eligen en runtime de C-11 (`zipf-en.json`/
 * `glosses-en.json`) sin copiarlas al spec; los lemas runtime se limpian en
 * `afterAll` (contexts→learner_items→captures→senses→items). Los tests usan
 * palabras únicas para no depender de ejecuciones previas.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function zipfData(): { zipf: Record<string, number>; glosses: Record<string, unknown> } {
  const zipf = (
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'content/reference/zipf-en.json'), 'utf8')) as {
      zipf: Record<string, number>;
    }
  ).zipf;
  const glosses = (
    JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'content/reference/glosses-en.json'), 'utf8'),
    ) as { glosses: Record<string, unknown> }
  ).glosses;
  return { zipf, glosses };
}

interface PassageMaterial {
  phaveVerb: string;
  phaveFirstWord: string;
  phaveSentence: string;
  frameExample: string;
  usedWords: string[];
}

/** Lee en runtime un verbo PHaVE con ≥2 acepciones y un marco C-07 multi-palabra. */
function loadMaterial(): PassageMaterial {
  const phaveRaw = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'docs/referencias/phave/phave-list-2014.json'), 'utf8'),
  ) as { verbs?: Array<{ verb?: string; senses?: unknown[] }> };
  const verb = (phaveRaw.verbs ?? []).find(
    (entry) =>
      typeof entry.verb === 'string' &&
      entry.verb.trim().split(/\s+/).length >= 2 &&
      entry.verb.trim().split(/\s+/).length <= 4 &&
      Array.isArray(entry.senses) &&
      entry.senses.length >= 2,
  );
  if (!verb?.verb) throw new Error('No se encontró un verbo PHaVE con ≥2 acepciones');
  const phaveVerb = verb.verb.trim();
  const framesRaw = yaml.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'content/functions/frames.yaml'), 'utf8'),
  ) as { frames?: Array<{ detect?: string; example?: string; frame?: string }> };
  const frame = (framesRaw.frames ?? []).find(
    (entry) =>
      typeof entry.detect === 'string' &&
      entry.detect.trim().length > 0 &&
      typeof entry.example === 'string' &&
      entry.example.trim().split(/\s+/).length >= 4 &&
      typeof entry.frame === 'string' &&
      entry.frame.trim().split(/\s+/).length >= 2 &&
      entry.frame.trim().split(/\s+/).length <= 8,
  );
  if (!frame?.example) throw new Error('No se encontró un marco C-07 multi-palabra con detect+example');
  return {
    phaveVerb,
    phaveFirstWord: phaveVerb.split(/\s+/)[0]!,
    phaveSentence: `They tried to ${phaveVerb} qah303pPENDING after the meeting.`,
    frameExample: frame.example.trim(),
    usedWords: [],
  };
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Pasaje sintético ≥150 palabras con PHaVE, marco C-07 y las palabras de los tests. */
function buildPassage(material: PassageMaterial, stamp: string): string {
  const parts = [
    material.frameExample.replace(/qah303pPENDING/g, `qah303p${stamp}`),
    material.phaveSentence.replace(/qah303pPENDING/g, `qah303p${stamp}`),
    `She was reluctant qah303s1${stamp} to leave.`,
    `She was curious qah303s2${stamp} about the answer.`,
    `She hesitated qah303s3${stamp} before she answered.`,
    `He glanced at the qah303p${stamp} page and smiled.`,
    'The reader keeps plain words for quiet practice and calm study.',
  ];
  let passage = parts.join(' ');
  while (countWords(passage) < 170) {
    passage += ' The reader keeps plain words for quiet practice and calm study.';
  }
  if (countWords(passage) > 3000) throw new Error('Pasaje sintético demasiado largo');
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

async function ready(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(200);
}

async function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H303_SCREENSHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true });
}

/** Copia mínima de los helpers H-301/H-302 (libro/capítulo sintéticos). */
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

async function seedReader(
  page: Page,
  email: string,
  stamp: string,
  passage: string,
): Promise<SeededReader> {
  await completeBlock1ToToday(page, email);
  await page.goto('/app/read');
  await waitReadingList(page);
  const bookTitle = `QA H303 qah303t${stamp}`;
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
  await page.locator('#reading-chapter-title').fill(`QA H303 Chapter qah303t${stamp}`);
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
  await expect(page.locator('#reader-passage')).toBeVisible();
}

/**
 * Concede `llm_transfer` por el flujo real (`/consent/llm` → "I agree").
 * Hasta H-410 el `ChunkProposer` fake (AI_MODE=fake) solo propone con este
 * consentimiento activo; sin él no hay propuesta y la captura se triagea igual.
 */
async function grantLlmTransfer(page: Page): Promise<void> {
  await page.goto('/consent/llm');
  await ready(page);
  await expect(page.locator('#llm-consent')).toBeVisible();
  await expect(page.locator('#llm-consent-accept')).toHaveText('I agree');
  await page.locator('#llm-consent-accept').click();
  await expect(page).toHaveURL(/\/account$/);
  await ready(page);
}

function wordButton(page: Page, word: string) {
  return page
    .locator('#reader-passage .reader__word')
    .filter({ hasText: new RegExp(`^${word}$`) })
    .first();
}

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

async function captureIds(page: Page): Promise<string[]> {
  return page
    .locator('li.reader-capture[data-capture-id]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-capture-id') ?? '').filter(Boolean));
}

function cardById(page: Page, id: string) {
  return page.locator(`li.reader-capture[data-capture-id="${id}"]`);
}

async function waitNewCapture(page: Page, before: string[]): Promise<string> {
  let id = '';
  await expect
    .poll(
      async () => {
        const now = await captureIds(page);
        const fresh = now.filter((candidate) => !before.includes(candidate));
        if (fresh.length === 1) id = fresh[0]!;
        return fresh.length;
      },
      { timeout: 30_000 },
    )
    .toBe(1);
  expect(id, 'nueva captura en la lista').not.toBe('');
  return id;
}

async function waitSuggested(page: Page, id: string): Promise<void> {
  const card = cardById(page, id);
  await expect(card.locator('.reader-triage__status')).toBeVisible({ timeout: 30_000 });
  await expect(card).toHaveAttribute('data-status', 'synced', { timeout: 30_000 });
  await expect(card).toHaveAttribute(
    'data-triage-suggested',
    /^(high_value|low_frequency|book_only)$/,
    { timeout: 30_000 },
  );
  await expect(card).toHaveAttribute('data-rules-version', 'triage-v1');
  await expect(card).toHaveAttribute('data-reason', /^[a-z_]+$/);
}

async function submitManual(page: Page, word: string, sentence?: string): Promise<string> {
  const before = await captureIds(page);
  await openManual(page);
  await page.locator('#reader-manual-word').fill(word);
  if (sentence !== undefined) await page.locator('#reader-manual-sentence').fill(sentence);
  await page.locator('#reader-manual-submit').click();
  await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
  const id = await waitNewCapture(page, before);
  await waitSuggested(page, id);
  return id;
}

/**
 * Encargo tanda 2: con varios significados el Reader exige elegir uno antes de
 * guardar (Save deshabilitado hasta elegir). Los tests de H-303 no dependen del
 * significado concreto; si hay radios, se elige el primero.
 */
async function chooseMeaningIfNeeded(page: Page): Promise<void> {
  const radios = page.locator('[id^="reader-gloss-meaning-"]');
  if ((await radios.count()) === 0) return;
  if ((await page.locator('[id^="reader-gloss-meaning-"]:checked').count()) > 0) return;
  await radios.first().check();
  await expect(page.locator('#reader-save')).toBeEnabled();
}

async function captureWord(page: Page, word: string): Promise<string> {
  const before = await captureIds(page);
  await wordButton(page, word).click();
  const panel = page.locator('#reader-capture-panel');
  await expect(panel).toBeVisible();
  await expect(page.locator('#reader-selected-text')).toHaveText(word);
  await expect(page.locator('#reader-gloss')).toBeVisible({ timeout: 15_000 });
  await chooseMeaningIfNeeded(page);
  await page.locator('#reader-save').click();
  await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
  const id = await waitNewCapture(page, before);
  await waitSuggested(page, id);
  return id;
}

async function confirmHighNoCandidates(page: Page, id: string): Promise<void> {
  const card = cardById(page, id);
  await card.locator('.reader-triage-option[data-triage="high_value"]').click();
  await expect(card).toHaveAttribute('data-triage-final', 'high_value', { timeout: 30_000 });
  await expect(card).toHaveAttribute('data-capture-status', 'resolved', { timeout: 30_000 });
}

/** High de marco C-07 sin sentido: queda `triaged` (pendiente H-305), sin ítem. */
async function confirmHighPendingFramework(page: Page, id: string): Promise<void> {
  const card = cardById(page, id);
  await card.locator('.reader-triage-option[data-triage="high_value"]').click();
  await expect(card).toHaveAttribute('data-triage-final', 'high_value', { timeout: 30_000 });
  await expect(card).toHaveAttribute('data-capture-status', 'triaged', { timeout: 30_000 });
}

/**
 * High de una captura PHaVE con varias acepciones.
 *
 * Encargo tanda 2: el Reader ya exige elegir el significado antes de guardar
 * (y guarda su `senseId`), así que el triage no vuelve a preguntar. Si la
 * captura llegara sin `senseId` (flujo antiguo/sin elección), sigue apareciendo
 * el selector y se elige igual que antes.
 */
async function confirmHighWithSelector(
  page: Page,
  id: string,
  preferredSenseId?: string,
): Promise<string> {
  const card = cardById(page, id);
  await card.locator('.reader-triage-option[data-triage="high_value"]').click();
  const selector = card.locator('.reader-sense-selector');
  const selectorShown = await selector
    .waitFor({ state: 'visible', timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (!selectorShown) {
    await expect(card).toHaveAttribute('data-triage-final', 'high_value', { timeout: 30_000 });
    await expect(card).toHaveAttribute('data-capture-status', 'resolved', { timeout: 30_000 });
    const existing = (await card.getAttribute('data-sense-id')) ?? '';
    expect(existing, 'senseId elegido en el Reader y conservado al confirmar high').not.toBe('');
    if (preferredSenseId) {
      expect(existing, 'misma acepción que la captura anterior').toBe(preferredSenseId);
    }
    return existing;
  }
  await expect(selector).toHaveAttribute('role', 'group');
  const options = selector.locator('.reader-sense-option');
  expect(await options.count(), 'acepciones ofrecidas').toBeGreaterThanOrEqual(2);
  for (let index = 0; index < (await options.count()); index += 1) {
    await expect(options.nth(index)).not.toHaveAttribute('aria-pressed', 'true');
  }
  const target = preferredSenseId
    ? selector.locator(`.reader-sense-option[data-sense-id="${preferredSenseId}"]`)
    : options.first();
  await expect(target).toBeVisible();
  const senseId = (await target.getAttribute('data-sense-id')) ?? '';
  expect(senseId).not.toBe('');
  await target.click();
  await expect(card).toHaveAttribute('data-triage-final', 'high_value', { timeout: 30_000 });
  await expect(card).toHaveAttribute('data-capture-status', 'resolved', { timeout: 30_000 });
  return senseId;
}

async function confirmLowOrBook(page: Page, id: string, triage: 'book_only' | 'low_frequency'): Promise<void> {
  const card = cardById(page, id);
  await card.locator(`.reader-triage-option[data-triage="${triage}"]`).click();
  await expect(card).toHaveAttribute('data-triage-final', triage, { timeout: 30_000 });
  await expect(card).toHaveAttribute('data-capture-status', 'resolved', { timeout: 30_000 });
}

async function captureRow(page: Page, email: string, id: string) {
  await expect
    .poll(async () => (await fetchCapturesForEmail(email)).some((row) => row.id === id), {
      timeout: 20_000,
    })
    .toBe(true);
  return (await fetchCapturesForEmail(email)).find((row) => row.id === id)!;
}

test.describe('H-303 · triage, propuesta de chunk, acepción y contextos', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
    // Los lexical_items/senses runtime (origin='capture') no cuelgan del usuario.
    await cleanupRuntimeLexical(['reluctant', 'curious', 'hesitate', 'glance']);
  });

  test('A: reglas 1–6 con reason/copy (C1+ y no C1+), fake de propuesta (aceptar/rechazar), PHaVE multi-acepción, runtime no-PHaVE, C-07 pendiente y re-triage; axe/scroll', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const stamp = Date.now().toString(36);
    const material = loadMaterial();
    const passage = buildPassage(material, stamp);
    const phaveSentence = material.phaveSentence.replace(/qah303pPENDING/g, `qah303p${stamp}`);
    const { zipf, glosses } = zipfData();
    const used = new Set([
      'reluctant',
      'curious',
      'hesitated',
      'glance',
      'hesitate',
      'quiet',
      'practice',
      material.phaveFirstWord,
      'account',
    ]);
    const phaveWords = new Set(material.phaveVerb.split(/\s+/));
    const pick = (predicate: (z: number) => boolean, label: string): string => {
      for (const lemma of Object.keys(glosses)) {
        const z = zipf[lemma];
        if (
          /^[a-z]+$/.test(lemma) &&
          typeof z === 'number' &&
          predicate(z) &&
          !used.has(lemma) &&
          !phaveWords.has(lemma) &&
          lemma !== 'account'
        ) {
          used.add(lemma);
          return lemma;
        }
      }
      throw new Error(`No se encontró palabra C-11 para ${label}`);
    };
    const w4 = pick((z) => z >= 2.5 && z < 3.5, 'regla 4');
    const w6 = pick((z) => z < 2.5, 'regla 6');
    const pair = 'quiet practice';
    const syntheticBook = `qah303book${stamp}`;
    const syntheticSentence = `This qah303s0${stamp} sentence has no chunks.`;
    const pairSentence = `They chose ${pair} qah303s6${stamp} for the note.`;

    const contexts: BrowserContext[] = [];
    const { page } = await newPage(browser, contexts);
    const email = await createInvitedAccount('learner', 'h303-triage-a');
    try {
      const seeded = await seedReader(page, email, stamp, passage);
      await openReader(page, seeded.readerPath);

      // --- Sin consentimiento `llm_transfer`: el fake NO propone. Multi-palabra
      // sin propuesta se triagea por el Zipf mínimo de sus palabras de contenido
      // (reglas 3–4): `quiet practice` (4.65/5.06) → high_value/common_exam. ---
      {
        const controlId = await submitManual(page, pair, pairSentence);
        const controlCard = cardById(page, controlId);
        await expect(controlCard).toHaveAttribute('data-triage-suggested', 'high_value');
        await expect(controlCard).toHaveAttribute('data-reason', 'common_exam');
        await expect(controlCard.locator('.reader-chunk-proposal')).toHaveCount(0);
        expect((await controlCard.getAttribute('data-proposed-chunk')) ?? '').toBe('');
        expect((await controlCard.getAttribute('data-chunk-accepted')) ?? '').toBe('');
        const controlRow = await captureRow(page, email, controlId);
        expect(controlRow).toMatchObject({
          selection: pair,
          triageSuggested: 'high_value',
          triageReason: 'common_exam',
          triageFinal: null,
          proposedChunk: null,
          chunkAccepted: null,
        });
        await confirmLowOrBook(page, controlId, 'book_only');
      }

      // Conceder `llm_transfer` (flujo real) para que el fake pueda proponer.
      await grantLlmTransfer(page);
      await openReader(page, seeded.readerPath);

      // --- Regla 4 (C1+): W4 con Zipf 2.5–3.5 y Reading ≥180 → high/less_common ---
      let id = await submitManual(page, w4, syntheticSentence);
      let card = cardById(page, id);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'less_common');
      await expect(card.locator('.reader-capture__triage-reason')).toHaveText(
        'Less common. Worth it at C1.',
      );
      await expect(card.locator('.reader-triage__status')).toContainText('Suggested: High value');
      // Sugerida sin confirmar: sin ítem/contexto y sin opción marcada.
      for (const option of ['high_value', 'low_frequency', 'book_only']) {
        await expect(card.locator(`.reader-triage-option[data-triage="${option}"]`)).not.toHaveAttribute(
          'aria-pressed',
          'true',
        );
      }
      await expect(card).not.toHaveAttribute('data-triage-final', 'high_value');
      const rows = await fetchCapturesForEmail(email);
      let row = rows.find((entry) => entry.id === id)!;
      expect(row, 'fila regla 4').toBeTruthy();
      expect(row).toMatchObject({
        selection: w4,
        triageSuggested: 'high_value',
        triageFinal: null,
        triageRulesVersion: 'triage-v1',
      });
      expect(await fetchCaptureItemsForEmail(email), 'sin ítem al sugerir').toHaveLength(0);
      expect(await fetchContextsForEmail(email), 'sin contexto al sugerir').toHaveLength(0);

      // --- Regla 4 sin C1+: Reading 170 → low/less_common; sin estimaciones → no C1+ ---
      await setReadingEstimate(email, 170);
      id = await submitManual(page, w4, `Another qah303s4${stamp} sentence has no chunks.`);
      card = cardById(page, id);
      await expect(card).toHaveAttribute('data-triage-suggested', 'low_frequency');
      await expect(card).toHaveAttribute('data-reason', 'less_common');
      await confirmLowOrBook(page, id, 'low_frequency');
      row = await captureRow(page, email, id);
      expect(row).toMatchObject({ triageFinal: 'low_frequency', triageSuggested: 'low_frequency', triageReason: 'less_common' });

      await deleteAllEstimates(email);
      id = await submitManual(page, w4, `Third qah303s5${stamp} sentence has no chunks.`);
      card = cardById(page, id);
      await expect(card).toHaveAttribute('data-triage-suggested', 'low_frequency');
      await expect(card).toHaveAttribute('data-reason', 'less_common');
      expect(await fetchCaptureItemsForEmail(email), 'low no crea ítem').toHaveLength(0);

      // --- Regla 6: palabra real con glosa y Zipf < 2.5 → low/rare_word ---
      id = await submitManual(page, w6, syntheticSentence);
      card = cardById(page, id);
      await expect(card).toHaveAttribute('data-triage-suggested', 'low_frequency');
      await expect(card).toHaveAttribute('data-reason', 'rare_word');
      await expect(card.locator('.reader-capture__triage-reason')).toHaveText(
        'Rare word. Keep it as a gloss?',
      );
      await confirmLowOrBook(page, id, 'low_frequency');
      row = await captureRow(page, email, id);
      expect(row).toMatchObject({ triageFinal: 'low_frequency', triageReason: 'rare_word' });
      expect(await fetchCaptureItemsForEmail(email), 'low no crea ítem').toHaveLength(0);

      // --- Regla 5: desconocida (sin Zipf/glosa) → book_only/book_specific ---
      id = await submitManual(page, syntheticBook, syntheticSentence);
      card = cardById(page, id);
      await expect(card).toHaveAttribute('data-triage-suggested', 'book_only');
      await expect(card).toHaveAttribute('data-reason', 'book_specific');
      await expect(card.locator('.reader-capture__triage-reason')).toHaveText(
        'Looks specific to this book.',
      );
      await confirmLowOrBook(page, id, 'book_only');
      row = await captureRow(page, email, id);
      expect(row).toMatchObject({
        selection: syntheticBook,
        triageFinal: 'book_only',
        triageReason: 'book_specific',
        learnerItemId: null,
        senseId: null,
      });
      expect(await fetchCaptureItemsForEmail(email), 'book no crea ítem').toHaveLength(0);

      // --- Regla 2: multi-palabra frecuente 'quiet practice' → useful_chunk high ---
      // Con `llm_transfer` activo, el fake (AI_MODE=fake) propone la selección
      // normalizada (2–8 palabras).
      id = await submitManual(page, pair, pairSentence);
      card = cardById(page, id);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'useful_chunk');
      await expect(card.locator('.reader-capture__triage-reason')).toHaveText('Useful chunk.');
      await expect(card.locator('.reader-chunk-proposal')).toContainText(pair);
      await expect(card.locator('.reader-chunk-proposal')).toBeVisible();
      // Rechazar: selection no cambia; proposed se conserva; la propuesta válida
      // sigue haciendo aplicable la regla 2; triage_final sigue null.
      await card.locator('.reader-chunk-reject').click();
      await expect(card).toHaveAttribute('data-chunk-accepted', 'false', { timeout: 20_000 });
      await expect(card).toHaveAttribute('data-proposed-chunk', pair);
      await expect(card.locator('.reader-capture__word')).toHaveText(pair);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'useful_chunk');
      await expect(card).not.toHaveAttribute('data-triage-final', 'high_value');
      row = await captureRow(page, email, id);
      expect(row).toMatchObject({
        selection: pair,
        triageSuggested: 'high_value',
        triageReason: 'useful_chunk',
        proposedChunk: pair,
        chunkAccepted: false,
        triageFinal: null,
      });

      // Aceptar: selection = chunk normalizado; sigue suggested hasta confirmar.
      id = await submitManual(page, pair, pairSentence);
      card = cardById(page, id);
      await expect(card.locator('.reader-chunk-proposal')).toBeVisible();
      await card.locator('.reader-chunk-accept').click();
      await expect(card).toHaveAttribute('data-chunk-accepted', 'true', { timeout: 20_000 });
      await expect(card).toHaveAttribute('data-proposed-chunk', pair);
      await expect(card.locator('.reader-capture__word')).toHaveText(pair);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'useful_chunk');
      await expect(card).not.toHaveAttribute('data-triage-final', 'high_value');
      row = await captureRow(page, email, id);
      expect(row).toMatchObject({
        selection: pair,
        triageSuggested: 'high_value',
        triageReason: 'useful_chunk',
        proposedChunk: pair,
        chunkAccepted: true,
        triageFinal: null,
      });

      // --- C-07: tap del chunk del marco (multi-palabra) → regla 2 useful_chunk;
      // confirmar high queda triaged sin ítem/contexto (pendiente H-305) y cuenta RN-14 ---
      const frameChunks = page.locator('#reader-passage .reader__chunk[data-kind="frame"]');
      let frameChunkText = '';
      for (let index = 0; index < (await frameChunks.count()); index += 1) {
        const text = ((await frameChunks.nth(index).innerText()) ?? '').replace(/\s+/g, ' ').trim();
        if (countWords(text) >= 2 && countWords(text) <= 8) {
          frameChunkText = text;
          await frameChunks.nth(index).click();
          break;
        }
      }
      expect(frameChunkText, 'chunk de marco C-07 multi-palabra en el pasaje').not.toBe('');
      const frameBefore = await captureIds(page);
      await expect(page.locator('#reader-capture-panel')).toBeVisible();
      await expect(page.locator('#reader-selected-kind')).toHaveText('chunk');
      await chooseMeaningIfNeeded(page);
      await page.locator('#reader-save').click();
      await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
      id = await waitNewCapture(page, frameBefore);
      await waitSuggested(page, id);
      card = cardById(page, id);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'useful_chunk');
      // El fake normaliza la propuesta (minúsculas); la selección del chunk
      // conserva el texto del pasaje ("While it is true that").
      await expect(card.locator('.reader-chunk-proposal')).toContainText(frameChunkText, {
        ignoreCase: true,
      });
      await confirmHighPendingFramework(page, id);
      // C-07 high confirmado: triaged (no resolved), sin ítem/contexto/sense.
      await expect(card).not.toHaveAttribute('data-learner-item', /.+/);
      await expect(card).not.toHaveAttribute('data-sense-id', /.+/);
      row = await captureRow(page, email, id);
      expect(row).toMatchObject({
        selection: frameChunkText,
        triageSuggested: 'high_value',
        triageFinal: 'high_value',
        triageReason: 'useful_chunk',
        learnerItemId: null,
        senseId: null,
      });
      expect(await fetchCaptureItemsForEmail(email), 'C-07 no crea ítem').toHaveLength(0);
      expect(await fetchContextsForEmail(email), 'C-07 no crea contexto').toHaveLength(0);
      expect(await countConfirmedHighValue(email, seeded.chapterId), 'C-07 cuenta RN-14').toBe(1);
      await expect(page.locator('.reader-overload')).toHaveCount(0);

      // --- Palabra suelta dentro de un chunk PHaVE: fake propone el chunk ---
      // Captura 1: rechazar → selection sigue siendo la palabra; reglas 3–6.
      id = await submitManual(page, material.phaveFirstWord, phaveSentence);
      card = cardById(page, id);
      await expect(card.locator('.reader-chunk-proposal')).toContainText(material.phaveVerb);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'common_exam');
      await card.locator('.reader-chunk-reject').click();
      await expect(card).toHaveAttribute('data-chunk-accepted', 'false', { timeout: 20_000 });
      await expect(card.locator('.reader-capture__word')).toHaveText(material.phaveFirstWord);
      await expect(card).toHaveAttribute('data-reason', 'common_exam');
      row = await captureRow(page, email, id);
      expect(row).toMatchObject({
        selection: material.phaveFirstWord,
        triageSuggested: 'high_value',
        triageReason: 'common_exam',
        proposedChunk: material.phaveVerb,
        chunkAccepted: false,
        triageFinal: null,
      });
      // Book-only: resuelve sin ítem.
      await confirmLowOrBook(page, id, 'book_only');
      row = await captureRow(page, email, id);
      expect(row).toMatchObject({ triageFinal: 'book_only', learnerItemId: null, senseId: null });
      expect(await fetchCaptureItemsForEmail(email), 'sin ítems aún').toHaveLength(0);

      // Captura 2: aceptar → selection = chunk; re-triage regla 1 core_list.
      id = await submitManual(page, material.phaveFirstWord, phaveSentence);
      card = cardById(page, id);
      await card.locator('.reader-chunk-accept').click();
      await expect(card).toHaveAttribute('data-chunk-accepted', 'true', { timeout: 20_000 });
      await expect(card.locator('.reader-capture__word')).toHaveText(material.phaveVerb);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'core_list');
      await expect(card).not.toHaveAttribute('data-triage-final', 'high_value');
      const phaveCaptureB = id;
      row = await captureRow(page, email, id);
      expect(row).toMatchObject({
        selection: material.phaveVerb,
        triageSuggested: 'high_value',
        triageReason: 'core_list',
        proposedChunk: material.phaveVerb,
        chunkAccepted: true,
        triageFinal: null,
      });

      // Confirmar high: selector de acepción PHaVE (≥2), ninguna marcada; elegir.
      // La evaluación inicial (bloque 1) puede haber sembrado ya esa acepción
      // PHaVE (origin='placement'): entonces el contexto va al ítem existente y
      // no se crea otro; si no existía, se crea `captured`/`origin='capture'`.
      const itemsBeforePhave = await fetchLearnerItemsForEmail(email);
      const senseB = await confirmHighWithSelector(page, phaveCaptureB);
      card = cardById(page, phaveCaptureB);
      await expect(card).toHaveAttribute('data-sense-id', senseB);
      await expect(card.locator('.reader-triage-option[data-triage="high_value"]')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      row = await captureRow(page, email, phaveCaptureB);
      expect(row).toMatchObject({
        selection: material.phaveVerb,
        triageSuggested: 'high_value',
        triageFinal: 'high_value',
        triageReason: 'core_list',
        senseId: senseB,
        status: 'resolved',
      });
      expect(row.learnerItemId, 'ítem PHaVE (nuevo o del repertorio)').toBeTruthy();
      const phaveItemId = row.learnerItemId!;
      const allAfterB = await fetchLearnerItemsForEmail(email);
      const phaveItem = allAfterB.find((item) => item.id === phaveItemId)!;
      expect(phaveItem, 'ítem de la acepción elegida').toMatchObject({
        id: phaveItemId,
        senseId: senseB,
      });
      const phaveCreated = !itemsBeforePhave.some((item) => item.id === phaveItemId);
      if (phaveCreated) {
        expect(phaveItem, 'ítem PHaVE nuevo').toMatchObject({
          masteryState: 'captured',
          origin: 'capture',
          captureId: phaveCaptureB,
        });
      } else {
        expect(phaveItem.captureId, 'ítem preexistente: capture_id null').toBeNull();
        expect(phaveItem.origin, 'ítem preexistente no es de captura').not.toBe('capture');
      }
      expect(
        allAfterB.filter((item) => item.senseId === senseB),
        'una sola ficha por acepción',
      ).toHaveLength(1);
      let items = await fetchCaptureItemsForEmail(email);
      expect(
        items,
        phaveCreated ? 'ítem PHaVE capturado' : 'PHaVE ya en repertorio (sin ítem captured)',
      ).toHaveLength(phaveCreated ? 1 : 0);
      let contextsRows = await fetchContextsForEmail(email);
      expect(contextsRows, '1 contexto book').toHaveLength(1);
      expect(contextsRows[0]).toMatchObject({
        learnerItemId: row.learnerItemId,
        kind: 'book',
        source: phaveCaptureB,
      });
      expect(contextsRows[0]!.text, 'texto = frase del libro').toBe(phaveSentence);
      expect(contextsRows[0]!.text.length).toBeLessThanOrEqual(400);

      // Captura 3: tap directo del chunk PHaVE → regla 1; confirmar high y elegir
      // la MISMA acepción → contexto al ítem existente, sin duplicar.
      const phaveChunks = page.locator('#reader-passage .reader__chunk[data-kind="phave"]');
      await expect(phaveChunks.first()).toContainText(material.phaveVerb);
      await phaveChunks.first().click();
      const phaveBefore = await captureIds(page);
      await expect(page.locator('#reader-capture-panel')).toBeVisible();
      await chooseMeaningIfNeeded(page);
      await page.locator('#reader-save').click();
      await expect(page.locator('#reader-capture-status')).toHaveText('Saved.');
      const phaveCaptureC = await waitNewCapture(page, phaveBefore);
      await waitSuggested(page, phaveCaptureC);
      card = cardById(page, phaveCaptureC);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'core_list');
      const senseC = await confirmHighWithSelector(page, phaveCaptureC, senseB);
      expect(senseC, 'misma acepción elegida').toBe(senseB);
      row = await captureRow(page, email, phaveCaptureC);
      expect(row).toMatchObject({
        selection: material.phaveVerb,
        triageFinal: 'high_value',
        senseId: senseB,
        status: 'resolved',
      });
      expect(row.learnerItemId, 'mismo ítem reutilizado').toBe(phaveItemId);
      items = await fetchCaptureItemsForEmail(email);
      expect(items, 'no duplica ítem').toHaveLength(phaveCreated ? 1 : 0);
      const itemAfterC = (await fetchLearnerItemsForEmail(email)).find(
        (item) => item.id === phaveItemId,
      )!;
      expect(
        (await fetchLearnerItemsForEmail(email)).filter((item) => item.senseId === senseB),
        'sigue habiendo una sola ficha de la acepción',
      ).toHaveLength(1);
      expect(
        itemAfterC.captureId,
        phaveCreated ? 'capture_id sigue siendo la captura que creó el ítem' : 'preexistente: null',
      ).toBe(phaveCreated ? phaveCaptureB : null);
      contextsRows = await fetchContextsForEmail(email);
      expect(contextsRows, 'contexto añadido al ítem existente').toHaveLength(2);
      expect(contextsRows.map((context) => context.source).sort()).toEqual(
        [phaveCaptureB, phaveCaptureC].sort(),
      );
      expect(await countConfirmedHighValue(email, seeded.chapterId), 'RN-14: C-07 + PHaVE B + C').toBe(3);

      // --- No-PHaVE high confirmada: runtime word + ítem/contexto; re-triage book
      // prístino borra ítem/contexto y limpia ids (la acepción runtime se conserva);
      // re-alta high recrea ítem/contexto y reutiliza la acepción (sin duplicar). ---
      const reluctantId = await captureWord(page, 'reluctant');
      card = cardById(page, reluctantId);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'common_exam');
      await expect(card.locator('.reader-capture__triage-reason')).toHaveText('Common in exam texts.');
      await expect(card).not.toHaveAttribute('data-triage-final', 'high_value');
      expect(await fetchRuntimeLexical('reluctant'), 'sin lexical runtime antes de confirmar').toHaveLength(0);
      await confirmHighNoCandidates(page, reluctantId);
      row = await captureRow(page, email, reluctantId);
      expect(row).toMatchObject({
        selection: 'reluctant',
        triageFinal: 'high_value',
        triageSuggested: 'high_value',
        triageReason: 'common_exam',
        status: 'resolved',
      });
      expect(row.learnerItemId).toBeTruthy();
      expect(row.senseId).toBeTruthy();
      let runtime = await fetchRuntimeLexical('reluctant');
      expect(runtime, '1 lexical_item runtime + 1 sense').toHaveLength(1);
      expect(runtime[0]).toMatchObject({
        lemma: 'reluctant',
        kind: 'word',
        origin: 'capture',
        pos: 'a',
      });
      expect(runtime[0]!.senseId, 'sense runtime').toBe(row.senseId);
      expect(runtime[0]!.definition, 'definición = glosa C-11').toBeTruthy();
      const reluctantSense = row.senseId;
      const captureBase = phaveCreated ? 1 : 0;
      items = await fetchCaptureItemsForEmail(email);
      expect(items, 'ítems capture (PHaVE si es nuevo + runtime)').toHaveLength(captureBase + 1);
      const reluctantItem = items.find((item) => item.id === row.learnerItemId)!;
      expect(reluctantItem).toMatchObject({
        senseId: reluctantSense,
        masteryState: 'captured',
        origin: 'capture',
        captureId: reluctantId,
      });
      contextsRows = await fetchContextsForEmail(email);
      expect(contextsRows, '3 contextos').toHaveLength(3);
      expect(contextsRows.find((context) => context.source === reluctantId)).toMatchObject({
        learnerItemId: reluctantItem.id,
        kind: 'book',
        source: reluctantId,
      });
      expect(await countConfirmedHighValue(email, seeded.chapterId), 'RN-14: 4').toBe(4);
      await expect(page.locator('.reader-overload')).toHaveCount(0);

      // Re-triage a Book-only: prístino → borra ítem/contexto, limpia ids.
      await confirmLowOrBook(page, reluctantId, 'book_only');
      card = cardById(page, reluctantId);
      expect((await card.getAttribute('data-learner-item')) ?? '', 'sin ítem tras borrar').toBe('');
      await expect(card.locator('.reader-retriage-note')).toHaveCount(0);
      row = await captureRow(page, email, reluctantId);
      expect(row).toMatchObject({
        triageFinal: 'book_only',
        triageSuggested: 'high_value',
        learnerItemId: null,
        senseId: null,
        status: 'resolved',
      });
      items = await fetchCaptureItemsForEmail(email);
      expect(items, 'ítem prístino borrado').toHaveLength(captureBase);
      contextsRows = await fetchContextsForEmail(email);
      expect(contextsRows, 'contexto retirado').toHaveLength(2);
      runtime = await fetchRuntimeLexical('reluctant');
      expect(runtime, 'la acepción runtime se conserva').toHaveLength(1);
      expect(await countConfirmedHighValue(email, seeded.chapterId), 'book descuenta RN-14').toBe(3);

      // Re-alta high: recrea ítem/contexto y reutiliza la acepción runtime.
      await confirmHighNoCandidates(page, reluctantId);
      row = await captureRow(page, email, reluctantId);
      expect(row).toMatchObject({
        triageFinal: 'high_value',
        senseId: reluctantSense,
        status: 'resolved',
      });
      expect(row.learnerItemId).toBeTruthy();
      items = await fetchCaptureItemsForEmail(email);
      expect(items, 'ítem recreado; sin duplicar').toHaveLength(captureBase + 1);
      const recreated = items.find((item) => item.id === row.learnerItemId)!;
      expect(recreated).toMatchObject({
        senseId: reluctantSense,
        masteryState: 'captured',
        origin: 'capture',
        captureId: reluctantId,
      });
      contextsRows = await fetchContextsForEmail(email);
      expect(contextsRows, 'contexto recreado').toHaveLength(3);
      runtime = await fetchRuntimeLexical('reluctant');
      expect(runtime, 'un solo lexical runtime/sense').toHaveLength(1);
      expect(runtime[0]!.senseId).toBe(reluctantSense);
      expect(await countConfirmedHighValue(email, seeded.chapterId), 'RN-14: 4').toBe(4);

      // --- Privacidad (parcial; el A/B completo va en el test C) + axe/scroll ---
      expect(page.url()).not.toContain('qah303s');
      const readerData = await (await page.request.get(`${seeded.readerPath}/__data.json`)).text();
      expect(readerData, 'Reader con pasaje propio').toContain(`qah303p${stamp}`);
      expect(readerData, 'Reader sin sentence').not.toContain('"sentence":');
      expect(readerData, 'Reader sin captures').not.toContain('"captures"');
      expect(readerData, 'Reader sin contexts').not.toContain('"contexts":');
      const listText = await page.locator('#reader-captures').innerText();
      expect(listText, 'la lista no muestra frases/contextos').not.toContain('qah303s');
      const audit = await fetchCaptureAuditForEmail(email);
      expect(JSON.stringify(audit), 'auditoría sin frase/contexto').not.toContain('qah303s');
      expect(JSON.stringify(audit)).not.toContain('qah303p');

      await setViewport(page, 1280);
      await expectNoAxeViolations(page, 'H-303 Reader/triage @1280');
      await maybeShot(page, 'h303-triage-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-303 Reader @${width}`);
      }
      await setViewport(page, 390);
      await maybeShot(page, 'h303-triage-390');
      await expectNoAxeViolations(page, 'H-303 Reader/triage @390');
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });

  test('B: RN-14 15→16 (sugerida no cuenta; aviso solo al confirmar la 16.ª), bajar a Book-only descuenta y re-alta high vuelve a avisar; ítem prístino se borra y recrea', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const stamp = Date.now().toString(36);
    const material = loadMaterial();
    const passage = buildPassage(material, stamp);
    const contexts: BrowserContext[] = [];
    const { page } = await newPage(browser, contexts);
    const email = await createInvitedAccount('learner', 'h303-rn14');
    try {
      const seeded = await seedReader(page, email, stamp, passage);
      const seededIds = await seedConfirmedHighValueCaptures(email, seeded.chapterId, 14);
      expect(seededIds, '14 capturas high confirmadas').toHaveLength(14);
      expect(await countConfirmedHighValue(email, seeded.chapterId)).toBe(14);
      await openReader(page, seeded.readerPath);
      await expect(page.locator('.reader-overload')).toHaveCount(0);

      // 15.ª: captura `hesitated` → sugerida high (no confirmada): no avisa ni cuenta.
      const hesitantId = await captureWord(page, 'hesitated');
      let card = cardById(page, hesitantId);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'common_exam');
      expect(await countConfirmedHighValue(email, seeded.chapterId), 'sugerida no cuenta').toBe(14);
      await expect(page.locator('.reader-overload')).toHaveCount(0);
      await confirmHighNoCandidates(page, hesitantId);
      await expect(card).toHaveAttribute('data-capture-status', 'resolved');
      expect(await countConfirmedHighValue(email, seeded.chapterId), '15 confirmadas').toBe(15);
      await expect(page.locator('.reader-overload')).toHaveCount(0);

      // 16.ª: captura `glanced` → sugerida high: aún sin aviso; confirmar → aviso.
      const glancedId = await captureWord(page, 'glanced');
      card = cardById(page, glancedId);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'common_exam');
      expect(await countConfirmedHighValue(email, seeded.chapterId), 'sugerida 16 no cuenta').toBe(15);
      await expect(page.locator('.reader-overload')).toHaveCount(0);
      await confirmHighNoCandidates(page, glancedId);
      await expect(card).toHaveAttribute('data-triage-final', 'high_value');
      await expect(card).toHaveAttribute('data-capture-status', 'resolved');
      const overload = card.locator('.reader-overload');
      await expect(overload).toBeVisible({ timeout: 20_000 });
      await expect(overload).toHaveAttribute('role', 'status');
      await expect(overload).toContainText('more than 15 high-value captures');
      expect(await countConfirmedHighValue(email, seeded.chapterId), '16 confirmadas').toBe(16);
      await expect(card).toBeVisible();

      // Bajar a Book-only: 15, aviso desaparece; ítem/contexto prístinos se borran.
      let row = await captureRow(page, email, glancedId);
      const glanceItem = row.learnerItemId;
      expect(glanceItem).toBeTruthy();
      expect((await fetchContextsForEmail(email)).filter((context) => context.source === glancedId)).toHaveLength(1);
      await confirmLowOrBook(page, glancedId, 'book_only');
      await expect(page.locator('.reader-overload')).toHaveCount(0, { timeout: 20_000 });
      await expect(card.locator('.reader-retriage-note')).toHaveCount(0);
      expect(await countConfirmedHighValue(email, seeded.chapterId), 'book descuenta').toBe(15);
      row = await captureRow(page, email, glancedId);
      expect(row).toMatchObject({
        triageFinal: 'book_only',
        triageSuggested: 'high_value',
        learnerItemId: null,
        senseId: null,
        status: 'resolved',
      });
      expect((await fetchCaptureItemsForEmail(email)).some((item) => item.id === glanceItem), 'ítem prístino borrado').toBe(false);
      expect((await fetchContextsForEmail(email)).filter((context) => context.source === glancedId), 'contexto retirado').toHaveLength(0);
      expect(await fetchRuntimeLexical('glance'), 'acepción runtime se conserva').toHaveLength(1);

      // Re-alta high (misma captura): reutiliza la acepción runtime y vuelve a 16.
      await confirmHighNoCandidates(page, glancedId);
      await expect(card).toHaveAttribute('data-triage-final', 'high_value');
      await expect(card).toHaveAttribute('data-capture-status', 'resolved');
      await expect(card.locator('.reader-overload')).toBeVisible({ timeout: 20_000 });
      expect(await countConfirmedHighValue(email, seeded.chapterId), 're-alta 16').toBe(16);
      row = await captureRow(page, email, glancedId);
      expect(row.triageFinal).toBe('high_value');
      expect(row.learnerItemId).toBeTruthy();
      const regeneratedItems = await fetchCaptureItemsForEmail(email);
      expect(regeneratedItems.filter((item) => item.senseId === row.senseId), 'ítem recreado').toHaveLength(1);
      expect((await fetchContextsForEmail(email)).filter((context) => context.source === glancedId), 'contexto recreado').toHaveLength(1);
      expect(await fetchRuntimeLexical('glance'), 'sin duplicar lexical runtime').toHaveLength(1);

      await setViewport(page, 1280);
      await maybeShot(page, 'h303-rn14-1280');
      await expectNoAxeViolations(page, 'H-303 RN-14 @1280');
      await expectNoHorizontalOverflow(page, 390, 'H-303 RN-14 @390');
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });

  test('C: offline→sync (sugerida, sin ítem), confirmar offline y aplicar al volver; contextos truncados ≤400; pull.contexts del dueño, A/B/admin/tutor y auditoría; axe/scroll', async ({
    browser,
  }) => {
    test.setTimeout(480_000);
    const stamp = Date.now().toString(36);
    const material = loadMaterial();
    const passage = buildPassage(material, stamp);
    const contexts: BrowserContext[] = [];
    const { context: contextC, page: pageC } = await newPage(browser, contexts);
    const { page: pageB } = await newPage(browser, contexts);
    const { page: pageAdmin } = await newPage(browser, contexts);
    const { page: pageTutor } = await newPage(browser, contexts);
    const emailC = await createInvitedAccount('learner', 'h303-offline-c');
    const emailB = await createInvitedAccount('learner', 'h303-offline-b');
    const emailAdmin = await createInvitedAccount('admin', 'h303-offline-admin');
    const emailTutor = await createInvitedAccount('tutor', 'h303-offline-tutor');
    try {
      const seeded = await seedReader(pageC, emailC, stamp, passage);
      await openReader(pageC, seeded.readerPath);

      // --- Offline: captura `curious` (palabra) → pending, sin triage/glosa ---
      await contextC.setOffline(true);
      await pageC.waitForTimeout(250);
      const beforeIds = await captureIds(pageC);
      await wordButton(pageC, 'curious').click();
      await expect(pageC.locator('#reader-capture-panel')).toBeVisible();
      await expect(pageC.locator('#reader-gloss-offline')).toBeVisible();
      await pageC.locator('#reader-save').click();
      await expect(pageC.locator('#reader-capture-status')).toHaveText(
        'Saved on this device. The gloss will appear when you sync.',
      );
      const offlineId = await waitNewCapture(pageC, beforeIds);
      const offlineCard = cardById(pageC, offlineId);
      await expect(offlineCard).toHaveAttribute('data-status', 'pending');
      await expect(offlineCard.locator('.reader-capture__pending')).toBeVisible();
      expect(await fetchCapturesForEmail(emailC), 'sin fila en servidor aún').toHaveLength(0);
      await expect(offlineCard).not.toHaveAttribute('data-triage-suggested', 'high_value');

      // Volver online: sync automático → triaged + sugerencia, SIN ítem/contexto
      // (offline solo sugiere; no fija triage_final ni crea nada).
      await contextC.setOffline(false);
      await waitSuggested(pageC, offlineId);
      let card = cardById(pageC, offlineId);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'common_exam');
      await expect(card).not.toHaveAttribute('data-triage-final', 'high_value');
      await expect(card).toHaveAttribute('data-capture-status', 'triaged');
      let row = await captureRow(pageC, emailC, offlineId);
      expect(row).toMatchObject({
        selection: 'curious',
        triageSuggested: 'high_value',
        triageFinal: null,
        triageRulesVersion: 'triage-v1',
        learnerItemId: null,
        senseId: null,
        status: 'triaged',
      });
      expect(await fetchCaptureItemsForEmail(emailC), 'offline no crea ítem').toHaveLength(0);
      expect(await fetchContextsForEmail(emailC), 'offline no crea contexto').toHaveLength(0);

      // Confirmar offline: encola capture.updated; en BD no se aplica hasta online.
      await contextC.setOffline(true);
      await pageC.waitForTimeout(250);
      await card.locator('.reader-triage-option[data-triage="high_value"]').click();
      await pageC.waitForTimeout(800);
      expect((await fetchCapturesForEmail(emailC)).find((entry) => entry.id === offlineId)?.triageFinal, 'sin aplicar offline').toBeNull();
      expect(await fetchCaptureItemsForEmail(emailC), 'sin ítem offline').toHaveLength(0);
      await contextC.setOffline(false);
      await expect(card).toHaveAttribute('data-triage-final', 'high_value', { timeout: 30_000 });
      await expect(card).toHaveAttribute('data-capture-status', 'resolved', { timeout: 30_000 });
      row = await captureRow(pageC, emailC, offlineId);
      expect(row).toMatchObject({
        selection: 'curious',
        triageFinal: 'high_value',
        triageSuggested: 'high_value',
        triageReason: 'common_exam',
        status: 'resolved',
      });
      expect(row.learnerItemId).toBeTruthy();
      expect(row.senseId).toBeTruthy();
      const curiousItem = row.learnerItemId!;
      const curiousSense = row.senseId!;
      let items = await fetchCaptureItemsForEmail(emailC);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        id: curiousItem,
        senseId: curiousSense,
        masteryState: 'captured',
        origin: 'capture',
        captureId: offlineId,
      });
      let ctxRows = await fetchContextsForEmail(emailC);
      expect(ctxRows).toHaveLength(1);
      const shortSentence = `She was curious qah303s2${stamp} about the answer.`;
      expect(ctxRows[0]).toMatchObject({
        learnerItemId: curiousItem,
        kind: 'book',
        source: offlineId,
        text: shortSentence,
      });
      expect(ctxRows[0]!.text.length).toBeLessThanOrEqual(400);
      const runtimeCurious = await fetchRuntimeLexical('curious');
      expect(runtimeCurious).toHaveLength(1);
      expect(runtimeCurious[0]!.senseId).toBe(curiousSense);

      // Segunda captura `curious` con frase larga (40 palabras, 439 chars):
      // reutiliza ítem/acepción; el contexto se trunca ≤400 en límite de palabra.
      const longSentence = Array.from({ length: 40 }, () => 'plainwords').join(' ');
      expect(longSentence.length).toBeGreaterThan(400);
      expect(longSentence.length).toBeLessThanOrEqual(500);
      const longCapture = await submitManual(pageC, 'curious', longSentence);
      card = cardById(pageC, longCapture);
      await expect(card).toHaveAttribute('data-triage-suggested', 'high_value');
      await expect(card).toHaveAttribute('data-reason', 'common_exam');
      await confirmHighNoCandidates(pageC, longCapture);
      row = await captureRow(pageC, emailC, longCapture);
      expect(row).toMatchObject({
        selection: 'curious',
        sentence: longSentence,
        triageFinal: 'high_value',
        status: 'resolved',
      });
      expect(row.learnerItemId, 'mismo ítem reutilizado').toBe(curiousItem);
      expect(row.senseId).toBe(curiousSense);
      items = await fetchCaptureItemsForEmail(emailC);
      expect(items, 'sin duplicar ítem').toHaveLength(1);
      expect(items[0]!.captureId, 'capture_id sigue siendo la primera captura').toBe(offlineId);
      ctxRows = await fetchContextsForEmail(emailC);
      expect(ctxRows, '2 contextos').toHaveLength(2);
      const longContext = ctxRows.find((context) => context.source === longCapture)!;
      expect(longContext, 'contexto de la frase larga').toBeTruthy();
      expect(longContext.learnerItemId).toBe(curiousItem);
      expect(longContext.kind).toBe('book');
      expect(longContext.text.length, 'texto ≤400').toBeLessThanOrEqual(400);
      expect(longSentence.startsWith(longContext.text), 'texto = prefijo de la frase').toBe(true);
      expect(longSentence[longContext.text.length], 'corte en límite de palabra').toBe(' ');
      expect(longContext.text.endsWith('plainwords')).toBe(true);
      expect(longSentence.endsWith('plainwords')).toBe(true);

      // --- Pull del dueño: captures (con sentence) + contexts propios ---
      await ready(pageC);
      const pullCResponse = await pageC.request.get('/api/v1/sync/pull?cursor=0');
      expect(pullCResponse.status(), 'pull de C 200').toBe(200);
      const pullC = (await pullCResponse.json()) as {
        captures?: Array<{ id: string; selection: string; sentence?: string | null }>;
        contexts?: Array<{
          id: string;
          learnerItemId: string;
          kind: string;
          text: string;
          source: string | null;
          createdAt: string;
          serverSeq: number;
        }>;
      };
      expect(Array.isArray(pullC.contexts), 'pull.contexts array').toBe(true);
      expect(pullC.contexts, '2 contextos propios').toHaveLength(2);
      const pulledLong = pullC.contexts!.find((context) => context.source === longCapture)!;
      expect(pulledLong, 'contexto largo en pull').toBeTruthy();
      expect(pulledLong).toMatchObject({
        learnerItemId: curiousItem,
        kind: 'book',
        source: longCapture,
      });
      expect(pulledLong.text).toBe(longContext.text);
      expect(typeof pulledLong.id).toBe('string');
      expect(typeof pulledLong.createdAt).toBe('string');
      expect(typeof pulledLong.serverSeq).toBe('number');
      expect(Object.keys(pulledLong).sort()).toEqual(
        ['createdAt', 'id', 'kind', 'learnerItemId', 'serverSeq', 'source', 'text'].sort(),
      );
      expect(pulledLong).not.toHaveProperty('sentence');

      // --- Privacidad de C: sentence/contexto fuera de URL, __data.json, lista y audit ---
      expect(pageC.url()).not.toContain('qah303');
      const readerData = await (await pageC.request.get(`${seeded.readerPath}/__data.json`)).text();
      expect(readerData, 'Reader con pasaje propio').toContain(`qah303p${stamp}`);
      expect(readerData, 'Reader sin sentence').not.toContain('"sentence":');
      expect(readerData, 'Reader sin captures').not.toContain('"captures"');
      expect(readerData, 'Reader sin contexts').not.toContain('"contexts":');
      const appData = await (await pageC.request.get('/app/read/__data.json')).text();
      expect(appData, '/app sin pasaje').not.toContain(`qah303p${stamp}`);
      expect(appData, '/app sin frases/contextos').not.toContain('qah303s');
      const listText = await pageC.locator('#reader-captures').innerText();
      expect(listText, 'lista sin frases/contextos').not.toContain('qah303s');
      const auditC = await fetchCaptureAuditForEmail(emailC);
      expect(JSON.stringify(auditC), 'auditoría sin frase/contexto').not.toContain('qah303');

      // --- B: no ve nada de C; Reader ajeno 404; su pull sin contexts/sentence de C ---
      await completeBlock1ToToday(pageB, emailB);
      await pageB.goto('/app/read');
      await ready(pageB);
      const appB = await (await pageB.request.get('/app/read')).text();
      expect(appB, 'HTML de B sin marcadores de C').not.toContain('qah303');
      const appDataB = await (await pageB.request.get('/app/read/__data.json')).text();
      expect(appDataB, 'data de B sin marcadores de C').not.toContain('qah303');
      const foreign = await pageB.goto(seeded.readerPath);
      expect(foreign?.status(), 'Reader ajeno → 404').toBe(404);
      await expect(pageB.locator('#reader')).toHaveCount(0);
      expect((await pageB.locator('body').innerText()), 'Reader ajeno sin marcadores').not.toContain('qah303');
      const pullBResponse = await pageB.request.get('/api/v1/sync/pull?cursor=0');
      expect(pullBResponse.status(), 'pull de B 200').toBe(200);
      const pullBText = await pullBResponse.text();
      expect(pullBText, 'pull de B sin captura/contexto de C').not.toContain('qah303');
      const pullB = JSON.parse(pullBText) as { contexts?: unknown[] };
      expect(Array.isArray(pullB.contexts), 'contexts array en B').toBe(true);
      expect(pullB.contexts, 'B sin contextos de C').toHaveLength(0);

      // --- Admin y tutor: sin marcadores de C en sus pantallas/datos ---
      await signInWithMagicLink(pageAdmin, emailAdmin);
      await expect(pageAdmin).toHaveURL(/\/admin$/);
      for (const target of ['/admin', '/admin/__data.json', '/account', '/account/__data.json']) {
        const text = await (await pageAdmin.request.get(target)).text();
        expect(text, `admin ${target} sin marcadores de C`).not.toContain('qah303');
      }
      await signInWithMagicLink(pageTutor, emailTutor);
      await expect(pageTutor).toHaveURL(/\/account$/);
      for (const target of ['/account', '/account/__data.json']) {
        const text = await (await pageTutor.request.get(target)).text();
        expect(text, `tutor ${target} sin marcadores de C`).not.toContain('qah303');
      }

      // --- Axe/scroll con capturas, contexto y triage en el Reader ---
      await setViewport(pageC, 1280);
      await expectNoAxeViolations(pageC, 'H-303 contextos @1280');
      await maybeShot(pageC, 'h303-contexts-1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(pageC, width, `H-303 contextos @${width}`);
      }
      await setViewport(pageC, 390);
      await expectNoAxeViolations(pageC, 'H-303 contextos @390');
      await setViewport(pageC, 1920);
      await expectNoAxeViolations(pageC, 'H-303 contextos @1920');
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });
});

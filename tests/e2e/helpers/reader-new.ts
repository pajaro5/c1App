import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { expect, type Page } from '@playwright/test';
import { fetchBooksDb, fetchChaptersDb } from './reading-db';
import { settleUi } from './signin';

/**
 * Fixtures del lector rediseñado (entrega 2 · 50–55).
 *
 * Los tests nuevos usan la sesión del learner de `work/review-d2/state-reader-e2e.json`
 * (copia de `revision/.review/state-learner.json`; el original no se toca) sobre
 * la BD propia `c1_nota_readertests`; el learner ya tiene bloque 1 y consentimientos.
 * Cada archivo crea un libro/capítulo sintético con marcadores únicos y lo borra
 * en `afterAll` (solo ese libro; no se llama a `cleanupReadingForEmail` para no
 * borrar los libros del state).
 */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const STATE_FILE = path.resolve(REPO_ROOT, '../work/review-d2/state-reader-e2e.json');
export const STATE_EMAIL = 'learner@example.test';

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para el reader e2e');
  return url;
}

export interface SyntheticReader {
  bookId: string;
  chapterId: string;
  readerPath: string;
  title: string;
  passage: string;
}

/** Pasaje sintético ≥170 palabras con marcadores únicos y palabras sin puntuación. */
export function makeReaderPassage(stamp: string): string {
  const sentences = [
    `She felt reluctant qah302s1${stamp} about the quiet harbour plan.`,
    `He began to wake up early and study calmly.`,
    `The reader keeps plain words for quiet practice and calm study.`,
    `They walked along the harbour wall and talked about the plan.`,
    `A calm reader notices the quiet words on the page.`,
    `She began to plan a quiet morning beside the harbour.`,
  ];
  let passage = sentences.join(' ');
  while (passage.trim().split(/\s+/).length < 190) {
    passage +=
      ' The reader keeps plain words for quiet practice and calm study beside the quiet harbour.';
  }
  return passage;
}

async function waitReadingList(page: Page): Promise<void> {
  await expect(page.locator('#reading-library')).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(150);
}

async function openForm(page: Page, formId: string, triggerId: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if ((await page.locator(formId).count()) > 0) break;
    await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined);
    await settleUi(page);
    await page.locator(triggerId).click();
    if (await page.locator(formId).isVisible().catch(() => false)) break;
    await page.waitForTimeout(200);
  }
  await expect(page.locator(formId)).toBeVisible();
}

/** Crea un libro + capítulo sintéticos con la sesión del state learner. */
export async function seedStateReader(
  page: Page,
  stamp: string,
  passage = makeReaderPassage(stamp),
): Promise<SyntheticReader> {
  await page.goto('/app/read');
  await waitReadingList(page);
  const title = `QA Reader e2e qah302t${stamp}`;

  await openForm(page, '#reading-book-form', '#reading-add-book');
  await page.locator('#reading-book-title').fill(title);
  await page.locator('#reading-book-submit').click();
  await expect(page.locator('#reading-notice')).toHaveText('Book added.');
  const book = await expect
    .poll(async () => (await fetchBooksDb(STATE_EMAIL)).find((row) => row.title === title), {
      timeout: 15_000,
    })
    .toBeTruthy()
    .then(async () => (await fetchBooksDb(STATE_EMAIL)).find((row) => row.title === title)!);
  await waitReadingList(page);

  await openForm(page, '#reading-chapter-form', '#reading-add-chapter');
  await page.locator('#reading-chapter-book').selectOption(book.id);
  await page.locator('#reading-chapter-number').fill('1');
  await page.locator('#reading-chapter-title').fill(`QA Chapter qah302t${stamp}`);
  await page.locator('#reading-chapter-passage').fill(passage);
  await expect(page.locator('#reading-word-count')).toHaveText(/^\d+ words$/);
  await page.locator('#reading-chapter-submit').click();
  await expect(page.locator('#reading-notice')).toHaveText('Chapter added.');
  const chapter = await expect
    .poll(async () => (await fetchChaptersDb(STATE_EMAIL)).find((row) => row.bookId === book.id), {
      timeout: 15_000,
    })
    .toBeTruthy()
    .then(async () => (await fetchChaptersDb(STATE_EMAIL)).find((row) => row.bookId === book.id)!);

  return {
    bookId: book.id,
    chapterId: chapter.id,
    readerPath: `/app/read/${book.id}/${chapter.id}`,
    title,
    passage,
  };
}

/** Borra solo el libro sintético creado por el test (capítulos/capturas/posiciones en cascada). */
export async function cleanupSyntheticBook(title: string): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    await client.query('begin');
    // `content.captures.chapter_id` no tiene ON DELETE CASCADE: se borran las
    // capturas del capítulo sintético antes de borrar el libro (los capítulos
    // caen en cascada y las posiciones también).
    await client.query(
      `delete from content.captures
        where chapter_id in (
          select c.id from content.chapters c
            join content.books b on b.id = c.book_id
           where b.title = $1
        )`,
      [title],
    );
    await client.query('delete from content.books where title = $1', [title]);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

/** Abre el lector y espera a que la página esté paginada e hidratada. */
export async function openNewReader(page: Page, readerPath: string): Promise<void> {
  await page.goto(readerPath);
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await expect(page.locator('#reader')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#reader-page-text')).toBeVisible();
  // En frío (primer test tras arrancar Vite) la compilación puede tardar.
  await expect(page.locator('.reader__token').first()).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('#reader-progress')).toContainText(/Page \d+ of \d+ · \d+%/);
}

/** Token de palabra exacta (sin puntuación final) en la página actual. */
export function tokenButton(page: Page, word: string) {
  return page
    .locator('.reader__token')
    .filter({ hasText: new RegExp(`^${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
    .first();
}

/** Selecciona una palabra y espera el panel de captura con sus significados. */
export async function selectWord(page: Page, word: string): Promise<void> {
  await tokenButton(page, word).click();
  await expect(page.locator('#reader-capture-panel')).toHaveAttribute('data-state', 'selection');
  await expect(page.locator('#reader-capture-word')).toHaveText(word);
  await expect(page.locator('#reader-capture-meanings input[type="radio"]').first()).toBeVisible({
    timeout: 20_000,
  });
}

/** Elige el significado en la posición `index` y devuelve su glosa visible. */
export async function chooseMeaning(page: Page, index: number): Promise<string> {
  const label = page.locator('#reader-capture-meanings label').nth(index);
  await label.locator('input[type="radio"]').check();
  return (await label.locator('span').first().innerText()).trim();
}

export function capturesForWord(page: Page, word: string) {
  return page.locator('#reader-captures li').filter({ hasText: word });
}

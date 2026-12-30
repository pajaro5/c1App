import { expect, test } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import {
  corruptPdf,
  emptyBookPdf,
  longBookPdf,
  outlineBookPdf,
  pagesBookPdf,
  protectedPdf
} from './helpers/pdf-fixtures';
import { fetchBooksDb, fetchChaptersDb, wordCount } from './helpers/reading-db';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';

/**
 * H-308 · R2 · Cargar el pasaje desde un PDF (Main "Reading now";
 * `docs/specs/lectura-escritura.md` §2.1, RN-98/RN-87, CU-36/CU-05; card #239).
 *
 * El PDF se procesa en el navegador con pdf.js y **no sale del dispositivo**:
 * estos tests usan PDFs generados con texto propio sintético
 * (`helpers/pdf-fixtures.ts`: `p12w1`, `c3p5w1`, `longw4500`…), nunca un libro
 * real ni contenido de bancos. No se imprime el texto de los pasajes en logs.
 *
 * 1. **A (camino completo)**: privacidad antes de elegir el archivo; páginas
 *    12–18 de un PDF sin índice → solo esas páginas, editables y con contador;
 *    título/autor de metadatos editables; guardar con H-301; capítulo desde el
 *    índice ("Chapter 3", título/número del marcador, solo sus páginas) sobre
 *    un libro existente; capítulo de 4500 palabras → selector de fragmento
 *    H-301 → 3000 como máximo; ninguna petición lleva el PDF ni texto no
 *    confirmado (solo `?/addBook`/`?/addChapter` con el fragmento confirmado);
 *    axe a 390/1280, sin scroll a 390; teclado; recarga sin PDF retenido.
 * 2. **B (errores y límites)**: archivo inválido, páginas sin texto, rango
 *    inválido, menos de 150 palabras (se amplía el rango y se guarda a 150),
 *    más de 50 MB; nada se guarda con error; axe/overflow a 390/320.
 *
 * Limpieza: `cleanupE2eAccounts` borra libros/capítulos/invitaciones/usuarios
 * e2e. Sin ítems/claves/PII.
 */

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function parseCounter(text: string): number {
  const match = /\d[\d,]*/.exec(text);
  return match ? Number(match[0].replace(/,/g, '')) : -1;
}

async function openReadingNow(page: import('@playwright/test').Page): Promise<void> {
  await expect(page.locator('#reading-library')).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
}

async function openPdfPanel(page: import('@playwright/test').Page): Promise<void> {
  await page.locator('#reading-upload-pdf').click();
  await expect(page.locator('#reading-pdf')).toBeVisible();
  await expect(page.locator('#reading-pdf-privacy')).toHaveText(
    'Your PDF stays on this device. Only the passage you choose is saved.'
  );
  await settleUi(page);
}

async function uploadPdf(
  page: import('@playwright/test').Page,
  name: string,
  buffer: Buffer
): Promise<void> {
  await page.locator('#reading-pdf-file').setInputFiles({
    name,
    mimeType: 'application/pdf',
    buffer
  });
}
async function waitPdfReady(page: import('@playwright/test').Page): Promise<void> {
  await expect(page.locator('#reading-pdf-book-title, #reading-pdf-error')).toBeVisible({
    timeout: 30_000
  });
  await settleUi(page);
}

async function readPages(
  page: import('@playwright/test').Page,
  from: number,
  to: number
): Promise<void> {
  await page.locator('#reading-pdf-from-page').fill(String(from));
  await page.locator('#reading-pdf-to-page').fill(String(to));
  await page.locator('#reading-pdf-extract').click();
  await expect(page.locator('#reading-pdf-passage, #reading-pdf-error')).toBeVisible({
    timeout: 30_000
  });
  await settleUi(page);
}

async function waitCounter(page: import('@playwright/test').Page, expected: number): Promise<void> {
  await expect
    .poll(async () => parseCounter(await page.locator('#reading-pdf-word-count').innerText()), {
      timeout: 10_000
    })
    .toBe(expected);
}

async function expectPdfFieldNotInHtml(
  page: import('@playwright/test').Page,
  tokens: string[],
  label: string
): Promise<void> {
  const html = await page.content();
  for (const token of tokens) {
    expect(html, `${label}: sin ${token} en el HTML`).not.toContain(token);
  }
}

test.describe('H-308 · cargar el pasaje desde un PDF (Reading now)', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('A: páginas 12–18, capítulo del índice, 4500 → fragmento 3000, libro existente, privacidad y axe', async ({
    page
  }) => {
    test.setTimeout(600_000);
    const stamp = Date.now().toString(36);
    const email = await createInvitedAccount('learner', 'h308-pdf');
    await completeBlock1ToToday(page, email);
    await page.goto('/app/read');
    await openReadingNow(page);
    await openPdfPanel(page);

    // La nota de privacidad va antes del input de archivo (se lee antes de elegir).
    const privacyBeforeInput = await page.evaluate(() => {
      const privacy = document.querySelector('#reading-pdf-privacy');
      const input = document.querySelector('#reading-pdf-file');
      if (!privacy || !input) return false;
      return Boolean(privacy.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(privacyBeforeInput, 'privacidad antes del input').toBe(true);
    await expect(page.locator('#reading-pdf-file')).toHaveAttribute('accept', 'application/pdf,.pdf');

    const posts: Array<{ url: string; body: string }> = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET') {
        posts.push({ url: request.url(), body: request.postData() ?? '' });
      }
    });

    // --- PDF sin índice: páginas 12–18 (solo esas páginas) ---
    const pagesBook = pagesBookPdf();
    await uploadPdf(page, 'synthetic-pages.pdf', pagesBook.buffer);
    await waitPdfReady(page);
    await expect(page.locator('#reading-pdf-book-title')).toHaveValue(pagesBook.title);
    await expect(page.locator('#reading-pdf-book-author')).toHaveValue(pagesBook.author);
    await expect(page.locator('#reading-pdf-no-chapters')).toHaveText(
      'This PDF has no index; choose a page range.'
    );
    await expect(page.locator('#reading-pdf-pages-hint')).toHaveText('This PDF has 18 pages.');

    // Título y autor de metadatos editables; el libro nuevo se guarda con los cambios.
    const editedTitle = `Edited Pages Book ${stamp}`;
    const editedAuthor = `Edited Author ${stamp}`;
    await page.locator('#reading-pdf-book-title').fill(editedTitle);
    await page.locator('#reading-pdf-book-author').fill(editedAuthor);

    await page.locator('#reading-pdf-from-page').fill('12');
    await page.locator('#reading-pdf-to-page').fill('18');
    await page.locator('#reading-pdf-extract').click();
    await expect(page.locator('#reading-pdf-passage')).toBeVisible({ timeout: 30_000 });
    await waitCounter(page, 175);
    const pagesText = await page.locator('#reading-pdf-passage').inputValue();
    expect(countWords(pagesText), 'páginas 12–18 = 175 palabras').toBe(175);
    for (const token of ['p12w1', 'p12w25', 'p18w1', 'p18w25']) {
      expect(pagesText, token).toContain(token);
    }
    for (const token of ['p1w1', 'p11w1', 'p11w25', 'p19w1', 'Synthetic Reader', 'Synthetic Press']) {
      expect(pagesText, `no debe aparecer ${token}`).not.toContain(token);
    }
    // El texto es editable con su contador; no se ha enviado nada todavía.
    await expect(page.locator('#reading-pdf-passage')).toBeEditable();
    expect(posts, 'leer el PDF en el navegador no envía nada').toEqual([]);

    // axe y reflow del panel en revisión (390/1280).
    await setViewport(page, 390);
    await expectNoHorizontalOverflow(page, 390, 'PDF en revisión');
    await expectNoAxeViolations(page, 'PDF en revisión @390');
    await setViewport(page, 1280);
    await expectNoAxeViolations(page, 'PDF en revisión @1280');

    await page.locator('#reading-pdf-chapter-number').fill('4');
    await page.locator('#reading-pdf-chapter-title').fill('Pages 12 to 18');
    await expect(page.locator('#reading-pdf-save')).toBeEnabled();
    await page.locator('#reading-pdf-save').click();
    await expect(page.locator('#reading-notice')).toHaveText('Chapter added.', { timeout: 30_000 });
    await settleUi(page);

    let books = await fetchBooksDb(email);
    expect(books, 'un libro nuevo con metadatos editados').toHaveLength(1);
    expect(books[0]).toMatchObject({ title: editedTitle, author: editedAuthor });
    const bookId = books[0]!.id;
    let chapters = await fetchChaptersDb(email);
    expect(chapters, 'capítulo de páginas 12–18').toHaveLength(1);
    expect(chapters[0]).toMatchObject({
      bookId,
      number: 4,
      title: 'Pages 12 to 18',
      passage: pagesText
    });
    expect(wordCount(chapters[0]!.passage ?? ''), '175 palabras guardadas').toBe(175);
    expect(chapters[0]!.passage).toContain('p12w1');
    expect(chapters[0]!.passage).not.toContain('p11w1');
    expect(chapters[0]!.passage).not.toContain('Synthetic Reader');

    // Solo se enviaron las acciones H-301 con el fragmento confirmado.
    expect(posts, 'addBook + addChapter').toHaveLength(2);
    expect(posts[0]!.url).toContain('/app/read?/addBook');
    expect(posts[1]!.url).toContain('/app/read?/addChapter');
    for (const post of posts) {
      expect(post.body, 'el PDF no viaja en ninguna petición').not.toContain('%PDF');
      expect(post.body, 'el cuerpo del PDF no viaja').not.toContain('Synthetic Reader');
    }
    expect(posts[0]!.body, 'addBook sin pasaje').not.toContain('p12w1');
    expect(posts[1]!.body).toContain('p12w1');
    expect(posts[1]!.body).not.toContain('p11w1');
    expect(posts[1]!.body).not.toContain('p1w1');

    // El pasaje guardado no se pinta en la lista ni en el HTML de /app.
    await expect(page.locator('#reading-books')).toContainText(editedTitle);
    await expectPdfFieldNotInHtml(page, ['p12w1', 'p18w25'], 'Reading now tras guardar');

    // --- PDF con índice: "Chapter 3" sobre el libro ya existente ---
    await openPdfPanel(page);
    const outlineBook = outlineBookPdf();
    await uploadPdf(page, 'synthetic-outline.pdf', outlineBook.buffer);
    await waitPdfReady(page);
    await expect(page.locator('#reading-pdf-book-title')).toHaveValue(outlineBook.title);
    await expect(page.locator('#reading-pdf-chapters')).toBeVisible();
    await page.locator('#reading-pdf-book').selectOption(bookId);
    await expect(page.locator('#reading-pdf-book-title')).toHaveCount(0);
    const beforeChapter = posts.length;
    await page.locator('#reading-pdf-chapters').selectOption({ label: 'Chapter 3' });
    await expect(page.locator('#reading-pdf-passage')).toBeVisible({ timeout: 30_000 });
    await waitCounter(page, 160);
    await expect(page.locator('#reading-pdf-chapter-number')).toHaveValue('3');
    await expect(page.locator('#reading-pdf-chapter-title')).toHaveValue('Chapter 3');
    const chapterText = await page.locator('#reading-pdf-passage').inputValue();
    expect(countWords(chapterText), 'capítulo 3 = 160 palabras').toBe(160);
    for (const token of ['c3p5w1', 'c3p5w80', 'c3p6w1', 'c3p6w80']) {
      expect(chapterText, token).toContain(token);
    }
    for (const token of ['c1p1w1', 'c2p3w1', 'c3p7w1', 'Synthetic Reader', 'Synthetic Press']) {
      expect(chapterText, `no debe aparecer ${token}`).not.toContain(token);
    }
    await page.locator('#reading-pdf-save').click();
    await expect(page.locator('#reading-notice')).toHaveText('Chapter added.', { timeout: 30_000 });
    await settleUi(page);
    books = await fetchBooksDb(email);
    expect(books, 'sigue habiendo un solo libro').toHaveLength(1);
    chapters = await fetchChaptersDb(email);
    expect(chapters, 'dos capítulos en el mismo libro').toHaveLength(2);
    const chapterThree = chapters.find((chapter) => chapter.number === 3);
    if (!chapterThree) throw new Error('Capítulo 3 no está en BD');
    expect(chapterThree.bookId).toBe(bookId);
    expect(chapterThree.title).toBe('Chapter 3');
    expect(chapterThree.passage).toBe(chapterText);
    expect(wordCount(chapterThree.passage ?? '')).toBe(160);
    expect(chapterThree.passage).not.toContain('c1p1w1');
    expect(chapterThree.passage).not.toContain('c2p3w1');
    expect(posts.length, 'solo addChapter al reutilizar el libro').toBe(beforeChapter + 1);
    expect(posts[posts.length - 1]!.url).toContain('/app/read?/addChapter');
    expect(posts[posts.length - 1]!.body).not.toContain('%PDF');
    expect(posts[posts.length - 1]!.body).not.toContain('c1p1w1');

    // --- Capítulo de 4500 palabras → selector de fragmento H-301 → 3000 ---
    await openPdfPanel(page);
    const longBook = longBookPdf();
    await uploadPdf(page, 'synthetic-long.pdf', longBook.buffer);
    await waitPdfReady(page);
    await page.locator('#reading-pdf-book').selectOption(bookId);
    const beforeLong = posts.length;
    await page.locator('#reading-pdf-chapters').selectOption({ label: 'Chapter 1' });
    await expect(page.locator('#reading-fragment-step')).toBeVisible({ timeout: 30_000 });
    const longFragment = await page.locator('#reading-fragment-passage').inputValue();
    expect(countWords(longFragment), 'fragmento propuesto = 3000').toBe(3000);
    expect(longFragment.startsWith('longw1 ')).toBe(true);
    expect(longFragment.endsWith('longw3000')).toBe(true);
    await expect(page.locator('#reading-pdf-review')).toHaveCount(0);
    await expect(page.locator('#reading-pdf-save')).toHaveCount(0);
    expect(await page.locator('#reading-fragment-intro').innerText()).toContain('4500');
    await page.locator('#reading-fragment-use').click();
    await expect(page.locator('#reading-pdf-passage')).toBeVisible();
    await waitCounter(page, 3000);
    await expect(page.locator('#reading-pdf-chapter-number')).toHaveValue('1');
    await expect(page.locator('#reading-pdf-chapter-title')).toHaveValue('Chapter 1');
    await page.locator('#reading-pdf-save').click();
    await expect(page.locator('#reading-notice')).toHaveText('Chapter added.', { timeout: 30_000 });
    await settleUi(page);
    chapters = await fetchChaptersDb(email);
    expect(chapters, 'tres capítulos').toHaveLength(3);
    const longChapter = chapters.find((chapter) => chapter.number === 1);
    if (!longChapter) throw new Error('Capítulo largo no está en BD');
    expect(longChapter.bookId).toBe(bookId);
    const savedLong = longChapter.passage ?? '';
    expect(wordCount(savedLong), 'se guarda el fragmento de 3000, no 4500').toBe(3000);
    expect(savedLong.startsWith('longw1 ')).toBe(true);
    expect(savedLong.endsWith('longw3000')).toBe(true);
    expect(savedLong).not.toContain('longw3001');
    expect(savedLong).not.toContain('longw4500');
    expect(posts.length, 'un addChapter para el fragmento').toBe(beforeLong + 1);
    expect(posts[posts.length - 1]!.body).not.toContain('%PDF');
    expect(posts[posts.length - 1]!.body).not.toContain('longw3001');

    // Recarga: los capítulos guardados siguen; el PDF no se retiene en la pantalla.
    await page.reload();
    await openReadingNow(page);
    await expect(page.locator(`li.reading-book[data-book-id="${bookId}"]`)).toContainText(editedTitle);
    await expectPdfFieldNotInHtml(page, ['p12w1', 'longw1', 'c3p5w1'], 'Reading now tras recarga');
    await openPdfPanel(page);
    await expect(page.locator('#reading-pdf-file')).toBeVisible();
    await expect(page.locator('#reading-pdf-book')).toHaveCount(0);
    expect(await page.locator('#reading-pdf-file').evaluate((el) => (el as HTMLInputElement).value)).toBe('');
  });

  test('B: PDF inválido, páginas sin texto, rango inválido, <150 (ampliar) y >50 MB; nada se guarda con error', async ({
    page
  }) => {
    test.setTimeout(600_000);
    const stamp = Date.now().toString(36);
    const email = await createInvitedAccount('learner', 'h308-pdf-errors');
    await completeBlock1ToToday(page, email);
    await page.goto('/app/read');
    await openReadingNow(page);

    // --- Archivo que no es un PDF válido ---
    await openPdfPanel(page);
    await uploadPdf(page, 'not-a-pdf.pdf', corruptPdf());
    await expect(page.locator('#reading-pdf-error')).toContainText(
      "We couldn't open this file. Choose a PDF."
    );
    await expect(page.locator('#reading-pdf-book')).toHaveCount(0);
    expect(await fetchBooksDb(email), 'PDF inválido no guarda libro').toHaveLength(0);
    expect(await fetchChaptersDb(email), 'PDF inválido no guarda capítulo').toHaveLength(0);

    // --- PDF protegido con contraseña ---
    await uploadPdf(page, 'protected.pdf', protectedPdf());
    await expect(page.locator('#reading-pdf-error')).toContainText(
      'This PDF is protected. Paste the passage instead.'
    );
    await expect(page.locator('#reading-pdf-book')).toHaveCount(0);
    expect(await fetchBooksDb(email), 'PDF protegido no guarda libro').toHaveLength(0);

    // --- Páginas sin texto (escaneadas) ---
    await uploadPdf(page, 'empty.pdf', emptyBookPdf());
    await waitPdfReady(page);
    await expect(page.locator('#reading-pdf-book-title')).toHaveValue('Synthetic Empty Book');
    await readPages(page, 1, 2);
    await expect(page.locator('#reading-pdf-error')).toContainText(
      'These pages have no text we can read. Choose other pages or paste the passage.'
    );
    await expect(page.locator('#reading-pdf-review')).toHaveCount(0);
    expect(await fetchBooksDb(email)).toHaveLength(0);

    // --- Menos de 150 palabras: se pide ampliar el rango y no se guarda ---
    const pagesBook = pagesBookPdf();
    await uploadPdf(page, 'synthetic-pages.pdf', pagesBook.buffer);
    await waitPdfReady(page);
    await page.locator('#reading-pdf-book-title').fill(`Edited Short Book ${stamp}`);
    await page.locator('#reading-pdf-from-page').fill('12');
    await page.locator('#reading-pdf-to-page').fill('13');
    await page.locator('#reading-pdf-extract').click();
    await expect(page.locator('#reading-pdf-passage')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#reading-pdf-passage-error')).toContainText(
      'Add at least 150 words. You have 50.'
    );
    await expect(page.locator('#reading-pdf-save')).toBeDisabled();
    expect(await fetchChaptersDb(email), '<150 no guarda').toHaveLength(0);

    // Ampliar a 12–17 (150 palabras exactas) y guardar el mínimo válido.
    await readPages(page, 12, 17);
    await waitCounter(page, 150);
    await expect(page.locator('#reading-pdf-passage-error')).toHaveCount(0);
    await expect(page.locator('#reading-pdf-save')).toBeEnabled();
    await page.locator('#reading-pdf-chapter-number').fill('1');
    await page.locator('#reading-pdf-chapter-title').fill('Short chapter');
    await page.locator('#reading-pdf-save').click();
    await expect(page.locator('#reading-notice')).toHaveText('Chapter added.', { timeout: 30_000 });
    await settleUi(page);
    const books = await fetchBooksDb(email);
    expect(books, 'un libro tras el guardado válido').toHaveLength(1);
    const chapters = await fetchChaptersDb(email);
    expect(chapters, 'un capítulo de 150 palabras').toHaveLength(1);
    expect(wordCount(chapters[0]!.passage ?? ''), '150 palabras').toBe(150);
    expect(chapters[0]!.passage).toContain('p12w1');
    expect(chapters[0]!.passage).toContain('p17w25');
    expect(chapters[0]!.passage).not.toContain('p11w1');
    expect(chapters[0]!.passage).not.toContain('p18w1');
    expect(chapters[0]!.passage).not.toContain('Synthetic Reader');

    // --- Rango inválido (0 / invertido / fuera del PDF) ---
    await openPdfPanel(page);
    await uploadPdf(page, 'synthetic-pages.pdf', pagesBook.buffer);
    await waitPdfReady(page);
    await page.locator('#reading-pdf-from-page').fill('0');
    await page.locator('#reading-pdf-to-page').fill('2');
    await page.locator('#reading-pdf-extract').click();
    await expect(page.locator('#reading-pdf-error')).toContainText(
      'Choose pages between 1 and 18.'
    );
    await page.locator('#reading-pdf-from-page').fill('10');
    await page.locator('#reading-pdf-to-page').fill('5');
    await page.locator('#reading-pdf-extract').click();
    await expect(page.locator('#reading-pdf-error')).toContainText(
      'Choose pages between 1 and 18.'
    );
    await expect(page.locator('#reading-pdf-review')).toHaveCount(0);
    expect(await fetchChaptersDb(email), 'rango inválido no guarda').toHaveLength(1);

    // axe/reflow del panel con error a 390/320.
    await setViewport(page, 390);
    await expectNoHorizontalOverflow(page, 390, 'PDF con error');
    await expectNoAxeViolations(page, 'PDF con error @390');
    await setViewport(page, 320);
    await expectNoHorizontalOverflow(page, 320, 'PDF con error');
    await setViewport(page, 1280);

    // --- Más de 50 MB: se rechaza antes de leer el archivo ---
    await page.locator('#reading-pdf-file').evaluate((input) => {
      const element = input as HTMLInputElement;
      const file = new File([new Uint8Array([1, 2, 3])], 'too-large.pdf', {
        type: 'application/pdf'
      });
      Object.defineProperty(file, 'size', { value: 50 * 1024 * 1024 + 1 });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      element.files = transfer.files;
      element.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(page.locator('#reading-pdf-error')).toContainText(
      'This file is too large. The limit is 50 MB.'
    );
    await expect(page.locator('#reading-pdf-book')).toHaveCount(0);
    expect(await fetchBooksDb(email), '>50 MB no guarda libro').toHaveLength(1);
    expect(await fetchChaptersDb(email), '>50 MB no guarda capítulo').toHaveLength(1);
  });
});

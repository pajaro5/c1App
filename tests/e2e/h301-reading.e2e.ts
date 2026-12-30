import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import {
  auditRowsForEmail,
  cleanupReadingForEmail,
  fetchBooksDb,
  fetchChaptersDb,
  makePassage,
  wordCount,
} from './helpers/reading-db';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';

/**
 * H-301 · R2 · Registrar libro y capítulo, importar el pasaje (Main "Reading
 * now"; `docs/specs/lectura-escritura.md` §2, RN-87, ADR-010; card #205).
 *
 * Fixture: aprendices e2e con bloque 1 completo (la sección `#reading-now` de
 * `/app` solo se pinta con `completedBlocks >= 1`). Los pasajes son **texto
 * sintético** (`helpers/reading-db.ts` `makePassage`: `readingword1 …`), nunca
 * de un libro/banco real; no se copian a mensajes ni a errores.
 *
 * 1. **Registrar y límites (A)**: varios libros (título obligatorio, autor
 *    opcional), capítulos con número/título opcionales y pasaje 150–3000;
 *    contador de palabras; 149 → error sin guardar; duplicado del servidor →
 *    copy y valores conservados; 3001/4500 → elegir fragmento (precargado con
 *    las primeras 3000, editable; >3000/<150 lo bloquean; Back conserva el
 *    original y solo se guarda el fragmento); 150/3000/2999 válidos; **ningún**
 *    pasaje en la lista, HTML ni `/app/read/__data.json`; axe 320–1920 y teclado.
 * 2. **Privacidad ADR-010 (A/B/admin/tutor) + servidor**: A registra libro,
 *    capítulo y pasaje con marcador único; B (bloque 1) no ve nada de A (su
 *    `#reading-empty` y su lista), A no ve lo de B; admin y tutor no ven
 *    libros/capítulos/pasaje en `/admin`, `/account`, `/app` (403), `/tutor`
 *    (404) ni APIs; `/api/v1/sync/pull` de H-301 no lleva books/chapters ni el
 *    pasaje; acciones directas (`?/addBook`, `?/addChapter` con
 *    `x-sveltekit-action`) rechazan 149/3001/4500/duplicado/título vacío **sin
 *    devolver el pasaje** (`values` sin `passage`, `words`), sin guardar filas
 *    y sin pasaje en la URL; `audit_log` sin el texto.
 *
 * Limpieza: `cleanupReadingForEmail` + `cleanupE2eAccounts` (borra capítulos,
 * libros, invitaciones, usuarios y sesiones; `c1` sin cuentas e2e). Sin ítems
 * ni claves de bancos; los textos de prueba no se imprimen.
 */

interface ActionBody {
  type?: string;
  status?: number;
  /** SvelteKit serializa `data` con devalue (string JSON con referencias). */
  data?: unknown;
}

/**
 * Decodifica el `data` de un `ActionResult` de SvelteKit (devalue): el string
 * contiene `[root, ...valores]` donde los números del root son índices al array
 * (p. ej. `{"success":1,...},false,...`). Se limita a los tipos simples que
 * devuelven estas acciones (boolean, string, number, objeto, null).
 */
function decodeDevalueNode(node: unknown, arr: unknown[]): unknown {
  if (
    typeof node === 'number' &&
    Number.isInteger(node) &&
    node >= 0 &&
    node < arr.length &&
    node !== 0
  ) {
    return decodeDevalueNode(arr[node], arr);
  }
  if (Array.isArray(node)) return node.map((item) => decodeDevalueNode(item, arr));
  if (node && typeof node === 'object') {
    return Object.fromEntries(
      Object.entries(node as Record<string, unknown>).map(([key, value]) => [
        key,
        decodeDevalueNode(value, arr),
      ]),
    );
  }
  return node;
}

function actionData(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    try {
      const arr = JSON.parse(raw) as unknown[];
      return (decodeDevalueNode(arr[0], arr) ?? {}) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
}

async function postAction(
  page: Page,
  action: 'addBook' | 'addChapter',
  form: Record<string, string>,
): Promise<{ status: number; text: string; json: ActionBody | null }> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.post(`/app/read?/${action}`, {
    form,
    headers: {
      origin,
      accept: 'application/json',
      'x-sveltekit-action': 'true',
    },
  });
  const text = await response.text();
  let json: ActionBody | null;
  try {
    json = JSON.parse(text) as ActionBody;
  } catch {
    json = null;
  }
  return { status: response.status(), text, json };
}

async function appDataText(page: Page): Promise<string> {
  const response = await page.request.get('/app/read/__data.json');
  expect(response.status(), '/app/read/__data.json').toBe(200);
  return await response.text();
}

async function waitReadingList(page: Page): Promise<void> {
  await expect(page.locator('#reading-library')).toBeVisible({ timeout: 30_000 });
  // En frío, el HTML SSR tiene la sección antes de que Svelte hidrate los
  // botones; se espera a la hidratación (networkidle) para que el click/Enter
  // no se pierda.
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

async function addBookViaUi(
  page: Page,
  book: { title: string; author?: string },
): Promise<void> {
  await openBookForm(page);
  await page.locator('#reading-book-title').fill(book.title);
  if (book.author !== undefined) await page.locator('#reading-book-author').fill(book.author);
  await page.locator('#reading-book-submit').click();
  await expect(page.locator('#reading-notice')).toHaveText('Book added.');
  await expect(page.locator('#reading-books')).toContainText(book.title);
  await settleUi(page);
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

interface ChapterInput {
  bookId: string;
  number: number;
  title?: string;
  passage: string;
}

async function fillChapterForm(page: Page, input: ChapterInput): Promise<void> {
  await openChapterForm(page);
  await page.locator('#reading-chapter-book').selectOption(input.bookId);
  await page.locator('#reading-chapter-number').fill(String(input.number));
  await page.locator('#reading-chapter-title').fill(input.title ?? '');
  await page.locator('#reading-chapter-passage').fill(input.passage);
  // El contador puede llevar separador de miles ("3,000 words") o no; se
  // compara el número de palabras, no el formato.
  await expect
    .poll(
      async () => {
        const text = await page.locator('#reading-word-count').innerText();
        const match = /\d[\d,]*/.exec(text);
        return match ? Number(match[0].replace(/,/g, '')) : -1;
      },
      { timeout: 10_000 },
    )
    .toBe(wordCount(input.passage));
}

async function saveChapterViaUi(page: Page, input: ChapterInput): Promise<void> {
  await fillChapterForm(page, input);
  await page.locator('#reading-chapter-submit').click();
  await expect(page.locator('#reading-notice')).toHaveText('Chapter added.');
  await settleUi(page);
}

async function expectNoPassageTokens(page: Page, tokens: string[], label: string): Promise<void> {
  const html = await page.content();
  for (const token of tokens) {
    expect(html, `${label}: HTML sin pasaje (${token})`).not.toContain(token);
  }
}

test.describe('H-301 · registrar libro y capítulo (Reading now)', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('A: varios libros, capítulos 150/3000, 149, duplicado, 3001/4500 → fragmento; contador, valores conservados, listados sin pasaje, axe 320–1920 y teclado', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const stamp = Date.now().toString(36);
    const email = await createInvitedAccount('learner', 'h301-reading');
    await completeBlock1ToToday(page, email);
    // `completeBlock1ToToday` termina en `/app/today`; Main ("Reading now") es `/app`.
    await page.goto('/app/read');
    await waitReadingList(page);

    // Sección vacía: solo "Add a book" (sin "Add a chapter").
    await expect(page.locator('#read-title')).toHaveText('Read');
    await expect(page.locator('#reading-library-title')).toHaveText('Your library');
    await expect(page.locator('#reading-empty')).toBeVisible();
    await expect(page.locator('#reading-books')).toHaveCount(0);
    await expect(page.locator('#reading-add-book')).toBeVisible();
    await expect(page.locator('#reading-add-chapter')).toHaveCount(0);

    // --- Teclado: abrir formulario de libro con Enter, foco al primer campo ---
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if ((await page.locator('#reading-book-form').count()) > 0) break;
      await page.locator('#reading-add-book').focus();
      await page.keyboard.press('Enter');
      if (await page.locator('#reading-book-form').isVisible().catch(() => false)) break;
      await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined);
      await settleUi(page);
      await page.waitForTimeout(200);
    }
    await expect(page.locator('#reading-book-form')).toBeVisible();
    await expect(page.locator('#reading-book-title')).toBeFocused();

    // Título vacío: error de cliente, sin guardar.
    await page.locator('#reading-book-submit').click();
    await expect(page.locator('#reading-book-error')).toHaveText('Enter the book title.');
    expect(await fetchBooksDb(email), 'título vacío no guarda').toHaveLength(0);

    // Libro 1 con autor.
    const titleOne = `QA Book One ${stamp}`;
    const authorOne = `QA Author ${stamp}`;
    await page.locator('#reading-book-title').fill(titleOne);
    await page.locator('#reading-book-author').fill(authorOne);
    await page.locator('#reading-book-submit').click();
    await expect(page.locator('#reading-notice')).toHaveText('Book added.');
    await expect(page.locator('#reading-empty')).toHaveCount(0);
    const booksAfterFirst = await fetchBooksDb(email);
    expect(booksAfterFirst, 'libro 1 en BD').toHaveLength(1);
    expect(booksAfterFirst[0]).toMatchObject({ title: titleOne, author: authorOne });
    const bookOne = booksAfterFirst[0]!;
    await expect(page.locator(`li.reading-book[data-book-id="${bookOne.id}"]`)).toContainText(
      titleOne,
    );
    await settleUi(page);

    // Libro 2 sin autor (opcional) → varios libros.
    const titleTwo = `QA Book Two ${stamp}`;
    await addBookViaUi(page, { title: titleTwo });
    const books = await fetchBooksDb(email);
    expect(books, 'dos libros').toHaveLength(2);
    const bookTwo = books.find((book) => book.title === titleTwo);
    if (!bookTwo) throw new Error('Libro 2 no está en BD');
    expect(bookTwo.author, 'autor opcional → null').toBeNull();
    await expect(page.locator('li.reading-book')).toHaveCount(2);
    await expect(page.locator(`li.reading-book[data-book-id="${bookTwo.id}"]`)).toContainText(
      titleTwo,
    );
    await expect(
      page.locator(`li.reading-book[data-book-id="${bookTwo.id}"] .reading-book__author`),
    ).toHaveCount(0);

    // Un solo formulario abierto: se abre el de capítulo y su primer campo
    // (selector de libro) recibe el foco; no hay formulario de libro abierto.
    await page.locator('#reading-add-chapter').click();
    await expect(page.locator('#reading-chapter-form')).toBeVisible();
    await expect(page.locator('#reading-book-form')).toHaveCount(0);
    await expect(page.locator('#reading-chapter-book')).toBeFocused();

    // --- Capítulo 1: 150 palabras exactas, con título ---
    const passage150 = makePassage(150, `qaread${stamp}alpha`);
    await saveChapterViaUi(page, {
      bookId: bookOne.id,
      number: 1,
      title: 'QA Chapter One',
      passage: passage150,
    });
    let chapters = await fetchChaptersDb(email);
    expect(chapters, 'capítulo 1 guardado').toHaveLength(1);
    expect(chapters[0]).toMatchObject({
      bookId: bookOne.id,
      number: 1,
      title: 'QA Chapter One',
      passage: passage150,
      learnerId: bookOne.learnerId,
    });
    expect(wordCount(chapters[0]!.passage ?? ''), '150 palabras').toBe(150);
    const chapterRow = page.locator(
      `li.reading-book[data-book-id="${bookOne.id}"] li.reading-chapter[data-chapter-number="1"]`,
    );
    await expect(chapterRow).toContainText('Chapter 1');
    await expect(chapterRow.locator('.reading-chapter__title')).toHaveText('QA Chapter One');
    await settleUi(page);

    // --- Capítulo 2: 3000 palabras, sin título (opcional) ---
    await saveChapterViaUi(page, {
      bookId: bookOne.id,
      number: 2,
      passage: makePassage(3000, `qaread${stamp}beta`),
    });
    chapters = await fetchChaptersDb(email);
    expect(chapters, 'capítulo 2 guardado').toHaveLength(2);
    const chapterTwo = chapters.find((chapter) => chapter.number === 2);
    if (!chapterTwo) throw new Error('Capítulo 2 no está en BD');
    expect(chapterTwo.title, 'título de capítulo opcional → null').toBeNull();
    expect(wordCount(chapterTwo.passage ?? ''), '3000 palabras').toBe(3000);
    await expect(
      page.locator(
        `li.reading-book[data-book-id="${bookOne.id}"] li.reading-chapter[data-chapter-number="2"]`,
      ),
    ).toContainText('Chapter 2');
    await expect(
      page.locator(
        `li.reading-book[data-book-id="${bookOne.id}"] li.reading-chapter[data-chapter-number="2"] .reading-chapter__title`,
      ),
    ).toHaveCount(0);
    await settleUi(page);

    // --- 149 palabras: error de cliente, no guarda ---
    await fillChapterForm(page, {
      bookId: bookOne.id,
      number: 3,
      title: 'Too short',
      passage: makePassage(149, `qaread${stamp}gamma`),
    });
    await page.locator('#reading-chapter-submit').click();
    await expect(page.locator('#reading-chapter-error')).toHaveText(
      'Add at least 150 words. You have 149.',
    );
    expect(await fetchChaptersDb(email), '149 no guarda').toHaveLength(2);

    // --- Duplicado (servidor): copy, valores conservados y foco en el número ---
    const dupPassage = makePassage(160, `qaread${stamp}dup`);
    await page.locator('#reading-chapter-number').fill('1');
    await page.locator('#reading-chapter-title').fill('Duplicate attempt');
    await page.locator('#reading-chapter-passage').fill(dupPassage);
    await page.locator('#reading-chapter-submit').click();
    await expect(page.locator('#reading-chapter-error')).toHaveText(
      'Chapter 1 is already in this book. Choose another number.',
    );
    await expect(page.locator('#reading-chapter-number')).toHaveValue('1');
    await expect(page.locator('#reading-chapter-title')).toHaveValue('Duplicate attempt');
    await expect(page.locator('#reading-chapter-passage')).toHaveValue(dupPassage);
    await expect(page.locator('#reading-chapter-number')).toBeFocused();
    expect(await fetchChaptersDb(email), 'duplicado no guarda').toHaveLength(2);
    expect(page.url(), 'URL sin pasaje ni acción').not.toContain('qaread');
    expect(page.url()).not.toContain('addChapter');

    // --- 3001 palabras → elegir fragmento; inválidos bloquean; 2999 se guarda ---
    const passage3001 = makePassage(3001, `qaread${stamp}delta`);
    await fillChapterForm(page, {
      bookId: bookOne.id,
      number: 3,
      title: 'Fragment chapter',
      passage: passage3001,
    });
    await page.locator('#reading-chapter-submit').click();
    await expect(page.locator('#reading-fragment-step')).toBeVisible();
    await expect(page.locator('#reading-fragment-title')).toHaveText('Choose a fragment');
    await expect(page.locator('#reading-fragment-intro')).toContainText(/3,?001 words/);
    await expect(page.locator('#reading-fragment-passage')).toHaveValue(
      makePassage(3000, `qaread${stamp}delta`),
    );
    await expect(page.locator('#reading-fragment-count')).toHaveText(/3,?000 words/);
    await expect(page.locator('#reading-fragment-passage')).toBeFocused();
    await expect(page.locator('#reading-fragment-use')).toBeEnabled();
    expect(await fetchChaptersDb(email), '3001 aún no guarda').toHaveLength(2);

    // Fragmento >3000: error y botón deshabilitado.
    const overFragment = makePassage(3001, `qaread${stamp}over`);
    await page.locator('#reading-fragment-passage').fill(overFragment);
    await expect(page.locator('#reading-fragment-error')).toBeVisible();
    await expect(page.locator('#reading-fragment-error')).toContainText(/3,?001 words/);
    await expect(page.locator('#reading-fragment-error')).toContainText('3,000 or fewer');
    await expect(page.locator('#reading-fragment-use')).toBeDisabled();
    await expect(page.locator('#reading-fragment-count')).toHaveText(/3,?001 words/);

    // Fragmento <150: error y botón deshabilitado.
    const shortFragment = makePassage(149, `qaread${stamp}short`);
    await page.locator('#reading-fragment-passage').fill(shortFragment);
    await expect(page.locator('#reading-fragment-error')).toBeVisible();
    await expect(page.locator('#reading-fragment-error')).toContainText(
      'The fragment needs at least 150 words. It has 149.',
    );
    await expect(page.locator('#reading-fragment-use')).toBeDisabled();

    // Fragmento válido (2999): se habilita y se guarda solo el fragmento.
    const fragment2999 = makePassage(2999, `qaread${stamp}frag`);
    await page.locator('#reading-fragment-passage').fill(fragment2999);
    await expect(page.locator('#reading-fragment-error')).toBeHidden();
    await expect(page.locator('#reading-fragment-use')).toBeEnabled();
    await expect(page.locator('#reading-fragment-count')).toHaveText(/2,?999 words/);
    await page.locator('#reading-fragment-use').click();
    await expect(page.locator('#reading-notice')).toHaveText('Chapter added.');
    await settleUi(page);
    chapters = await fetchChaptersDb(email);
    expect(chapters, 'capítulo 3 con fragmento').toHaveLength(3);
    const chapterThree = chapters.find((chapter) => chapter.number === 3);
    if (!chapterThree) throw new Error('Capítulo 3 no está en BD');
    expect(chapterThree.passage, 'guarda el fragmento, no el original de 3001').toBe(fragment2999);
    expect(wordCount(chapterThree.passage ?? '')).toBe(2999);
    expect(chapterThree.passage).not.toContain(`qaread${stamp}delta3001`);

    // --- 4500 → fragmento; Back conserva el original íntegro; se guarda el recorte ---
    const passage4500 = makePassage(4500, `qaread${stamp}omega`);
    await fillChapterForm(page, {
      bookId: bookOne.id,
      number: 4,
      title: 'Long chapter',
      passage: passage4500,
    });
    await expect(page.locator('#reading-word-count')).toHaveText(/4,?500 words/);
    await page.locator('#reading-chapter-submit').click();
    await expect(page.locator('#reading-fragment-step')).toBeVisible();
    await expect(page.locator('#reading-fragment-intro')).toContainText(/4,?500 words/);
    await expect(page.locator('#reading-fragment-passage')).toHaveValue(
      makePassage(3000, `qaread${stamp}omega`),
    );
    // Volver atrás: el texto original sigue intacto en el formulario.
    await page.locator('#reading-fragment-back').click();
    await expect(page.locator('#reading-fragment-step')).toHaveCount(0);
    await expect(page.locator('#reading-chapter-passage')).toHaveValue(passage4500);
    await expect(page.locator('#reading-word-count')).toHaveText(/4,?500 words/);
    // Guardar de nuevo: fragmento precargado (3000) válido → guardar.
    await page.locator('#reading-chapter-submit').click();
    await expect(page.locator('#reading-fragment-step')).toBeVisible();
    await expect(page.locator('#reading-fragment-use')).toBeEnabled();
    await page.locator('#reading-fragment-use').click();
    await expect(page.locator('#reading-notice')).toHaveText('Chapter added.');
    await settleUi(page);
    chapters = await fetchChaptersDb(email);
    expect(chapters, 'capítulo 4').toHaveLength(4);
    const chapterFour = chapters.find((chapter) => chapter.number === 4);
    if (!chapterFour) throw new Error('Capítulo 4 no está en BD');
    expect(chapterFour.passage, 'original 4500 → solo primeras 3000').toBe(
      makePassage(3000, `qaread${stamp}omega`),
    );
    expect(chapterFour.passage).not.toContain(`qaread${stamp}omega4500`);
    expect(wordCount(chapterFour.passage ?? '')).toBe(3000);

    // --- Recarga: la lista está completa y no contiene ningún pasaje ---
    await page.reload();
    await waitReadingList(page);
    await expect(page.locator('li.reading-book')).toHaveCount(2);
    await expect(
      page.locator(`li.reading-book[data-book-id="${bookOne.id}"] li.reading-chapter`),
    ).toHaveCount(4);
    await expect(
      page.locator(`li.reading-book[data-book-id="${bookOne.id}"] li.reading-chapter`).first(),
    ).toContainText('Chapter 1');
    const tokens = [
      `qaread${stamp}alpha`,
      `qaread${stamp}beta`,
      `qaread${stamp}gamma`,
      `qaread${stamp}dup`,
      `qaread${stamp}delta`,
      `qaread${stamp}frag`,
      `qaread${stamp}omega`,
    ];
    await expectNoPassageTokens(page, tokens, 'A /app (lista)');
    const booksText = await page.locator('#reading-books').innerText();
    for (const token of tokens) {
      expect(booksText, `lista sin pasaje (${token})`).not.toContain(token);
    }
    const dataText = await appDataText(page);
    for (const token of tokens) {
      expect(dataText, `__data.json sin pasaje (${token})`).not.toContain(token);
    }
    expect(dataText, '__data.json sin campo passage').not.toMatch(/"passage"\s*:/);
    expect(dataText, 'el load de /app incluye los libros del actor').toContain(
      `QA Book One ${stamp}`,
    );

    // --- axe y reflow 320–1920: lista y formularios ---
    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, 'Reading now (lista)');
    }
    for (const width of [390, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoAxeViolations(page, `Reading now (lista) @${width}`);
    }
    await setViewport(page, 1280);

    // Formulario de libro abierto.
    await openBookForm(page);
    for (const width of [320, 1280]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, 'Reading now (form libro)');
    }
    for (const width of [390, 1280]) {
      await setViewport(page, width);
      await expectNoAxeViolations(page, `Reading now (form libro) @${width}`);
    }
    await page.locator('#reading-book-cancel').click();
    await expect(page.locator('#reading-book-form')).toHaveCount(0);

    // Formulario de capítulo abierto (contador + textarea).
    await fillChapterForm(page, {
      bookId: bookTwo.id,
      number: 1,
      passage: makePassage(180, `qaread${stamp}booktwo`),
    });
    for (const width of [320, 390, 1280]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, 'Reading now (form capítulo)');
    }
    for (const width of [390, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoAxeViolations(page, `Reading now (form capítulo) @${width}`);
    }
    await setViewport(page, 1280);

    // Paso fragmento abierto (pasaje >3000).
    await page.locator('#reading-chapter-passage').fill(makePassage(3001, `qaread${stamp}axe`));
    await page.locator('#reading-chapter-submit').click();
    await expect(page.locator('#reading-fragment-step')).toBeVisible();
    for (const width of [320, 390, 1280]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, 'Reading now (fragmento)');
    }
    for (const width of [390, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoAxeViolations(page, `Reading now (fragmento) @${width}`);
    }
    await setViewport(page, 1280);
    // Volver del fragmento y cancelar el borrador no guarda nada.
    await page.locator('#reading-fragment-back').click();
    await page.locator('#reading-chapter-cancel').click();
    expect(await fetchChaptersDb(email), 'cancelar no guarda').toHaveLength(4);
    expect(await fetchBooksDb(email)).toHaveLength(2);
  });

  test('privacidad ADR-010: A/B aislados, admin/tutor no ven libros ni pasaje; APIs y acciones directas sin volcar el texto; sin pasaje en URL/auditoría', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const stamp = Date.now().toString(36);
    const marker = `qasecret${stamp}`;
    const emailA = await createInvitedAccount('learner', 'h301-priv-a');
    const emailB = await createInvitedAccount('learner', 'h301-priv-b');
    const emailAdmin = await createInvitedAccount('admin', 'h301-admin');
    const emailTutor = await createInvitedAccount('tutor', 'h301-tutor');
    const contexts: BrowserContext[] = [];
    const newPage = async (): Promise<Page> => {
      const context = await browser.newContext();
      contexts.push(context);
      return await context.newPage();
    };
    try {
      // --- A registra un libro + capítulo con marcador único ---
      const pageA = await newPage();
      await completeBlock1ToToday(pageA, emailA);
      await pageA.goto('/app/read');
      await waitReadingList(pageA);
      const titleA = `QA Private A ${stamp}`;
      const authorA = `QA Author A ${stamp}`;
      const chapterTitleA = `QA Chapter A ${stamp}`;
      await addBookViaUi(pageA, { title: titleA, author: authorA });
      const bookA = (await fetchBooksDb(emailA))[0];
      if (!bookA) throw new Error('Libro de A no está en BD');
      const passageA = makePassage(160, marker);
      await saveChapterViaUi(pageA, {
        bookId: bookA.id,
        number: 3,
        title: chapterTitleA,
        passage: passageA,
      });
      const chaptersA = await fetchChaptersDb(emailA);
      expect(chaptersA, 'A: capítulo 3 guardado').toHaveLength(1);
      expect(chaptersA[0]).toMatchObject({
        bookId: bookA.id,
        number: 3,
        title: chapterTitleA,
        passage: passageA,
        learnerId: bookA.learnerId,
      });
      const tokensA = [titleA, authorA, chapterTitleA, marker];
      // A ve su libro/capítulo en la lista, pero NUNCA su pasaje en HTML/__data.
      await expect(pageA.locator(`li.reading-book[data-book-id="${bookA.id}"]`)).toContainText(
        titleA,
      );
      await expectNoPassageTokens(pageA, [marker], 'A /app');
      expect(await appDataText(pageA), 'A __data.json sin pasaje').not.toContain(marker);
      expect(await appDataText(pageA), 'A __data.json con su libro').toContain(titleA);

      // --- B (bloque 1) no ve nada de A; A no ve lo de B ---
      const pageB = await newPage();
      await completeBlock1ToToday(pageB, emailB);
      await pageB.goto('/app/read');
      await waitReadingList(pageB);
      await expect(pageB.locator('#reading-empty')).toBeVisible();
      await expect(pageB.locator('#reading-books')).toHaveCount(0);
      for (const token of tokensA) {
        expect(await pageB.content(), `B /app no ve a A (${token})`).not.toContain(token);
      }
      expect(await appDataText(pageB), 'B __data.json no ve a A').not.toContain(marker);
      for (const token of [titleA, authorA, chapterTitleA]) {
        expect(await appDataText(pageB), `B __data.json no ve ${token}`).not.toContain(token);
      }
      const titleB = `QA Private B ${stamp}`;
      await addBookViaUi(pageB, { title: titleB });
      await expect(pageB.locator('#reading-books')).toContainText(titleB);
      // A recarga: sigue sin ver lo de B.
      await pageA.reload();
      await waitReadingList(pageA);
      expect(await pageA.content(), 'A no ve el libro de B').not.toContain(titleB);
      expect(await appDataText(pageA), 'A __data.json no ve a B').not.toContain(titleB);

      // --- Acciones directas del servidor: rechazan sin volcar el pasaje ---
      const invalidDirect: Array<{
        label: string;
        action: 'addBook' | 'addChapter';
        form: Record<string, string>;
        errorCode: string;
        words?: number;
        marker: string;
      }> = [
        {
          label: 'título vacío',
          action: 'addBook',
          form: { title: '' },
          errorCode: 'book_title_required',
          marker,
        },
        {
          label: '149 palabras',
          action: 'addChapter',
          form: {
            bookId: bookA.id,
            number: '5',
            title: 'Short direct',
            passage: makePassage(149, `${marker}short`),
          },
          errorCode: 'passage_too_short',
          words: 149,
          marker: `${marker}short`,
        },
        {
          label: '3001 palabras',
          action: 'addChapter',
          form: {
            bookId: bookA.id,
            number: '6',
            title: 'Long direct',
            passage: makePassage(3001, `${marker}long`),
          },
          errorCode: 'passage_too_long',
          words: 3001,
          marker: `${marker}long`,
        },
        {
          label: '4500 palabras',
          action: 'addChapter',
          form: {
            bookId: bookA.id,
            number: '7',
            title: 'Huge direct',
            passage: makePassage(4500, `${marker}huge`),
          },
          errorCode: 'passage_too_long',
          words: 4500,
          marker: `${marker}huge`,
        },
        {
          label: 'duplicado',
          action: 'addChapter',
          form: {
            bookId: bookA.id,
            number: '3',
            title: 'Duplicate direct',
            passage: makePassage(160, `${marker}dup`),
          },
          errorCode: 'chapter_number_duplicate',
          marker: `${marker}dup`,
        },
        {
          label: 'libro ajeno/inexistente',
          action: 'addChapter',
          form: {
            bookId: randomUUID(),
            number: '8',
            title: 'Foreign book',
            passage: makePassage(160, `${marker}foreign`),
          },
          errorCode: 'book_not_found',
          marker: `${marker}foreign`,
        },
        {
          label: 'número inválido',
          action: 'addChapter',
          form: {
            bookId: bookA.id,
            number: 'abc',
            title: 'Bad number',
            passage: makePassage(160, `${marker}badnum`),
          },
          errorCode: 'chapter_number_invalid',
          marker: `${marker}badnum`,
        },
      ];
      for (const scenario of invalidDirect) {
        const result = await postAction(pageA, scenario.action, scenario.form);
        // SvelteKit responde 200 con `{type:'failure', status:400, data}` a las
        // acciones con `x-sveltekit-action`; el 400 va en el ActionResult y
        // `data` viaja serializado con devalue (se decodifica con actionData).
        expect(result.json?.type, `${scenario.label}: failure`).toBe('failure');
        expect(result.json?.status, `${scenario.label}: status 400`).toBe(400);
        const data = actionData(result.json?.data);
        expect(data.success, `${scenario.label}: success false`).toBe(false);
        expect(data.errorCode, `${scenario.label}: errorCode`).toBe(scenario.errorCode);
        if (scenario.words !== undefined) {
          expect(data.words, `${scenario.label}: words`).toBe(scenario.words);
        }
        expect(result.text, `${scenario.label}: respuesta sin pasaje`).not.toContain(
          scenario.marker,
        );
        // El código de error contiene "passage" (p. ej. passage_too_short); lo
        // que no debe aparecer es la clave `"passage"` ni el texto del pasaje.
        expect(result.text, `${scenario.label}: respuesta sin clave passage`).not.toMatch(
          /"passage"\s*:/,
        );
        expect(
          JSON.stringify(data.values ?? {}),
          `${scenario.label}: values sin pasaje`,
        ).not.toContain(scenario.marker);
      }
      // Nada de lo rechazado se guardó; URL sin rastro del pasaje.
      expect(await fetchChaptersDb(emailA), 'solo el capítulo 3 de A').toHaveLength(1);
      expect(await fetchBooksDb(emailA), 'solo el libro de A').toHaveLength(1);
      expect(pageA.url(), 'URL sin marcador').not.toContain(marker);
      expect(pageA.url()).not.toContain('passage');

      // --- admin: /admin, /account, /app (403) y APIs sin datos de A ---
      const pageAdmin = await newPage();
      await signInWithMagicLink(pageAdmin, emailAdmin);
      const adminResponse = await pageAdmin.goto('/admin');
      expect(adminResponse?.status() ?? 0, '/admin admin').toBeLessThan(400);
      for (const token of tokensA) {
        expect(await pageAdmin.content(), `/admin no ve a A (${token})`).not.toContain(token);
      }
      const adminData = await pageAdmin.request.get('/admin/__data.json');
      expect(adminData.status(), '/admin/__data.json').toBe(200);
      const adminDataText = await adminData.text();
      for (const token of tokensA) {
        expect(adminDataText, `/admin/__data.json no ve a A (${token})`).not.toContain(token);
      }
      expect(adminDataText, '/admin sin campo passage').not.toMatch(/"passage"\s*:/);
      const adminMe = await pageAdmin.request.get('/api/v1/me');
      expect(adminMe.status(), 'admin /api/v1/me').toBe(200);
      expect(JSON.stringify(await adminMe.json()), 'admin /me sin A').not.toContain(marker);
      const adminPull = await pageAdmin.request.get('/api/v1/sync/pull?cursor=0');
      expect(adminPull.status(), 'admin pull 403').toBe(403);
      expect(await adminPull.text()).not.toContain(marker);
      const adminPlan = await pageAdmin.request.get('/api/v1/plan/current');
      expect(adminPlan.status(), 'admin plan 403').toBe(403);
      await pageAdmin.goto('/account');
      for (const token of tokensA) {
        expect(await pageAdmin.content(), `/account admin no ve a A (${token})`).not.toContain(
          token,
        );
      }
      const adminAccountData = await pageAdmin.request.get('/account/__data.json');
      if (adminAccountData.status() === 200) {
        const text = await adminAccountData.text();
        for (const token of tokensA) {
          expect(text, `/account/__data.json admin (${token})`).not.toContain(token);
        }
      }
      const adminApp = await pageAdmin.goto('/app');
      expect([403, 404], 'admin /app sin acceso').toContain(adminApp?.status() ?? 0);
      for (const token of tokensA) {
        expect(await pageAdmin.content(), `/app admin (${token})`).not.toContain(token);
      }

      // --- tutor: /tutor (404), /account, /app (403) y APIs sin datos de A ---
      const pageTutor = await newPage();
      await signInWithMagicLink(pageTutor, emailTutor);
      const tutorResponse = await pageTutor.goto('/tutor');
      expect([403, 404], 'tutor /tutor sin acceso').toContain(tutorResponse?.status() ?? 0);
      for (const token of tokensA) {
        expect(await pageTutor.content(), `/tutor no ve a A (${token})`).not.toContain(token);
      }
      await pageTutor.goto('/account');
      for (const token of tokensA) {
        expect(await pageTutor.content(), `/account tutor no ve a A (${token})`).not.toContain(
          token,
        );
      }
      const tutorPull = await pageTutor.request.get('/api/v1/sync/pull?cursor=0');
      expect(tutorPull.status(), 'tutor pull 403').toBe(403);
      expect(await tutorPull.text()).not.toContain(marker);
      const tutorPlan = await pageTutor.request.get('/api/v1/plan/current');
      expect(tutorPlan.status(), 'tutor plan 403').toBe(403);
      const tutorApp = await pageTutor.goto('/app');
      expect([403, 404], 'tutor /app sin acceso').toContain(tutorApp?.status() ?? 0);
      for (const token of tokensA) {
        expect(await pageTutor.content(), `/app tutor (${token})`).not.toContain(token);
      }

      // --- APIs de aprendiz: B no ve a A; el pull de H-301 no lleva books/pasaje ---
      for (const path of [
        '/api/v1/me',
        '/api/v1/plan/current',
        '/api/v1/notifications',
        '/api/v1/sync/pull?cursor=0',
      ]) {
        const response = await pageB.request.get(path);
        expect(response.status(), `B ${path}`).toBeLessThan(400);
        const text = await response.text();
        for (const token of tokensA) {
          expect(text, `B ${path} no ve a A (${token})`).not.toContain(token);
        }
        expect(text, `B ${path} sin campo passage`).not.toMatch(/"passage"\s*:/);
        expect(text, `B ${path} sin books/chapters`).not.toContain('content.chapters');
      }
      const aPull = await pageA.request.get('/api/v1/sync/pull?cursor=0');
      expect(aPull.status(), 'A pull').toBe(200);
      const aPullText = await aPull.text();
      expect(aPullText, 'pull de H-301 no lleva el pasaje (H-305 lo hará)').not.toContain(marker);
      expect(aPullText, 'pull de H-301 no lleva books/chapters').not.toMatch(
        /"books"|"chapters"|"passage"\s*:/,
      );

      // --- BD y auditoría: solo filas propias y sin texto en audit_log ---
      expect(await fetchBooksDb(emailA)).toHaveLength(1);
      expect(await fetchBooksDb(emailB)).toHaveLength(1);
      expect(
        (await fetchBooksDb(emailB)).some((book) => book.title === titleA),
        'B no tiene libros de A',
      ).toBe(false);
      const allChaptersB = await fetchChaptersDb(emailB);
      expect(allChaptersB, 'B sin capítulos').toHaveLength(0);
      const auditA = await auditRowsForEmail(emailA);
      expect(JSON.stringify(auditA), 'audit_log de A sin pasaje').not.toContain(marker);
      expect(JSON.stringify(auditA), 'audit_log de A sin título de capítulo').not.toContain(
        chapterTitleA,
      );
    } finally {
      await cleanupReadingForEmail(emailA).catch(() => undefined);
      await cleanupReadingForEmail(emailB).catch(() => undefined);
      for (const context of contexts) await context.close().catch(() => undefined);
    }
  });
});

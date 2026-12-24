import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  READING_LIMITS,
  countPassageWords,
  parseChapterNumber,
  takePassageFragment,
} from '../../../src/lib/shared/reading';
import { contentService, pool, REPO_ROOT } from '../content/helpers';
import { acquireR1Lock, closeR1Pool } from '../r1/helpers';

/**
 * H-301 · QA de lectura privada (R2; `docs/specs/lectura-escritura.md` §2,
 * RN-87, ADR-010; card #205).
 *
 * Integración contra `TEST_DATABASE_URL` usando el servicio real
 * `contentService().reading` y SQL directo para migración/trigger/cascade:
 * - Libros/capítulos: título/autor opcionales, varios libros, orden
 *   (`createdAt DESC`; capítulos por número), límites 149/150/3000/3001/4500,
 *   número inválido/duplicado, libro/capítulo ajeno → `*_not_found` (nunca
 *   `forbidden`), `updateBook`/`updateChapterPassage`.
 * - Privacidad A/B: cada learner solo ve lo suyo; listados (`listBooks`/
 *   `getBook`) **sin `passage`**; `getChapter`/create/update del dueño sí lo
 *   devuelven; errores sin texto del pasaje; `audit_log` sin texto; SQL directo
 *   demuestra que las filas llevan el `learner_id` correcto y que el texto solo
 *   está en la fila de su dueño.
 * - BD: columnas exactas de `content.books`/`chapters`, `unique(book_id,
 *   number)`, FK `book_id` cascade / `learner_id` sin cascade, índices, triggers
 *   `sync.set_server_seq` (`server_seq` se bumpea solo), cascade al borrar libro.
 * - Fuente: `content.books`/`content.chapters` solo se referencian en el módulo
 *   content (ningún módulo/route admin/api/analytics/tutor los lee), sin
 *   `console.*` con `passage` ni `passage` en módulos ajenos a lectura.
 *
 * Fixture: dos usuarios learner propios (`qah301-…@example.test`), sin tocar
 * el catálogo ni datos de otros tests; se borran en `afterAll`. Los pasajes son
 * sintéticos (`qah301word1 …`), nunca de un libro/banco real, y no se imprimen.
 */

const reading = () => contentService().reading;

function makePassage(words: number, token = 'qah301word'): string {
  return Array.from({ length: words }, (_, index) => `${token}${index + 1}`).join(' ');
}

const users: Array<{ id: string; email: string }> = [];
let learnerA = '';
let learnerB = '';
let emailA = '';
let emailB = '';

async function createUser(label: string): Promise<{ id: string; email: string }> {
  const id = randomUUID();
  const email = `qah301-${id.slice(0, 8)}-${label}@example.test`;
  await pool.query(
    `insert into identity.users (id, email, email_verified, display_name, created_at)
     values ($1, $2, now(), 'QA H301', now())`,
    [id, email],
  );
  const user = { id, email };
  users.push(user);
  return user;
}

async function createBookFor(learnerId: string, title: string, author?: string) {
  const result = await reading().createBook(learnerId, { title, author });
  if (!result.ok) throw new Error(`No se pudo crear libro: ${result.error.code}`);
  return result.book;
}

async function createChapterFor(
  learnerId: string,
  bookId: string,
  number: number,
  passage: string,
  title?: string,
) {
  const result = await reading().createChapter(learnerId, { bookId, number, passage, title });
  if (!result.ok) throw new Error(`No se pudo crear capítulo: ${result.error.code}`);
  return result.chapter;
}

beforeAll(async () => {
  await acquireR1Lock();
  const a = await createUser('a');
  const b = await createUser('b');
  learnerA = a.id;
  learnerB = b.id;
  emailA = a.email;
  emailB = b.email;
});

afterAll(async () => {
  try {
    if (users.length > 0) {
      const ids = users.map((user) => user.id);
      await pool.query('delete from content.chapters where learner_id = any($1::uuid[])', [ids]);
      await pool.query('delete from content.books where learner_id = any($1::uuid[])', [ids]);
      await pool.query('delete from identity.users where id = any($1::uuid[])', [ids]);
    }
  } finally {
    await closeR1Pool();
    const { closeContentTest } = await import('../content/helpers');
    await closeContentTest();
  }
});

describe('H-301 · libros y capítulos (servicio content.reading)', () => {
  it('libros: título obligatorio, autor opcional, límites, varios libros, orden DESC y getBook/updateBook', async () => {
    expect(await reading().listBooks(learnerA), 'A sin libros al empezar').toEqual([]);

    // Título vacío/espacios y longitudes límite.
    const empty = await reading().createBook(learnerA, { title: '   ' });
    expect(empty).toEqual({
      ok: false,
      error: { code: 'book_title_required', field: 'title' },
    });
    const title200 = `T${'x'.repeat(199)}`;
    const maxTitle = await reading().createBook(learnerA, { title: `  ${title200}  ` });
    expect(maxTitle.ok, 'título de 200 con trim').toBe(true);
    if (!maxTitle.ok) throw new Error('title200');
    expect(maxTitle.book.title).toBe(title200);
    expect(maxTitle.book.title.length).toBe(READING_LIMITS.bookTitleMax);
    expect('passage' in maxTitle.book, 'libro sin passage').toBe(false);
    const longTitle = await reading().createBook(learnerA, { title: 'x'.repeat(201) });
    expect(longTitle).toEqual({
      ok: false,
      error: { code: 'book_title_too_long', field: 'title' },
    });
    const longAuthor = await reading().createBook(learnerA, {
      title: 'QA Author too long',
      author: 'a'.repeat(121),
    });
    expect(longAuthor).toEqual({
      ok: false,
      error: { code: 'book_author_too_long', field: 'author' },
    });
    const author120 = await reading().createBook(learnerA, {
      title: 'QA Author max',
      author: 'A'.repeat(120),
    });
    expect(author120.ok).toBe(true);
    if (author120.ok) expect(author120.book.author).toBe('A'.repeat(120));

    // Dos libros más (autor opcional, trim) y orden: más reciente primero.
    await new Promise((resolve) => setTimeout(resolve, 8));
    const first = await reading().createBook(learnerA, {
      title: '  QA Book A  ',
      author: '  QA Author A  ',
    });
    if (!first.ok) throw new Error('first');
    expect(first.book).toMatchObject({ title: 'QA Book A', author: 'QA Author A', chapters: [] });
    expect(first.book.serverSeq, 'server_seq asignado').toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(first.book.createdAt)), 'createdAt ISO').toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 8));
    const second = await reading().createBook(learnerA, { title: 'QA Book B', author: '' });
    if (!second.ok) throw new Error('second');
    expect(second.book.author, 'autor vacío → null').toBeNull();

    const books = await reading().listBooks(learnerA);
    expect(books.length, 'listado de A').toBe(4);
    expect(books[0]!.id, 'el más reciente primero').toBe(second.book.id);
    expect(books[1]!.id).toBe(first.book.id);
    // Chapter number ASC dentro del libro.
    await createChapterFor(learnerA, first.book.id, 2, makePassage(150, 'ord2'));
    await createChapterFor(learnerA, first.book.id, 1, makePassage(150, 'ord1'));
    const listed = (await reading().getBook(learnerA, first.book.id))!;
    expect(listed.chapters.map((chapter) => chapter.number), 'capítulos por número').toEqual([1, 2]);
    for (const chapter of listed.chapters) {
      expect('passage' in chapter, 'resumen de capítulo sin passage').toBe(false);
    }
    expect(JSON.stringify(books), 'listado sin pasaje').not.toContain('qah301word');
    expect(JSON.stringify(books), 'listado sin clave passage').not.toMatch(/"passage"\s*:/);

    // getBook: propio con capítulos; ajeno/inexistente → null.
    expect((await reading().getBook(learnerA, first.book.id))?.title).toBe('QA Book A');
    expect(await reading().getBook(learnerB, first.book.id), 'B no ve libro de A').toBeNull();
    expect(await reading().getBook(learnerA, randomUUID())).toBeNull();

    // updateBook: trim, autor vacío → null, longitudes, ajeno → book_not_found.
    const updated = await reading().updateBook(learnerA, first.book.id, {
      title: '  QA Book A editado  ',
      author: '   ',
    });
    if (!updated.ok) throw new Error('update');
    expect(updated.book).toMatchObject({ title: 'QA Book A editado', author: null });
    expect(updated.book.serverSeq, 'update bumpea server_seq').toBeGreaterThan(
      first.book.serverSeq,
    );
    expect(
      await reading().updateBook(learnerA, first.book.id, { title: '' }),
    ).toEqual({ ok: false, error: { code: 'book_title_required', field: 'title' } });
    const foreignBook = await reading().updateBook(learnerB, first.book.id, {
      title: 'Hack',
    });
    expect(foreignBook, 'libro ajeno → book_not_found (no forbidden)').toMatchObject({
      ok: false,
      error: { code: 'book_not_found' },
    });
    expect(JSON.stringify(foreignBook)).not.toContain('QA Book');
    expect(await reading().getBook(learnerA, first.book.id)).toMatchObject({
      title: 'QA Book A editado',
    });
  });

  it('capítulos: 149/150/3000/3001/4500, conteo con espacios/saltos, número inválido/duplicado, título y actualización de pasaje', async () => {
    const book = await createBookFor(learnerA, 'QA Chapters Book');
    const otherBook = await createBookFor(learnerA, 'QA Chapters Other');

    // 149 → passage_too_short (words/min), sin tocar BD y sin texto en el error.
    const shortPassage = makePassage(149, 'short149');
    const short = await reading().createChapter(learnerA, {
      bookId: book.id,
      number: 1,
      passage: shortPassage,
      title: 'Corta',
    });
    expect(short, '149 rechazado').toMatchObject({
      ok: false,
      error: { code: 'passage_too_short', field: 'passage', words: 149, min: 150 },
    });
    expect(JSON.stringify(short), 'error sin pasaje').not.toContain('short149');
    expect((await reading().getBook(learnerA, book.id))!.chapters, '149 no crea').toHaveLength(0);

    // 150 exactas → creado; detalle del dueño con pasaje; listado sin pasaje.
    const passage150 = makePassage(150, 'ok150');
    const ch150 = await createChapterFor(learnerA, book.id, 1, passage150, '  Capítulo uno  ');
    expect(ch150).toMatchObject({
      bookId: book.id,
      number: 1,
      title: 'Capítulo uno',
      passage: passage150,
    });
    expect(ch150.serverSeq, 'server_seq capítulo').toBeGreaterThan(0);
    const own = await reading().getChapter(learnerA, ch150.id);
    expect(own, 'getChapter del dueño incluye pasaje').toMatchObject({ passage: passage150 });
    const summary = (await reading().getBook(learnerA, book.id))!.chapters[0]!;
    expect('passage' in summary, 'resumen sin passage').toBe(false);

    // 3000 OK; 3001 y 4500 → passage_too_long (words/max), sin guardar ni eco.
    const passage3000 = makePassage(3000, 'ok3000');
    const ch3000 = await createChapterFor(learnerA, book.id, 2, passage3000);
    expect(countPassageWords(ch3000.passage)).toBe(3000);
    expect(ch3000.passage).toBe(passage3000);
    for (const [number, words, token] of [
      [3, 3001, 'long3001'],
      [4, 4500, 'long4500'],
    ] as const) {
      const longPassage = makePassage(words, token);
      const result = await reading().createChapter(learnerA, {
        bookId: book.id,
        number,
        passage: longPassage,
      });
      expect(result, `${words} rechazado`).toMatchObject({
        ok: false,
        error: { code: 'passage_too_long', field: 'passage', words, max: 3000 },
      });
      expect(JSON.stringify(result), `${words}: error sin pasaje`).not.toContain(token);
    }
    expect((await reading().getBook(learnerA, book.id))!.chapters, 'solo 2 capítulos').toHaveLength(2);

    // Mismo conteo con espacios múltiples/saltos; se guarda trim (interior intacto).
    const spaced = `   ${Array.from({ length: 150 }, (_, i) => `sp${i + 1}`).join('\n\t  ')}   `;
    expect(countPassageWords(spaced), 'conteo compartido').toBe(150);
    const spacedChapter = await createChapterFor(learnerA, book.id, 5, spaced);
    expect(spacedChapter.passage, 'trim en extremos, interior preservado').toBe(spaced.trim());
    expect(spacedChapter.passage).toContain('\n\t  ');
    // 149 con espacios múltiples sigue siendo 149.
    const shortSpaced = Array.from({ length: 149 }, (_, i) => `s${i + 1}`).join('   ');
    const shortResult = await reading().createChapter(learnerA, {
      bookId: book.id,
      number: 6,
      passage: shortSpaced,
    });
    expect(shortResult).toMatchObject({
      ok: false,
      error: { code: 'passage_too_short', words: 149 },
    });

    // Pasaje no-string → invalid_passage; título demasiado largo → chapter_title_too_long.
    const notString = await reading().createChapter(learnerA, {
      bookId: book.id,
      number: 7,
      passage: null as unknown as string,
    });
    expect(notString).toEqual({ ok: false, error: { code: 'invalid_passage', field: 'passage' } });
    expect(
      await reading().createChapter(learnerA, {
        bookId: book.id,
        number: 7,
        passage: makePassage(150, 'titlelong'),
        title: 't'.repeat(201),
      }),
    ).toEqual({ ok: false, error: { code: 'chapter_title_too_long', field: 'title' } });

    // Número: inválidos; 1.5/0/-1; duplicado en el libro; mismo número en otro libro OK.
    for (const invalid of [0, -1, 1.5, Number.NaN, 2147483648]) {
      const result = await reading().createChapter(learnerA, {
        bookId: book.id,
        number: invalid,
        passage: makePassage(150, 'badnum'),
      });
      expect(result, `number ${String(invalid)}`).toMatchObject({
        ok: false,
        error: { code: 'chapter_number_invalid', field: 'number' },
      });
    }
    const duplicatePassage = makePassage(160, 'duppass');
    const duplicate = await reading().createChapter(learnerA, {
      bookId: book.id,
      number: 1,
      title: 'Duplicado',
      passage: duplicatePassage,
    });
    expect(duplicate, 'capítulo duplicado').toMatchObject({
      ok: false,
      error: { code: 'chapter_number_duplicate' },
    });
    expect(JSON.stringify(duplicate), 'error duplicado sin pasaje').not.toContain('duppass');
    expect(
      (await reading().getBook(learnerA, book.id))!.chapters.some((c) => c.number === 1),
      'el 1 sigue siendo el original',
    ).toBe(true);
    const sameNumberOtherBook = await createChapterFor(learnerA, otherBook.id, 1, makePassage(151, 'other'));
    expect(sameNumberOtherBook.number).toBe(1);

    // Libro inexistente/ajeno → book_not_found; B en libro de A → book_not_found.
    for (const [who, bookId] of [
      [learnerA, randomUUID()],
      [learnerB, book.id],
    ] as const) {
      const foreign = await reading().createChapter(who, {
        bookId,
        number: 9,
        passage: makePassage(160, 'foreignpass'),
      });
      expect(foreign, 'libro inexistente/ajeno').toMatchObject({
        ok: false,
        error: { code: 'book_not_found' },
      });
      expect(JSON.stringify(foreign), 'sin forbidden ni pasaje').not.toMatch(
        /forbidden|foreignpass/i,
      );
    }

    // getChapter: ajeno/inexistente → null; updateChapterPassage: límites y ajeno.
    expect(await reading().getChapter(learnerB, ch150.id), 'B no ve capítulo de A').toBeNull();
    expect(await reading().getChapter(learnerA, randomUUID())).toBeNull();
    const updateShort = await reading().updateChapterPassage(learnerA, ch150.id, {
      passage: makePassage(149, 'upshort'),
    });
    expect(updateShort).toMatchObject({
      ok: false,
      error: { code: 'passage_too_short', words: 149 },
    });
    expect(JSON.stringify(updateShort)).not.toContain('upshort');
    const updateLong = await reading().updateChapterPassage(learnerA, ch150.id, {
      passage: makePassage(3001, 'uplong'),
    });
    expect(updateLong).toMatchObject({
      ok: false,
      error: { code: 'passage_too_long', words: 3001, max: 3000 },
    });
    expect((await reading().getChapter(learnerA, ch150.id))!.passage, 'pasaje intacto').toBe(
      passage150,
    );
    const newPassage = makePassage(155, 'upnew');
    const updatedPassage = await reading().updateChapterPassage(learnerA, ch150.id, {
      passage: `  ${newPassage}  `,
    });
    if (!updatedPassage.ok) throw new Error('updateChapterPassage');
    expect(updatedPassage.chapter.passage).toBe(newPassage);
    expect(updatedPassage.chapter.serverSeq, 'update bumpea server_seq').toBeGreaterThan(
      ch150.serverSeq,
    );
    expect((await reading().getChapter(learnerA, ch150.id))!.passage).toBe(newPassage);
    expect(
      await reading().updateChapterPassage(learnerB, ch150.id, { passage: makePassage(160, 'hack') }),
    ).toMatchObject({ ok: false, error: { code: 'chapter_not_found' } });
    expect(
      await reading().updateChapterPassage(learnerA, randomUUID(), { passage: makePassage(160, 'nope') }),
    ).toMatchObject({ ok: false, error: { code: 'chapter_not_found' } });

    // Utilidades compartidas (mismo criterio UI/servidor).
    const long = makePassage(4500, 'frag');
    expect(takePassageFragment(long), 'recorte a 3000').toBe(makePassage(3000, 'frag'));
    expect(takePassageFragment(makePassage(150, 'frag')), 'si cabe no recorta').toBe(
      makePassage(150, 'frag'),
    );
    expect(parseChapterNumber('01')).toBe(1);
    for (const raw of ['0', '-1', '1.5', '1e3', 'abc', '', '2147483648']) {
      expect(parseChapterNumber(raw), `parseChapterNumber(${raw})`).toBeNull();
    }
  });

  it('privacidad A/B: cada learner solo ve lo suyo, listados sin pasaje, errores sin texto y audit_log sin el pasaje', async () => {
    const markerA = `qah301secretA${learnerA.slice(0, 8)}`;
    const markerB = `qah301secretB${learnerB.slice(0, 8)}`;
    const bookA = await createBookFor(learnerA, 'QA Private A');
    const chapterA = await createChapterFor(
      learnerA,
      bookA.id,
      3,
      makePassage(160, markerA),
      'QA Private Chapter A',
    );
    const bookB = await createBookFor(learnerB, 'QA Private B');
    const chapterB = await createChapterFor(
      learnerB,
      bookB.id,
      1,
      makePassage(160, markerB),
      'QA Private Chapter B',
    );

    const booksA = await reading().listBooks(learnerA);
    const booksB = await reading().listBooks(learnerB);
    expect(booksA.map((book) => book.id), 'A solo ve lo suyo').not.toContain(bookB.id);
    expect(booksB.map((book) => book.id), 'B solo ve lo suyo').not.toContain(bookA.id);
    expect(booksA.some((book) => book.id === bookA.id)).toBe(true);
    expect(booksB.some((book) => book.id === bookB.id)).toBe(true);
    for (const [label, books] of [
      ['A', booksA],
      ['B', booksB],
    ] as const) {
      const json = JSON.stringify(books);
      expect(json, `${label}: listado sin markerA`).not.toContain(markerA);
      expect(json, `${label}: listado sin markerB`).not.toContain(markerB);
      expect(json, `${label}: sin clave passage`).not.toMatch(/"passage"\s*:/);
      expect(json, `${label}: sin capítulos ajenos`).not.toContain(
        label === 'A' ? chapterB.id : chapterA.id,
      );
    }
    expect(await reading().getBook(learnerA, bookB.id), 'A no ve libro de B').toBeNull();
    expect(await reading().getBook(learnerB, bookA.id), 'B no ve libro de A').toBeNull();
    expect(await reading().getChapter(learnerA, chapterB.id), 'A no ve capítulo de B').toBeNull();
    expect(await reading().getChapter(learnerB, chapterA.id), 'B no ve capítulo de A').toBeNull();

    // Operaciones cruzadas: mismo error que "no existe", sin pasaje ni forbidden.
    const crossUpdates = [
      await reading().updateBook(learnerB, bookA.id, { title: 'QA Hijack' }),
      await reading().updateBook(learnerA, randomUUID(), { title: 'QA Hijack' }),
      await reading().updateChapterPassage(learnerB, chapterA.id, {
        passage: makePassage(160, 'hijack'),
      }),
      await reading().updateChapterPassage(learnerA, randomUUID(), {
        passage: makePassage(160, 'hijack'),
      }),
    ];
    expect(crossUpdates[0]).toMatchObject({ ok: false, error: { code: 'book_not_found' } });
    expect(crossUpdates[1]).toMatchObject({ ok: false, error: { code: 'book_not_found' } });
    expect(crossUpdates[2]).toMatchObject({ ok: false, error: { code: 'chapter_not_found' } });
    expect(crossUpdates[3]).toMatchObject({ ok: false, error: { code: 'chapter_not_found' } });
    for (const result of crossUpdates) {
      expect(JSON.stringify(result), 'cruzado sin pasaje ni forbidden').not.toMatch(
        /qah301secret|hijack|forbidden/i,
      );
    }

    // SQL directo: solo la fila de su dueño contiene cada pasaje; learner_id correcto.
    const chapterRows = await pool.query<{
      id: string;
      book_id: string;
      learner_id: string;
      passage: string;
    }>('select id, book_id, learner_id, passage from content.chapters where id = any($1::uuid[])', [
      [chapterA.id, chapterB.id],
    ]);
    const rowA = chapterRows.rows.find((row) => row.id === chapterA.id)!;
    const rowB = chapterRows.rows.find((row) => row.id === chapterB.id)!;
    expect(rowA).toMatchObject({ book_id: bookA.id, learner_id: learnerA, passage: chapterA.passage });
    expect(rowB).toMatchObject({ book_id: bookB.id, learner_id: learnerB, passage: chapterB.passage });
    const markerInOther = await pool.query<{ count: string }>(
      `select count(*) from content.chapters
        where passage like $1 and learner_id <> $2`,
      [`%${markerA}%`, learnerA],
    );
    expect(Number(markerInOther.rows[0]!.count), 'el pasaje de A solo está en filas de A').toBe(0);
    const bookRows = await pool.query<{ id: string; learner_id: string; title: string }>(
      'select id, learner_id, title from content.books where id = any($1::uuid[])',
      [[bookA.id, bookB.id]],
    );
    expect(bookRows.rows.find((row) => row.id === bookA.id)).toMatchObject({
      learner_id: learnerA,
      title: 'QA Private A',
    });
    expect(bookRows.rows.find((row) => row.id === bookB.id)).toMatchObject({
      learner_id: learnerB,
      title: 'QA Private B',
    });

    // audit_log sin pasaje (las acciones de lectura no auditan el texto).
    const audit = await pool.query<{ count: string }>(
      `select count(*) from public.audit_log
        where details::text like $1 or details::text like $2`,
      [`%${markerA}%`, `%${markerB}%`],
    );
    expect(Number(audit.rows[0]!.count), 'audit_log sin pasaje').toBe(0);
  });

  it('BD: migración 0011 (columnas, unique, FKs, índices, triggers server_seq, cascade)', async () => {
    const columns = async (table: string) => {
      const result = await pool.query<{ column_name: string }>(
        `select column_name from information_schema.columns
          where table_schema = 'content' and table_name = $1
          order by column_name`,
        [table],
      );
      return result.rows.map((row) => row.column_name);
    };
    expect(await columns('books')).toEqual([
      'author',
      'created_at',
      'id',
      'learner_id',
      'server_seq',
      'title',
    ]);
    expect(await columns('chapters')).toEqual([
      'book_id',
      'created_at',
      'id',
      'learner_id',
      'number',
      'passage',
      'server_seq',
      'title',
    ]);

    // unique(book_id, number), FK cascade de book_id y sin cascade en learner_id.
    const constraints = await pool.query<{
      conname: string;
      contype: string;
      confdeltype: string | null;
      def: string;
    }>(
      `select c.conname, c.contype, c.confdeltype, pg_get_constraintdef(c.oid) as def
         from pg_constraint c
         join pg_class t on t.oid = c.conrelid
         join pg_namespace n on n.oid = t.relnamespace
        where n.nspname = 'content' and t.relname = 'chapters'`,
    );
    const uniqueDef = constraints.rows.find((row) => row.contype === 'u')?.def ?? '';
    expect(uniqueDef, 'unique(book_id, number)').toMatch(/UNIQUE \(book_id, number\)/);
    const chapterBookFk = constraints.rows.find(
      (row) => row.contype === 'f' && /\(book_id\)/.test(row.def),
    );
    expect(chapterBookFk?.confdeltype, 'chapters.book_id ON DELETE CASCADE').toBe('c');
    const bookFks = await pool.query<{ confdeltype: string; def: string }>(
      `select c.confdeltype, pg_get_constraintdef(c.oid) as def
         from pg_constraint c join pg_class t on t.oid = c.conrelid
         join pg_namespace n on n.oid = t.relnamespace
        where n.nspname = 'content' and t.relname = 'books' and c.contype = 'f'`,
    );
    const learnerFk = bookFks.rows.find((row) => /\(learner_id\)/.test(row.def));
    expect(learnerFk?.confdeltype, 'books.learner_id sin cascade (NO ACTION)').toBe('a');
    const chaptersLearnerFk = constraints.rows.find(
      (row) => row.contype === 'f' && /\(learner_id\)/.test(row.def),
    );
    expect(chaptersLearnerFk, 'chapters.learner_id sin FK (según modelo)').toBeUndefined();

    // Índices learner+server_seq.
    const indexes = await pool.query<{ tablename: string; indexname: string; indexdef: string }>(
      `select tablename, indexname, indexdef from pg_indexes
        where schemaname = 'content' and tablename in ('books', 'chapters')`,
    );
    expect(indexes.rows.some((row) => /\(learner_id, server_seq\)/.test(row.indexdef))).toBe(true);
    expect(
      indexes.rows.some(
        (row) => row.tablename === 'chapters' && /\(learner_id, server_seq\)/.test(row.indexdef),
      ),
    ).toBe(true);

    // Triggers de server_seq y su comportamiento (INSERT/UPDATE lo bumpean).
    const triggers = await pool.query<{ tgname: string }>(
      `select tg.tgname from pg_trigger tg
         join pg_class t on t.oid = tg.tgrelid
         join pg_namespace n on n.oid = t.relnamespace
        where n.nspname = 'content' and t.relname in ('books', 'chapters') and not tg.tgisinternal`,
    );
    const triggerNames = triggers.rows.map((row) => row.tgname);
    expect(triggerNames).toContain('books_set_server_seq');
    expect(triggerNames).toContain('chapters_set_server_seq');

    const bookId = randomUUID();
    const inserted = await pool.query<{ server_seq: string }>(
      `insert into content.books (id, learner_id, title)
       values ($1, $2, 'QA Trigger Book') returning server_seq::text as server_seq`,
      [bookId, learnerA],
    );
    const seq1 = Number(inserted.rows[0]!.server_seq);
    expect(seq1, 'INSERT asigna server_seq').toBeGreaterThan(0);
    const updated = await pool.query<{ server_seq: string }>(
      `update content.books set title = 'QA Trigger Book 2' where id = $1
       returning server_seq::text as server_seq`,
      [bookId],
    );
    const seq2 = Number(updated.rows[0]!.server_seq);
    expect(seq2, 'UPDATE bumpea server_seq').toBeGreaterThan(seq1);

    // unique(book_id, number) a nivel BD.
    await pool.query(
      `insert into content.chapters (id, book_id, learner_id, number, title, passage)
       values ($1, $2, $3, 1, null, $4)`,
      [randomUUID(), bookId, learnerA, makePassage(150, 'trig')],
    );
    await expect(
      pool.query(
        `insert into content.chapters (id, book_id, learner_id, number, title, passage)
         values ($1, $2, $3, 1, null, $4)`,
        [randomUUID(), bookId, learnerA, makePassage(150, 'trig2')],
      ),
      'unique(book_id, number) en BD',
    ).rejects.toThrow(/duplicate key|unique/i);

    // Cascade: borrar libro borra sus capítulos.
    const cascade = await pool.query<{ count: string }>(
      'select count(*) from content.chapters where book_id = $1',
      [bookId],
    );
    expect(Number(cascade.rows[0]!.count)).toBeGreaterThan(0);
    await pool.query('delete from content.books where id = $1', [bookId]);
    const afterCascade = await pool.query<{ count: string }>(
      'select count(*) from content.chapters where book_id = $1',
      [bookId],
    );
    expect(Number(afterCascade.rows[0]!.count), 'cascade de capítulos').toBe(0);
  });

  it('fuente: books/chapters solo en el módulo content; sin pasaje en módulos ajenos, admin/api ni logs', async () => {
    function walk(dir: string): string[] {
      const files: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walk(full));
        else if (/\.(ts|svelte)$/.test(entry.name)) files.push(full);
      }
      return files;
    }
    const srcFiles = walk(path.join(REPO_ROOT, 'src'));
    const scriptFiles = walk(path.join(REPO_ROOT, 'scripts'));
    const rel = (file: string) => path.relative(REPO_ROOT, file).replace(/\\/g, '/');
    const read = (file: string) => fs.readFileSync(file, 'utf8');

    // 1) Acceso SQL/Drizzle a content.books/chapters solo en el módulo content
    //    (se permiten comentarios/tipos en ports/shared/rutas de lectura).
    const tableRef = /content\.(books|chapters)|from\s*\(\s*(books|chapters)\s*\)|\b(books|chapters)\s*,\s*$/;
    const allowedTableRefs = [
      'src/lib/server/modules/content/',
      'src/lib/server/ports/content.ts',
      'src/lib/server/content.ts',
      'src/lib/shared/reading.ts',
      'src/lib/client/reading.ts',
      'src/lib/components/reading/',
      'src/routes/app/',
      'src/lib/i18n/'
    ];
    for (const file of [...srcFiles, ...scriptFiles]) {
      const relPath = rel(file);
      if (allowedTableRefs.some((prefix) => relPath.startsWith(prefix))) continue;
      const content = read(file);
      // Nombres de tabla literales (SQL) fuera del allowlist de lectura → fallo.
      if (/content\.(books|chapters)\b/.test(content)) {
        throw new Error(`${relPath}: referencia a content.books/chapters fuera del módulo content`);
      }
    }
    // Ningún otro módulo importa las tablas `books`/`chapters` del schema de content.
    const otherModules = [
      'sync',
      'planning',
      'assessment',
      'learner',
      'identity',
      'notifications',
      'activities'
    ];
    for (const moduleName of otherModules) {
      const dir = path.join(REPO_ROOT, 'src/lib/server/modules', moduleName);
      if (!fs.existsSync(dir)) continue;
      for (const file of walk(dir)) {
        const content = read(file);
        if (/content\.(books|chapters)\b/.test(content)) {
          throw new Error(`${rel(file)}: ${moduleName} lee content.books/chapters`);
        }
        if (/import[^;]*\b(books|chapters)\b[^;]*from/i.test(content)) {
          throw new Error(`${rel(file)}: ${moduleName} importa tablas de lectura`);
        }
      }
    }
    // Admin/api/account/tutor/analytics: sin content.books/chapters.
    for (const dir of ['src/routes/admin', 'src/routes/api', 'src/routes/account', 'src/routes/tutor']) {
      const full = path.join(REPO_ROOT, dir);
      if (!fs.existsSync(full)) continue;
      for (const file of walk(full)) {
        if (/content\.(books|chapters)\b/.test(read(file))) {
          throw new Error(`${rel(file)}: ruta no-learner lee content.books/chapters`);
        }
      }
    }

    // 2) `tableRef` (por si se usa el símbolo de tabla) no aparece en módulos ajenos.
    for (const moduleName of otherModules) {
      const dir = path.join(REPO_ROOT, 'src/lib/server/modules', moduleName);
      if (!fs.existsSync(dir)) continue;
      for (const file of walk(dir)) {
        if (tableRef.test(read(file))) {
          throw new Error(`${rel(file)}: posible lectura de books/chapters en ${moduleName}`);
        }
      }
    }

    // 3) `passage` (texto del libro) no aparece en módulos ajenos a lectura,
    //    ni en admin/account, ni en scripts, ni en console.* del servidor.
    //    (assessment queda fuera: H-107 usa el "passage" del banco C-01 de
    //    Reading Part 5, no el libro del estudiante; y su acceso a
    //    content.books/chapters ya está prohibido arriba.)
    const passageForbiddenDirs = [
      'src/lib/server/modules/sync',
      'src/lib/server/modules/planning',
      'src/lib/server/modules/learner',
      'src/lib/server/modules/identity',
      'src/lib/server/modules/notifications',
      'src/lib/server/modules/activities',
      'src/routes/admin',
      'src/routes/account',
      'scripts'
    ];
    for (const dir of passageForbiddenDirs) {
      const full = path.join(REPO_ROOT, dir);
      if (!fs.existsSync(full)) continue;
      for (const file of walk(full)) {
        if (/\bpassage\b/i.test(read(file))) {
          throw new Error(`${rel(file)}: passage en un módulo/ruta que no es lectura (${dir})`);
        }
      }
    }
    for (const file of srcFiles) {
      const content = read(file);
      for (const line of content.split(/\r?\n/)) {
        if (/console\.(log|info|warn|error|debug)\s*\(/.test(line) && /\bpassage\b/i.test(line)) {
          throw new Error(`${rel(file)}: console.* con passage`);
        }
      }
    }
    // 4) El load de /app no selecciona passage: solo pasa libros del servicio.
    const appServer = read(path.join(REPO_ROOT, 'src/routes/app/+page.server.ts'));
    expect(appServer, 'load de /app sin SQL de chapters/passage').not.toMatch(
      /content\.(books|chapters)|select[^;]*passage/i,
    );
    // 5) Admin/analytics/tutor: no hay ruta de analytics y /tutor no existe aún;
    //    el banco (content) no lee libros: `content:validate` no los toca.
    expect(fs.existsSync(path.join(REPO_ROOT, 'src/routes/tutor'))).toBe(false);
    const validateScript = fs.existsSync(path.join(REPO_ROOT, 'scripts/content-validate.ts'))
      ? read(path.join(REPO_ROOT, 'scripts/content-validate.ts'))
      : '';
    expect(validateScript, 'content:validate no toca books/chapters/passage').not.toMatch(
      /content\.(books|chapters)|\bpassage\b/i,
    );
    // 6) El texto no se audita: ninguna llamada de audit con passage en src.
    for (const file of srcFiles) {
      const content = read(file);
      if (/\baudit\w*\s*\([^;]*passage/is.test(content) || /passage[^;]{0,80}\baudit/is.test(content)) {
        throw new Error(`${rel(file)}: audit con passage`);
      }
    }
    // Sanity: el allowlist de content sí contiene las tablas (evita un test vacío).
    const contentRepo = read(
      path.join(REPO_ROOT, 'src/lib/server/modules/content/infrastructure/reading.ts'),
    );
    expect(contentRepo, 'repo de reading consulta content.books/chapters').toMatch(
      /content\.(books|chapters)/,
    );
    expect(emailA).not.toBe(emailB);
  });
});

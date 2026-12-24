/**
 * H-301 · Lectura privada (servicio + BD de tests).
 *
 * Cubre: crear libro/capítulo, límites 149/150/3000/3001/4500, título/autor/
 * number, duplicado (book_id, number), varios libros y orden, A/B por servicio
 * (listados vacíos/ajenos → null o *_not_found), listados sin `passage` y SQL
 * de listado sin la columna, `getChapter`/`updateBook`/`updateChapterPassage`,
 * errores sin texto del pasaje, trigger `sync.server_seq`/columnas de la
 * migración `0011`, FK/cascade. Usa SOLO `TEST_DATABASE_URL` (helpers) y crea
 * dos usuarios de identity temporales para las FK; los limpia al terminar.
 * Sin ítems/claves; nunca imprime el pasaje.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	PHAVE_JSON,
	acquireContentTestLock,
	closeContentTest,
	contentService,
	db,
	pool,
	resetContentTables
} from './helpers';
import { importPhaveFromFile } from '../../../src/lib/server/modules/content/infrastructure/phave';

interface Learner {
	id: string;
	email: string;
}

const createdEmails: string[] = [];

async function makeLearner(label: string): Promise<Learner> {
	const id = randomUUID();
	const email = `h301-${label}-${id.slice(0, 8)}@example.test`;
	await pool.query('insert into identity.users (id, email, display_name) values ($1, $2, $3)', [
		id,
		email,
		`H301 ${label}`
	]);
	createdEmails.push(email);
	return { id, email };
}

/** Texto de exactamente `n` palabras con un marcador irrepetible. */
function passageWords(n: number, marker = 'h301marker'): string {
	return Array.from({ length: n }, (_, index) => (index === 0 ? marker : `w${index + 1}`)).join(
		' '
	);
}

async function chapterCount(learnerId: string): Promise<number> {
	const { rows } = await pool.query<{ n: number }>(
		'select count(*)::int as n from content.chapters where learner_id = $1',
		[learnerId]
	);
	return rows[0]?.n ?? 0;
}

async function bookAndChapter(
	learnerId: string,
	passage = passageWords(150, 'h301marker-base')
): Promise<{ bookId: string; chapterId: string }> {
	const svc = contentService().reading;
	const book = await svc.createBook(learnerId, { title: 'Base book' });
	if (!book.ok) throw new Error('expected book');
	const chapter = await svc.createChapter(learnerId, {
		bookId: book.book.id,
		number: 1,
		title: 'Base chapter',
		passage
	});
	if (!chapter.ok) throw new Error('expected chapter');
	return { bookId: book.book.id, chapterId: chapter.chapter.id };
}

let learnerA: Learner;
let learnerB: Learner;

beforeAll(async () => {
	await acquireContentTestLock();
});

beforeEach(async () => {
	await resetContentTables();
	// Un learner por test (emails únicos); se borran todos en afterAll.
	learnerA = await makeLearner('a');
	learnerB = await makeLearner('b');
});

afterAll(async () => {
	try {
		// Baseline para archivos posteriores: PHaVE + release; C-08/lectura vacíos.
		await resetContentTables();
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await contentService().releases.ensure();
	} finally {
		if (createdEmails.length > 0) {
			await pool.query('delete from identity.users where email = any($1::text[])', [
				createdEmails
			]);
		}
		await closeContentTest();
	}
});

describe('H-301 · libros y capítulos del learner', () => {
	it('crea libro y capítulo, lista sin pasaje, obtiene el capítulo propio y actualiza', async () => {
		const svc = contentService({ now: new Date('2030-01-01T10:00:00.000Z') }).reading;
		const created = await svc.createBook(learnerA.id, {
			title: '  Book One  ',
			author: '  Author One  '
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const book = created.book;
		expect(book).toMatchObject({
			title: 'Book One',
			author: 'Author One',
			createdAt: '2030-01-01T10:00:00.000Z',
			chapters: []
		});
		expect(book.id).toMatch(/^[0-9a-f-]{36}$/);
		expect(typeof book.serverSeq).toBe('number');
		expect(book.serverSeq).toBeGreaterThan(0);

		const text = passageWords(150, 'h301marker-one');
		const chapterResult = await svc.createChapter(learnerA.id, {
			bookId: book.id,
			number: 1,
			title: '  Chapter One  ',
			passage: `  ${text}  `
		});
		expect(chapterResult.ok).toBe(true);
		if (!chapterResult.ok) return;
		expect(chapterResult.chapter).toMatchObject({
			bookId: book.id,
			number: 1,
			title: 'Chapter One',
			passage: text
		});
		expect(chapterResult.chapter.serverSeq).toBeGreaterThan(book.serverSeq);
		const chapterId = chapterResult.chapter.id;

		// Listado del learner: capítulos sin `passage` (ni la propiedad ni el texto).
		const books = await svc.listBooks(learnerA.id);
		expect(books).toHaveLength(1);
		expect(books[0]!.chapters).toHaveLength(1);
		expect(books[0]!.chapters[0]).toMatchObject({
			id: chapterId,
			bookId: book.id,
			number: 1,
			title: 'Chapter One'
		});
		expect('passage' in books[0]!.chapters[0]!).toBe(false);
		expect(JSON.stringify(books)).not.toContain('h301marker-one');

		const ownBook = await svc.getBook(learnerA.id, book.id);
		expect(ownBook?.chapters).toHaveLength(1);
		expect('passage' in ownBook!.chapters[0]!).toBe(false);
		expect(JSON.stringify(ownBook)).not.toContain('h301marker-one');

		// `getChapter` (dueño) sí devuelve el pasaje.
		const detail = await svc.getChapter(learnerA.id, chapterId);
		expect(detail?.passage).toBe(text);

		// Actualizar pasaje: valida, guarda trim, bumpea server_seq y no toca otros campos.
		const updatedText = passageWords(160, 'h301marker-updated');
		const updatedChapter = await svc.updateChapterPassage(learnerA.id, chapterId, {
			passage: `  ${updatedText}  `
		});
		expect(updatedChapter.ok).toBe(true);
		if (!updatedChapter.ok) return;
		expect(updatedChapter.chapter).toMatchObject({
			id: chapterId,
			number: 1,
			title: 'Chapter One',
			passage: updatedText
		});
		expect(updatedChapter.chapter.serverSeq).toBeGreaterThan(
			chapterResult.chapter.serverSeq
		);
		expect((await svc.getChapter(learnerA.id, chapterId))?.passage).toBe(updatedText);
		expect(JSON.stringify(await svc.listBooks(learnerA.id))).not.toContain('h301marker-updated');

		// Actualizar libro (title/author; author vacío → null); devuelve capítulos sin pasaje.
		const renamed = await svc.updateBook(learnerA.id, book.id, {
			title: '  Renamed  ',
			author: ''
		});
		expect(renamed.ok).toBe(true);
		if (!renamed.ok) return;
		expect(renamed.book).toMatchObject({ id: book.id, title: 'Renamed', author: null });
		expect(renamed.book.serverSeq).toBeGreaterThan(book.serverSeq);
		expect(renamed.book.chapters).toHaveLength(1);
		expect('passage' in renamed.book.chapters[0]!).toBe(false);
		expect((await svc.getBook(learnerA.id, book.id))?.title).toBe('Renamed');
	});

	it('límites del pasaje: 149/150/3000/3001/4500; errores con words y sin texto; no inserta al fallar', async () => {
		const svc = contentService().reading;
		const book = await svc.createBook(learnerA.id, { title: 'Limits' });
		if (!book.ok) throw new Error('expected book');
		const bookId = book.book.id;

		const short = await svc.createChapter(learnerA.id, {
			bookId,
			number: 1,
			passage: passageWords(149, 'h301secret-short')
		});
		expect(short.ok).toBe(false);
		if (!short.ok) {
			expect(short.error).toEqual({
				code: 'passage_too_short',
				field: 'passage',
				words: 149,
				min: 150
			});
			expect(JSON.stringify(short)).not.toContain('h301secret-short');
		}
		expect(await chapterCount(learnerA.id)).toBe(0);

		const exact150 = await svc.createChapter(learnerA.id, {
			bookId,
			number: 1,
			passage: passageWords(150, 'h301secret-ok')
		});
		expect(exact150.ok).toBe(true);
		const exact3000 = await svc.createChapter(learnerA.id, {
			bookId,
			number: 2,
			passage: passageWords(3000, 'h301secret-3000')
		});
		expect(exact3000.ok).toBe(true);
		expect(await chapterCount(learnerA.id)).toBe(2);

		for (const n of [3001, 4500]) {
			const long = await svc.createChapter(learnerA.id, {
				bookId,
				number: 3,
				passage: passageWords(n, 'h301secret-long')
			});
			expect(long.ok).toBe(false);
			if (!long.ok) {
				expect(long.error).toEqual({
					code: 'passage_too_long',
					field: 'passage',
					words: n,
					max: 3000
				});
				expect(JSON.stringify(long)).not.toContain('h301secret-long');
			}
		}
		expect(await chapterCount(learnerA.id)).toBe(2);

		// Actualizar pasaje también valida (149 y 3001) y no pisa el texto ni el número.
		const chapterId = exact150.ok ? exact150.chapter.id : '';
		const badUpdate = await svc.updateChapterPassage(learnerA.id, chapterId, {
			passage: passageWords(149, 'h301secret-upd')
		});
		expect(badUpdate.ok).toBe(false);
		if (!badUpdate.ok) {
			expect(badUpdate.error).toMatchObject({ code: 'passage_too_short', words: 149 });
			expect(JSON.stringify(badUpdate)).not.toContain('h301secret-upd');
		}
		expect((await svc.getChapter(learnerA.id, chapterId))?.passage).toBe(
			passageWords(150, 'h301secret-ok')
		);
	});

	it('title/autor/number/título de capítulo inválidos; author y title vacíos → null', async () => {
		const svc = contentService().reading;

		for (const [input, code] of [
			[{ title: '' }, 'book_title_required'],
			[{ title: '   ' }, 'book_title_required'],
			[{ title: 'x'.repeat(201) }, 'book_title_too_long'],
			[{ title: 'Ok', author: 'x'.repeat(121) }, 'book_author_too_long']
		] as const) {
			const result = await svc.createBook(learnerA.id, input);
			expect(result.ok, code).toBe(false);
			if (!result.ok) expect(result.error.code).toBe(code);
		}

		const book = await svc.createBook(learnerA.id, {
			title: 'x'.repeat(200),
			author: 'x'.repeat(120)
		});
		expect(book.ok).toBe(true);
		if (!book.ok) return;

		for (const number of [0, -1, 1.5, Number.NaN, '3' as unknown as number]) {
			const result = await svc.createChapter(learnerA.id, {
				bookId: book.book.id,
				number,
				passage: passageWords(150)
			});
			expect(result.ok, `number ${String(number)}`).toBe(false);
			if (!result.ok) {
				expect(result.error).toEqual({ code: 'chapter_number_invalid', field: 'number' });
			}
		}

		const longTitle = await svc.createChapter(learnerA.id, {
			bookId: book.book.id,
			number: 1,
			title: 'x'.repeat(201),
			passage: passageWords(150)
		});
		expect(longTitle.ok).toBe(false);
		if (!longTitle.ok) {
			expect(longTitle.error).toEqual({ code: 'chapter_title_too_long', field: 'title' });
		}

		// bookId vacío → book_not_found (la ruta lo mapea a chapter_book_required).
		const noBook = await svc.createChapter(learnerA.id, {
			bookId: '   ',
			number: 1,
			passage: passageWords(150)
		});
		expect(noBook).toEqual({
			ok: false,
			error: { code: 'book_not_found', field: 'bookId' }
		});

		const okChapter = await svc.createChapter(learnerA.id, {
			bookId: book.book.id,
			number: 1,
			title: '   ',
			passage: passageWords(150)
		});
		expect(okChapter.ok).toBe(true);
		if (okChapter.ok) expect(okChapter.chapter.title).toBeNull();

		// updateBook valida y no cambia el título si falla.
		const badUpdate = await svc.updateBook(learnerA.id, book.book.id, { title: '  ' });
		expect(badUpdate.ok).toBe(false);
		if (!badUpdate.ok) expect(badUpdate.error.code).toBe('book_title_required');
		expect((await svc.getBook(learnerA.id, book.book.id))?.title).toBe('x'.repeat(200));
	});

	it('capítulo duplicado (book_id, number) → chapter_number_duplicate; mismo número en otro libro sí', async () => {
		const svc = contentService().reading;
		const book1 = await svc.createBook(learnerA.id, { title: 'Book 1' });
		const book2 = await svc.createBook(learnerA.id, { title: 'Book 2' });
		if (!book1.ok || !book2.ok) throw new Error('expected books');

		const first = await svc.createChapter(learnerA.id, {
			bookId: book1.book.id,
			number: 1,
			passage: passageWords(150, 'h301secret-dup')
		});
		expect(first.ok).toBe(true);

		const duplicate = await svc.createChapter(learnerA.id, {
			bookId: book1.book.id,
			number: 1,
			passage: passageWords(150, 'h301secret-dup2')
		});
		expect(duplicate.ok).toBe(false);
		if (!duplicate.ok) {
			expect(duplicate.error).toEqual({ code: 'chapter_number_duplicate', field: 'number' });
			expect(JSON.stringify(duplicate)).not.toContain('h301secret-dup2');
		}
		expect(await chapterCount(learnerA.id)).toBe(1);

		const otherBook = await svc.createChapter(learnerA.id, {
			bookId: book2.book.id,
			number: 1,
			passage: passageWords(150, 'h301secret-other')
		});
		expect(otherBook.ok).toBe(true);
		expect(await chapterCount(learnerA.id)).toBe(2);
	});

	it('varios libros: listBooks ordena por createdAt DESC y capítulos por number ASC', async () => {
		const older = contentService({ now: new Date('2030-01-01T10:00:00.000Z') }).reading;
		const newer = contentService({ now: new Date('2030-02-01T10:00:00.000Z') }).reading;

		const first = await older.createBook(learnerA.id, { title: 'Older' });
		const second = await newer.createBook(learnerA.id, { title: 'Newer' });
		if (!first.ok || !second.ok) throw new Error('expected books');

		// Insertar capítulos en orden no correlativo: el listado debe ordenar por number.
		for (const number of [2, 1, 3]) {
			const chapter = await older.createChapter(learnerA.id, {
				bookId: first.book.id,
				number,
				passage: passageWords(150)
			});
			expect(chapter.ok).toBe(true);
		}

		const books = await older.listBooks(learnerA.id);
		expect(books.map((book) => book.title)).toEqual(['Newer', 'Older']);
		expect(books[1]!.chapters.map((chapter) => chapter.number)).toEqual([1, 2, 3]);
		expect(books[0]!.chapters).toEqual([]);
	});

	it('privacidad A/B: B no ve ni modifica libros/capítulos de A; ajeno = inexistente; errores sin texto', async () => {
		const svc = contentService().reading;
		const secret = passageWords(150, 'h301secret-A');
		const { bookId, chapterId } = await bookAndChapter(learnerA.id, secret);

		// B no ve nada de A.
		expect(await svc.listBooks(learnerB.id)).toEqual([]);
		expect(await svc.getBook(learnerB.id, bookId)).toBeNull();
		expect(await svc.getChapter(learnerB.id, chapterId)).toBeNull();

		// B no puede colgar un capítulo en el libro de A ni usar el número de A.
		const foreignChapter = await svc.createChapter(learnerB.id, {
			bookId,
			number: 9,
			passage: passageWords(150, 'h301secret-B')
		});
		expect(foreignChapter).toEqual({
			ok: false,
			error: { code: 'book_not_found', field: 'bookId' }
		});
		expect(JSON.stringify(foreignChapter)).not.toContain('h301secret-B');

		const foreignUpdateBook = await svc.updateBook(learnerB.id, bookId, { title: 'Hacked' });
		expect(foreignUpdateBook).toEqual({
			ok: false,
			error: { code: 'book_not_found', field: 'bookId' }
		});

		const foreignUpdatePassage = await svc.updateChapterPassage(
			learnerB.id,
			chapterId,
			{ passage: passageWords(150, 'h301secret-B2') }
		);
		expect(foreignUpdatePassage).toEqual({
			ok: false,
			error: { code: 'chapter_not_found' }
		});
		expect(JSON.stringify(foreignUpdatePassage)).not.toContain('h301secret-B2');

		// A sigue intacto.
		expect((await svc.getBook(learnerA.id, bookId))?.title).toBe('Base book');
		expect((await svc.getChapter(learnerA.id, chapterId))?.passage).toBe(secret);
		expect(await chapterCount(learnerA.id)).toBe(1);
		expect(await chapterCount(learnerB.id)).toBe(0);

		// B con su propio libro: A no lo ve.
		const bBook = await svc.createBook(learnerB.id, { title: 'B only' });
		expect(bBook.ok).toBe(true);
		if (bBook.ok) {
			expect((await svc.listBooks(learnerA.id)).map((book) => book.id)).toEqual([bookId]);
			expect((await svc.listBooks(learnerB.id)).map((book) => book.id)).toEqual([
				bBook.book.id
			]);
			expect(await svc.getBook(learnerA.id, bBook.book.id)).toBeNull();
		}

		// Inexistente se comporta igual que ajeno (sin `forbidden`).
		const missingBookId = randomUUID();
		const missingChapterId = randomUUID();
		expect(await svc.getBook(learnerA.id, missingBookId)).toBeNull();
		expect(await svc.getChapter(learnerA.id, missingChapterId)).toBeNull();
		expect(await svc.updateBook(learnerA.id, missingBookId, { title: 'X' })).toEqual({
			ok: false,
			error: { code: 'book_not_found', field: 'bookId' }
		});
		expect(
			await svc.updateChapterPassage(learnerA.id, missingChapterId, {
				passage: passageWords(150)
			})
		).toEqual({ ok: false, error: { code: 'chapter_not_found' } });
	});
});

describe('H-301 · migración 0011: columnas, triggers, server_seq, FK y cascade', () => {
	it('columnas exactas de content.books/chapters (sin columnas no previstas, sin status)', async () => {
		const { rows } = await pool.query<{ table_name: string; column_name: string }>(
			`select table_name, column_name
			   from information_schema.columns
			  where table_schema = 'content' and table_name in ('books', 'chapters')
			  order by table_name, ordinal_position`
		);
		const byTable = new Map<string, string[]>();
		for (const row of rows) {
			const list = byTable.get(row.table_name) ?? [];
			list.push(row.column_name);
			byTable.set(row.table_name, list);
		}
		expect(byTable.get('books')).toEqual([
			'id',
			'learner_id',
			'title',
			'author',
			'created_at',
			'server_seq'
		]);
		expect(byTable.get('chapters')).toEqual([
			'id',
			'book_id',
			'learner_id',
			'number',
			'title',
			'passage',
			'created_at',
			'server_seq'
		]);
	});

	it('triggers de sync.server_seq, índice/unique, FK learner sin cascade, FK book cascade, y bump en INSERT/UPDATE', async () => {
		const triggers = await pool.query<{ trigger_name: string }>(
			`select distinct trigger_name
			   from information_schema.triggers
			  where event_object_schema = 'content' and event_object_table in ('books', 'chapters')`
		);
		expect(triggers.rows.map((row) => row.trigger_name).sort()).toEqual(
			expect.arrayContaining(['books_set_server_seq', 'chapters_set_server_seq'])
		);

		// Constraints: FK de books a identity.users sin cascade; FK de chapters a books con cascade; unique(book_id, number).
		const fks = await pool.query<{ conname: string; confdeltype: string }>(
			`select c.conname, c.confdeltype
			   from pg_constraint c
			   join pg_class t on t.oid = c.conrelid
			   join pg_namespace n on n.oid = t.relnamespace
			  where n.nspname = 'content' and t.relname in ('books', 'chapters') and c.contype = 'f'`
		);
		const fkByTarget = new Map(fks.rows.map((row) => [row.conname, row.confdeltype]));
		expect(fkByTarget.get('books_learner_id_users_id_fk')).toBe('a'); // NO ACTION (sin cascade)
		expect(fkByTarget.get('chapters_book_id_books_id_fk')).toBe('c'); // CASCADE

		const unique = await pool.query<{ conname: string }>(
			`select conname from pg_constraint where conrelid = 'content.chapters'::regclass and contype = 'u'`
		);
		expect(unique.rows.map((row) => row.conname)).toContain('chapters_book_number_unique');

		const indexes = await pool.query<{ indexname: string }>(
			`select indexname from pg_indexes where schemaname = 'content' and tablename in ('books','chapters')`
		);
		const indexNames = indexes.rows.map((row) => row.indexname);
		expect(indexNames).toContain('books_learner');
		expect(indexNames).toContain('chapters_learner');

		// Trigger en INSERT/UPDATE: cada escritura recibe un server_seq nuevo de sync.server_seq.
		const svc = contentService().reading;
		const book = await svc.createBook(learnerA.id, { title: 'Seq book' });
		expect(book.ok).toBe(true);
		if (!book.ok) return;
		const seq1 = book.book.serverSeq;
		expect(seq1).toBeGreaterThan(0);

		const renamed = await svc.updateBook(learnerA.id, book.book.id, { title: 'Seq book 2' });
		expect(renamed.ok).toBe(true);
		if (!renamed.ok) return;
		const seq2 = renamed.book.serverSeq;
		expect(seq2).toBeGreaterThan(seq1);

		const chapter = await svc.createChapter(learnerA.id, {
			bookId: book.book.id,
			number: 1,
			passage: passageWords(150)
		});
		expect(chapter.ok).toBe(true);
		if (!chapter.ok) return;
		const seq3 = chapter.chapter.serverSeq;
		expect(seq3).toBeGreaterThan(seq2);

		const updated = await svc.updateChapterPassage(learnerA.id, chapter.chapter.id, {
			passage: passageWords(160)
		});
		expect(updated.ok).toBe(true);
		if (!updated.ok) return;
		expect(updated.chapter.serverSeq).toBeGreaterThan(seq3);

		// La secuencia global va por delante de todos los server_seq emitidos.
		const { rows: seqRows } = await pool.query<{ last_value: string }>(
			'select last_value::text from sync.server_seq'
		);
		expect(Number(seqRows[0]?.last_value)).toBeGreaterThanOrEqual(updated.chapter.serverSeq);

		// FK books.learner_id: un learner inexistente no puede tener libro.
		await expect(
			pool.query(
				'insert into content.books (id, learner_id, title) values ($1, $2, $3)',
				[randomUUID(), randomUUID(), 'Ghost']
			)
		).rejects.toMatchObject({ code: '23503' });

		// La aplicación no escribe server_seq: un INSERT directo sin la columna recibe el trigger.
		const directId = randomUUID();
		const direct = await pool.query<{ server_seq: string }>(
			'insert into content.books (id, learner_id, title) values ($1, $2, $3) returning server_seq::text',
			[directId, learnerA.id, 'Direct']
		);
		expect(Number(direct.rows[0]?.server_seq)).toBeGreaterThan(0);

		// Duplicado directo (book_id, number) → unique 23505.
		await expect(
			pool.query(
				'insert into content.chapters (id, book_id, learner_id, number, passage) values ($1, $2, $3, $4, $5)',
				[randomUUID(), book.book.id, learnerA.id, 1, passageWords(150)]
			)
		).rejects.toMatchObject({ code: '23505' });

		// ON DELETE CASCADE de chapters al borrar el libro (Direct no tiene capítulos).
		const cascadeBook = await svc.createBook(learnerA.id, { title: 'Cascade' });
		expect(cascadeBook.ok).toBe(true);
		if (!cascadeBook.ok) return;
		const cascadeChapter = await svc.createChapter(learnerA.id, {
			bookId: cascadeBook.book.id,
			number: 1,
			passage: passageWords(150)
		});
		expect(cascadeChapter.ok).toBe(true);
		await pool.query('delete from content.books where id = $1', [cascadeBook.book.id]);
		const { rows: left } = await pool.query<{ n: number }>(
			'select count(*)::int as n from content.chapters where book_id = $1',
			[cascadeBook.book.id]
		);
		expect(left[0]?.n).toBe(0);
	});
});

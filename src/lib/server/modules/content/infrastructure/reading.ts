/**
 * H-301 · Repositorio Drizzle de la lectura privada (`content.books` /
 * `content.chapters`; ADR-010; RN-87). Implementa las lecturas/escrituras de
 * `ReadingDirectory` vía `ContentRepository` (ports/content.ts).
 *
 * Garantías de privacidad (defensa en profundidad):
 * - TODAS las consultas filtran por `learner_id`; un id ajeno/inexistente se
 *   comporta igual (`null` / `{kind:'not_found'}`); nunca se distingue.
 * - Los listados (`listReadingBooks`, `listReadingChapters`,
 *   `listReadingChaptersForBook`) seleccionan columnas explícitas SIN
 *   `passage`: la columna privada no se lee en listados.
 * - `createReadingChapter` comprueba que el libro pertenece al learner dentro
 *   de la misma transacción (no se puede colgar un capítulo en el libro de
 *   otro); `UNIQUE (book_id, number)` → `duplicate`; un libro borrado en
 *   carrera (FK 23503) → `not_found`.
 * - `passage` solo se lee en `getReadingChapter` (dueño) y se escribe en
 *   `createReadingChapter`/`updateReadingChapterPassage`; nunca se registra.
 *
 * `server_seq` no se escribe aquí: los triggers `books_set_server_seq` /
 * `chapters_set_server_seq` (migración `0011_reading_books`) lo asignan en
 * cada INSERT/UPDATE con la secuencia global `sync.server_seq` (H-205/H-301).
 */
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { readingImportFingerprint } from '../domain/reading';
import type {
	ContentRepository,
	ReadingBookRow,
	ReadingChapterDetailRow,
	ReadingChapterSummaryRow
} from '../../../ports/content';
import type { ContentDb } from './db';
import { books, chapters } from './schema';

export type ReadingRepository = Pick<
	ContentRepository,
	| 'listReadingBooks'
	| 'listReadingChapters'
	| 'getReadingBook'
	| 'listReadingChaptersForBook'
	| 'listReadingChapterDetailsForBook'
	| 'createReadingBookWithParts'
	| 'createReadingBook'
	| 'updateReadingBook'
	| 'createReadingChapter'
	| 'getReadingChapter'
	| 'updateReadingChapterPassage'
>;

/** Columnas de capítulo para listados: explícitamente SIN `passage`. */
const chapterSummaryColumns = {
	id: chapters.id,
	bookId: chapters.bookId,
	learnerId: chapters.learnerId,
	number: chapters.number,
	title: chapters.title,
	createdAt: chapters.createdAt,
	serverSeq: chapters.serverSeq
} as const;

const chapterDetailColumns = {
	...chapterSummaryColumns,
	passage: chapters.passage
} as const;

type BookDbRow = typeof books.$inferSelect;
type ChapterSummaryDbRow = {
	id: string;
	bookId: string;
	learnerId: string;
	number: number;
	title: string | null;
	createdAt: Date;
	serverSeq: number;
};
type ChapterDetailDbRow = ChapterSummaryDbRow & { passage: string | null };

function mapBook(row: BookDbRow): ReadingBookRow {
	return {
		id: row.id,
		learnerId: row.learnerId,
		title: row.title,
		author: row.author,
		createdAt: row.createdAt,
		serverSeq: row.serverSeq
	};
}

function mapChapterSummary(row: ChapterSummaryDbRow): ReadingChapterSummaryRow {
	return {
		id: row.id,
		bookId: row.bookId,
		learnerId: row.learnerId,
		number: row.number,
		title: row.title,
		createdAt: row.createdAt,
		serverSeq: row.serverSeq
	};
}

function mapChapterDetail(row: ChapterDetailDbRow): ReadingChapterDetailRow {
	return { ...mapChapterSummary(row), passage: row.passage };
}

/**
 * Código de error de PostgreSQL escondido en `error` o en su `cause` (Drizzle
 * envuelve los errores de pg en `DrizzleQueryError`). Devuelve null si no hay.
 */
function pgErrorCode(error: unknown): string | null {
	let current: unknown = error;
	for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
		const code = (current as { code?: unknown }).code;
		if (typeof code === 'string') return code;
		current = (current as { cause?: unknown }).cause;
	}
	return null;
}

export function createReadingRepository(db: ContentDb): ReadingRepository {
	return {
		async listReadingBooks(learnerId) {
			const rows = await db
				.select()
				.from(books)
				.where(eq(books.learnerId, learnerId))
				.orderBy(desc(books.createdAt), asc(books.id));
			return rows.map(mapBook);
		},

		async listReadingChapters(learnerId) {
			// Sin `passage`: los listados nunca leen el texto privado.
			const rows = await db
				.select(chapterSummaryColumns)
				.from(chapters)
				.where(eq(chapters.learnerId, learnerId))
				.orderBy(asc(chapters.bookId), asc(chapters.number), asc(chapters.id));
			return rows.map(mapChapterSummary);
		},

		async getReadingBook(learnerId, bookId) {
			const rows = await db
				.select()
				.from(books)
				.where(and(eq(books.id, bookId), eq(books.learnerId, learnerId)))
				.limit(1);
			return rows[0] ? mapBook(rows[0]) : null;
		},

		async listReadingChaptersForBook(learnerId, bookId) {
			const rows = await db
				.select(chapterSummaryColumns)
				.from(chapters)
				.where(and(eq(chapters.bookId, bookId), eq(chapters.learnerId, learnerId)))
				.orderBy(asc(chapters.number), asc(chapters.id));
			return rows.map(mapChapterSummary);
		},

		async listReadingChapterDetailsForBook(learnerId, bookId) {
			const rows = await db
				.select(chapterDetailColumns)
				.from(chapters)
				.where(and(eq(chapters.bookId, bookId), eq(chapters.learnerId, learnerId)))
				.orderBy(asc(chapters.number), asc(chapters.id));
			return rows.map(mapChapterDetail);
		},

		async createReadingBookWithParts(input) {
			return await db.transaction(async (tx) => {
				// Nota DEV 50 · idempotencia sin migración: lock por aprendiz y
				// fingerprint canónico; dentro de la transacción se compara con
				// los libros existentes del aprendiz (título+autor+partes).
				const lockKey = `reading-import:${input.learnerId}:${input.fingerprint}`;
				await tx.execute(sql`select pg_advisory_xact_lock(hashtext(md5(${lockKey})))`);
				const existingBooks = await tx
					.select()
					.from(books)
					.where(eq(books.learnerId, input.learnerId))
					.orderBy(desc(books.createdAt), asc(books.id));
				for (const existing of existingBooks) {
					const detailRows = await tx
						.select(chapterDetailColumns)
						.from(chapters)
						.where(and(eq(chapters.bookId, existing.id), eq(chapters.learnerId, input.learnerId)))
						.orderBy(asc(chapters.number), asc(chapters.id));
					const fingerprint = readingImportFingerprint({
						title: existing.title,
						author: existing.author,
						chapters: detailRows.map((row) => ({
							number: row.number,
							title: row.title,
							passage: row.passage ?? ''
						}))
					});
					if (fingerprint === input.fingerprint) {
						return {
							kind: 'existing' as const,
							book: mapBook(existing),
							chapters: detailRows.map(mapChapterSummary)
						};
					}
				}
				const bookValues = {
					id: input.id,
					learnerId: input.learnerId,
					title: input.title,
					author: input.author,
					createdAt: input.createdAt
				} as unknown as typeof books.$inferInsert;
				const insertedBook = (await tx.insert(books).values(bookValues).returning())[0];
				if (!insertedBook) throw new Error('content · no se pudo crear el libro');
				const chapterValues = input.chapters.map(
					(chapter) =>
						({
							id: chapter.id,
							bookId: input.id,
							learnerId: input.learnerId,
							number: chapter.number,
							title: chapter.title,
							passage: chapter.passage,
							createdAt: chapter.createdAt
						}) as unknown as typeof chapters.$inferInsert
				);
				const insertedChapters = await tx
					.insert(chapters)
					.values(chapterValues)
					.returning(chapterSummaryColumns);
				return {
					kind: 'created' as const,
					book: mapBook(insertedBook),
					chapters: insertedChapters
						.map(mapChapterSummary)
						.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id))
				};
			});
		},

		async createReadingBook(row) {
			// `serverSeq` es NOT NULL pero lo asigna el trigger BEFORE INSERT
			// (`books_set_server_seq`): el INSERT no incluye la columna. El tipo
			// generado de Drizzle la exige al no declarar default en el schema; el
			// cast solo afecta al tipo, el SQL no la escribe.
			const values = {
				id: row.id,
				learnerId: row.learnerId,
				title: row.title,
				author: row.author,
				createdAt: row.createdAt
			} as unknown as typeof books.$inferInsert;
			const inserted = await db.insert(books).values(values).returning();
			const created = inserted[0];
			if (!created) throw new Error('content · no se pudo crear el libro');
			return mapBook(created);
		},

		async updateReadingBook(learnerId, bookId, input) {
			const updated = await db
				.update(books)
				.set({ title: input.title, author: input.author })
				.where(and(eq(books.id, bookId), eq(books.learnerId, learnerId)))
				.returning();
			return updated[0] ? mapBook(updated[0]) : null;
		},

		async createReadingChapter(input) {
			try {
				return await db.transaction(async (tx) => {
					// Dueño del libro dentro de la misma transacción: no se cuelga un
					// capítulo en el libro de otro learner ni en uno inexistente.
					const owned = await tx
						.select({ id: books.id })
						.from(books)
						.where(and(eq(books.id, input.bookId), eq(books.learnerId, input.learnerId)))
						.limit(1);
					if (!owned[0]) return { kind: 'not_found' as const };
					// `serverSeq` lo asigna el trigger `chapters_set_server_seq`; no se
					// escribe en el INSERT (mismo cast de tipo que en books).
					const values = {
						id: input.id,
						bookId: input.bookId,
						learnerId: input.learnerId,
						number: input.number,
						title: input.title,
						passage: input.passage,
						createdAt: input.createdAt
					} as unknown as typeof chapters.$inferInsert;
					const inserted = await tx
						.insert(chapters)
						.values(values)
						.returning(chapterSummaryColumns);
					const row = inserted[0];
					if (!row) throw new Error('content · no se pudo crear el capítulo');
					return { kind: 'created' as const, chapter: mapChapterSummary(row) };
				});
			} catch (error) {
				const code = pgErrorCode(error);
				if (code === '23505') return { kind: 'duplicate' as const };
				if (code === '23503') return { kind: 'not_found' as const };
				throw error;
			}
		},

		async getReadingChapter(learnerId, chapterId) {
			const rows = await db
				.select(chapterDetailColumns)
				.from(chapters)
				.where(and(eq(chapters.id, chapterId), eq(chapters.learnerId, learnerId)))
				.limit(1);
			return rows[0] ? mapChapterDetail(rows[0]) : null;
		},

		async updateReadingChapterPassage(learnerId, chapterId, passage) {
			const updated = await db
				.update(chapters)
				.set({ passage })
				.where(and(eq(chapters.id, chapterId), eq(chapters.learnerId, learnerId)))
				.returning(chapterDetailColumns);
			return updated[0] ? mapChapterDetail(updated[0]) : null;
		}
	};
}

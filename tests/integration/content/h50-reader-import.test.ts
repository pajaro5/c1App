/**
 * Nota DEV 50 · integración de libro+partes (transacción/idempotencia),
 * lectura de partes y posiciones (`learner.reading_positions`), export/borrado.
 * Solo texto sintético; sin ítems/claves del banco ni PII. Usa TEST_DATABASE_URL.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireContentTestLock,
	closeContentTest,
	contentService,
	pool,
	resetContentTables
} from './helpers';

interface Learner {
	id: string;
	email: string;
}
const createdEmails: string[] = [];

async function makeLearner(label: string): Promise<Learner> {
	const id = randomUUID();
	const email = `h50-${label}-${id.slice(0, 8)}@example.test`;
	await pool.query('insert into identity.users (id, email, display_name) values ($1, $2, $3)', [
		id,
		email,
		`H50 ${label}`
	]);
	createdEmails.push(email);
	return { id, email };
}

function words(n: number, marker = 'h50word'): string {
	return Array.from({ length: n }, (_, index) => (index === 0 ? marker : `w${index}`)).join(' ');
}

let learnerA: Learner;
let learnerB: Learner;
type PositionsModule = typeof import('../../../src/lib/server/reading-positions');
let positions: PositionsModule;

beforeAll(async () => {
	await acquireContentTestLock();
	positions = await import('../../../src/lib/server/reading-positions');
});

beforeEach(async () => {
	await resetContentTables();
	learnerA = await makeLearner('a');
	learnerB = await makeLearner('b');
});

afterAll(async () => {
	try {
		await resetContentTables();
	} finally {
		if (createdEmails.length > 0) {
			await pool.query('delete from identity.users where email = any($1::text[])', [
				createdEmails
			]);
		}
		await closeContentTest();
	}
});

async function makeChapter(learnerId: string, bookId: string, number: number, passage: string) {
	const chapter = await contentService().reading.createChapter(learnerId, {
		bookId,
		number,
		title: `Part ${number}`,
		passage
	});
	if (!chapter.ok) throw new Error(`expected chapter: ${chapter.error.code}`);
	return chapter.chapter;
}

describe('Nota DEV 50 · crear libro + todas las partes', () => {
	it('crea libro y capítulos 1..N en una transacción, sin pasaje en listados', async () => {
		const svc = contentService();
		const result = await svc.reading.createBookWithParts(learnerA.id, {
			title: '  Synthetic Book  ',
			author: '  A. Tester  ',
			parts: [
				{ title: '  Part One  ', passage: words(160, 'h50p1') },
				{ title: 'Part Two', passage: words(180, 'h50p2') },
				{ title: null, passage: words(150, 'h50p3') }
			]
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.created).toBe(true);
		expect(result.book.title).toBe('Synthetic Book');
		expect(result.book.author).toBe('A. Tester');
		expect(result.book.chapters.map((chapter) => chapter.number)).toEqual([1, 2, 3]);
		expect(result.book.chapters.map((chapter) => chapter.title)).toEqual([
			'Part One',
			'Part Two',
			null
		]);
		const listed = await svc.reading.listBooks(learnerA.id);
		expect(listed).toHaveLength(1);
		expect(JSON.stringify(listed)).not.toContain('h50p1');
		const parts = await svc.reading.getBookParts(learnerA.id, result.book.id);
		expect(parts).toEqual([
			{ id: result.book.chapters[0]?.id, number: 1, title: 'Part One', wordCount: 160 },
			{ id: result.book.chapters[1]?.id, number: 2, title: 'Part Two', wordCount: 180 },
			{ id: result.book.chapters[2]?.id, number: 3, title: null, wordCount: 150 }
		]);
		expect(JSON.stringify(parts)).not.toContain('h50p1');
		// Ajeno: no ve el libro ni las partes.
		expect(await svc.reading.getBookParts(learnerB.id, result.book.id)).toBeNull();
	});

	it('idempotencia: doble envío con mismo contenido devuelve el mismo libro y no duplica', async () => {
		const svc = contentService();
		const input = {
			title: 'Same Book',
			author: 'Writer',
			parts: [
				{ title: 'Part 1', passage: words(160, 'h50idem1') },
				{ title: 'Part 2', passage: words(170, 'h50idem2') }
			]
		};
		const first = await svc.reading.createBookWithParts(learnerA.id, input);
		const second = await svc.reading.createBookWithParts(learnerA.id, input);
		expect(first.ok && second.ok).toBe(true);
		if (!first.ok || !second.ok) return;
		expect(first.created).toBe(true);
		expect(second.created).toBe(false);
		expect(second.book.id).toBe(first.book.id);
		expect(second.book.chapters).toHaveLength(2);
		expect(await svc.reading.listBooks(learnerA.id)).toHaveLength(1);
		const { rows } = await pool.query<{ n: number }>(
			'select count(*)::int as n from content.chapters where learner_id=$1',
			[learnerA.id]
		);
		expect(rows[0]?.n).toBe(2);
	});

	it('mismo título con contenido distinto crea otro libro; no mezcla partes', async () => {
		const svc = contentService();
		const base = {
			title: 'Same Title',
			author: 'Writer',
			parts: [{ title: 'Part 1', passage: words(160, 'h50diff1') }]
		};
		const first = await svc.reading.createBookWithParts(learnerA.id, base);
		const second = await svc.reading.createBookWithParts(learnerA.id, {
			...base,
			parts: [{ title: 'Part 1', passage: words(160, 'h50diff2') }]
		});
		const third = await svc.reading.createBookWithParts(learnerA.id, {
			...base,
			parts: [{ title: 'Part 1 changed title', passage: words(160, 'h50diff1') }]
		});
		expect(first.ok && second.ok && third.ok).toBe(true);
		if (!first.ok || !second.ok || !third.ok) return;
		expect(second.book.id).not.toBe(first.book.id);
		expect(third.book.id).not.toBe(first.book.id);
		expect(third.book.id).not.toBe(second.book.id);
		expect(await svc.reading.listBooks(learnerA.id)).toHaveLength(3);
	});

	it('doble envío concurrente: el advisory lock deja un solo libro', async () => {
		const svc = contentService();
		const input = {
			title: 'Concurrent Book',
			author: null,
			parts: [{ title: 'Part 1', passage: words(180, 'h50conc') }]
		};
		const [a, b] = await Promise.all([
			svc.reading.createBookWithParts(learnerA.id, input),
			svc.reading.createBookWithParts(learnerA.id, input)
		]);
		expect(a.ok && b.ok).toBe(true);
		if (!a.ok || !b.ok) return;
		expect(a.book.id).toBe(b.book.id);
		expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
		expect(await svc.reading.listBooks(learnerA.id)).toHaveLength(1);
	});

	it('valida 150–3000 por parte y atomicidad: si una parte falla no se crea el libro', async () => {
		const svc = contentService();
		const before = await svc.reading.listBooks(learnerA.id);
		expect(before).toHaveLength(0);
		const short = await svc.reading.createBookWithParts(learnerA.id, {
			title: 'Atomic',
			parts: [
				{ title: 'Part 1', passage: words(160, 'h50atomic1') },
				{ title: 'Part 2', passage: words(149, 'h50atomic2') }
			]
		});
		expect(short.ok).toBe(false);
		if (!short.ok) {
			expect(short.error.code).toBe('passage_too_short');
			expect(short.error.words).toBe(149);
		}
		const long = await svc.reading.createBookWithParts(learnerA.id, {
			title: 'Atomic long',
			parts: [{ title: 'Part 1', passage: words(3001, 'h50atomic3') }]
		});
		expect(long.ok).toBe(false);
		if (!long.ok) expect(long.error.code).toBe('passage_too_long');
		expect(await svc.reading.listBooks(learnerA.id)).toHaveLength(0);
		const { rows } = await pool.query<{ n: number }>(
			'select count(*)::int as n from content.chapters where learner_id=$1',
			[learnerA.id]
		);
		expect(rows[0]?.n).toBe(0);
	});

	it('límites y títulos: sin partes, >200 partes, título obligatorio y controles fuera', async () => {
		const svc = contentService();
		const empty = await svc.reading.createBookWithParts(learnerA.id, { title: 'X', parts: [] });
		expect(empty.ok).toBe(false);
		if (!empty.ok) expect(empty.error.code).toBe('invalid_parts');
		const many = await svc.reading.createBookWithParts(learnerA.id, {
			title: 'Too many',
			parts: Array.from({ length: 201 }, (_, i) => ({
				title: `Part ${i + 1}`,
				passage: words(150, `h50many${i}`)
			}))
		});
		expect(many.ok).toBe(false);
		if (!many.ok) expect(many.error.code).toBe('too_many_parts');
		const noTitle = await svc.reading.createBookWithParts(learnerA.id, {
			title: '   ',
			parts: [{ title: 'P1', passage: words(150, 'h50notitle') }]
		});
		expect(noTitle.ok).toBe(false);
		if (!noTitle.ok) expect(noTitle.error.code).toBe('book_title_required');
		const controls = await svc.reading.createBookWithParts(learnerA.id, {
			title: 'Book\u0000One',
			author: 'Author\u0007',
			parts: [{ title: 'Part\u0001One', passage: words(150, 'h50controls') }]
		});
		expect(controls.ok).toBe(true);
		if (controls.ok) {
			expect(controls.book.title).toBe('BookOne');
			expect(controls.book.author).toBe('Author');
			expect(controls.book.chapters[0]?.title).toBe('PartOne');
		}
	});
});

describe('Nota DEV 50 · posiciones de lectura', () => {
	async function createBookAndChapters(): Promise<{ bookId: string; chapterA: string; chapterB: string; passage: string }> {
		const svc = contentService();
		const book = await svc.reading.createBook(learnerA.id, { title: 'Positions Book' });
		if (!book.ok) throw new Error('expected book');
		const passage = words(160, 'h50pos');
		const chapterA = await makeChapter(learnerA.id, book.book.id, 1, passage);
		const chapterB = await makeChapter(learnerA.id, book.book.id, 2, words(160, 'h50pos2'));
		return { bookId: book.book.id, chapterA: chapterA.id, chapterB: chapterB.id, passage };
	}

	it('get null → save → get/update → última del libro; sin cruzar aprendices', async () => {
		const { chapterA, chapterB, passage } = await createBookAndChapters();
		expect(await positions.getReadingPosition(learnerA.id, chapterA)).toBeNull();
		const first = await positions.saveReadingPosition(
			learnerA.id,
			chapterA,
			{ pageIndex: '2', anchorOffset: '35', fontScale: 'l' },
			{ passageLength: passage.length }
		);
		expect(first.ok).toBe(true);
		if (!first.ok) return;
		expect(first.position).toMatchObject({ pageIndex: 2, anchorOffset: 35, fontScale: 'l' });
		expect(Number.isNaN(Date.parse(first.position.updatedAt))).toBe(false);
		expect(await positions.getReadingPosition(learnerA.id, chapterA)).toEqual(first.position);
		// Guardar sin fontScale conserva la escala guardada; actualiza página/anchor.
		const second = await positions.saveReadingPosition(
			learnerA.id,
			chapterA,
			{ pageIndex: 1, anchorOffset: 0 },
			{ passageLength: passage.length }
		);
		expect(second.ok).toBe(true);
		if (!second.ok) return;
		expect(second.position).toMatchObject({ pageIndex: 1, anchorOffset: 0, fontScale: 'l' });
		// Otra parte más reciente pasa a ser la última del libro.
		await new Promise((resolve) => setTimeout(resolve, 10));
		const other = await positions.saveReadingPosition(
			learnerA.id,
			chapterB,
			{ pageIndex: 0, anchorOffset: 0, fontScale: 's' },
			{ passageLength: 2000 }
		);
		expect(other.ok).toBe(true);
		const last = await positions.findLastReadPosition(learnerA.id, [chapterA, chapterB]);
		expect(last?.chapterId).toBe(chapterB);
		expect(last?.fontScale).toBe('s');
		// Ajeno: no ve la posición de A.
		expect(await positions.getReadingPosition(learnerB.id, chapterA)).toBeNull();
	});

	it('rechaza pageIndex/anchorOffset/fontScale inválidos y fuera del pasaje', async () => {
		const { chapterA, passage } = await createBookAndChapters();
		const cases: Array<[unknown, unknown, unknown, string]> = [
			[-1, 0, 'm', 'invalid_position'],
			[10001, 0, 'm', 'invalid_position'],
			[0, -1, 'm', 'invalid_position'],
			[0, passage.length + 1, 'm', 'invalid_position'],
			[0, 1.5, 'm', 'invalid_position'],
			[0, 0, 'xl', 'invalid_font_scale']
		];
		for (const [pageIndex, anchorOffset, fontScale, error] of cases) {
			const result = await positions.saveReadingPosition(
				learnerA.id,
				chapterA,
				{ pageIndex, anchorOffset, fontScale },
				{ passageLength: passage.length }
			);
			expect(result).toEqual({ ok: false, error });
		}
		expect(await positions.getReadingPosition(learnerA.id, chapterA)).toBeNull();
		// El límite exacto del pasaje sí se acepta.
		const exact = await positions.saveReadingPosition(
			learnerA.id,
			chapterA,
			{ pageIndex: 0, anchorOffset: passage.length, fontScale: 'm' },
			{ passageLength: passage.length }
		);
		expect(exact.ok).toBe(true);
	});

	it('exportación y borrado H-608: exportReadingPositions/eraseReadingPositions y cascada', async () => {
		const { chapterA } = await createBookAndChapters();
		await positions.saveReadingPosition(
			learnerA.id,
			chapterA,
			{ pageIndex: 1, anchorOffset: 3, fontScale: 'm' },
			{ passageLength: 2000 }
		);
		const exported = await positions.exportReadingPositions(learnerA.id);
		expect(exported).toHaveLength(1);
		expect(exported[0]).toMatchObject({
			chapterId: chapterA,
			pageIndex: 1,
			anchorOffset: 3,
			fontScale: 'm'
		});
		expect(Number.isNaN(Date.parse(exported[0]?.updatedAt ?? ''))).toBe(false);
		// La exportación de otro aprendiz no incluye las posiciones de A.
		expect(await positions.exportReadingPositions(learnerB.id)).toHaveLength(0);
		// H-608: export real del aprendiz incluye readingPositions (y no falla
		// por review_logs); luego eraseLearnerPrivacy borra todo, incluidas las
		// posiciones, sin tocar las de otro aprendiz.
		const { exportLearnerPrivacy, eraseLearnerPrivacy } = await import(
			'../../../src/lib/server/modules/learner/infrastructure/privacy'
		);
		const privacyExport = await exportLearnerPrivacy(pool, learnerA.id);
		expect(privacyExport.readingPositions).toHaveLength(1);
		expect(privacyExport.readingPositions?.[0]).toMatchObject({
			chapter_id: chapterA,
			page_index: 1,
			anchor_offset: 3,
			font_scale: 'm'
		});
		const erased = await eraseLearnerPrivacy(pool, learnerA.id);
		expect(erased.reading_positions).toBe(1);
		expect(await positions.getReadingPosition(learnerA.id, chapterA)).toBeNull();
		expect(await positions.listReadingPositions(learnerA.id)).toHaveLength(0);
	});

	it('borrar la parte (capítulo) borra su posición por FK en cascada', async () => {
		const { chapterA, chapterB } = await createBookAndChapters();
		await positions.saveReadingPosition(
			learnerA.id,
			chapterA,
			{ pageIndex: 0, anchorOffset: 0, fontScale: 'm' },
			{ passageLength: 2000 }
		);
		await positions.saveReadingPosition(
			learnerA.id,
			chapterB,
			{ pageIndex: 0, anchorOffset: 0, fontScale: 'm' },
			{ passageLength: 2000 }
		);
		await pool.query('delete from content.chapters where id=$1', [chapterA]);
		expect(await positions.getReadingPosition(learnerA.id, chapterA)).toBeNull();
		expect(await positions.getReadingPosition(learnerA.id, chapterB)).not.toBeNull();
	});
});

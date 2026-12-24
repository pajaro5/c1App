/**
 * H-301 · Validación de lectura privada (sin BD).
 *
 * Cubre: definición de palabras compartida cliente/servidor = dominio
 * (`countPassageWords`/`readingWordCount`), límites 149/150/3000/3001/4500,
 * título/autor/número, `takePassageFragment` (fragmento ≤3000), parseo de
 * `number`, helpers de error y que NINGÚN error/resultado de validación lleva
 * el texto del pasaje. Sin ítems/claves.
 */
import { describe, expect, it } from 'vitest';
import {
	READING_LIMITS as SHARED_LIMITS,
	countPassageWords,
	parseChapterNumber,
	takePassageFragment
} from '../../../src/lib/shared/reading';
import {
	READING_LIMITS as DOMAIN_LIMITS,
	readingError,
	readingWordCount,
	validateBookValues,
	validateChapterNumberValue,
	validateChapterTitleValue,
	validateChapterValues,
	validatePassageValue
} from '../../../src/lib/server/modules/content/domain/reading';

/** Texto de exactamente `n` palabras (con un marcador irrepetible). */
function words(n: number, marker = 'privatemarker'): string {
	return Array.from({ length: n }, (_, index) => (index === 0 ? marker : `w${index + 1}`)).join(' ');
}

function errorJson(result: { ok: boolean; error?: unknown }): string {
	return JSON.stringify(result.error ?? {});
}

describe('H-301 · shared/reading y dominio coinciden', () => {
	it('límites y conteo de palabras idénticos (cliente y servidor)', () => {
		expect(SHARED_LIMITS).toEqual(DOMAIN_LIMITS);
		for (const text of [
			'',
			'   ',
			'una',
			'  una   dos\n\ttres  ',
			words(149),
			words(150),
			words(3000),
			words(3001)
		]) {
			expect(countPassageWords(text)).toBe(readingWordCount(text));
		}
		expect(countPassageWords('  una   dos\n\ttres  ')).toBe(3);
	});

	it('takePassageFragment: si cabe devuelve el texto sin extremos; si no, las primeras 3000 palabras', () => {
		expect(takePassageFragment('  hola mundo  ')).toBe('hola mundo');
		const long = words(4500);
		const fragment = takePassageFragment(long);
		expect(countPassageWords(fragment)).toBe(3000);
		expect(fragment.startsWith('privatemarker w2')).toBe(true);
		expect(fragment).not.toContain('w4500');
		expect(takePassageFragment(words(3000))).toBe(words(3000));
	});

	it('parseChapterNumber: solo dígitos; 01→1; 1.5/0/-1/1e3/abc/vacío → null', () => {
		expect(parseChapterNumber('1')).toBe(1);
		expect(parseChapterNumber(' 01 ')).toBe(1);
		expect(parseChapterNumber('2147483647')).toBe(2147483647);
		for (const raw of ['', ' ', '0', '-1', '1.5', '1e3', 'abc', '2147483648', '1,5']) {
			expect(parseChapterNumber(raw), JSON.stringify(raw)).toBeNull();
		}
	});
});

describe('H-301 · libro: title obligatorio (1–200) y author opcional (≤120, vacío → null)', () => {
	it('trim, vacío y longitudes', () => {
		expect(validateBookValues({ title: '  Dune  ', author: '  Frank Herbert ' })).toEqual({
			ok: true,
			value: { title: 'Dune', author: 'Frank Herbert' }
		});
		expect(validateBookValues({ title: 'Dune' })).toEqual({
			ok: true,
			value: { title: 'Dune', author: null }
		});
		expect(validateBookValues({ title: 'Dune', author: '   ' })).toEqual({
			ok: true,
			value: { title: 'Dune', author: null }
		});
		expect(validateBookValues({ title: '' }).ok).toBe(false);
		expect(validateBookValues({ title: '   ' }).ok).toBe(false);
		expect(validateBookValues({}).ok).toBe(false);
		expect(validateBookValues({ title: 'x'.repeat(200) }).ok).toBe(true);
		const longTitle = validateBookValues({ title: 'x'.repeat(201) });
		expect(longTitle.ok).toBe(false);
		if (!longTitle.ok) {
			expect(longTitle.error).toEqual({ code: 'book_title_too_long', field: 'title' });
		}
		expect(validateBookValues({ title: 'Dune', author: 'x'.repeat(120) }).ok).toBe(true);
		const longAuthor = validateBookValues({ title: 'Dune', author: 'x'.repeat(121) });
		expect(longAuthor.ok).toBe(false);
		if (!longAuthor.ok) {
			expect(longAuthor.error).toEqual({ code: 'book_author_too_long', field: 'author' });
		}
	});
});

describe('H-301 · capítulo: number entero ≥1, title opcional (≤200) y pasaje 150–3000 palabras', () => {
	it('number: entero 1..2147483647; inválidos → chapter_number_invalid', () => {
		expect(validateChapterNumberValue(1)).toEqual({ ok: true, value: 1 });
		expect(validateChapterNumberValue(2147483647)).toEqual({ ok: true, value: 2147483647 });
		for (const bad of [0, -1, 1.5, 2147483648, Number.NaN, Number.POSITIVE_INFINITY, '3', null, undefined]) {
			const result = validateChapterNumberValue(bad);
			expect(result.ok, String(bad)).toBe(false);
			if (!result.ok) expect(result.error).toEqual({ code: 'chapter_number_invalid', field: 'number' });
		}
	});

	it('title del capítulo: opcional, trim, vacío → null, ≤200', () => {
		expect(validateChapterTitleValue('  Chapter 1  ')).toEqual({ ok: true, value: 'Chapter 1' });
		expect(validateChapterTitleValue('   ')).toEqual({ ok: true, value: null });
		expect(validateChapterTitleValue(undefined)).toEqual({ ok: true, value: null });
		expect(validateChapterTitleValue('x'.repeat(200)).ok).toBe(true);
		const long = validateChapterTitleValue('x'.repeat(201));
		expect(long.ok).toBe(false);
		if (!long.ok) expect(long.error).toEqual({ code: 'chapter_title_too_long', field: 'title' });
	});

	it('límites 149/150/3000/3001/4500 y errores sin texto del pasaje', () => {
		const short = validatePassageValue(words(149, 'secreto-corto'));
		expect(short.ok).toBe(false);
		if (!short.ok) {
			expect(short.error).toEqual({
				code: 'passage_too_short',
				field: 'passage',
				words: 149,
				min: 150
			});
			expect(errorJson(short)).not.toContain('secreto-corto');
		}

		const exact150 = validatePassageValue(`  ${words(150, 'secreto-ok')}  `);
		expect(exact150).toEqual({ ok: true, value: words(150, 'secreto-ok') });

		const exact3000 = validatePassageValue(words(3000));
		expect(exact3000.ok).toBe(true);
		if (exact3000.ok) expect(countPassageWords(exact3000.value)).toBe(3000);

		for (const n of [3001, 4500]) {
			const long = validatePassageValue(words(n, 'secreto-largo'));
			expect(long.ok).toBe(false);
			if (!long.ok) {
				expect(long.error).toEqual({
					code: 'passage_too_long',
					field: 'passage',
					words: n,
					max: 3000
				});
				expect(errorJson(long)).not.toContain('secreto-largo');
				// Sin campo fragment/originalLength: el cliente recorta y reenvía.
				expect(Object.keys(long.error).sort()).toEqual(['code', 'field', 'max', 'words']);
			}
		}

		const invalid = validatePassageValue(undefined as unknown as string);
		expect(invalid.ok).toBe(false);
		if (!invalid.ok) expect(invalid.error).toEqual({ code: 'invalid_passage', field: 'passage' });
	});

	it('validateChapterValues: orden number → title → passage; devuelve valores normalizados', () => {
		expect(
			validateChapterValues({
				number: 2,
				title: '  Two  ',
				passage: `  ${words(150)}  `
			})
		).toEqual({
			ok: true,
			value: { number: 2, title: 'Two', passage: words(150) }
		});
		expect(validateChapterValues({ number: 2, title: '', passage: words(150) })).toEqual({
			ok: true,
			value: { number: 2, title: null, passage: words(150) }
		});
		const badNumber = validateChapterValues({ number: 0, title: '', passage: words(10) });
		expect(badNumber.ok).toBe(false);
		if (!badNumber.ok) {
			expect(badNumber.error).toEqual({ code: 'chapter_number_invalid', field: 'number' });
		}
		const badTitle = validateChapterValues({
			number: 1,
			title: 'x'.repeat(201),
			passage: words(10)
		});
		expect(badTitle.ok).toBe(false);
		if (!badTitle.ok) {
			expect(badTitle.error).toEqual({ code: 'chapter_title_too_long', field: 'title' });
		}
	});

	it('readingError(): envuelve el error sin incluir texto', () => {
		expect(readingError({ code: 'book_not_found', field: 'bookId' })).toEqual({
			ok: false,
			error: { code: 'book_not_found', field: 'bookId' }
		});
	});
});

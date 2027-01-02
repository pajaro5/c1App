/**
 * Nota DEV 50 · limpieza ampliada y partición de un PDF entero en partes.
 * Texto sintético propio; sin libros reales, ítems, claves ni PII.
 */
import { describe, expect, it } from 'vitest';
import {
	PDF_PART_MAX_WORDS,
	PDF_PART_MIN_WORDS,
	cleanPdfPages,
	partitionPdfBook,
	splitSentences,
	splitTextIntoParts,
	type PdfChapter,
	type PdfTextPage
} from '../../../src/lib/client/pdf-text';

function page(lines: Array<[string, number]>, offset = 0): PdfTextPage {
	return { lines: lines.map(([text, y]) => ({ text, y: y + offset })) };
}

/** Frase de exactamente `words` palabras, con marcador único. */
function sentence(index: number, words = 100): string {
	return `s${index} ${Array.from({ length: words - 1 }, (_, i) => `w${index}x${i}`).join(' ')}.`;
}

function pagesFromSentences(sentences: string[], perPage = 4): PdfTextPage[] {
	const pages: PdfTextPage[] = [];
	for (let start = 0; start < sentences.length; start += perPage) {
		const chunk = sentences.slice(start, start + perPage);
		pages.push(page(chunk.map((text, i) => [text, 700 - i * 16])));
	}
	return pages;
}

describe('Nota DEV 50 · limpieza ampliada del PDF', () => {
	it('quita título/autor repetidos, restos P a g e y recompone palabras pegadas con confianza', () => {
		const pages: PdfTextPage[] = [
			page([
				['My Book', 780],
				['A. Writer', 760],
				['P a g e 1', 30],
				['I le opened the door and looked outside.', 700],
				['He closed it again.', 686]
			]),
			page([
				['My Book', 780],
				['A. Writer', 760],
				['P a g e 2', 30],
				['T he room was quiet.', 700]
			])
		];
		const cleaned = cleanPdfPages(pages, { title: 'My Book', author: 'A. Writer' });
		expect(cleaned).not.toContain('My Book');
		expect(cleaned).not.toContain('A. Writer');
		expect(cleaned).not.toMatch(/P\s*a\s*g\s*e/);
		expect(cleaned).not.toContain('I le');
		expect(cleaned).not.toContain('T he');
		expect(cleaned).toContain('He opened the door');
		expect(cleaned).toContain('The room was quiet.');
	});
});

describe('Nota DEV 50 · partición sin índice', () => {
	it('parte por tamaño objetivo (~2000) sin cortar frases, con todas las partes 150–3000', () => {
		const sentences = Array.from({ length: 61 }, (_, i) => sentence(i));
		const result = partitionPdfBook({ pages: pagesFromSentences(sentences) });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.parts.length).toBeGreaterThan(1);
		for (const part of result.parts) {
			expect(part.words).toBeGreaterThanOrEqual(PDF_PART_MIN_WORDS);
			expect(part.words).toBeLessThanOrEqual(PDF_PART_MAX_WORDS);
			expect(part.title).toBeNull();
		}
		// Cada parte está formada por frases completas: todas empiezan por sN y
		// acaban en punto; ninguna frase original se parte.
		const original = new Set(sentences);
		for (const part of result.parts) {
			for (const piece of splitSentences(part.passage)) {
				expect(original.has(piece)).toBe(true);
			}
			expect(part.passage.endsWith('.')).toBe(true);
		}
		expect(result.parts.map((part) => part.passage).join(' ')).toContain('s60');
	});

	it('fusiona la última parte <150 con la anterior', () => {
		const chunks = splitTextIntoParts(`${sentence(1, 200)} ${sentence(2, 100)}`, {
			target: 150,
			minTarget: 150,
			max: 3000,
			minPart: 150
		});
		expect(chunks).toHaveLength(1);
		expect(chunks[0]).toContain('s1');
		expect(chunks[0]).toContain('s2');
	});

	it('texto <150 palabras → too_short; sin texto → no_text', () => {
		const short = partitionPdfBook({ pages: pagesFromSentences([sentence(1, 50)]) });
		expect(short).toEqual({ ok: false, error: 'too_short' });
		const empty = partitionPdfBook({ pages: [page([])] });
		expect(empty).toEqual({ ok: false, error: 'no_text' });
	});
});

describe('Nota DEV 50 · partición por índice', () => {
	it('cada capítulo es una parte; >3000 se subdivide sin cortar frases; los cortos se fusionan', () => {
		const longChapter = Array.from({ length: 36 }, (_, i) => sentence(100 + i, 100)); // 3600
		const shortChapter = [sentence(200, 100), sentence(201, 100)]; // 200 (<150? no; 200)
		const tinyChapter = [sentence(300, 60)]; // 60 → se fusiona
		const pages: PdfTextPage[] = [
			...pagesFromSentences(longChapter, 4),
			...pagesFromSentences(shortChapter, 2),
			...pagesFromSentences(tinyChapter, 1)
		];
		const chapterPages = 9;
		const chapters: PdfChapter[] = [
			{ title: 'Chapter 1', page: 1, endPage: chapterPages },
			{ title: 'Chapter 2', page: chapterPages + 1, endPage: chapterPages + 1 },
			{ title: 'Chapter 3', page: chapterPages + 2, endPage: chapterPages + 2 }
		];
		const result = partitionPdfBook({ pages, chapters });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.parts.length).toBeGreaterThanOrEqual(3);
		for (const part of result.parts) {
			expect(part.words).toBeGreaterThanOrEqual(PDF_PART_MIN_WORDS);
			expect(part.words).toBeLessThanOrEqual(PDF_PART_MAX_WORDS);
		}
		// El capítulo 1 se dividió en subpartes con su título.
		const chapterOneParts = result.parts.filter((part) => part.title?.startsWith('Chapter 1'));
		expect(chapterOneParts.length).toBeGreaterThan(1);
		// El capítulo corto (60) no queda como parte <150.
		expect(result.parts.every((part) => part.words >= 150)).toBe(true);
		// Sin frases cortadas en ninguna parte.
		const original = new Set([...longChapter, ...shortChapter, ...tinyChapter]);
		for (const part of result.parts) {
			for (const piece of splitSentences(part.passage)) {
				expect(original.has(piece)).toBe(true);
			}
		}
	});

	it('un libro con índice <150 palabras → too_short', () => {
		const result = partitionPdfBook({
			pages: pagesFromSentences([sentence(1, 50)]),
			chapters: [{ title: 'Chapter 1', page: 1, endPage: 1 }]
		});
		expect(result).toEqual({ ok: false, error: 'too_short' });
	});
});

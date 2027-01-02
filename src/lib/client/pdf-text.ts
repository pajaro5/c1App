/**
 * H-308 · Limpieza determinista del texto extraído de un PDF (en el navegador;
 * `docs/specs/lectura-escritura.md` §2.1, RN-98/RN-87).
 *
 * Este módulo es puro (sin pdf.js, sin DOM, sin red): lo usan el lector del
 * navegador y los tests de unidad. No corrige ni reescribe el contenido:
 * - une palabras cortadas con guion al final de línea;
 * - rehace párrafos (las líneas del mismo párrafo se unen; los saltos de
 *   párrafo salen del hueco vertical o de un cambio de página, no del texto);
 * - quita números de página y encabezados/pies repetidos en las páginas
 *   elegidas.
 *
 * El PDF y su texto nunca se guardan aquí ni salen del dispositivo: solo se
 * devuelve el texto limpio del fragmento que el estudiante revisa y confirma.
 *
 * Nota DEV 50 · para el libro entero: opciones de limpieza (`title`/`author`)
 * para quitar encabezados/pies con el título/autor y restos `P a g e`;
 * recomposición conservadora de palabras pegadas conocidas (`I le` → `He`);
 * `partitionPdfBook` reparte en partes de 150–3000 palabras (por índice o por
 * tamaño objetivo 2000, sin cortar frases; fusiona la última <150).
 */
import { countWords } from './reading';

export const PDF_MAX_BYTES = 50 * 1024 * 1024;
export const PDF_MAX_BYTES_LABEL = '50 MB';

export interface PdfTextLine {
	text: string;
	/** Coordenada Y de la línea en la página (pdf.js: mayor = más arriba). */
	y: number;
}

export interface PdfTextPage {
	lines: PdfTextLine[];
}

export interface PdfOutlineEntry {
	title: string;
	/** Página 1-based del destino del marcador. */
	page: number;
}

export interface PdfChapter extends PdfOutlineEntry {
	/** Última página 1-based del capítulo (hasta el siguiente marcador o el final). */
	endPage: number;
}

export type PdfOpenError = 'protected' | 'invalid';
export type PdfPageRangeError = 'invalid';

function normalizeLine(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

/** ¿Es una línea de número de página (sola) en el borde de la página? */
function isPageNumberLine(text: string): boolean {
	return /^(?:\d{1,4}|page\s+\d{1,4}(?:\s+(?:of|\/)\s+\d{1,4})?|[-–—]\s*\d{1,4}\s*[-–—])$/i.test(
		text
	);
}

/** Limpieza opcional por libro (título/autor para encabezados repetidos). */
export interface PdfCleanOptions {
	title?: string;
	author?: string;
}

/** Restos de paginación mal extraídos: `P a g e`, `P a g e 12`, `Page 12`. */
function isSpacedPageLine(text: string): boolean {
	return /^\s*P\s*a\s*g\s*e(?:\s*[-–—]?\s*\d{1,4})?\s*$/i.test(text);
}

/** Encabezado/pie que es el título o el autor (con o sin número de página). */
function isBookRunningHead(text: string, options: PdfCleanOptions): boolean {
	const normalized = text
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.replace(/^[\d\s|–—-]+|[\d\s|–—-]+$/g, '')
		.trim();
	if (!normalized) return false;
	const candidates = [options.title, options.author]
		.map((value) => (value ?? '').toLowerCase().replace(/\s+/g, ' ').trim())
		.filter((value) => value.length >= 3);
	return candidates.some(
		(candidate) =>
			normalized === candidate ||
			normalized === `${candidate} page` ||
			normalized.startsWith(`${candidate} `) ||
			normalized.endsWith(` ${candidate}`)
	);
}

/**
 * Recomposición conservadora de palabras pegadas por la extracción. Solo
 * patrones de dos fragmentos que forman una palabra inglesa frecuente; si no
 * hay confianza, no se toca. No corrige gramática ni vocabulario.
 */
const GLUED_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
	[/\bI le\b/g, 'He'],
	[/\bT he\b/g, 'The'],
	[/\bT his\b/g, 'This'],
	[/\bT hat\b/g, 'That'],
	[/\bT hey\b/g, 'They'],
	[/\bW e\b/g, 'We'],
	[/\bW ith\b/g, 'With'],
	[/\bW as\b/g, 'Was'],
	[/\bW ere\b/g, 'Were'],
	[/\bA nd\b/g, 'And'],
	[/\bA re\b/g, 'Are'],
	[/\bA n\b/g, 'An'],
	[/\bI n\b/g, 'In'],
	[/\bI t\b/g, 'It'],
	[/\bI s\b/g, 'Is'],
	[/\bI f\b/g, 'If'],
	[/\bO f\b/g, 'Of'],
	[/\bO n\b/g, 'On'],
	[/\bO r\b/g, 'Or'],
	[/\bT o\b/g, 'To'],
	[/\bB ut\b/g, 'But'],
	[/\bB y\b/g, 'By'],
	[/\bF or\b/g, 'For'],
	[/\bH e\b/g, 'He'],
	[/\bH er\b/g, 'Her'],
	[/\bH is\b/g, 'His'],
	[/\bS he\b/g, 'She'],
	[/\bN ot\b/g, 'Not'],
	[/\bA t\b/g, 'At']
];

export function recombineGluedWords(text: string): string {
	let result = text;
	for (const [pattern, replacement] of GLUED_WORDS) {
		result = result.replace(pattern, replacement);
	}
	return result;
}

function joinLines(lines: string[]): string {
	let result = '';
	for (const line of lines) {
		const next = line.trim();
		if (!next) continue;
		if (!result) {
			result = next;
			continue;
		}
		if (result.endsWith('-')) {
			// Palabra cortada: minúscula → se une sin guion; mayúscula (p. ej.
			// compuesto) → se conserva el guion, sin espacio.
			const startsLower = /^[a-z]/.test(next);
			result = (startsLower ? result.slice(0, -1) : result) + next;
			continue;
		}
		result += ` ${next}`;
	}
	return result.replace(/\s+/g, ' ').trim();
}

interface PageContent {
	lines: PdfTextLine[];
}

/**
 * Limpia las páginas extraídas (en orden). Devuelve párrafos separados por
 * `\n\n`; sin encabezados/pies repetidos, números de página ni guiones de
 * corte. No altera mayúsculas, puntuación ni palabras (salvo unir un corte).
 */
export function cleanPdfPages(
	pages: readonly PdfTextPage[],
	options: PdfCleanOptions = {}
): string {
	const pageContents: PageContent[] = pages.map((page) => ({
		lines: (page.lines ?? [])
			.map((line) => ({
				text: normalizeLine(line.text ?? ''),
				y: Number.isFinite(line.y) ? line.y : 0
			}))
			.filter((line) => line.text.length > 0)
	}));

	// 1) Números de página, restos `P a g e` y título/autor repetidos: solo en
	// el borde superior/inferior (primeras o últimas 3 líneas de la página),
	// para no confundir una cifra o una mención del cuerpo.
	for (const page of pageContents) {
		const edge = (index: number): boolean =>
			index < 3 || index >= page.lines.length - 3;
		page.lines = page.lines.filter(
			(line, index) =>
				!(
					edge(index) &&
					(isPageNumberLine(line.text) ||
						isSpacedPageLine(line.text) ||
						isBookRunningHead(line.text, options))
				)
		);
	}

	// 2) Encabezados/pies repetidos: una misma línea en las 2 primeras o 2
	// últimas líneas de 2+ páginas de la selección. Se quita de esas posiciones.
	const countAt = (position: 'top' | 'bottom'): Map<string, number> => {
		const counts = new Map<string, number>();
		for (const page of pageContents) {
			const picked =
				position === 'top'
					? page.lines.slice(0, 2)
					: page.lines.slice(Math.max(0, page.lines.length - 2));
			for (const line of picked) {
				counts.set(line.text, (counts.get(line.text) ?? 0) + 1);
			}
		}
		return counts;
	};
	if (pageContents.length >= 2) {
		const topCounts = countAt('top');
		const bottomCounts = countAt('bottom');
		for (const page of pageContents) {
			const topSize = Math.min(2, page.lines.length);
			const bottomStart = Math.max(0, page.lines.length - 2);
			page.lines = page.lines.filter((line, index) => {
				const isTop = index < topSize;
				const isBottom = index >= bottomStart;
				if (isTop && (topCounts.get(line.text) ?? 0) >= 2) return false;
				if (isBottom && (bottomCounts.get(line.text) ?? 0) >= 2) return false;
				return true;
			});
		}
	}

	// 3) Párrafos: por hueco vertical (mayor que 1,5 × el interlineado mediano)
	// y por cambio de página. Un guion final seguido de minúscula continúa
	// palabra y puede cruzar de página; el resto de saltos abre párrafo.
	const paragraphs: string[] = [];
	let current: string[] = [];
	const flush = (): void => {
		if (current.length > 0) {
			const joined = joinLines(current);
			if (joined) paragraphs.push(joined);
			current = [];
		}
	};

	let previousPage = -1;
	let previousY: number | null = null;
	for (let pageIndex = 0; pageIndex < pageContents.length; pageIndex += 1) {
		const page = pageContents[pageIndex];
		if (page.lines.length === 0) {
			flush();
			previousY = null;
			previousPage = pageIndex;
			continue;
		}
		const gaps: number[] = [];
		for (let i = 1; i < page.lines.length; i += 1) {
			const gap = page.lines[i - 1].y - page.lines[i].y;
			if (gap > 0) gaps.push(gap);
		}
		// El interlineado típico es el salto mínimo: así un párrafo de pocas
		// líneas con un hueco mayor sigue detectándose como párrafo nuevo.
		const lineGap = gaps.length > 0 ? Math.min(...gaps) : 0;
		const breakGap = lineGap > 0 ? lineGap * 1.5 : 0;

		for (const line of page.lines) {
			const previousLine = current[current.length - 1];
			const continuesHyphen =
				typeof previousLine === 'string' &&
				previousLine.endsWith('-') &&
				/^[a-z]/.test(line.text);
			if (current.length > 0) {
				const pageChanged = pageIndex !== previousPage;
				const bigGap =
					previousY !== null && breakGap > 0 && previousY - line.y > breakGap;
				if (pageChanged && !continuesHyphen) flush();
				else if (!pageChanged && bigGap) flush();
			}
			current.push(line.text);
			previousY = line.y;
			previousPage = pageIndex;
		}
	}
	flush();
	return recombineGluedWords(paragraphs.join('\n\n'));
}

/** > 50 MB: no se abre el archivo. */
export function validatePdfSize(size: number): 'too_large' | null {
	if (!Number.isFinite(size) || size < 0) return 'too_large';
	return size > PDF_MAX_BYTES ? 'too_large' : null;
}

/** pdf.js: contraseña/protegido vs archivo inválido/dañado. */
export function classifyPdfError(error: unknown): PdfOpenError {
	if (error && typeof error === 'object' && 'name' in error) {
		const name = (error as { name?: unknown }).name;
		if (typeof name === 'string' && name === 'PasswordException') return 'protected';
	}
	return 'invalid';
}

/** Rango de páginas 1-based, inclusivo, dentro del PDF. */
export function validatePageRange(
	from: number,
	to: number,
	pageCount: number
): PdfPageRangeError | null {
	if (!Number.isInteger(pageCount) || pageCount < 1) return 'invalid';
	if (!Number.isInteger(from) || !Number.isInteger(to)) return 'invalid';
	if (from < 1 || to < from || to > pageCount) return 'invalid';
	return null;
}

/**
 * Capítulos a partir de los marcadores (top-level): ordenados por página y con
 * `endPage` = página anterior al siguiente capítulo, o la última del PDF.
 */
export function normalizePdfChapters(
	entries: readonly PdfOutlineEntry[],
	pageCount: number
): PdfChapter[] {
	if (!Number.isInteger(pageCount) || pageCount < 1) return [];
	const seen = new Set<string>();
	const valid = entries
		.filter((entry) => {
			const title = normalizeLine(entry.title ?? '');
			return (
				title.length > 0 &&
				Number.isInteger(entry.page) &&
				entry.page >= 1 &&
				entry.page <= pageCount
			);
		})
		.map((entry) => ({ title: normalizeLine(entry.title), page: entry.page }))
		.filter((entry) => {
			const key = `${entry.page}\u0000${entry.title}`;
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		})
		.sort((a, b) => a.page - b.page || a.title.localeCompare(b.title));
	return valid.map((entry, index) => ({
		...entry,
		endPage: index + 1 < valid.length ? Math.max(entry.page, valid[index + 1].page - 1) : pageCount
	}));
}

/** Número de capítulo sugerido por el título del índice ("Chapter 3" → 3). */
export function chapterNumberFromTitle(title: string, fallback: number): number {
	const match = /^\s*(?:chapter|ch\.?)\s+(\d{1,4})\b/i.exec(title ?? '');
	if (!match) return fallback;
	const number = Number(match[1]);
	return Number.isInteger(number) && number >= 1 ? number : fallback;
}

/* -------------------------------------------------------------------------- */
/* Nota DEV 50 · partes de un libro entero (150–3000 palabras, sin cortar frases) */
/* -------------------------------------------------------------------------- */

export const PDF_PART_MIN_WORDS = 150;
export const PDF_PART_TARGET_WORDS = 2000;
export const PDF_PART_MIN_TARGET_WORDS = 500;
export const PDF_PART_MAX_WORDS = 3000;

export interface PdfBookPart {
	title: string | null;
	passage: string;
	words: number;
}

export type PdfBookPartitionError = 'no_text' | 'too_short' | 'too_long';

export type PdfBookPartitionResult =
	| { ok: true; parts: PdfBookPart[]; doubtful: boolean }
	| { ok: false; error: PdfBookPartitionError };

/** Divide un texto en frases (respetando abreviaturas frecuentes). */
export function splitSentences(text: string): string[] {
	const normalized = text.replace(/\r\n?/g, '\n');
	const paragraphs = normalized
		.split(/\n{2,}/)
		.map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
		.filter(Boolean);
	const sentences: string[] = [];
	for (const paragraph of paragraphs) {
		const protectedText = paragraph
			.replace(/\b(Mr|Mrs|Ms|Dr|Prof|St|vs|etc)\./g, '$1\u0001')
			.replace(/\b(e\.g|i\.e)\./g, '$1\u0001');
		for (const raw of protectedText.split(/(?<=[.!?…])\s+/)) {
			const sentence = raw.replaceAll('\u0001', '.').trim();
			if (sentence) sentences.push(sentence);
		}
	}
	return sentences;
}

/**
 * Reparte un texto limpio en trozos de 500–3000 palabras (objetivo 2000), sin
 * cortar frases; la última puede ser menor y se fusiona con la anterior si
 * queda <150. Devuelve [] si el texto no llega a 150 palabras.
 */
export function splitTextIntoParts(
	text: string,
	options: { target?: number; minTarget?: number; max?: number; minPart?: number } = {}
): string[] {
	const target = options.target ?? PDF_PART_TARGET_WORDS;
	const max = options.max ?? PDF_PART_MAX_WORDS;
	const minPart = options.minPart ?? PDF_PART_MIN_WORDS;
	const sentences = splitSentences(text);
	if (sentences.length === 0 || countWords(sentences.join(' ')) < minPart) return [];
	const chunks: string[][] = [];
	let current: string[] = [];
	let currentWords = 0;
	for (const sentence of sentences) {
		const words = countWords(sentence);
		if (current.length > 0 && currentWords + words > max) {
			chunks.push(current);
			current = [];
			currentWords = 0;
		}
		current.push(sentence);
		currentWords += words;
		if (currentWords >= target) {
			chunks.push(current);
			current = [];
			currentWords = 0;
		}
	}
	if (current.length > 0) chunks.push(current);
	if (chunks.length === 0) return [];
	// La última <150 se fusiona con la anterior; si no cabe en 3000, se pasan
	// frases del final de la anterior para que la última llegue a 150.
	while (chunks.length > 1) {
		const last = chunks[chunks.length - 1];
		const lastWords = countWords(last.join(' '));
		if (lastWords >= minPart) break;
		const previous = chunks[chunks.length - 2];
		let moved = false;
		while (lastWords < minPart && previous.length > 1) {
			const previousWords = countWords(previous.join(' '));
			const candidate = previous[previous.length - 1];
			const candidateWords = countWords(candidate);
			if (previousWords - candidateWords < minPart) break;
			previous.pop();
			last.unshift(candidate);
			moved = true;
		}
		if (!moved && countWords(previous.join(' ')) + lastWords <= max) {
			previous.push(...last);
			chunks.pop();
			continue;
		}
		break;
	}
	return chunks.map((chunk) => chunk.join(' ').replace(/\s+/g, ' ').trim());
}

function mergeShortSections(
	sections: Array<{ title: string | null; text: string }>
): Array<{ title: string | null; text: string }> {
	const out = sections.map((section) => ({ ...section }));
	if (out.length > 1 && countWords(out[0].text) < PDF_PART_MIN_WORDS) {
		out[1] = {
			title: out[0].title ?? out[1].title,
			text: `${out[0].text}\n\n${out[1].text}`
		};
		out.shift();
	}
	const merged: Array<{ title: string | null; text: string }> = [];
	for (const section of out) {
		if (countWords(section.text) < PDF_PART_MIN_WORDS && merged.length > 0) {
			const previous = merged[merged.length - 1];
			previous.text = `${previous.text}\n\n${section.text}`;
			previous.title = previous.title ?? section.title;
		} else {
			merged.push({ ...section });
		}
	}
	return merged;
}

/**
 * Nota DEV 50 · libro entero → partes. Con índice (`chapters`) cada capítulo es
 * una sección (se subdivide por frases si >3000); sin índice se limpia el
 * libro y se parte por tamaño (objetivo 2000, 500–3000). Los capítulos <150 se
 * fusionan con el vecino; un libro <150 → `too_short`; sin texto → `no_text`.
 * El PDF y su texto no salen de esta función ni del dispositivo.
 */
export function partitionPdfBook(input: {
	pages: readonly PdfTextPage[];
	chapters?: readonly PdfChapter[];
	title?: string;
	author?: string;
}): PdfBookPartitionResult {
	const pages = input.pages ?? [];
	const options: PdfCleanOptions = { title: input.title, author: input.author };
	const outline = (input.chapters ?? []).filter(
		(chapter) =>
			chapter.page >= 1 &&
			chapter.endPage >= chapter.page &&
			chapter.page <= pages.length &&
			chapter.endPage <= pages.length
	);
	const sections: Array<{ title: string | null; text: string }> = [];
	if (outline.length > 0) {
		for (const chapter of outline) {
			const text = cleanPdfPages(pages.slice(chapter.page - 1, chapter.endPage), options);
			if (text.trim()) sections.push({ title: chapter.title || null, text });
		}
	} else {
		const text = cleanPdfPages(pages, options);
		if (text.trim()) sections.push({ title: null, text });
	}
	if (sections.length === 0) return { ok: false, error: 'no_text' };
	const merged = mergeShortSections(sections);
	const totalWords = merged.reduce((sum, section) => sum + countWords(section.text), 0);
	if (totalWords < PDF_PART_MIN_WORDS) return { ok: false, error: 'too_short' };
	const parts: PdfBookPart[] = [];
	for (const section of merged) {
		const chunks = splitTextIntoParts(section.text);
		if (chunks.length === 0) continue;
		for (let index = 0; index < chunks.length; index += 1) {
			const passage = chunks[index];
			const title = section.title
				? chunks.length > 1
					? `${section.title} (${index + 1})`
					: section.title
				: null;
			parts.push({ title, passage, words: countWords(passage) });
		}
	}
	if (parts.length === 0) return { ok: false, error: 'too_short' };
	if (parts.some((part) => part.words > PDF_PART_MAX_WORDS)) {
		return { ok: false, error: 'too_long' };
	}
	const doubtful = parts.some(
		(part) =>
			/\bP\s+a\s+g\s+e\b|\b(?:I le|T he|T his|W e|A nd)\b/.test(part.passage)
	);
	return { ok: true, parts, doubtful };
}

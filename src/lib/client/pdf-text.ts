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
 */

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
export function cleanPdfPages(pages: readonly PdfTextPage[]): string {
	const pageContents: PageContent[] = pages.map((page) => ({
		lines: (page.lines ?? [])
			.map((line) => ({
				text: normalizeLine(line.text ?? ''),
				y: Number.isFinite(line.y) ? line.y : 0
			}))
			.filter((line) => line.text.length > 0)
	}));

	// 1) Números de página: solo en el borde superior/inferior (primeras o
	// últimas 3 líneas de la página), para no confundir una cifra del cuerpo.
	for (const page of pageContents) {
		const edge = (index: number): boolean =>
			index < 3 || index >= page.lines.length - 3;
		page.lines = page.lines.filter((line, index) => !(edge(index) && isPageNumberLine(line.text)));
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
	return paragraphs.join('\n\n');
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

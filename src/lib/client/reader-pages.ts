/**
 * Punto 54 · paginado del lector (lógica pura).
 *
 * Los bloques se construyen con los mismos items de `buildReaderItems` que
 * pinta el lector: un bloque termina en fin de frase o de párrafo y nunca se
 * parte por dentro de una palabra ni de un chunk resaltado. La altura real se
 * mide en el componente (fuente/ancho); aquí solo se empaquetan alturas y se
 * calcula el ancla, para poder probar los límites sin navegador.
 */
import type { ReaderChunk, ReaderInlineItem } from './reader';
import { buildReaderItems } from './reader';

export interface ReaderPageBlock {
	start: number;
	end: number;
	items: ReaderInlineItem[];
}

function itemEndsSentence(item: ReaderInlineItem): boolean {
	if (item.kind === 'text') {
		if (/\n\s*\n/.test(item.text)) return true;
		return /[.!?…]["'”’)\]]*\s*$/.test(item.text);
	}
	return /[.!?…]["'”’)\]]*$/.test(item.suffix ?? '');
}

function itemEndsParagraph(item: ReaderInlineItem): boolean {
	return item.kind === 'text' && /\n\s*\n/.test(item.text);
}

/**
 * Agrupa el pasaje en bloques de frase/párrafo (offsets exactos del pasaje).
 * El texto no se altera: cada item conserva su texto y sufijo.
 */
export function buildPageBlocks(passage: string, chunks: readonly ReaderChunk[]): ReaderPageBlock[] {
	const items = buildReaderItems(passage, chunks);
	const blocks: ReaderPageBlock[] = [];
	let current: ReaderInlineItem[] = [];
	const flush = (): void => {
		if (current.length === 0) return;
		blocks.push({
			start: current[0].start,
			end: current[current.length - 1].end,
			items: current
		});
		current = [];
	};
	for (const item of items) {
		current.push(item);
		if (itemEndsParagraph(item) || itemEndsSentence(item)) flush();
	}
	flush();
	return blocks;
}

/**
 * `Page n of total · percent%`: porcentaje = página actual / total, redondeado
 * (2 de 5 = 40%, como la maqueta), acotado a 0–100.
 */
export function pagePercent(pageIndex: number, total: number): number {
	if (!Number.isFinite(total) || total <= 0) return 0;
	const safePage = Math.max(0, Math.min(total - 1, Math.trunc(pageIndex)));
	return Math.max(0, Math.min(100, Math.round(((safePage + 1) / total) * 100)));
}

/**
 * Empaqueta bloques ya medidos en páginas sin superar `capacity` (alturas en
 * píxeles). Un bloque más alto que la página queda solo en su página (el
 * componente lo parte antes por items si hace falta).
 */
export function packPagesByHeight<T extends { height: number }>(
	blocks: readonly T[],
	capacity: number
): T[][] {
	const pages: T[][] = [];
	let current: T[] = [];
	let height = 0;
	for (const block of blocks) {
		const blockHeight = Math.max(0, block.height);
		if (current.length > 0 && height + blockHeight > capacity) {
			pages.push(current);
			current = [];
			height = 0;
		}
		current.push(block);
		height += blockHeight;
	}
	if (current.length > 0) pages.push(current);
	return pages.length > 0 ? pages : [[]];
}

/** Página que contiene la posición `anchorOffset` (offset de carácter). */
export function pageForAnchor(blocksByPage: readonly (readonly ReaderPageBlock[])[], anchorOffset: number): number {
	if (blocksByPage.length === 0) return 0;
	const anchor = Number.isFinite(anchorOffset) ? Math.max(0, Math.trunc(anchorOffset)) : 0;
	for (let page = 0; page < blocksByPage.length; page += 1) {
		const blocks = blocksByPage[page];
		if (blocks.length === 0) continue;
		if (anchor >= blocks[0].start && anchor < blocks[blocks.length - 1].end) return page;
	}
	const last = blocksByPage.length - 1;
	const lastPage = blocksByPage[last];
	if (lastPage.length > 0 && anchor >= lastPage[lastPage.length - 1].end) return last;
	return 0;
}

/** Offset de la primera palabra visible de una página (ancla a guardar). */
export function blockAnchorOffset(blocks: readonly ReaderPageBlock[]): number {
	return blocks.length > 0 ? blocks[0].start : 0;
}

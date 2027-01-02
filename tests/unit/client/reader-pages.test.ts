import { describe, expect, it } from 'vitest';
import {
	blockAnchorOffset,
	buildPageBlocks,
	pageForAnchor,
	pagePercent,
	packPagesByHeight
} from '$lib/client/reader-pages';

const PASSAGE =
	'Mara climbed the stone steps slowly. She smiled at the harbour.\n\nThen she walked home.';
const CHUNKS = [
	{ start: 5, end: 12, text: 'climbed', kind: 'phave', label: 'climb' },
	{ start: 74, end: 85, text: 'walked home', kind: 'phave', label: 'walk home' }
];

describe('reader-pages · bloques y paginado (54)', () => {
	it('agrupa por frases/párrafos sin partir palabras ni chunks', () => {
		const blocks = buildPageBlocks(PASSAGE, CHUNKS);
		expect(blocks.length).toBeGreaterThanOrEqual(3);
		// El texto de los items (con sus sufijos de puntuación) reproduce el
		// pasaje exacto; los bloques solo lo agrupan, no lo recortan.
		const rebuilt = blocks
			.flatMap((block) => block.items)
			.map((item) => item.text + ('suffix' in item ? (item.suffix ?? '') : ''))
			.join('');
		expect(rebuilt).toBe(PASSAGE);
		for (const block of blocks) {
			expect(block.start).toBeGreaterThanOrEqual(0);
			expect(block.end).toBeLessThanOrEqual(PASSAGE.length);
			expect(block.end).toBeGreaterThan(block.start);
			for (const item of block.items) {
				if (item.kind === 'chunk') {
					const chunk = CHUNKS.find((c) => c.start === item.start);
					expect(chunk).toBeDefined();
					expect(item.end).toBe(chunk!.end);
				}
			}
		}
	});

	it('empaqueta alturas sin superar la capacidad y respeta el orden', () => {
		const blocks = [
			{ id: 0, height: 100 },
			{ id: 1, height: 150 },
			{ id: 2, height: 80 },
			{ id: 3, height: 40 }
		];
		const pages = packPagesByHeight(blocks, 200);
		expect(pages.map((page) => page.map((b) => b.id))).toEqual([[0], [1], [2, 3]]);
		expect(packPagesByHeight([{ id: 0, height: 500 }], 200)).toHaveLength(1);
		expect(packPagesByHeight([], 200)).toEqual([[]]);
	});

	it('calcula el porcentaje de página (página actual / total, redondeado)', () => {
		expect(pagePercent(1, 5)).toBe(40);
		expect(pagePercent(0, 1)).toBe(100);
		expect(pagePercent(2, 3)).toBe(100);
		expect(pagePercent(0, 3)).toBe(33);
		expect(pagePercent(4, 5)).toBe(100);
		expect(pagePercent(0, 0)).toBe(0);
		expect(pagePercent(-4, 5)).toBe(20);
		expect(pagePercent(99, 5)).toBe(100);
	});

	it('encuentra la página de un ancla y su offset inicial', () => {
		const pages = [
			[
				{ start: 0, end: 37, items: [] },
				{ start: 37, end: 64, items: [] }
			],
			[{ start: 64, end: 83, items: [] }]
		];
		expect(pageForAnchor(pages, 0)).toBe(0);
		expect(pageForAnchor(pages, 40)).toBe(0);
		expect(pageForAnchor(pages, 64)).toBe(1);
		expect(pageForAnchor(pages, 999)).toBe(1);
		expect(pageForAnchor([], 10)).toBe(0);
		expect(blockAnchorOffset(pages[1])).toBe(64);
		expect(blockAnchorOffset([])).toBe(0);
	});

	it('al cambiar de tamaño conserva el ancla: la página que la contiene', () => {
		const before = [
			[{ start: 0, end: 30, items: [] }],
			[{ start: 30, end: 60, items: [] }],
			[{ start: 60, end: 90, items: [] }]
		];
		const anchor = 35;
		const beforePage = pageForAnchor(before, anchor);
		expect(beforePage).toBe(1);
		const after = [
			[{ start: 0, end: 20, items: [] }],
			[{ start: 20, end: 40, items: [] }],
			[{ start: 40, end: 60, items: [] }],
			[{ start: 60, end: 90, items: [] }]
		];
		expect(pageForAnchor(after, anchor)).toBe(1);
	});
});

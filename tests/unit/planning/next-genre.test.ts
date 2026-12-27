/**
 * H-503 · RN-18 `nextGenre(history)` (planning/domain): 5 géneros en 6 semanas,
 * ensayo al menos cada 3, empate por más tiempo sin salir; sin historial → essay.
 */
import { describe, expect, it } from 'vitest';
import { nextGenre, WRITING_GENRES } from '../../../src/lib/server/modules/planning/domain/plan';

describe('H-503 · nextGenre (RN-18)', () => {
	it('sin historial → essay; [essay] → email_letter; [review, report] → essay', () => {
		expect(nextGenre([])).toBe('essay');
		expect(nextGenre(['essay'])).toBe('email_letter');
		expect(nextGenre(['review', 'report'])).toBe('essay');
		expect(nextGenre(['report', 'review'])).toBe('essay');
	});

	it('ventana de 6 semanas contiene los 5 géneros y un ensayo cada 3', () => {
		const sequence: string[] = ['essay'];
		for (let i = 0; i < 8; i += 1) sequence.push(nextGenre(sequence));
		// Sin dos semanas seguidas sin ensayo y sin 6 semanas sin algún género.
		for (let i = 0; i < sequence.length; i += 1) {
			const window = sequence.slice(i, i + 6);
			if (window.length === 6) {
				for (const genre of WRITING_GENRES) expect(window).toContain(genre);
			}
		}
		for (let i = 2; i < sequence.length; i += 1) {
			expect(sequence.slice(i - 2, i + 1)).toContain('essay');
		}
		expect(sequence).toEqual([
			'essay',
			'email_letter',
			'proposal',
			'essay',
			'report',
			'review',
			'essay',
			'email_letter',
			'proposal'
		]);
	});

	it('empate por más tiempo sin salir: el que lleva más semanas sin aparecer', () => {
		// essay en las 2 últimas; email salió hace 1, proposal hace 2, report/review nunca.
		// Los que nunca salieron empatan y el orden fijo elige report antes que review.
		expect(nextGenre(['essay', 'email_letter', 'proposal', 'essay'])).toBe('report');
		// email es el más antiguo de los cuatro: sale email.
		expect(nextGenre(['essay', 'proposal', 'report', 'review', 'essay'])).toBe('email_letter');
	});
});

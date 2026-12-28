import { describe, expect, it } from 'vitest';
import { deriveScaffoldingLevel } from '$lib/shared/writing-scaffolding';

/**
 * H-315 · nivel de andamiaje (inicios de párrafo) derivado de las bandas de
 * Organisation de los textos de práctica, en orden cronológico:
 * full → partial con 2 seguidos ≥3; partial → none con 2 seguidos ≥4; no baja.
 */
describe('H-315 · nivel de andamiaje', () => {
	it('sin textos o con menos de 2 seguidos ≥3 se queda en full', () => {
		expect(deriveScaffoldingLevel([])).toBe('full');
		expect(deriveScaffoldingLevel([3])).toBe('full');
		expect(deriveScaffoldingLevel([4, 2, 4])).toBe('full');
		expect(deriveScaffoldingLevel([null, 3, 2])).toBe('full');
	});

	it('2 textos seguidos con Organisation ≥3 suben a partial', () => {
		expect(deriveScaffoldingLevel([3, 3])).toBe('partial');
		expect(deriveScaffoldingLevel([4, 4])).toBe('partial');
		expect(deriveScaffoldingLevel([2, 3, 3])).toBe('partial');
	});

	it('2 textos seguidos con Organisation ≥4 estando en partial suben a none', () => {
		expect(deriveScaffoldingLevel([3, 3, 4, 4])).toBe('none');
		expect(deriveScaffoldingLevel([3, 3, 3, 4, 4])).toBe('none');
		expect(deriveScaffoldingLevel([4, 4, 4])).toBe('none');
	});

	it('un texto flojo reinicia la racha y no baja de nivel', () => {
		expect(deriveScaffoldingLevel([3, 3, 3, 2, 3])).toBe('partial');
		expect(deriveScaffoldingLevel([3, 3, 4, 4, 2, 2])).toBe('none');
		expect(deriveScaffoldingLevel([3, 3, 4, 3, 4, 4])).toBe('none');
	});
});

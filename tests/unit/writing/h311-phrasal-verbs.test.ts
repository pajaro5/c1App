import { describe, expect, it } from 'vitest';
import { phrasalVerbCountsForProductive } from '$lib/shared/phrasal-verbs';

/**
 * H-311 (RN-101): en la escritura semanal, usar bien un phrasal verb cuenta
 * en la pista productiva; mal usado solo recibe feedback; no usarlo no
 * penaliza (no se registra en el SRS).
 */
describe('H-311 · phrasal verbs en la escritura semanal', () => {
	it('good y easy cuentan en productiva', () => {
		expect(phrasalVerbCountsForProductive('good')).toBe(true);
		expect(phrasalVerbCountsForProductive('easy')).toBe(true);
	});

	it('hard (mal usado) no cuenta en productiva: solo feedback', () => {
		expect(phrasalVerbCountsForProductive('hard')).toBe(false);
	});

	it('absent (no usado) no penaliza ni toca el SRS', () => {
		expect(phrasalVerbCountsForProductive('absent')).toBe(false);
	});
});

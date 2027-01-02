/**
 * Punto 57 · resultado de vocabulario sin estimación (0–0).
 *
 * Cubre el helper puro que decide si hay rango que mostrar y el copy nuevo de
 * los dos renderizadores (resultado de vocabulario y tile de PlacementResult).
 * El cálculo (scoring) no se toca.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasVocabEstimate } from '../../../src/lib/shared/vocab-result';

type CopyNode = string | { [key: string]: CopyNode };
const en = JSON.parse(
	fs.readFileSync(path.resolve(process.cwd(), 'src/lib/i18n/en.json'), 'utf8')
) as CopyNode;

function text(...keys: string[]): string {
	let node: CopyNode | undefined = en;
	for (const key of keys) {
		if (!node || typeof node === 'string') throw new Error(`copy: falta ${keys.join('.')}`);
		node = node[key];
	}
	if (typeof node !== 'string') throw new Error(`copy: ${keys.join('.')} no es texto`);
	return node;
}

describe('Punto 57 · hasVocabEstimate', () => {
	it('solo 0–0 significa «sin estimación»', () => {
		expect(hasVocabEstimate({ min: 0, max: 0 })).toBe(false);
	});

	it('cualquier otro rango sigue siendo estimable', () => {
		expect(hasVocabEstimate({ min: 0, max: 1 })).toBe(true);
		expect(hasVocabEstimate({ min: 1, max: 1 })).toBe(true);
		expect(hasVocabEstimate({ min: 500, max: 900 })).toBe(true);
		expect(hasVocabEstimate({ min: 1800, max: 4200 })).toBe(true);
	});
});

describe('Punto 57 · copy honesto sin estimación', () => {
	it('hay mensaje y nota en vocabulario y en el resultado', () => {
		const vocabMessage = text('placement', 'vocab', 'result', 'vocabUnavailable');
		const vocabNote = text('placement', 'vocab', 'result', 'vocabUnavailableNote');
		const resultMessage = text('placement', 'result', 'vocabUnavailable');
		const resultNote = text('placement', 'result', 'vocabUnavailableNote');
		expect(vocabMessage.length).toBeGreaterThan(0);
		expect(vocabNote.length).toBeGreaterThan(0);
		expect(resultMessage.length).toBeGreaterThan(0);
		expect(resultNote.length).toBeGreaterThan(0);
		expect(vocabMessage).toBe(resultMessage);
		expect(vocabNote).toBe(resultNote);
	});

	it('no promete cifra ni una estimación sólida', () => {
		for (const keys of [
			['placement', 'vocab', 'result', 'vocabUnavailable'],
			['placement', 'vocab', 'result', 'vocabUnavailableNote'],
			['placement', 'result', 'vocabUnavailable'],
			['placement', 'result', 'vocabUnavailableNote']
		]) {
			const value = text(...keys);
			expect(value, keys.join('.')).not.toMatch(/Between\s+0\s+and\s+0/i);
			expect(value, keys.join('.')).not.toMatch(/\bsolid\b/i);
		}
		for (const keys of [
			['placement', 'vocab', 'result', 'vocabUnavailable'],
			['placement', 'result', 'vocabUnavailable']
		]) {
			expect(text(...keys), keys.join('.')).toMatch(/couldn't estimate/i);
		}
		// La nota dice que se puede seguir; no promete una estimación.
		for (const keys of [
			['placement', 'vocab', 'result', 'vocabUnavailableNote'],
			['placement', 'result', 'vocabUnavailableNote']
		]) {
			expect(text(...keys), keys.join('.')).toMatch(/still continue|plan will start/i);
		}
	});

	it('conserva el copy de los rangos con estimación (no cambia el resto)', () => {
		expect(text('placement', 'vocab', 'result', 'vocabRange')).toContain('Between {min} and {max}');
		expect(text('placement', 'vocab', 'result', 'reliable')).toContain('solid starting estimate');
		expect(text('placement', 'vocab', 'result', 'vocabCaption')).toContain('starting estimate');
		expect(text('placement', 'result', 'vocabRange')).toContain('Between {min} and {max}');
		expect(text('placement', 'result', 'vocabLowReliability')).toContain('rough starting point');
	});
});

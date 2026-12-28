/**
 * H-314 · unidad: tokenización de la transcripción para tocar palabra/chunk
 * y validación de la selección que viaja al servidor (offsets del turno).
 * El texto del guion no se hardcodea: se usan frases sintéticas.
 */
import { describe, expect, it } from 'vitest';
import {
	listeningSelectionAt,
	listeningTokens
} from '../../../src/lib/shared/listening-words';

describe('H-314 · listeningTokens', () => {
	it('separa palabras y conserva texto/offsets exactos (incluye apóstrofos)', () => {
		const text = "I'd rather stay, but it's late.";
		const tokens = listeningTokens(text);
		expect(tokens.map((token) => token.text).join('')).toBe(text);
		expect(tokens.filter((token) => token.word).map((token) => token.text)).toEqual([
			"I'd",
			'rather',
			'stay',
			'but',
			"it's",
			'late'
		]);
		for (const token of tokens) {
			expect(text.slice(token.start, token.end)).toBe(token.text);
		}
	});

	it('texto vacío o sin letras → sin tokens de palabra', () => {
		expect(listeningTokens('')).toEqual([]);
		expect(listeningTokens(' ... 42 ').filter((token) => token.word)).toEqual([]);
	});
});

describe('H-314 · listeningSelectionAt', () => {
	const text = 'She recommended a useful technique for the exam.';
	it('devuelve la palabra o chunk literal si los offsets son válidos', () => {
		const start = text.indexOf('useful');
		const end = start + 'useful'.length;
		expect(listeningSelectionAt(text, start, end)).toBe('useful');
		const chunkStart = text.indexOf('useful');
		const chunkEnd = text.indexOf('technique') + 'technique'.length;
		expect(listeningSelectionAt(text, chunkStart, chunkEnd)).toBe('useful technique');
	});

	it('rechaza offsets fuera de rango, vacíos, con espacios en los extremos, sin letras o demasiado largos', () => {
		expect(listeningSelectionAt(text, -1, 3)).toBeNull();
		expect(listeningSelectionAt(text, 0, text.length + 1)).toBeNull();
		expect(listeningSelectionAt(text, 3, 3)).toBeNull();
		expect(listeningSelectionAt(text, 0, 1)).toBe('S');
		expect(listeningSelectionAt('  hello', 0, 7)).toBeNull();
		expect(listeningSelectionAt('hello  ', 0, 7)).toBeNull();
		expect(listeningSelectionAt('... 42', 0, 6)).toBeNull();
		expect(listeningSelectionAt('a'.repeat(201), 0, 201)).toBeNull();
		expect(listeningSelectionAt(Array.from({ length: 41 }, () => 'word').join(' '), 0, 204)).toBeNull();
		expect(listeningSelectionAt(text, 1.5, 3)).toBeNull();
	});
});

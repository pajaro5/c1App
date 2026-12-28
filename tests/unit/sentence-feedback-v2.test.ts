/**
 * H-309 · unitario puro (sin BD/LLM): el tip de naturalidad no cambia el
 * veredicto, exige un fragmento literal de la frase y no reescribe 5+ palabras.
 */
import { describe, expect, it } from 'vitest';
import {
	tipFragmentMatchesSentence,
	validateSentenceFeedbackOutput
} from '../../src/lib/server/modules/content/domain/sentence-feedback';

const SENTENCE = 'She looks after her littel brother every afternoon.';
const CHUNK = 'look after';

function out(overrides: Record<string, unknown> = {}) {
	return {
		verdict: 'correct',
		explanation: 'Look after is used correctly here.',
		example: null,
		tip: null,
		...overrides
	};
}

describe('H-309 · sentence-feedback-v2 (unitario)', () => {
	it('el mismo veredicto es válido con tip null o con un tip literal', () => {
		expect(validateSentenceFeedbackOutput({ output: out(), sentence: SENTENCE, chunk: CHUNK }).ok).toBe(true);
		expect(
			validateSentenceFeedbackOutput({
				output: out({ tip: { fragment: 'littel brother', note: '"little" is the correct spelling here.' } }),
				sentence: SENTENCE,
				chunk: CHUNK
			}).ok
		).toBe(true);
	});

	it('fragmento literal consecutivo (1–5); 6 o no consecutivo se rechazan', () => {
		expect(tipFragmentMatchesSentence('littel brother', SENTENCE)).toBe(true);
		expect(tipFragmentMatchesSentence('she brother', SENTENCE)).toBe(false);
		expect(tipFragmentMatchesSentence('littel', 'She looks after her littel brother.')).toBe(true);
		const six = validateSentenceFeedbackOutput({
			output: out({ tip: { fragment: 'She looks after her littel brother', note: 'x' } }),
			sentence: SENTENCE,
			chunk: CHUNK
		});
		expect(six).toEqual({ ok: false, reasons: ['tip_fragment_too_long'] });
	});

	it('nota: 160 exactos se aceptan, 161 se rechazan; 5+ palabras de la frase se rechazan', () => {
		const note160 = `"${'a'.repeat(160)}"`;
		const ok = validateSentenceFeedbackOutput({
			output: out({ tip: { fragment: 'littel', note: 'x'.repeat(160) } }),
			sentence: SENTENCE,
			chunk: CHUNK
		});
		expect(ok.ok).toBe(true);
		expect(note160.length).toBeGreaterThan(160);
		const tooLong = validateSentenceFeedbackOutput({
			output: out({ tip: { fragment: 'littel', note: 'x'.repeat(161) } }),
			sentence: SENTENCE,
			chunk: CHUNK
		});
		expect(tooLong).toEqual({ ok: false, reasons: ['tip_note_too_long'] });
		const rewrite = validateSentenceFeedbackOutput({
			output: out({ tip: { fragment: 'littel', note: 'She looks after her littel brother every afternoon.' } }),
			sentence: SENTENCE,
			chunk: CHUNK
		});
		expect(rewrite).toEqual({ ok: false, reasons: ['no_rewrite_5_words'] });
	});
});

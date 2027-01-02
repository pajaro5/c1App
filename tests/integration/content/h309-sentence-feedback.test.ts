/**
 * H-309 Â· sentence-feedback-v2: tip de naturalidad, fragmento copiado de la
 * frase, lÃ­mites, no reescritura/PII, prompt v2 y fixtures de faltas fuera del
 * chunk. Sin BD ni LLM real; los 20 casos H-307 + 6 extra se ejecutan aparte con
 * `scripts/sentence-feedback-quality.ts` + DeepSeek real (solo agregados).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
	fakeSentenceFeedbackOutput,
	tipFragmentMatchesSentence,
	validateSentenceFeedbackOutput,
	type SentenceFeedbackOutput
} from '../../../src/lib/server/modules/content/domain/sentence-feedback';
import { validateContentDir } from '../../../src/lib/server/modules/content/infrastructure/validate';
import {
	createSentenceFeedbackContentSource,
	loadSentenceFeedbackPrompt,
	SENTENCE_FEEDBACK_PROMPT_RELATIVE,
	sentenceFeedbackPromptVersion
} from '../../../src/lib/server/modules/content/infrastructure/sentence-feedback-content';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONTENT_DIR = path.resolve(HERE, '../../../content');
const EXTRA_FIXTURE = path.join(HERE, 'fixtures', 'sentence-feedback-cases.v2.json');

const CHUNK = 'look after';
const SENTENCE = 'She looks after her littel brother every afternoon.';
const BASE = {
	verdict: 'correct' as const,
	explanation: 'Look after is used correctly here.',
	example: null,
	tip: null
};

function validate(output: unknown) {
	return validateSentenceFeedbackOutput({ output, sentence: SENTENCE, chunk: CHUNK });
}

function withTip(tip: unknown, overrides: Partial<SentenceFeedbackOutput> = {}) {
	return { ...BASE, ...overrides, tip } as unknown;
}

describe('H-309 Â· tip de naturalidad (fragmento y nota)', () => {
	it('acepta tip null, tip con correct y un fragmento literal de 1â€“5 palabras', () => {
		expect(validate(BASE).ok).toBe(true);
		expect(
			validate(
				withTip(
					{ fragment: 'littel brother', note: '"little" is the correct spelling here.' },
					{ verdict: 'minor', explanation: 'Look after is used correctly here, but check one small spelling error elsewhere.' }
				)
			).ok
		).toBe(true);
		expect(
			validate(withTip({ fragment: 'She looks after her littel', note: '"littel" is the correct spelling.' })).ok
		).toBe(true);
		expect(tipFragmentMatchesSentence('littel brother', SENTENCE)).toBe(true);
		expect(tipFragmentMatchesSentence('She looks after her littel', SENTENCE)).toBe(true);
	});

	it('rechaza schema: tip obligatorio, objeto estricto, vacÃ­os y fragmento no literal', () => {
		expect(validate({ verdict: 'correct', explanation: 'Look after is correct.', example: null })).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(validate({ ...BASE, extra: 1 })).toEqual({ ok: false, reasons: ['schema'] });
		expect(validate(withTip({ fragment: 'littel', note: 'x', extra: 1 }))).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(validate(withTip({ fragment: '', note: 'x' }))).toEqual({ ok: false, reasons: ['schema'] });
		expect(validate(withTip({ fragment: 'littel', note: '' }))).toEqual({ ok: false, reasons: ['schema'] });
		expect(validate(withTip(42))).toEqual({ ok: false, reasons: ['schema'] });
		expect(
			validate(withTip({ fragment: 'little brother', note: '"little" is the correct spelling.' }))
		).toEqual({ ok: false, reasons: ['tip_fragment_not_in_sentence'] });
		expect(
			validate(withTip({ fragment: 'She brother', note: '"She" is not the problem.' }))
		).toEqual({ ok: false, reasons: ['tip_fragment_not_in_sentence'] });
		expect(
			validate(withTip({ fragment: 'She looks after her littel brother', note: '"littel" is the correct spelling.' }))
		).toEqual({ ok: false, reasons: ['tip_fragment_too_long'] });
	});

	it('rechaza nota >160, reescritura de 5+ palabras, cita larga y PII', () => {
		expect(
			validate(withTip({ fragment: 'littel', note: `x${'a'.repeat(160)}` }))
		).toEqual({ ok: false, reasons: ['tip_note_too_long'] });
		expect(
			validate(
				withTip({
					fragment: 'littel',
					note: 'She looks after her littel brother every afternoon.'
				})
			)
		).toEqual({ ok: false, reasons: ['no_rewrite_5_words'] });
		expect(
			validate(withTip({ fragment: 'littel', note: '"this is a very long quote" is not natural.' }))
		).toEqual({ ok: false, reasons: ['quote_too_long'] });
		expect(
			validate(withTip({ fragment: 'littel', note: 'Write to help@example.test for help.' }))
		).toEqual({ ok: false, reasons: ['pii_in_output'] });
	});

	it('fake tip determinista y vÃ¡lido; el tip no cambia el veredicto', () => {
		const tip = fakeSentenceFeedbackOutput({ chunk: CHUNK, sentence: SENTENCE, profile: 'tip' });
		expect(tip).toMatchObject({ verdict: 'correct' });
		expect((tip as { tip?: unknown }).tip).not.toBeNull();
		expect(validate(tip).ok).toBe(true);
	});
});

describe('H-309 Â· prompt v2, content:validate y fixtures', () => {
	it('content:validate real = 89 (v1 + v2); el prompt activo es v2 y la versiÃ³n es v2+hash', async () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		const files = result.filesChecked.map((file) => file.replace(/\\/g, '/'));
		expect(files.some((file) => file.endsWith('prompts/sentence-feedback-v1.md'))).toBe(true);
		expect(files.some((file) => file.endsWith('prompts/sentence-feedback-v2.md'))).toBe(true);

		const loaded = loadSentenceFeedbackPrompt(CONTENT_DIR);
		expect(loaded.errors).toEqual([]);
		expect(loaded.filesChecked).toHaveLength(1);
		const prompt = loaded.prompt!;
		expect(prompt.version).toBe('sentence-feedback-v2');
		expect(prompt.outputSchema).toBe('sentence-feedback-v2');
		expect(prompt.temperature).toBe(0.2);
		expect(prompt.template).toMatch(/tip/i);
		expect(prompt.template).toMatch(/1 to\s+4 consecutive words/i);
		expect(prompt.template).toMatch(/copied exactly/i);
		expect(prompt.template).not.toMatch(/corrected_sentence|rewritten_sentence/);
		const raw = fs.readFileSync(path.join(CONTENT_DIR, SENTENCE_FEEDBACK_PROMPT_RELATIVE), 'utf8');
		expect(prompt.promptVersion).toBe(sentenceFeedbackPromptVersion(raw, 'v2'));
		expect(prompt.promptVersion).toMatch(/^sentence-feedback@v2\+[0-9a-f]{8}$/);
		const active = await createSentenceFeedbackContentSource({ contentDir: CONTENT_DIR }).prompt();
		expect(active.version).toBe('sentence-feedback-v2');
	});

	it('fixture H-309 de faltas fuera del chunk: 6 casos sintÃ©ticos, con tip esperado, sin salidas ni claves reales', () => {
		const fixture = JSON.parse(fs.readFileSync(EXTRA_FIXTURE, 'utf8')) as {
			version: string;
			cases: Array<{
				id: string;
				chunk: string;
				sense: string;
				definition: string;
				sentence: string;
				expectedVerdict: string;
				expectTip?: boolean;
			}>;
		};
		expect(fixture.version).toBe('sentence-feedback-cases.v2');
		expect(fixture.cases).toHaveLength(6);
		expect(new Set(fixture.cases.map((item) => item.id)).size).toBe(6);
		for (const item of fixture.cases) {
			expect(item.sentence.trim().length).toBeGreaterThan(0);
			expect(item.sentence.trim().length).toBeLessThanOrEqual(300);
			expect(['correct', 'minor', 'incorrect']).toContain(item.expectedVerdict);
		}
		expect(fixture.cases.filter((item) => item.expectTip === true).length).toBeGreaterThanOrEqual(4);
		expect(JSON.stringify(fixture.cases)).not.toMatch(/"(explanation|example|tip)"\s*:/);
		const emails = JSON.stringify(fixture.cases).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
		for (const email of emails) expect(email.endsWith('@example.test')).toBe(true);
	});
});


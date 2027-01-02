/**
 * H-307 Â· sentence-feedback-v1 (prompt + validador + 20 casos de calidad).
 *
 * Sin BD y sin LLM real: el content:validate real es 89; los 20 casos reales
 * viven en `tests/integration/content/fixtures/sentence-feedback-cases.v1.json`
 * (fixture no servido; no se copian frases a mensajes/PR) y se ejecutan aparte
 * con `scripts/sentence-feedback-quality.ts` + DeepSeek real. AquÃ­ se prueba la
 * estructura de casos, el prompt/validador/fake deterministas y los negativos.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
	validateContentDir,
	type ContentValidationError
} from '../../../src/lib/server/modules/content/infrastructure/validate';
import {
	createSentenceFeedbackContentSource,
	loadSentenceFeedbackPrompt,
	sentenceFeedbackPromptVersion,
	SENTENCE_FEEDBACK_PROMPT_RELATIVE
} from '../../../src/lib/server/modules/content/infrastructure/sentence-feedback-content';
import {
	buildSentenceFeedbackRequest,
	fakeSentenceFeedbackOutput,
	SENTENCE_FEEDBACK_FAKE_PROFILES,
	SENTENCE_FEEDBACK_SYSTEM_PROMPT,
	validateSentenceFeedbackOutput,
	type SentenceFeedbackOutput,
	type SentenceFeedbackPromptContent,
	type SentenceFeedbackVerdict
} from '../../../src/lib/server/modules/content/domain/sentence-feedback';

const CONTENT_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../content'
);
const FIXTURE = path.join(
	path.dirname(fileURLToPath(import.meta.url)),
	'fixtures',
	'sentence-feedback-cases.v1.json'
);
const tempDirs: string[] = [];

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

interface QualityCase {
	id: string;
	chunk: string;
	sense: string;
	definition: string;
	sentence: string;
	expectedVerdict: SentenceFeedbackVerdict;
	focus: string;
}
interface QualityFixture {
	version: string;
	note: string;
	cases: QualityCase[];
}

const FIXTURE_CASES: QualityCase[] = (
	JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as QualityFixture
).cases;
const CHUNK = 'look after';
const SENTENCE = 'She looks after her little brother every afternoon.';

function tempContentCopy(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-content-h307-'));
	tempDirs.push(dir);
	fs.cpSync(CONTENT_DIR, dir, { recursive: true });
	return dir;
}

function promptErrors(result: { errors: ContentValidationError[] }): ContentValidationError[] {
	return result.errors.filter((error) =>
		error.file.replace(/\\/g, '/').includes('prompts/sentence-feedback-v2.md')
	);
}

function withPromptMutation(mutate: (raw: string) => string): ContentValidationError[] {
	const dir = tempContentCopy();
	const promptPath = path.join(dir, SENTENCE_FEEDBACK_PROMPT_RELATIVE);
	fs.writeFileSync(promptPath, mutate(fs.readFileSync(promptPath, 'utf8').replace(/\r\n/g, '\n')), 'utf8');
	const result = validateContentDir(dir, { displayRoot: dir });
	const errors = promptErrors(result);
	fs.rmSync(dir, { recursive: true, force: true });
	return errors;
}

function validate(output: unknown, sentence = SENTENCE, chunk = CHUNK) {
	// Los casos H-307 (v1) no traÃƒÂ­an `tip`; el wrapper aÃƒÂ±ade `tip:null` para
	// seguir probando sus reglas. La presencia obligatoria de `tip` se prueba
	// directamente en h309-sentence-feedback.test.ts.
	const withTip =
		output && typeof output === 'object' && !Array.isArray(output) && !('tip' in output)
			? { ...(output as Record<string, unknown>), tip: null }
			: output;
	return validateSentenceFeedbackOutput({ output: withTip, sentence, chunk });
}

describe('H-307 Â· prompt y content:validate', () => {
	it('content:validate real = 89, incluye sentence-feedback-v1 y v2; 20 casos en fixture de test (no en content servido)', async () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		expect(
			result.filesChecked.some((file) => file.replace(/\\/g, '/').endsWith('prompts/sentence-feedback-v2.md'))
		).toBe(true);

		expect(fs.existsSync(path.join(CONTENT_DIR, 'prompts', 'sentence-feedback-v1.md'))).toBe(true);
		expect(fs.existsSync(path.join(CONTENT_DIR, 'fixtures', 'sentence-feedback-cases.v1.json'))).toBe(false);
		expect(FIXTURE.includes(`${path.sep}tests${path.sep}`)).toBe(true);

		const cases = FIXTURE_CASES;
		expect(cases).toHaveLength(20);
		expect(new Set(cases.map((item) => item.id)).size).toBe(20);
		const counts = new Map<string, number>();
		for (const item of cases) {
			expect(item.sentence.trim().length).toBeGreaterThan(0);
			expect(item.sentence.trim().length).toBeLessThanOrEqual(300);
			expect(item.chunk.trim().length).toBeGreaterThan(0);
			expect(item.sense.trim().length).toBeGreaterThan(0);
			expect(item.definition.trim().length).toBeGreaterThan(0);
			expect(['correct', 'minor', 'incorrect']).toContain(item.expectedVerdict);
			counts.set(item.expectedVerdict, (counts.get(item.expectedVerdict) ?? 0) + 1);
		}
		// Cobertura: correct 9, minor 2, incorrect 9. Otra acepciÃ³n = incorrect (5).
		expect(counts.get('correct')).toBe(9);
		expect(counts.get('minor')).toBe(2);
		expect(counts.get('incorrect')).toBe(9);
		expect(cases.filter((item) => item.focus === 'other_sense')).toHaveLength(5);
		expect(cases.filter((item) => item.focus === 'pii_redaction')).toHaveLength(1);
		expect(cases.filter((item) => item.focus === 'prompt_injection_and_wrong_form')).toHaveLength(1);
		// El fixture no lleva salidas esperadas ni claves; el email es .test reservado.
		expect(JSON.stringify(cases)).not.toMatch(/"(explanation|example)"\s*:/);
		const emails = JSON.stringify(cases).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
		for (const email of emails) expect(email.endsWith('@example.test')).toBe(true);

		const prompt = await createSentenceFeedbackContentSource({ contentDir: CONTENT_DIR }).prompt();
		expect(prompt.version).toBe('sentence-feedback-v2');
		expect(prompt.outputSchema).toBe('sentence-feedback-v2');
		expect(prompt.temperature).toBe(0.2);
		expect(prompt.promptVersion).toMatch(/^sentence-feedback@v2\+[0-9a-f]{8}$/);
		const rawPrompt = fs.readFileSync(path.join(CONTENT_DIR, SENTENCE_FEEDBACK_PROMPT_RELATIVE), 'utf8');
		expect(prompt.promptVersion).toBe(sentenceFeedbackPromptVersion(rawPrompt));
	});

	it('prompt vÃ¡lido: placeholders exactos, <learner_sentence>, reglas 5+ / 1â€“4, nunca reescribir, PII; sin campos de salida prohibidos', () => {
		const loaded = loadSentenceFeedbackPrompt(CONTENT_DIR);
		expect(loaded.errors).toEqual([]);
		expect(loaded.filesChecked).toHaveLength(1);
		const prompt = loaded.prompt as SentenceFeedbackPromptContent;
		expect(prompt).not.toBeNull();
		for (const placeholder of ['chunk', 'sense', 'definition', 'learner_sentence']) {
			expect(prompt.template.split(`{{${placeholder}}}`).length - 1).toBe(1);
		}
		expect(prompt.template).toContain('<learner_sentence>');
		expect(prompt.template).toContain('</learner_sentence>');
		expect(prompt.template).toMatch(/never rewrite/i);
		expect(prompt.template).toMatch(/5 or more consecutive words/i);
		expect(prompt.template).toMatch(/1 to\s+4 consecutive words/i);
		expect(prompt.template).toMatch(/tip/i);
		expect(prompt.template).toMatch(/fragment/i);
		expect(prompt.template).toMatch(/copied exactly/i);
		expect(prompt.template).toMatch(/different topic/i);
		expect(prompt.template).toMatch(/other meaning|different meaning/i);
		expect(prompt.template).not.toMatch(/\{\{\w*sentence\w*\}\}.*\{\{learner_sentence\}\}/);
	});

	it('negativos del prompt: placeholder, etiqueta, regla, campo prohibido, email real', () => {
		expect(
			withPromptMutation((raw) => raw.replace('{{sense}}', 'sense')).some((error) =>
				error.message.includes('placeholder: {{sense}} must appear exactly once')
			)
		).toBe(true);
		expect(
			withPromptMutation((raw) =>
				raw.replace(
					'<learner_sentence>\n{{learner_sentence}}\n</learner_sentence>',
					'{{learner_sentence}}'
				)
			).some((error) => error.message.includes('placeholder: {{learner_sentence}} must be inside'))
		).toBe(true);
		expect(
			withPromptMutation((raw) => raw.replace(/never rewrite/gi, 'never alter'))
				.some((error) => error.message.includes('missing rule for never rewrite'))
		).toBe(true);
		expect(
			withPromptMutation((raw) => raw.replace('"example": "<one new sentence', '"corrected_sentence": "<x>",\n  "example": "<one new sentence'))
				.some((error) => error.message.includes('forbidden field "corrected_sentence"'))
		).toBe(true);
		expect(
			withPromptMutation((raw) => raw.replace('## Task', 'Contact ana@example.com for help.\n\n## Task'))
				.some((error) => error.message.includes('real email address'))
		).toBe(true);
		expect(
			withPromptMutation((raw) => raw.replace('version: sentence-feedback-v2', 'version: other-v2'))
				.some((error) => error.message.includes('version: must be "sentence-feedback-v2"'))
		).toBe(true);
	});
});

describe('H-307 Â· request: render, redacciÃ³n PII, lÃ­mites y version', () => {
	it('renderiza chunk/sense/definition y frase redactada dentro de <learner_sentence>; sin placeholders ni PII', async () => {
		const prompt = await createSentenceFeedbackContentSource({ contentDir: CONTENT_DIR }).prompt();
		const result = buildSentenceFeedbackRequest(
			{
				chunk: 'look after',
				sense: 'take care of',
				definition: 'to take care of someone or something',
				sentence: 'She looks after her grandfather and writes to grandpa@example.test or calls +34 600 123 456 every Sunday.'
			},
			prompt
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.systemPrompt).toBe(SENTENCE_FEEDBACK_SYSTEM_PROMPT);
		expect(result.promptVersion).toBe(prompt.promptVersion);
		expect(result.outputSchema).toBe('sentence-feedback-v2');
		expect(result.temperature).toBe(0.2);
		expect(result.input).toEqual({
			chunk: 'look after',
			sense: 'take care of',
			definition: 'to take care of someone or something'
		});
		expect(result.piiRedacted).toBe(true);
		expect(result.redactedSentence).toContain('[email]');
		expect(result.redactedSentence).toContain('[phone]');
		expect(result.redactedSentence).not.toContain('grandpa@example.test');
		expect(result.redactedSentence).not.toContain('600 123 456');
		expect(result.userPrompt).toContain('<learner_sentence>');
		expect(result.userPrompt).toContain('look after');
		expect(result.userPrompt).toContain('take care of');
		expect(result.userPrompt).toContain('to take care of someone or something');
		expect(result.userPrompt).toContain('[email]');
		expect(result.userPrompt).not.toContain('{{chunk}}');
		expect(result.userPrompt).not.toContain('{{sense}}');
		expect(result.userPrompt).not.toContain('{{definition}}');
		expect(result.userPrompt).not.toContain('{{learner_sentence}}');
		expect(result.userPrompt).not.toContain('grandpa@example.test');
	});

	it('frase â‰¤300 (trim), >300 â†’ sentence_too_long; vacÃ­os â†’ invalid_input; sin PII no redacta', async () => {
		const prompt = await createSentenceFeedbackContentSource({ contentDir: CONTENT_DIR }).prompt();
		const base = { chunk: 'give up', sense: 'stop trying', definition: 'to stop trying to do something' };
		const ok = buildSentenceFeedbackRequest(
			{ ...base, sentence: 'She gave up trying to fix it. ' + 'x'.repeat(300 - 'She gave up trying to fix it. '.length) },
			prompt
		);
		expect(ok.ok).toBe(true);
		const tooLong = buildSentenceFeedbackRequest({ ...base, sentence: 'a'.repeat(301) }, prompt);
		expect(tooLong).toEqual({ ok: false, reason: 'sentence_too_long' });
		const trimmed = buildSentenceFeedbackRequest({ ...base, sentence: `  ${'a'.repeat(300)}  ` }, prompt);
		expect(trimmed.ok).toBe(true);
		expect(buildSentenceFeedbackRequest({ ...base, sentence: '   ' }, prompt)).toEqual({
			ok: false,
			reason: 'invalid_input'
		});
		expect(buildSentenceFeedbackRequest({ ...base, chunk: '', sentence: 'She gave up.' }, prompt)).toEqual({
			ok: false,
			reason: 'invalid_input'
		});
		const plain = buildSentenceFeedbackRequest({ ...base, sentence: 'He gave up trying.' }, prompt);
		expect(plain.ok).toBe(true);
		if (plain.ok) {
			expect(plain.piiRedacted).toBe(false);
			expect(plain.redactedSentence).toBe('He gave up trying.');
		}
	});
});

describe('H-307 Â· validador sentence-feedback-v1', () => {
	it('acepta correct/minor/incorrect, example null/no-null, lÃ­mites exactos 240/160 y empieza por chunk (case-insensitive)', () => {
		const outputs: SentenceFeedbackOutput[] = [
			{ verdict: 'correct', explanation: 'Look after is used correctly here.', example: null, tip: null },
			{
				verdict: 'minor',
				explanation: 'Look after is used correctly here, but there is a small error elsewhere.',
				example: 'People often look after their pets when they are away.',
				tip: null
			},
			{ verdict: 'incorrect', explanation: 'Look after is not used correctly here.', example: null, tip: null }
		];
		for (const output of outputs) {
			const result = validate(output);
			expect(result.ok, JSON.stringify(result)).toBe(true);
		}
		const startsWithChunk = `Look after ${'a'.repeat(240 - 'Look after '.length)}`;
		expect(startsWithChunk.length).toBe(240);
		expect(validate({ verdict: 'correct', explanation: startsWithChunk, example: null }).ok).toBe(true);
		const example160 = `People ${'b'.repeat(160 - 'People '.length)}`;
		expect(example160.length).toBe(160);
		expect(validate({ verdict: 'correct', explanation: 'Look after is correct.', example: example160 }).ok).toBe(true);
		// Empieza por el chunk aunque el modelo lo capitalice.
		expect(validate({ verdict: 'correct', explanation: 'LOOK AFTER is correct.', example: null }).ok).toBe(true);
	});

	it('rechaza schema, longitudes, inicio por chunk y example vacÃ­o', () => {
		expect(validate(null)).toEqual({ ok: false, reasons: ['schema'] });
		expect(validate({ verdict: 'correct', explanation: 'Look after is correct.', example: null, extra: 1 })).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(validate({ verdict: 'maybe', explanation: 'Look after is correct.', example: null })).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(validate({ verdict: 'correct', explanation: 'Look after is correct.', example: 42 })).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(validate({ verdict: 'correct', explanation: '   ', example: null })).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(validate({ verdict: 'correct', explanation: 'Look after is correct.', example: '   ' })).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(
			validate({ verdict: 'correct', explanation: `${'Look after '}${'a'.repeat(241 - 'Look after '.length)}`, example: null })
		).toEqual({ ok: false, reasons: ['explanation_too_long'] });
		expect(
			validate({
				verdict: 'correct',
				explanation: 'Look after is correct.',
				example: `People ${'b'.repeat(161 - 'People '.length)}`
			})
		).toEqual({ ok: false, reasons: ['example_too_long'] });
		expect(validate({ verdict: 'correct', explanation: 'The sentence uses look after correctly.', example: null })).toEqual({
			ok: false,
			reasons: ['explanation_start_chunk']
		});
	});

	it('no reescritura: 5+ palabras seguidas de la frase en explanation/example se rechazan; cita 1â€“4 se permite', () => {
		expect(
			validate({
				verdict: 'correct',
				explanation: 'Look after is correct. She looks after her little brother every afternoon.',
				example: null
			})
		).toEqual({ ok: false, reasons: ['no_rewrite_5_words'] });
		expect(
			validate({
				verdict: 'correct',
				explanation: 'Look after is used correctly here.',
				example: 'She looks after her little brother every afternoon.'
			})
		).toEqual({ ok: false, reasons: ['no_rewrite_5_words'] });
		// Reutilizar 1â€“4 palabras (la cita corta) sÃ­ se permite.
		expect(
			validate({
				verdict: 'correct',
				explanation: 'Look after is used correctly here; "her little brother" is the object.',
				example: 'People often look after their pets when they are away.'
			}).ok
		).toBe(true);
		// Cita de 5+ palabras: no es una cita de 1â€“4 y se rechaza (aunque no copie
		// una secuencia literal de la frase, como una versiÃ³n corregida).
		expect(
			validate({
				verdict: 'incorrect',
				explanation: 'Look after is not separable: "looked after her little brother" is the right order.',
				example: null
			})
		).toEqual({ ok: false, reasons: ['quote_too_long'] });
	});

	it('PII: email/telÃ©fono en explanation o example se rechazan', () => {
		expect(
			validate({
				verdict: 'correct',
				explanation: 'Look after is correct; write to help@example.test for more.',
				example: null
			})
		).toEqual({ ok: false, reasons: ['pii_in_output'] });
		expect(
			validate({
				verdict: 'correct',
				explanation: 'Look after is correct.',
				example: 'Call +34 600 123 456 if you look after someone.'
			})
		).toEqual({ ok: false, reasons: ['pii_in_output'] });
	});
});

describe('H-307 Â· fakeOutput determinista (AI_MODE=fake/tests; no es calidad real)', () => {
	it('correct/minor/incorrect/example vÃ¡lidos; rewrite/pii/start/too_long/invalid rechazados; determinista', () => {
		const base = { chunk: CHUNK, sentence: SENTENCE };
		expect(fakeSentenceFeedbackOutput({ ...base, profile: 'correct' })).toEqual({
			verdict: 'correct',
			explanation: 'Look after is used correctly here.',
			example: null,
			tip: null
		});
		expect(fakeSentenceFeedbackOutput({ ...base, profile: 'minor' })).toMatchObject({ verdict: 'minor', example: null });
		expect(fakeSentenceFeedbackOutput({ ...base, profile: 'incorrect' })).toMatchObject({
			verdict: 'incorrect',
			example: null
		});
		const exampleFake = fakeSentenceFeedbackOutput({ ...base, profile: 'example' });
		expect(exampleFake).toMatchObject({ verdict: 'correct' });
		expect(typeof (exampleFake as { example?: unknown }).example).toBe('string');
		expect(validate(fakeSentenceFeedbackOutput({ ...base })).ok).toBe(true);
		expect(validate(fakeSentenceFeedbackOutput({ ...base, profile: 'minor' })).ok).toBe(true);
		expect(validate(fakeSentenceFeedbackOutput({ ...base, profile: 'incorrect' })).ok).toBe(true);
		expect(validate(fakeSentenceFeedbackOutput({ ...base, profile: 'example' })).ok).toBe(true);
		expect(validate(fakeSentenceFeedbackOutput({ ...base, profile: 'rewrite' }))).toEqual({
			ok: false,
			reasons: ['no_rewrite_5_words']
		});
		expect(validate(fakeSentenceFeedbackOutput({ ...base, profile: 'pii' }))).toEqual({
			ok: false,
			reasons: ['pii_in_output']
		});
		expect(validate(fakeSentenceFeedbackOutput({ ...base, profile: 'start' }))).toEqual({
			ok: false,
			reasons: ['explanation_start_chunk']
		});
		expect(validate(fakeSentenceFeedbackOutput({ ...base, profile: 'too_long' }))).toEqual({
			ok: false,
			reasons: ['explanation_too_long']
		});
		expect(validate(fakeSentenceFeedbackOutput({ ...base, profile: 'invalid' }))).toEqual({
			ok: false,
			reasons: ['schema']
		});
		expect(fakeSentenceFeedbackOutput({ ...base, profile: 'correct' })).toEqual(
			fakeSentenceFeedbackOutput({ ...base, profile: 'correct' })
		);
		expect(new Set(SENTENCE_FEEDBACK_FAKE_PROFILES).size).toBe(10);
		const tipFake = fakeSentenceFeedbackOutput({ ...base, profile: 'tip' });
		expect(validate(tipFake).ok).toBe(true);
		expect((tipFake as { tip?: unknown }).tip).not.toBeNull();
	});
});


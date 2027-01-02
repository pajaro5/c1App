/**
 * H-504 Â· Pasada de mejora (`lectura-escritura.md` Â§4.4/Â§4.4.1, CU-44).
 *
 * Content: `upgrade-v1` (+1 â†’ `content:validate` 89), catÃ¡logo de mejora
 * (`upgradesFrom` derivado de functions + patterns; sin cambiar C-07),
 * validadores de candidatas/ejemplo/verificaciÃ³n y RN-89 (lemas de contenido
 * conservadores sin POS + no reescritura).
 * Textos y frases SINTÃ‰TICOS; sin texto de alumnos/libro, Ã­tems, claves ni PII;
 * no se usan consignas ni anclas reales.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CONTENT_DIR, closeContentTest, contentService } from './helpers';
import {
	validateContentDir,
	type ContentValidationError
} from '../../../src/lib/server/modules/content/infrastructure/validate';
import {
	loadUpgradeCatalog,
	loadUpgradePrompt,
	UPGRADE_PROMPT_RELATIVE
} from '../../../src/lib/server/modules/content/infrastructure/upgrade-content';

const tempDirs: string[] = [];
afterAll(async () => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
	await closeContentTest();
});

// Textos/frases SINTÃ‰TICOS (no son de ningÃºn alumno, libro ni banco).
const DRAFT =
	'I think the new library fee is unfair. Many families need help, and the town should listen to them.';
const SENTENCE = 'I think the new library fee is unfair.';
const SENTENCE_2 = 'Many families need help, and the town should listen to them.';
const OTHER_EXAMPLE = 'What matters most is that local groups share their resources.';
const VALID_EXAMPLE = 'What matters most is that local groups share their resources.';
const HINT = 'Open with a cleft sentence to put the focus on the real problem.';
const WHY = 'A cleft sentence foregrounds the key idea and raises the register.';

function tempContentCopy(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-content-h504-'));
	tempDirs.push(dir);
	fs.cpSync(CONTENT_DIR, dir, { recursive: true });
	return dir;
}

function candidate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		sentence: SENTENCE,
		start: DRAFT.indexOf(SENTENCE),
		end: DRAFT.indexOf(SENTENCE) + SENTENCE.length,
		featureType: 'structure',
		featureCode: 'GS.TEST.CLEFT',
		featureName: 'Cleft sentence',
		frame: null,
		example: OTHER_EXAMPLE,
		hint: HINT,
		why: WHY,
		...overrides
	};
}

describe('H-504 Â· prompt upgrade-v1 validado y catÃ¡logo de mejora', () => {
	it('content:validate real = 89; upgrade-v1 carga con placeholders/datos/reglas; catÃ¡logo sin cambiar C-07', async () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		expect(
			result.filesChecked.some((file) => file.replace(/\\/g, '/').endsWith('prompts/upgrade-v1.md'))
		).toBe(true);
		const loaded = loadUpgradePrompt(CONTENT_DIR);
		expect(loaded.errors).toEqual([]);
		expect(loaded.filesChecked).toHaveLength(1);
		const prompt = loaded.prompt!;
		expect(prompt.version).toBe('upgrade-v1');
		expect(prompt.outputSchema).toBe('upgrade-v1');
		expect(prompt.promptVersion).toMatch(/^upgrade@v1\+[0-9a-f]{8}$/);
		for (const placeholder of ['{{mode}}', '{{genre}}', '{{learner_text}}', '{{sentence}}', '{{feature}}', '{{plan_features}}', '{{features}}', '{{previous}}']) {
			expect(prompt.template.split(placeholder).length - 1, placeholder).toBe(1);
		}
		expect(prompt.template).toContain('<learner_text>');
		expect(prompt.template).toContain('<target_sentence>');
		for (const mode of ['select', 'example', 'verify']) expect(prompt.template).toContain(mode);
		expect(prompt.template).toMatch(/RN-89/);
		expect(prompt.template).toMatch(/5 or more consecutive words/);
		expect(prompt.template).toMatch(/Never rewrite/);
		expect(prompt.template).toMatch(/160/);
		expect(prompt.template).toMatch(/200/);
		expect(prompt.template).not.toContain(DRAFT);
		expect(prompt.template).not.toContain(SENTENCE);

		const content = contentService();
		const catalog = await content.upgrade.catalog();
		expect(catalog.frames).toHaveLength(40);
		expect(catalog.structures).toHaveLength(19);
		expect(catalog.patterns).toHaveLength(13);
		expect(catalog.frames.every((frame) => Array.isArray(frame.upgradesFrom))).toBe(true);
		expect(catalog.frames.some((frame) => frame.upgradesFrom.length > 0)).toBe(true);
		for (const frame of catalog.frames) {
			expect(typeof frame.frameId).toBe('string');
			expect(typeof frame.functionId).toBe('string');
			expect(Array.isArray(frame.use)).toBe(true);
			expect(Array.isArray(frame.register)).toBe(true);
			expect(frame.wave === 1 || frame.wave === 2).toBe(true);
			expect(frame.seedOrder).toBeGreaterThan(0);
		}
		// upgradesFrom = functions.<f>.upgrades_from (RN-94), sin tocar C-07.
		expect(catalog.frames.find((frame) => frame.functionId === 'cause')?.upgradesFrom).toContain('because');
		const llmStructures = catalog.structures.filter((structure) => structure.checkMode === 'llm');
		expect(llmStructures).toHaveLength(3);
		for (const structure of llmStructures) {
			expect(structure.detect).toBeNull();
			expect(structure.patternId).toBeNull();
			expect(structure.pattern).toBeNull();
		}
		const patterned = catalog.structures.filter((entry) => entry.patternId !== null);
		expect(patterned).toHaveLength(13);
		for (const structure of patterned) {
			expect(structure.pattern).not.toBeNull();
			expect(catalog.patterns.some((pattern) => pattern.id === structure.patternId)).toBe(true);
		}
		// Las 3 C1 sin patrÃ³n (detect null, check no llm) tampoco tienen patternId.
		expect(catalog.structures.filter((entry) => entry.patternId === null)).toHaveLength(6);
		// El catÃ¡logo es YAML C-07, no un banco nuevo.
		expect(loadUpgradeCatalog(CONTENT_DIR).patterns.map((pattern) => pattern.id)).toEqual(
			catalog.patterns.map((pattern) => pattern.id)
		);
	});

	it('negativos del prompt: placeholder/datos/reglas/RN-89/campos prohibidos/email/versiÃ³n', () => {
		const cases: Array<[string, (value: string) => string, string]> = [
			['placeholder', (value) => value.replace('{{mode}}', 'mode'), 'placeholder: {{mode}} must appear exactly once'],
			['data tag', (value) => value.replace('<learner_text>{{learner_text}}</learner_text>', '{{learner_text}}'), 'learner_text: {{learner_text}} must be inside'],
			['RN-89', (value) => value.split('RN-89').join('RN'), 'missing rule for RN-89'],
			['5+', (value) => value.split('5 or more consecutive words').join('some words'), 'missing rule for 5+ words'],
			['never rewrite', (value) => value.split('Never rewrite').join('Please change'), 'missing rule for never rewrite'],
			['literal', (value) => value.split('literal substring').join('substring'), 'missing rule for literal sentence/evidence'],
			['forbidden', (value) => value.replace('## Shared rules', '## Shared rules\nNever output "corrected_sentence".'), 'forbidden field "corrected_sentence"'],
			['email', (value) => value.replace('## Inputs', 'Contact ana@example.com.\n\n## Inputs'), 'real email address'],
			['version', (value) => value.replace('version: upgrade-v1', 'version: upgrade-v2'), 'version: must be "upgrade-v1"']
		];
		for (const [label, mutate, expected] of cases) {
			const dir = tempContentCopy();
			const filePath = path.join(dir, UPGRADE_PROMPT_RELATIVE);
			fs.writeFileSync(filePath, mutate(fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n')), 'utf8');
			const result = validateContentDir(dir, { displayRoot: dir });
			const errors: ContentValidationError[] = result.errors.filter((error) =>
				error.file.replace(/\\/g, '/').includes('prompts/upgrade-v1.md')
			);
			expect(
				errors.some((error) => error.message.includes(expected)),
				`${label} (${expected})`
			).toBe(true);
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe('H-504 Â· renderUpgradePrompt (select/example/verify)', () => {
	it('renderiza los 3 modos con datos; select con features permitidas/plan; null si falta entrada', async () => {
		const content = contentService();
		const catalog = await content.upgrade.catalog();
		const frameKeys = catalog.frames.slice(0, 2).map((frame) => frame.frameId);
		const structureKeys = catalog.structures.slice(0, 2).map((structure) => structure.code);
		const allowed = [...frameKeys, ...structureKeys];

		const select = await content.upgrade.renderUpgradeSelectPrompt({
			learnerText: DRAFT,
			genre: 'essay',
			planFeatures: ['chunk:c07-frame-1', 'c1:GS.COH.REF'],
			allowedFeatureKeys: allowed
		});
		expect(select).not.toBeNull();
		if (select) {
			expect(select.mode).toBe('select');
			expect(select.outputSchemaVersion).toBe('upgrade-v1');
			expect(select.promptVersion).toMatch(/^upgrade@v1\+[0-9a-f]{8}$/);
			expect(select.prompt).toContain(DRAFT);
			expect(select.prompt).toContain('<learner_text>');
			expect(select.prompt).toContain('chunk:c07-frame-1');
			expect(select.prompt).toContain('c1:GS.COH.REF');
			expect(select.prompt).not.toContain('{{');
			expect(select.prompt).toContain(frameKeys[0]);
			expect(select.prompt).toContain(structureKeys[0]);
			// catÃ¡logo completo si no se restringe
		}
		const full = await content.upgrade.renderUpgradeSelectPrompt({ learnerText: DRAFT, genre: 'essay' });
		expect(full).not.toBeNull();
		if (full) expect(full.prompt).toContain('upgradesFrom');

		const example = await content.upgrade.renderUpgradeExamplePrompt({
			sentence: SENTENCE,
			feature: { type: 'structure', code: 'GS.TEST.CLEFT', name: 'Cleft sentence' },
			previous: [OTHER_EXAMPLE]
		});
		expect(example).not.toBeNull();
		if (example) {
			expect(example.mode).toBe('example');
			expect(example.prompt).toContain(SENTENCE);
			expect(example.prompt).toContain('GS.TEST.CLEFT');
			expect(example.prompt).toContain(OTHER_EXAMPLE);
			expect(example.prompt).toContain('<target_sentence>');
			expect(example.prompt).not.toContain('{{');
		}

		const verify = await content.upgrade.renderUpgradeVerifyPrompt({
			learnerText: DRAFT,
			feature: { type: 'structure', code: 'GS.COH.REF', name: 'Reference' }
		});
		expect(verify).not.toBeNull();
		if (verify) {
			expect(verify.mode).toBe('verify');
			expect(verify.prompt).toContain(DRAFT);
			expect(verify.prompt).toContain('GS.COH.REF');
			expect(verify.prompt).not.toContain('{{');
		}

		expect(await content.upgrade.renderUpgradeSelectPrompt({ learnerText: '  ', genre: 'essay' })).toBeNull();
		expect(
			await content.upgrade.renderUpgradeSelectPrompt({ learnerText: DRAFT, genre: 'speech' as never })
		).toBeNull();
		expect(
			await content.upgrade.renderUpgradeSelectPrompt({
				learnerText: DRAFT,
				genre: 'essay',
				allowedFeatureKeys: ['no-existe']
			})
		).toBeNull();
		expect(await content.upgrade.renderUpgradeExamplePrompt({ sentence: ' ' })).toBeNull();
		expect(
			await content.upgrade.renderUpgradeExamplePrompt({
				sentence: SENTENCE,
				feature: { type: 'structure', code: '', name: 'x' }
			})
		).toBeNull();
		expect(await content.upgrade.renderUpgradeVerifyPrompt({ learnerText: ' ', feature: { type: 'frame', code: 'f', name: 'x' } })).toBeNull();
	});
});

describe('H-504 Â· RN-89 validateUpgradeExample (lemas de contenido + no reescritura)', () => {
	it('acepta ejemplo de otro contenido; rechaza lema de contenido compartido (plural/verbo) y reescritura; sin filtrar palabras', async () => {
		const content = contentService();
		const valid = content.upgrade.validateUpgradeExample({ example: VALID_EXAMPLE, sentence: SENTENCE });
		expect(valid.ok).toBe(true);

		const sharedPlural = content.upgrade.validateUpgradeExample({
			example: 'What matters most is that families share their resources.',
			sentence: SENTENCE_2
		});
		expect(sharedPlural.ok).toBe(false);
		if (!sharedPlural.ok) expect(sharedPlural.reasons).toContain('shared_content_lemma');

		const sharedVerb = content.upgrade.validateUpgradeExample({
			example: 'What matters most is that local groups need more time.',
			sentence: SENTENCE_2
		});
		expect(sharedVerb.ok).toBe(false);
		if (!sharedVerb.ok) expect(sharedVerb.reasons).toContain('shared_content_lemma');

		const same = content.upgrade.validateUpgradeExample({ example: SENTENCE, sentence: SENTENCE });
		expect(same.ok).toBe(false);
		if (!same.ok) {
			expect(same.reasons).toContain('no_rewrite');
			expect(same.reasons).toContain('shared_content_lemma');
		}

		const rewrite = content.upgrade.validateUpgradeExample({
			example: 'I think the new library fee is unfair because families need help.',
			sentence: SENTENCE
		});
		expect(rewrite.ok).toBe(false);
		if (!rewrite.ok) expect(rewrite.reasons).toContain('no_rewrite_5_words');

		const shortQuote = content.upgrade.validateUpgradeExample({
			example: 'What matters most is that local groups share their resources.',
			sentence: SENTENCE
		});
		expect(shortQuote.ok).toBe(true);

		// Los reasons no contienen palabras de la frase del alumno.
		const reasons = JSON.stringify([...('reasons' in sharedPlural ? sharedPlural.reasons : [])]);
		for (const word of ['library', 'unfair', 'families', 'fee']) {
			expect(reasons).not.toContain(word);
		}

		expect(content.upgrade.validateUpgradeExample({ example: '  ', sentence: SENTENCE }).ok).toBe(false);
		expect(content.upgrade.validateUpgradeExample({ example: 'x'.repeat(161), sentence: SENTENCE }).ok).toBe(false);
		expect(content.upgrade.validateUpgradeExample({ example: 'A new example.', sentence: '' }).ok).toBe(false);
	});

	it('validateUpgradeExampleOutput valida {example,hint} y limita hint/PII/5+; el hint no reescribe la frase', async () => {
		const content = contentService();
		const ok = content.upgrade.validateUpgradeExampleOutput({
			output: { example: VALID_EXAMPLE, hint: HINT },
			sentence: SENTENCE
		});
		expect(ok.ok).toBe(true);
		if (ok.ok) {
			expect(ok.mode).toBe('example');
			expect(ok.output).toEqual({ example: VALID_EXAMPLE, hint: HINT });
		}
		const shared = content.upgrade.validateUpgradeExampleOutput({
			output: { example: 'What matters most is that families share resources.', hint: HINT },
			sentence: SENTENCE_2
		});
		expect(shared.ok).toBe(false);
		if (!shared.ok) expect(shared.reasons).toContain('shared_content_lemma');
		const hintRewrite = content.upgrade.validateUpgradeExampleOutput({
			output: { example: VALID_EXAMPLE, hint: 'I think the new library fee is unfair because families need help.' },
			sentence: SENTENCE
		});
		expect(hintRewrite.ok).toBe(false);
		if (!hintRewrite.ok) expect(hintRewrite.reasons).toContain('no_rewrite_5_words');
		const longHint = content.upgrade.validateUpgradeExampleOutput({
			output: { example: VALID_EXAMPLE, hint: 'h'.repeat(161) },
			sentence: SENTENCE
		});
		expect(longHint.ok).toBe(false);
		if (!longHint.ok) expect(longHint.reasons.join('|')).toContain('schema.hint');
		const pii = content.upgrade.validateUpgradeExampleOutput({
			output: { example: 'What matters most is that local groups write to ana@example.test.', hint: HINT },
			sentence: SENTENCE
		});
		expect(pii.ok).toBe(false);
		if (!pii.ok) expect(pii.reasons).toContain('pii_in_output');
	});
});

describe('H-504 Â· validateUpgradeOutput: select (literal/start-end/lÃ­mites) y verify', () => {
	it('select: 1â€“6 candidatas, sentence literal con slice(start,end), Ãºnicas, longitudes, PII, no 5+ en hint/why; no exige RN-89 en select', async () => {
		const content = contentService();
		const valid = content.upgrade.validateUpgradeSelectOutput({
			output: {
				candidates: [
					candidate(),
					candidate({
						sentence: SENTENCE_2,
						start: DRAFT.indexOf(SENTENCE_2),
						end: DRAFT.indexOf(SENTENCE_2) + SENTENCE_2.length,
						featureType: 'frame',
						featureCode: 'c07-frame-test',
						featureName: 'What matters most is that',
						frame: 'What matters most is that'
					})
				]
			},
			learnerText: DRAFT
		});
		expect(valid.ok).toBe(true);
		if (valid.ok) expect(valid.mode).toBe('select');

		// El ejemplo que comparte lema se detecta con validateUpgradeExample (auth regenera/descarta).
		expect(
			content.upgrade.validateUpgradeExample({
				example: 'What matters most is that families share resources.',
				sentence: SENTENCE_2
			}).ok
		).toBe(false);

		const seven = content.upgrade.validateUpgradeSelectOutput({
			output: {
				candidates: Array.from({ length: 7 }, (_value, index) =>
					candidate({
						sentence: `${SENTENCE}${' '.repeat(index)}`,
						start: 0,
						end: 0
					})
				)
			},
			learnerText: DRAFT
		});
		expect(seven.ok).toBe(false);

		const notLiteral = content.upgrade.validateUpgradeSelectOutput({
			output: { candidates: [candidate({ start: 1, end: 1 + SENTENCE.length })] },
			learnerText: DRAFT
		});
		expect(notLiteral.ok).toBe(false);
		if (!notLiteral.ok) expect(notLiteral.reasons.join('|')).toContain('not literal');

		const wrongSlice = content.upgrade.validateUpgradeSelectOutput({
			output: { candidates: [candidate({ sentence: 'I think the new library fee is unfair', end: DRAFT.indexOf(SENTENCE) + 5 })] },
			learnerText: DRAFT
		});
		expect(wrongSlice.ok).toBe(false);

		const duplicate = content.upgrade.validateUpgradeSelectOutput({
			output: { candidates: [candidate(), candidate()] },
			learnerText: DRAFT
		});
		expect(duplicate.ok).toBe(false);
		if (!duplicate.ok) expect(duplicate.reasons.join('|')).toContain('duplicated sentence');

		const longWhy = content.upgrade.validateUpgradeSelectOutput({
			output: { candidates: [candidate({ why: 'w'.repeat(201) })] },
			learnerText: DRAFT
		});
		expect(longWhy.ok).toBe(false);
		if (!longWhy.ok) expect(longWhy.reasons.join('|')).toContain('schema.candidates.0.why');

		const hintRewrite = content.upgrade.validateUpgradeSelectOutput({
			output: { candidates: [candidate({ hint: 'I think the new library fee is unfair.' })] },
			learnerText: DRAFT
		});
		expect(hintRewrite.ok).toBe(false);
		if (!hintRewrite.ok) expect(hintRewrite.reasons.join('|')).toContain('hint no_rewrite_5_words');

		const pii = content.upgrade.validateUpgradeSelectOutput({
			output: { candidates: [candidate({ why: 'Write to ana@example.test for feedback.' })] },
			learnerText: DRAFT
		});
		expect(pii.ok).toBe(false);
		if (!pii.ok) expect(pii.reasons.join('|')).toContain('pii_in_output');

		// validateUpgradeOutput mode select delega en el mismo validador.
		expect(
			content.upgrade.validateUpgradeOutput({
				mode: 'select',
				output: { candidates: [candidate()] },
				learnerText: DRAFT
			}).ok
		).toBe(true);
		expect(
			content.upgrade.validateUpgradeOutput({
				mode: 'select',
				output: { candidates: [candidate()] },
				learnerText: '  '
			}).ok
		).toBe(false);
	});

	it('verify: present/evidence literal; evidence null/ausente; schema; texto vacÃ­o', async () => {
		const content = contentService();
		const present = content.upgrade.validateUpgradeVerifyOutput({
			output: { present: true, evidence: SENTENCE_2 },
			learnerText: DRAFT
		});
		expect(present.ok).toBe(true);
		if (present.ok) expect(present.mode).toBe('verify');
		const absent = content.upgrade.validateUpgradeVerifyOutput({
			output: { present: false },
			learnerText: DRAFT
		});
		expect(absent.ok).toBe(true);
		if (absent.ok && absent.mode === 'verify') {
			expect((absent.output as { evidence: string | null }).evidence).toBeNull();
		}
		const notLiteral = content.upgrade.validateUpgradeVerifyOutput({
			output: { present: true, evidence: 'This sentence is not in the draft.' },
			learnerText: DRAFT
		});
		expect(notLiteral.ok).toBe(false);
		if (!notLiteral.ok) expect(notLiteral.reasons).toContain('evidence: not literal');
		const notBoolean = content.upgrade.validateUpgradeVerifyOutput({
			output: { present: 'yes' },
			learnerText: DRAFT
		});
		expect(notBoolean.ok).toBe(false);
		expect(
			content.upgrade.validateUpgradeOutput({
				mode: 'verify',
				output: { present: true, evidence: SENTENCE_2 },
				learnerText: ''
			}).ok
		).toBe(false);
	});
});


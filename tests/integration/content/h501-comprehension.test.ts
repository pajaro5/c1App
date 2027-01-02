/**
 * H-501 Â· Capa de contenido de preguntas del capÃ­tulo (`lectura-escritura.md`
 * Â§3, CU-32/CU-42, RN-16/RN-17/RN-88).
 *
 * Sin BD/LLM/servidores: valida los dos prompts reales (sin reescribirlos),
 * el grupo nuevo de `content:validate` (89), el source y los renderizadores con
 * el pasaje como dato. Texto/preguntas sintÃ©ticas propias; sin libro, Ã­tems,
 * claves ni PII.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTENT_DIR } from './helpers';
import { validateContentDir } from '../../../src/lib/server/modules/content/infrastructure/validate';
import {
	COMPREHENSION_CHECK_PROMPT_RELATIVE,
	COMPREHENSION_PROMPT_RELATIVE,
	createComprehensionContentSource,
	loadComprehensionContent,
	loadDefaultComprehensionSubskills,
	validateComprehensionPrompt,
	validateComprehensionCheckPrompt
} from '../../../src/lib/server/modules/content/infrastructure/comprehension-content';
import {
	renderCheckPrompt,
	renderGeneratePrompt,
	validateCheckOutput,
	validateGenerateOutput
} from '../../../src/lib/server/modules/content/domain/comprehension';

const PASSAGE =
	'Mara opened the blue notebook and read the first line again. The note said that the ferry would leave before sunrise, so she packed a small bag and walked to the harbour.';

describe('H-501 Â· prompts existentes validados (content:validate 89)', () => {
	it('content:validate real = 89; ambos prompts entran en filesChecked; subskills por defecto 18', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		for (const fragment of [
			'prompts/comprehension-v1.md',
			'prompts/comprehension-check-v1.md'
		]) {
			expect(
				result.filesChecked.some((file) => file.replace(/\\/g, '/').endsWith(fragment)),
				fragment
			).toBe(true);
		}
		const loaded = loadComprehensionContent(CONTENT_DIR);
		expect(loaded.errors).toEqual([]);
		expect(loaded.filesChecked).toHaveLength(2);
		expect(loaded.generatePrompt).not.toBeNull();
		expect(loaded.checkPrompt).not.toBeNull();
		expect(loaded.generatePrompt!.version).toBe('comprehension-v1');
		expect(loaded.generatePrompt!.outputSchema).toBe('comprehension-v1');
		expect(loaded.generatePrompt!.temperature).toBe(0.4);
		expect(loaded.generatePrompt!.promptVersion).toMatch(/^comprehension@v1\+[0-9a-f]{8}$/);
		expect(loaded.checkPrompt!.version).toBe('comprehension-check-v1');
		expect(loaded.checkPrompt!.outputSchema).toBe('comprehension-check-v1');
		expect(loaded.checkPrompt!.temperature).toBe(0);
		expect(loaded.checkPrompt!.promptVersion).toMatch(/^comprehension-check@v1\+[0-9a-f]{8}$/);
		expect(loaded.defaultSubskills).toHaveLength(18);
		expect(loaded.defaultSubskills).toContain('RUE5.DETAIL â€” Detail');
		expect(loaded.defaultSubskills).toContain('RUE7.COHESION â€” Cohesion');
		expect(loaded.defaultSubskills).toContain('RUE8.SPECIFIC â€” Specific information');
		expect(loaded.defaultSubskills).toContain('W1.CONTENT â€” Content');
		for (const line of loaded.defaultSubskills) {
			expect(line).toMatch(/^(?:RUE5|RUE7|RUE8|W1)\.\S+ â€” \S/);
		}
		expect(loadDefaultComprehensionSubskills(CONTENT_DIR)).toEqual(loaded.defaultSubskills);
		// Los prompts no se han reescrito: sus versiones salen del contenido real.
		expect(loaded.generatePrompt!.promptVersion).not.toBe('comprehension@v1+deadbeef');
	});

	it('negativos del prompt comprehension-v1 (solo en memoria): placeholder/temperatura/regla/email', () => {
		const raw = fs.readFileSync(path.join(CONTENT_DIR, COMPREHENSION_PROMPT_RELATIVE), 'utf8');
		const cases: Array<[string, (value: string) => string, string]> = [
			['placeholder', (value) => value.replace('{{subskills}}', 'subskills'), 'placeholder: {{subskills}} must appear exactly once'],
			['temperatura', (value) => value.replace('temperature: 0.4', 'temperature: 0.2'), 'temperature: must be 0.4'],
			['desconocido', (value) => value.replace('## Subskill codes', '{{foo}}\n## Subskill codes'), 'placeholder: unknown {{foo}}'],
			['rn17', (value) => value.split('Never copy 12 or more consecutive words').join('Avoid long copied passages'), 'missing rule for RN-17 never copy'],
			['email', (value) => value.replace('## Subskill codes', 'Contact ana@example.test.\n## Subskill codes'), 'real email address']
		];
		for (const [label, mutate, expected] of cases) {
			const result = validateComprehensionPrompt(mutate(raw), COMPREHENSION_PROMPT_RELATIVE);
			expect(result.prompt, label).toBeNull();
			expect(
				result.errors.some((error) => error.message.includes(expected)),
				`${label}: ${result.errors.map((error) => error.message).join(' | ')}`
			).toBe(true);
		}
		expect(validateComprehensionPrompt(raw, COMPREHENSION_PROMPT_RELATIVE).errors).toEqual([]);
	});

	it('negativos del prompt comprehension-check-v1 (solo en memoria): placeholder/temperatura/regla/email', () => {
		const raw = fs.readFileSync(path.join(CONTENT_DIR, COMPREHENSION_CHECK_PROMPT_RELATIVE), 'utf8');
		const cases: Array<[string, (value: string) => string, string]> = [
			['placeholder', (value) => value.replace('{{learner_answer}}', 'learner_answer'), 'placeholder: {{learner_answer}} must appear exactly once'],
			['temperatura', (value) => value.replace('temperature: 0', 'temperature: 0.2'), 'temperature: must be 0'],
			['regla', (value) => value.replace("Never rewrite the learner's answer.", 'Keep the answer in mind.'), 'missing rule for never rewrite learner answer'],
			['email', (value) => value.replace('## Mode', 'Contact ana@example.test.\n## Mode'), 'real email address']
		];
		for (const [label, mutate, expected] of cases) {
			const result = validateComprehensionCheckPrompt(mutate(raw), COMPREHENSION_CHECK_PROMPT_RELATIVE);
			expect(result.prompt, label).toBeNull();
			expect(
				result.errors.some((error) => error.message.includes(expected)),
				`${label}: ${result.errors.map((error) => error.message).join(' | ')}`
			).toBe(true);
		}
		expect(validateComprehensionCheckPrompt(raw, COMPREHENSION_CHECK_PROMPT_RELATIVE).errors).toEqual([]);
	});

	it('errores de prompt no contienen el pasaje ni texto de alumno (se validan sin datos)', () => {
		const raw = fs.readFileSync(path.join(CONTENT_DIR, COMPREHENSION_PROMPT_RELATIVE), 'utf8');
		const result = validateComprehensionPrompt(raw.replace('{{subskills}}', 'subskills'), 'fake.md');
		const serialized = JSON.stringify(result.errors);
		expect(serialized).not.toContain('<passage>');
		expect(serialized).not.toContain('Mara');
	});
});

describe('H-501 Â· source y renderizadores con prompts reales', () => {
	it('source carga los dos prompts; render generate usa subskills por defecto (18) o las del llamador', async () => {
		const source = createComprehensionContentSource({ contentDir: CONTENT_DIR });
		const [generate, check, defaults] = await Promise.all([
			source.generatePrompt(),
			source.checkPrompt(),
			source.defaultSubskills()
		]);
		expect(defaults).toHaveLength(18);
		expect(check.version).toBe('comprehension-check-v1');
		const rendered = renderGeneratePrompt(generate, defaults, { passage: PASSAGE });
		expect(rendered).not.toBeNull();
		if (!rendered) return;
		expect(rendered.prompt).toContain('<passage>');
		expect(rendered.prompt).toContain(PASSAGE);
		expect(rendered.prompt).toContain('- RUE5.DETAIL â€” Detail');
		expect(rendered.prompt).toContain('- W1.CONTENT â€” Content');
		expect(rendered.prompt).not.toContain('{{subskills}}');
		expect(rendered.prompt).not.toContain('{{passage}}');
		expect(rendered.promptVersion).toBe(generate.promptVersion);
		expect(rendered.outputSchemaVersion).toBe('comprehension-v1');
		expect(rendered.temperature).toBe(0.4);
		expect(rendered.prompt).not.toContain('Synthetic Reader');

		const custom = renderGeneratePrompt(generate, defaults, {
			passage: PASSAGE,
			subskills: ['RUE5.MAIN', 'RUE5.IMPLIC']
		});
		expect(custom?.prompt).toContain('- RUE5.MAIN');
		expect(custom?.prompt).toContain('- RUE5.IMPLIC');
		expect(custom?.prompt).not.toContain('- RUE5.DETAIL');

		// El pasaje es dato: si contiene llaves, no rompen el render.
		const withBraces = renderGeneratePrompt(generate, defaults, {
			passage: 'Mara wrote {{not_a_placeholder}} in her notebook.'
		});
		expect(withBraces?.prompt).toContain('{{not_a_placeholder}}');
		expect(renderGeneratePrompt(generate, defaults, { passage: ' ' })).toBeNull();
	});

	it('render check: blind sin claves y grade con clave; learnerAnswer opcional; temperature 0', async () => {
		const source = createComprehensionContentSource({ contentDir: CONTENT_DIR });
		const check = await source.checkPrompt();
		const blindQuestions = '1. Inference: choose A-D.';
		const blind = renderCheckPrompt(check, {
			mode: 'blind_answer',
			questions: blindQuestions,
			passage: PASSAGE
		});
		expect(blind).not.toBeNull();
		if (blind) {
			expect(blind.prompt).toContain('blind_answer');
			expect(blind.prompt).toContain(blindQuestions);
			expect(blind.prompt).toContain(PASSAGE);
			expect(blind.prompt).toContain('<learner_answer>');
			expect(blind.prompt).not.toContain('answer_key');
			expect(blind.promptVersion).toBe(check.promptVersion);
			expect(blind.outputSchemaVersion).toBe('comprehension-check-v1');
			expect(blind.temperature).toBe(0);
		}
		const grade = renderCheckPrompt(check, {
			mode: 'grade_literal',
			questions: '1. Literal with key and evidence.',
			passage: PASSAGE,
			learnerAnswer: 'Mara opened a notebook.'
		});
		expect(grade?.prompt).toContain('grade_literal');
		expect(grade?.prompt).toContain('Mara opened a notebook.');
		expect(renderCheckPrompt(check, { mode: 'blind_answer', questions: ' ', passage: PASSAGE })).toBeNull();
		expect(renderCheckPrompt(check, { mode: 'bad' as never, questions: 'Q', passage: PASSAGE })).toBeNull();
	});

	it('validadores de dominio con salida sintÃ©tica: global/per-question/check', async () => {
		const base = {
			type: 'literal' as const,
			stem: 'What did Mara open?',
			answer_key: 'the blue notebook',
			evidence: ['Mara opened the blue notebook'],
			exam_target: 'RUE5.DETAIL'
		};
		const questions = [
			base,
			{ ...base, stem: 'What did the note say?' },
			{
				type: 'inference' as const,
				stem: 'What can we infer about the journey?',
				options: ['It will be easy', 'It may be difficult', 'It is cancelled', 'It is tomorrow'],
				answer_key: 'B' as const,
				why: 'The note mentions leaving before sunrise.',
				evidence: ['the ferry would leave before sunrise'],
				exam_target: 'RUE5.IMPLIC'
			},
			{
				type: 'inference' as const,
				stem: 'Why does Mara pack a bag?',
				options: ['She is moving house', 'She wants to travel', 'She lost her coat', 'She is late for work'],
				answer_key: 'B' as const,
				why: 'She plans to take the ferry.',
				evidence: ['she packed a small bag and walked to the harbour'],
				exam_target: 'RUE5.IMPLIC'
			},
			{
				type: 'critical' as const,
				stem: "Is Mara's plan sensible?",
				follow_up: 'What would you do?',
				counterpoint: 'Waiting may be risky, but leaving early may help her.',
				evidence: ['she packed a small bag and walked to the harbour'],
				exam_target: 'RUE5.OPINION'
			}
		];
		const generated = validateGenerateOutput({
			output: { schema_version: 'comprehension-v1', questions },
			passage: PASSAGE
		});
		expect(generated.ok, JSON.stringify(generated)).toBe(true);
		const check = validateCheckOutput({
			output: {
				schema_version: 'comprehension-check-v1',
				mode: 'blind_answer',
				results: [
					{
						question_index: 2,
						choice: 'B',
						evidence: 'the ferry would leave before sunrise',
						reason: 'The text mentions the ferry leaving early.'
					}
				]
			},
			mode: 'blind_answer'
		});
		expect(check.ok, JSON.stringify(check)).toBe(true);
	});
});


/**
 * H-501 · Dominio puro de preguntas del capítulo (`lectura-escritura.md` §3,
 * RN-16/RN-17/RN-88). Texto sintético propio; sin libro, ítems, claves ni PII.
 */
import { describe, expect, it } from 'vitest';
import {
	COMPREHENSION_CHECK_SCHEMA_VERSION,
	COMPREHENSION_SCHEMA_VERSION,
	isEvidenceLiteral,
	parseComprehensionOutput,
	renderCheckPrompt,
	renderGeneratePrompt,
	validateCheckOutput,
	validateComprehensionQuestion,
	validateEvidenceSpans,
	validateGenerateOutput,
	type ComprehensionCheckOutput,
	type ComprehensionOutput,
	type ComprehensionPromptContent,
	type ComprehensionQuestion
} from '../../../src/lib/server/modules/content/domain/comprehension';

const PASSAGE =
	'Mara opened the blue notebook and read the first line again. The note said that the ferry would leave before sunrise, so she packed a small bag and walked to the harbour. A fisherman warned her that the wind was rising, but she chose to wait near the wooden pier anyway.';

const LONG_SENTENCE =
	'The note said that the ferry would leave before sunrise, so she packed a small bag and walked to the harbour.';
const TWELVE =
	'The note said that the ferry would leave before sunrise, so she';

function literal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		type: 'literal',
		stem: 'What did Mara open?',
		answer_key: 'the blue notebook',
		evidence: ['Mara opened the blue notebook'],
		exam_target: 'RUE5.DETAIL',
		...overrides
	};
}

function inference(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		type: 'inference',
		stem: "What can we infer about the fisherman's warning?",
		options: [
			'Mara ignored it because it was false',
			'The weather might get worse',
			'The ferry had already left',
			'Mara had never seen the sea'
		],
		answer_key: 'B',
		why: 'The rising wind suggests a change in the weather.',
		evidence: ['A fisherman warned her that the wind was rising'],
		exam_target: 'RUE5.IMPLIC',
		...overrides
	};
}

function critical(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		type: 'critical',
		stem: "Is Mara's decision to wait wise?",
		follow_up: 'What would you have done in her place?',
		counterpoint: 'Waiting may be risky, but leaving without the ferry may cost her more.',
		evidence: ['she chose to wait near the wooden pier anyway'],
		exam_target: 'RUE5.OPINION',
		...overrides
	};
}

function output(questions: Array<Record<string, unknown>> = []): Record<string, unknown> {
	return {
		schema_version: COMPREHENSION_SCHEMA_VERSION,
		questions:
			questions.length > 0
				? questions
				: [literal(), literal(), inference(), inference(), critical()]
	};
}

function secondLiteral(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		type: 'literal',
		stem: 'What did Mara do after reading the note?',
		answer_key: 'she packed a bag and walked to the harbour',
		evidence: ['she packed a small bag and walked to the harbour'],
		exam_target: 'RUE5.DETAIL',
		...overrides
	};
}

function checkOutput(mode: 'blind_answer' | 'grade_literal', results: Array<Record<string, unknown>>) {
	return {
		schema_version: COMPREHENSION_CHECK_SCHEMA_VERSION,
		mode,
		results
	};
}

const blindResult = (overrides: Record<string, unknown> = {}) => ({
	question_index: 2,
	choice: 'B',
	evidence: 'but she chose to wait near the wooden pier anyway',
	reason: 'The text says she chose to wait.',
	...overrides
});

const gradeResult = (overrides: Record<string, unknown> = {}) => ({
	question_index: 0,
	verdict: 'partial',
	evidence: 'Mara opened the blue notebook',
	reason: 'The answer names the notebook but not what she read.',
	...overrides
});

const prompt = (template: string, temperature: number): ComprehensionPromptContent => ({
	version: COMPREHENSION_SCHEMA_VERSION,
	promptVersion: 'comprehension@v1+test',
	outputSchema: COMPREHENSION_SCHEMA_VERSION,
	temperature,
	template
});

describe('H-501 · evidencia literal (RN-16)', () => {
	it('exige span literal, 3–300 caracteres, 1–3 spans; no valida texto fuera del pasaje', () => {
		expect(isEvidenceLiteral('Mara opened the blue notebook', PASSAGE)).toBe(true);
		expect(isEvidenceLiteral('Mara opened the green notebook', PASSAGE)).toBe(false);
		expect(isEvidenceLiteral('Ma', PASSAGE)).toBe(false);
		expect(isEvidenceLiteral('Mara opened the blue notebook', '')).toBe(false);
		expect(validateEvidenceSpans({ evidence: ['Mara opened the blue notebook'], passage: PASSAGE })).toEqual({ ok: true, reasons: [] });
		const missing = validateEvidenceSpans({ evidence: [], passage: PASSAGE });
		expect(missing.ok).toBe(false);
		expect(missing.reasons).toContain('evidence: must have 1 to 3 spans');
		const four = validateEvidenceSpans({
			evidence: ['Mara opened', 'the blue notebook', 'read the first line', 'again'],
			passage: PASSAGE
		});
		expect(four.ok).toBe(false);
		const notLiteral = validateEvidenceSpans({
			evidence: ['Mara opened the green notebook'],
			passage: PASSAGE
		});
		expect(notLiteral.reasons).toContain('evidence.0: not_literal');
		expect(validateEvidenceSpans({ evidence: ['Mara opened'], passage: ' ' }).reasons).toContain('passage: missing');
	});
});

describe('H-501 · schema por pregunta y RN-17 12-gramas', () => {
	it('acepta una pregunta válida de cada tipo sin exigir conteos', () => {
		for (const question of [literal(), inference(), critical()]) {
			const result = validateComprehensionQuestion({ question, passage: PASSAGE });
			expect(result.ok, JSON.stringify(question)).toBe(true);
		}
	});

	it('rechaza schema inválido de una pregunta (tipo, opciones, evidencia, campos extra)', () => {
		const cases: Array<[Record<string, unknown>, string]> = [
			[literal({ stem: '' }), 'schema.stem'],
			[literal({ type: 'unknown' }), 'schema'],
			[inference({ options: ['A', 'B', 'C'] }), 'schema.options'],
			[inference({ answer_key: 'E' }), 'schema.answer_key'],
			[critical({ follow_up: '' }), 'schema.follow_up'],
			[literal({ evidence: [] }), 'schema.evidence'],
			[literal({ evidence: ['Ma'] }), 'schema.evidence.0'],
			[literal({ evidence: ['Mara opened', 'the blue notebook', 'read the first', 'again'] }), 'schema.evidence'],
			[literal({ exam_target: '' }), 'schema.exam_target'],
			[literal({ answer_key: 'x'.repeat(201) }), 'schema.answer_key'],
			[inference({ why: 'x'.repeat(241) }), 'schema.why'],
			[critical({ counterpoint: 'x'.repeat(241) }), 'schema.counterpoint'],
			[literal({ answer: 'extra' }), 'schema']
		];
		for (const [question, expected] of cases) {
			const result = validateComprehensionQuestion({ question, passage: PASSAGE });
			expect(result.ok, expected).toBe(false);
			if (!result.ok) expect(result.reasons.join('|'), expected).toContain(expected);
		}
	});

	it('rechaza evidencia no literal en una pregunta', () => {
		const result = validateComprehensionQuestion({
			question: literal({ evidence: ['Mara opened the green notebook'] }),
			passage: PASSAGE
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reasons).toContain('evidence.0: not_literal');
	});

	it('RN-17: 12 palabras seguidas del pasaje en stem/options/why/follow_up/counterpoint → rechazo; 11 sí se permiten', () => {
		const fields: Array<[string, Record<string, unknown>, string]> = [
			['stem', literal({ stem: TWELVE }), 'rn17_12gram:stem'],
			['options.0', inference({ options: [TWELVE, 'B option', 'C option', 'D option'] }), 'rn17_12gram:options.0'],
			['why', inference({ why: TWELVE }), 'rn17_12gram:why'],
			['follow_up', critical({ follow_up: TWELVE }), 'rn17_12gram:follow_up'],
			['counterpoint', critical({ counterpoint: TWELVE }), 'rn17_12gram:counterpoint']
		];
		for (const [label, question, expected] of fields) {
			const result = validateComprehensionQuestion({ question, passage: PASSAGE });
			expect(result.ok, label).toBe(false);
			if (!result.ok) expect(result.reasons, label).toContain(expected);
		}
		// Normalización: mayúsculas/puntuación no evitan el 12-grama.
		const normalized = validateComprehensionQuestion({
			question: literal({ stem: 'THE NOTE SAID THAT THE FERRY WOULD LEAVE BEFORE SUNRISE SO SHE...' }),
			passage: PASSAGE
		});
		expect(normalized.ok).toBe(false);
		// 11 palabras seguidas + una distinta: permitido.
		const eleven = validateComprehensionQuestion({
			question: literal({
				stem: 'Mara opened the blue notebook and read the first line again, but what happened next?'
			}),
			passage: PASSAGE
		});
		expect(eleven.ok, JSON.stringify(eleven)).toBe(true);
	});

	it('RN-17 NO se aplica a answer_key ni evidence (pueden ser spans largos del pasaje)', () => {
		const result = validateComprehensionQuestion({
			question: literal({
				stem: 'What did the note say?',
				answer_key: LONG_SENTENCE,
				evidence: [LONG_SENTENCE]
			}),
			passage: PASSAGE
		});
		expect(result.ok, JSON.stringify(result)).toBe(true);
	});
});

describe('H-501 · validador global y parser por pregunta', () => {
	it('global: 5 preguntas (2 literal, 2 inference, 1 critical) válidas; 6 con 3 literales también', () => {
		const five = validateGenerateOutput({ output: output(), passage: PASSAGE });
		expect(five.ok, JSON.stringify(five)).toBe(true);
		if (five.ok) {
			expect(five.output.questions).toHaveLength(5);
			expect(five.output.schema_version).toBe('comprehension-v1');
		}
		const six = validateGenerateOutput({
			output: output([literal(), literal(), secondLiteral(), inference(), inference(), critical()]),
			passage: PASSAGE
		});
		expect(six.ok, JSON.stringify(six)).toBe(true);
	});

	it('global: exige 5–6, 2–3 literales, 2 inferencia y 1 crítica', () => {
		const cases: Array<[string, Array<Record<string, unknown>>, string]> = [
			['4 preguntas', [literal(), inference(), inference(), critical()], 'counts.questions'],
			['1 literal', [literal(), inference(), inference(), critical(), critical()], 'counts.literal'],
			['3 críticas', [literal(), literal(), inference(), critical(), critical(), critical()], 'counts.critical'],
			['1 inferencia', [literal(), literal(), secondLiteral(), inference(), critical()], 'counts.inference'],
			['7 preguntas', [literal(), literal(), secondLiteral(), inference(), inference(), critical(), literal()], 'counts.questions']
		];
		for (const [label, questions, expected] of cases) {
			const result = validateGenerateOutput({ output: output(questions), passage: PASSAGE });
			expect(result.ok, label).toBe(false);
			if (!result.ok) expect(result.reasons.join('|'), label).toContain(expected);
		}
	});

	it('global: una pregunta inválida tumba el resultado global con el índice', () => {
		const questions = [literal(), literal(), inference(), inference(), critical()];
		questions[2] = inference({ stem: TWELVE });
		const result = validateGenerateOutput({ output: output(questions), passage: PASSAGE });
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reasons).toContain('questions.2: rn17_12gram:stem');
	});

	it('parse: conserva válidas y devuelve invalid con índice/razones (pregunta mal formada, evidencia, RN-17)', () => {
		const parsed = parseComprehensionOutput({
			output: output([
				literal(),
				inference({ options: ['A', 'B', 'C'] }),
				inference({ stem: TWELVE }),
				literal({ evidence: ['Mara opened the green notebook'] }),
				critical(),
				literal({ stem: 'What colour was the notebook?' })
			]),
			passage: PASSAGE
		});
		expect(parsed.schema_version).toBe('comprehension-v1');
		expect(parsed.questions.map((question) => question.type)).toEqual(['literal', 'critical', 'literal']);
		expect(parsed.invalid.map((entry) => entry.index)).toEqual([1, 2, 3]);
		expect(parsed.invalid[0]!.reasons.join('|')).toContain('schema.options');
		expect(parsed.invalid[1]!.reasons).toContain('rn17_12gram:stem');
		expect(parsed.invalid[2]!.reasons).toContain('evidence.0: not_literal');
	});

	it('parse: acepta string JSON crudo y tolera sobre inválido/JSON roto', () => {
		const raw = JSON.stringify(output());
		const parsed = parseComprehensionOutput({ output: raw, passage: PASSAGE });
		expect(parsed.questions).toHaveLength(5);
		expect(parsed.invalid).toEqual([]);

		const broken = parseComprehensionOutput({ output: '{not json', passage: PASSAGE });
		expect(broken.questions).toEqual([]);
		expect(broken.invalid).toEqual([{ index: -1, reasons: ['json: invalid'] }]);

		const wrongVersion = parseComprehensionOutput({
			output: { schema_version: 'comprehension-v2', questions: [literal()] },
			passage: PASSAGE
		});
		expect(wrongVersion.questions).toEqual([]);
		expect(wrongVersion.invalid[0]!.index).toBe(-1);
		expect(wrongVersion.invalid[0]!.reasons.join('|')).toContain('schema.schema_version');

		const extraTop = parseComprehensionOutput({
			output: { ...output(), total: 5 },
			passage: PASSAGE
		});
		expect(extraTop.questions).toEqual([]);
		expect(extraTop.invalid[0]!.index).toBe(-1);
	});

	it('parse: sin 5 preguntas o con tipos incorrectos devuelve las válidas (el mínimo lo aplica el servicio)', () => {
		const parsed = parseComprehensionOutput({
			output: output([literal(), inference(), critical()]),
			passage: PASSAGE
		});
		expect(parsed.questions).toHaveLength(3);
		expect(parsed.invalid).toEqual([]);
	});
});

describe('H-501 · validador de comprehension-check-v1', () => {
	it('blind_answer y grade_literal: results parciales, choice/verdict del modo y null tolerado', () => {
		const blind = validateCheckOutput({
			output: checkOutput('blind_answer', [blindResult()]),
			mode: 'blind_answer'
		});
		expect(blind.ok, JSON.stringify(blind)).toBe(true);
		if (blind.ok) {
			expect(blind.output).toEqual({
				schema_version: 'comprehension-check-v1',
				mode: 'blind_answer',
				results: [
					{
						question_index: 2,
						choice: 'B',
						evidence: 'but she chose to wait near the wooden pier anyway',
						reason: 'The text says she chose to wait.'
					}
				]
			});
		}
		const grade = validateCheckOutput({
			output: checkOutput('grade_literal', [gradeResult()]),
			mode: 'grade_literal'
		});
		expect(grade.ok, JSON.stringify(grade)).toBe(true);
		if (grade.ok) {
			expect(grade.output.results[0]).toMatchObject({ question_index: 0, verdict: 'partial' });
			expect(grade.output.results[0]).not.toHaveProperty('choice');
		}
		// results vacío = parcial válido; null en el campo opcional no cuenta como campo del otro modo.
		expect(
			validateCheckOutput({
				output: checkOutput('blind_answer', [blindResult({ verdict: null })]),
				mode: 'blind_answer'
			}).ok
		).toBe(true);
		expect(validateCheckOutput({ output: checkOutput('blind_answer', []), mode: 'blind_answer' }).ok).toBe(true);
	});

	it('rechaza modo distinto, schema, choice/verdict ausente o cruzado, índices duplicados, longitudes', () => {
		const cases: Array<[string, unknown, 'blind_answer' | 'grade_literal', string]> = [
			['mode distinto', checkOutput('blind_answer', [blindResult()]), 'grade_literal', 'schema.mode'],
			['blind sin choice', checkOutput('blind_answer', [blindResult({ choice: null })]), 'blind_answer', '.choice: missing'],
			['blind con verdict', checkOutput('blind_answer', [blindResult({ verdict: 'partial' })]), 'blind_answer', 'not_allowed'],
			['grade sin verdict', checkOutput('grade_literal', [gradeResult({ verdict: null })]), 'grade_literal', '.verdict: missing'],
			['grade con choice', checkOutput('grade_literal', [gradeResult({ choice: 'A' })]), 'grade_literal', 'not_allowed'],
			['choice inválido', checkOutput('blind_answer', [blindResult({ choice: 'E' })]), 'blind_answer', 'schema.results.0.choice'],
			['verdict inválido', checkOutput('grade_literal', [gradeResult({ verdict: 'ok' })]), 'grade_literal', 'schema.results.0.verdict'],
			['evidence vacía', checkOutput('blind_answer', [blindResult({ evidence: '' })]), 'blind_answer', 'schema.results.0.evidence'],
			['evidence larga', checkOutput('blind_answer', [blindResult({ evidence: 'x'.repeat(301) })]), 'blind_answer', 'schema.results.0.evidence'],
			['reason larga', checkOutput('blind_answer', [blindResult({ reason: 'x'.repeat(201) })]), 'blind_answer', 'schema.results.0.reason'],
			['índice negativo', checkOutput('blind_answer', [blindResult({ question_index: -1 })]), 'blind_answer', 'schema.results.0.question_index'],
			['índice no entero', checkOutput('blind_answer', [blindResult({ question_index: 1.5 })]), 'blind_answer', 'schema.results.0.question_index'],
			['índice duplicado', checkOutput('blind_answer', [blindResult(), blindResult()]), 'blind_answer', '.question_index: duplicated'],
			['campo extra', checkOutput('blind_answer', [blindResult({ extra: 1 })]), 'blind_answer', 'schema.results.0'],
			['schema_version', { ...checkOutput('blind_answer', [blindResult()]), schema_version: 'x' }, 'blind_answer', 'schema.schema_version'],
			['results no array', { ...checkOutput('blind_answer', []), results: {} }, 'blind_answer', 'schema.results']
		];
		for (const [label, outputValue, mode, expected] of cases) {
			const result = validateCheckOutput({ output: outputValue, mode });
			expect(result.ok, label).toBe(false);
			if (!result.ok) expect(result.reasons.join('|'), label).toContain(expected);
		}
		expect(validateCheckOutput({ output: checkOutput('blind_answer', []), mode: 'bad' as never }).ok).toBe(false);
	});
});

describe('H-501 · render de prompts (pasaje como dato)', () => {
	it('generate: sustituye subskills/passage, usa default si no viene, no reemplaza placeholders dentro del pasaje', () => {
		const template = 'Codes:\n{{subskills}}\n<passage>\n{{passage}}\n</passage>\n';
		const promptContent = prompt(template, 0.4);
		const rendered = renderGeneratePrompt(promptContent, ['RUE5.MAIN — Main idea'], {
			passage: 'A passage with {{literal_braces}} inside.'
		});
		expect(rendered).not.toBeNull();
		if (rendered) {
			expect(rendered.prompt).toContain('- RUE5.MAIN — Main idea');
			expect(rendered.prompt).toContain('A passage with {{literal_braces}} inside.');
			expect(rendered.prompt).not.toContain('{{subskills}}');
			expect(rendered.promptVersion).toBe('comprehension@v1+test');
			expect(rendered.outputSchemaVersion).toBe('comprehension-v1');
			expect(rendered.temperature).toBe(0.4);
		}
		const override = renderGeneratePrompt(
			promptContent,
			['RUE5.MAIN — Main idea'],
			{ passage: PASSAGE, subskills: ['RUE5.TONE'] }
		);
		expect(override?.prompt).toContain('- RUE5.TONE');
		expect(override?.prompt).not.toContain('RUE5.MAIN');
		expect(renderGeneratePrompt(promptContent, ['RUE5.MAIN'], { passage: '  ' })).toBeNull();
		expect(renderGeneratePrompt(promptContent, [], { passage: PASSAGE })).toBeNull();
		expect(
			renderGeneratePrompt(prompt(template, 0.4), ['RUE5.MAIN'], {
				passage: PASSAGE,
				subskills: ['  ']
			})
		).not.toBeNull();
		expect(
			renderGeneratePrompt(prompt('{{passage}} {{unknown}}', 0.4), ['RUE5.MAIN'], {
				passage: PASSAGE
			})
		).toBeNull();
	});

	it('check: sustituye mode/preguntas/pasaje/respuesta; learner_answer vacío por defecto; null si falta entrada', () => {
		const template =
			'Mode {{mode}}\n{{questions_without_keys_or_with_key_for_grading}}\n<passage>\n{{passage}}\n</passage>\n<learner_answer>\n{{learner_answer}}\n</learner_answer>\n';
		const promptContent = {
			...prompt(template, 0),
			version: 'comprehension-check-v1' as const,
			outputSchema: 'comprehension-check-v1' as const,
			promptVersion: 'comprehension-check@v1+test'
		};
		const rendered = renderCheckPrompt(promptContent, {
			mode: 'blind_answer',
			questions: 'Q1: choose A-D',
			passage: PASSAGE
		});
		expect(rendered).not.toBeNull();
		if (rendered) {
			expect(rendered.prompt).toContain('Mode blind_answer');
			expect(rendered.prompt).toContain('Q1: choose A-D');
			expect(rendered.prompt).toContain(PASSAGE);
			expect(rendered.prompt).toContain('<learner_answer>\n\n</learner_answer>');
			expect(rendered.prompt).not.toContain('{{');
			expect(rendered.outputSchemaVersion).toBe('comprehension-check-v1');
			expect(rendered.temperature).toBe(0);
			expect(rendered.promptVersion).toBe('comprehension-check@v1+test');
		}
		const graded = renderCheckPrompt(promptContent, {
			mode: 'grade_literal',
			questions: 'Q1 with key and evidence',
			passage: PASSAGE,
			learnerAnswer: 'My answer'
		});
		expect(graded?.prompt).toContain('Mode grade_literal');
		expect(graded?.prompt).toContain('My answer');
		expect(renderCheckPrompt(promptContent, { mode: 'blind_answer', questions: ' ', passage: PASSAGE })).toBeNull();
		expect(renderCheckPrompt(promptContent, { mode: 'blind_answer', questions: 'Q', passage: ' ' })).toBeNull();
		expect(
			renderCheckPrompt(promptContent, { mode: 'bad' as never, questions: 'Q', passage: PASSAGE })
		).toBeNull();
		expect(
			renderCheckPrompt(prompt('{{mode}} {{unknown}}', 0), {
				mode: 'blind_answer',
				questions: 'Q',
				passage: PASSAGE
			})
		).toBeNull();
	});
});

describe('H-501 · tipos de salida', () => {
	it('los validadores devuelven las formas tipadas esperadas (sin reescribir el pasaje)', () => {
		const generated: ComprehensionOutput = {
			schema_version: COMPREHENSION_SCHEMA_VERSION,
			questions: [literal(), literal(), inference(), inference(), critical()] as unknown as ComprehensionQuestion[]
		};
		const checked = validateGenerateOutput({ output: generated, passage: PASSAGE });
		expect(checked.ok).toBe(true);
		if (!checked.ok) return;
		expect(checked.output.questions[0]!.type).toBe('literal');
		const check: ComprehensionCheckOutput = {
			schema_version: COMPREHENSION_CHECK_SCHEMA_VERSION,
			mode: 'grade_literal',
			results: [{ question_index: 0, verdict: 'partial', evidence: 'Mara opened the blue notebook', reason: 'Partial.' }]
		};
		expect(validateCheckOutput({ output: check, mode: 'grade_literal' }).ok).toBe(true);
	});
});

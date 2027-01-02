/**
 * H-503 Â· ProducciÃ³n creativa semanal (`lectura-escritura.md` Â§4.2/Â§4.2.1).
 *
 * Content: 2 prompts nuevos (`creative-task-v1` + `chunk-use-v1`; +2 â†’
 * `content:validate` 89), validadores/render y H-411 `renderPrompt` con
 * `taskText` custom solo `purpose='weekly_writing'`.
 * Sin BD/LLM real; textos/pasajes sintÃ©ticos; sin texto del libro, Ã­tems,
 * claves ni PII; no se copian consignas ni anclas.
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
	loadCreativePrompts,
	CREATIVE_TASK_PROMPT_RELATIVE,
	CHUNK_USE_PROMPT_RELATIVE
} from '../../../src/lib/server/modules/content/infrastructure/creative-content';

const tempDirs: string[] = [];
afterAll(async () => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
	await closeContentTest();
});

// Pasaje y textos SINTÃ‰TICOS (no son de ningÃºn libro ni banco).
const PASSAGE =
	'Maya walked into the old station and found a letter on the bench. She read it twice before the train arrived, then put it in her coat pocket and smiled.';
const READER = 'Your teacher';
const PURPOSE = 'Describe a surprising discovery and explain why it mattered';
const POINTS = ['Say where you were', 'Describe what you found', 'Explain how you felt'];
const CUSTOM_TASK =
	'Your class is preparing a magazine about unexpected discoveries. Write an essay for your teacher describing a surprise you once had, say what happened and explain why it mattered. Write 180-220 words.';
const LEARNER_TEXT =
	'Last summer I found an old map in my grandparents house. While it is true that the map was damaged, I could still read the name of a small island. As a result, we decided to visit the island together. Against all odds, the trip changed how I see my family history.';
const CHUNKS = [
	{ chunkId: 'li-1', frame: 'while it is true that', lemma: 'while it is true that', function: 'concession' },
	{ chunkId: 'li-2', frame: 'as a result', lemma: 'as a result', function: 'result' },
	{ chunkId: 'li-3', frame: 'against all odds', lemma: 'against all odds', function: 'contrast' }
];

function tempContentCopy(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-content-h503-'));
	tempDirs.push(dir);
	fs.cpSync(CONTENT_DIR, dir, { recursive: true });
	return dir;
}

function promptErrors(result: { errors: ContentValidationError[] }, fragment: string): ContentValidationError[] {
	return result.errors.filter(
		(error) =>
			error.file.replace(/\\/g, '/').includes(fragment.replace(/\\/g, '/'))
	);
}

function withPromptMutation(fragment: string, mutate: (raw: string) => string): ContentValidationError[] {
	const dir = tempContentCopy();
	const filePath = path.join(dir, fragment);
	fs.writeFileSync(
		filePath,
		mutate(fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n')),
		'utf8'
	);
	const result = validateContentDir(dir, { displayRoot: dir });
	const errors = promptErrors(result, fragment);
	fs.rmSync(dir, { recursive: true, force: true });
	return errors;
}

const validTask = () => ({
	taskText: CUSTOM_TASK,
	reader: READER,
	purpose: PURPOSE,
	points: POINTS,
	wordCount: { min: 180, max: 220 }
});

const validChunkUse = () => ({
	results: [
		{
			chunkId: 'li-1',
			rating: 'good',
			feedback: 'The concession is clear and it fits the formal register.',
			example: 'While it is true that the journey was long, the group enjoyed every stop.'
		},
		{
			chunkId: 'li-2',
			rating: 'easy',
			feedback: 'A correct result link inside a complex sentence.',
			example: null
		},
		{
			chunkId: 'li-3',
			rating: 'hard',
			feedback: 'The phrase does not fit the way you use it here.',
			example: null
		}
	]
});

describe('H-503 Â· prompts nuevos validados (content:validate 89)', () => {
	it('content:validate real = 89; ambos prompts cargan con placeholders/datos/versiÃ³n; sin archivos de datos nuevos', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		for (const fragment of ['prompts/creative-task-v1.md', 'prompts/chunk-use-v1.md']) {
			expect(
				result.filesChecked.some((file) => file.replace(/\\/g, '/').endsWith(fragment)),
				fragment
			).toBe(true);
		}
		const loaded = loadCreativePrompts(CONTENT_DIR);
		expect(loaded.errors).toEqual([]);
		expect(loaded.filesChecked).toHaveLength(2);
		const task = loaded.taskPrompt!;
		const chunkUse = loaded.chunkUsePrompt!;
		expect(task.version).toBe('creative-task-v1');
		expect(task.outputSchema).toBe('creative-task-v1');
		expect(task.promptVersion).toMatch(/^creative-task@v1\+[0-9a-f]{8}$/);
		expect(chunkUse.version).toBe('chunk-use-v1');
		expect(chunkUse.outputSchema).toBe('chunk-use-v1');
		expect(chunkUse.promptVersion).toMatch(/^chunk-use@v1\+[0-9a-f]{8}$/);
		for (const placeholder of ['{{passage}}', '{{genre}}', '{{reader}}', '{{purpose}}', '{{points}}', '{{word_count_min}}', '{{word_count_max}}', '{{chunks}}']) {
			expect(task.template.split(placeholder).length - 1, placeholder).toBe(1);
		}
		for (const placeholder of ['{{learner_text}}', '{{genre}}', '{{chunks}}']) {
			expect(chunkUse.template.split(placeholder).length - 1, placeholder).toBe(1);
		}
		expect(task.template).toContain('<chapter_passage>');
		expect(task.template).toMatch(/8 consecutive words/);
		expect(task.template).toMatch(/9-gram/);
		expect(task.template).toMatch(/180â€“220/);
		expect(chunkUse.template).toContain('<learner_text>');
		expect(chunkUse.template).toMatch(/every required chunk exactly once/i);
		expect(chunkUse.template).toMatch(/Never rewrite/);
		expect(chunkUse.template).toMatch(/5 or more consecutive words/);
		expect(chunkUse.template).toMatch(/240/);
		expect(chunkUse.template).toMatch(/160/);
		// Sin texto de pasaje/alumno ni claves en los prompts.
		expect(task.template).not.toContain('Maya walked into the old station');
		expect(chunkUse.template).not.toContain('my grandparents house');
		expect(task.template).not.toMatch(/"(answer|answers|feedback|key|keys|score)":/);
	});

	it('negativos de los prompts: placeholders/datos/reglas/campos prohibidos/email/versiÃ³n', () => {
		const cases: Array<[string, string, (raw: string) => string, string]> = [
			[
				'creative-task',
				CREATIVE_TASK_PROMPT_RELATIVE,
				(raw) => raw.replace('{{passage}}', 'passage'),
				'placeholder: {{passage}} must appear exactly once'
			],
			[
				'creative-task',
				CREATIVE_TASK_PROMPT_RELATIVE,
				(raw) => raw.split('9-gram').join('n-gram'),
				'missing rule for 9-gram rule'
			],
			[
				'creative-task',
				CREATIVE_TASK_PROMPT_RELATIVE,
				(raw) => raw.split('"min": 180').join('"min": 100'),
				'missing rule for wordCount.min 180'
			],
			[
				'creative-task',
				CREATIVE_TASK_PROMPT_RELATIVE,
				(raw) => raw.replace('  "reader": "<who the learner writes to>",', '  "corrected_sentence": "<x>",\n  "reader": "<who the learner writes to>",'),
				'forbidden field "corrected_sentence"'
			],
			[
				'creative-task',
				CREATIVE_TASK_PROMPT_RELATIVE,
				(raw) => raw.replace('## Task', 'Contact ana@example.com.\n\n## Task'),
				'real email address'
			],
			[
				'chunk-use',
				CHUNK_USE_PROMPT_RELATIVE,
				(raw) => raw.replace('{{chunks}}', 'chunks'),
				'placeholder: {{chunks}} must appear exactly once'
			],
			[
				'chunk-use',
				CHUNK_USE_PROMPT_RELATIVE,
				(raw) => raw.replace('Never rewrite the learner\'s sentence.', 'Do not change the band.'),
				'missing rule for never rewrite'
			],
			[
				'chunk-use',
				CHUNK_USE_PROMPT_RELATIVE,
				(raw) => raw.split('"easy"').join('"simple"'),
				'missing rule for easy'
			],
			[
				'chunk-use',
				CHUNK_USE_PROMPT_RELATIVE,
				(raw) => raw.replace('"chunkId": "<exact chunkId from the input>",', '"corrected_sentence": "<x>",\n      "chunkId": "<exact chunkId from the input>",'),
				'forbidden field "corrected_sentence"'
			]
		];
		for (const [label, file, mutate, expected] of cases) {
			const errors = withPromptMutation(file, mutate);
			expect(errors.some((error) => error.message.includes(expected)), `${label} (${expected})`).toBe(true);
		}
	});
});

describe('H-503 Â· creative-task-v1: render, 9-gramas y 180â€“220', () => {
	it('renderiza con pasaje sintÃ©tico como dato, gÃ©nero/reader/purpose/puntos/chunks; fallbacks del gÃ©nero; null si invÃ¡lido', async () => {
		const content = contentService();
		const rendered = await content.creative.renderTaskPrompt({
			passage: PASSAGE,
			genre: 'essay',
			reader: READER,
			purpose: PURPOSE,
			points: POINTS,
			chunks: CHUNKS
		});
		expect(rendered).not.toBeNull();
		if (!rendered) return;
		expect(rendered.genre).toBe('essay');
		expect(rendered.promptVersion).toMatch(/^creative-task@v1\+[0-9a-f]{8}$/);
		expect(rendered.outputSchemaVersion).toBe('creative-task-v1');
		expect(rendered.temperature).toBe(0.2);
		expect(rendered.prompt).toContain(PASSAGE);
		expect(rendered.prompt).toContain('<chapter_passage>');
		expect(rendered.prompt).toContain(READER);
		expect(rendered.prompt).toContain(PURPOSE);
		expect(rendered.prompt).toContain('while it is true that');
		expect(rendered.prompt).toContain('as a result');
		expect(rendered.prompt).not.toContain('{{');

		// Fallbacks de reader/purpose/points desde genres.yaml si no vienen.
		const fallback = await content.creative.renderTaskPrompt({
			passage: PASSAGE,
			genre: 'email_letter',
			chunks: CHUNKS.slice(0, 2)
		});
		expect(fallback).not.toBeNull();
		if (fallback) {
			expect(fallback.prompt).not.toContain('{{');
			expect(fallback.prompt).toContain(PASSAGE);
		}

		const invalid: Array<[string, Parameters<typeof content.creative.renderTaskPrompt>[0]]> = [
			['pasaje vacÃ­o', { passage: '   ', genre: 'essay', chunks: CHUNKS }],
			['genre invÃ¡lido', { passage: PASSAGE, genre: 'speech' as never, chunks: CHUNKS }],
			['sin chunks', { passage: PASSAGE, genre: 'essay', chunks: [] }],
			['>5 chunks', { passage: PASSAGE, genre: 'essay', chunks: [...CHUNKS, ...CHUNKS, ...CHUNKS].slice(0, 6) }],
			['wordCount distinto', { passage: PASSAGE, genre: 'essay', chunks: CHUNKS, wordCount: { min: 100, max: 220 } }],
			['chunk sin frame', { passage: PASSAGE, genre: 'essay', chunks: [{ frame: '   ' }] }]
		];
		for (const [label, override] of invalid) {
			expect(await content.creative.renderTaskPrompt(override), label).toBeNull();
		}
	});

	it('valida schema/wordCount 180â€“220, 9-gramas normalizados (>8 palabras) y PII; 8 palabras seguidas sÃ­ se permiten', async () => {
		const content = contentService();
		const valid = content.creative.validateTaskOutput({ output: validTask(), passage: PASSAGE });
		expect(valid.ok).toBe(true);
		if (!valid.ok) return;
		expect(valid.output.wordCount).toEqual({ min: 180, max: 220 });
		expect(valid.output.points).toEqual(POINTS);

		// 9-grama literal normalizado (mayÃºsculas/puntuaciÃ³n) del pasaje â†’ rechazo.
		const nine = content.creative.validateTaskOutput({
			output: {
				...validTask(),
				taskText: 'MAYA WALKED INTO THE OLD STATION AND FOUND A LETTER ON THE BENCH! Write an essay for your teacher.'
			},
			passage: PASSAGE
		});
		expect(nine.ok).toBe(false);
		if (!nine.ok) expect(nine.reasons).toContain('passage_repetition');

		// 8 palabras seguidas del pasaje: permitido (el lÃ­mite es >8).
		const eight = content.creative.validateTaskOutput({
			output: {
				...validTask(),
				taskText: 'Maya walked into the old station and found something. Write an essay for your teacher about a surprise.'
			},
			passage: PASSAGE
		});
		expect(eight.ok).toBe(true);

		const wrongCount = content.creative.validateTaskOutput({
			output: { ...validTask(), wordCount: { min: 180, max: 200 } },
			passage: PASSAGE
		});
		expect(wrongCount.ok).toBe(false);
		if (!wrongCount.ok) expect(wrongCount.reasons.join('|')).toContain('schema.wordCount');

		const noPassage = content.creative.validateTaskOutput({ output: validTask(), passage: '   ' });
		expect(noPassage.ok).toBe(false);
		if (!noPassage.ok) expect(noPassage.reasons).toContain('passage: missing');

		const badPoints = content.creative.validateTaskOutput({
			output: { ...validTask(), points: [] },
			passage: PASSAGE
		});
		expect(badPoints.ok).toBe(false);

		const pii = content.creative.validateTaskOutput({
			output: { ...validTask(), reader: 'email helper@example.test for the task' },
			passage: PASSAGE
		});
		expect(pii.ok).toBe(false);
		if (!pii.ok) expect(pii.reasons).toContain('pii_in_output');
	});
});

describe('H-503 Â· chunk-use-v1: render y validaciÃ³n de todos los chunks', () => {
	it('renderiza texto sintÃ©tico como dato, gÃ©nero y chunks (frame/lemma); null si invÃ¡lido', async () => {
		const content = contentService();
		const rendered = await content.creative.renderChunkUsePrompt({
			learnerText: LEARNER_TEXT,
			genre: 'essay',
			chunks: CHUNKS
		});
		expect(rendered).not.toBeNull();
		if (!rendered) return;
		expect(rendered.genre).toBe('essay');
		expect(rendered.promptVersion).toMatch(/^chunk-use@v1\+[0-9a-f]{8}$/);
		expect(rendered.outputSchemaVersion).toBe('chunk-use-v1');
		expect(rendered.prompt).toContain(LEARNER_TEXT);
		expect(rendered.prompt).toContain('<learner_text>');
		for (const chunk of CHUNKS) {
			expect(rendered.prompt).toContain(chunk.chunkId);
			expect(rendered.prompt).toContain(chunk.frame);
		}
		expect(rendered.prompt).not.toContain('{{');
		expect(
			await content.creative.renderChunkUsePrompt({ learnerText: '  ', genre: 'essay', chunks: CHUNKS })
		).toBeNull();
		expect(
			await content.creative.renderChunkUsePrompt({
				learnerText: LEARNER_TEXT,
				genre: 'essay',
				chunks: [CHUNKS[0], CHUNKS[0]]
			})
		).toBeNull();
	});

	it('acepta todos los chunks con ratings/feedback/ejemplo; rechaza faltantes/sobrantes/duplicados, schema, longitudes, reescritura 5+ y PII', async () => {
		const content = contentService();
		const valid = content.creative.validateChunkUseOutput({
			output: validChunkUse(),
			learnerText: LEARNER_TEXT,
			chunks: CHUNKS
		});
		expect(valid.ok).toBe(true);
		if (!valid.ok) return;
		expect(valid.output.results.map((result) => result.chunkId)).toEqual(['li-1', 'li-2', 'li-3']);
		expect(valid.output.results.map((result) => result.rating)).toEqual(['good', 'easy', 'hard']);

		const absent: Array<[string, (value: ReturnType<typeof validChunkUse>) => void, string]> = [
			['falta chunk', (value) => { value.results = value.results.slice(0, 2); }, 'results.li-3: missing'],
			['chunk extra', (value) => { value.results.push({ ...value.results[0], chunkId: 'extra' }); }, 'results.extra: unexpected'],
			['duplicado', (value) => { value.results.push({ ...value.results[0] }); }, 'results.li-1: repeated']
		];
		for (const [label, mutate, expected] of absent) {
			const value = validChunkUse();
			mutate(value);
			const result = content.creative.validateChunkUseOutput({ output: value, learnerText: LEARNER_TEXT, chunks: CHUNKS });
			expect(result.ok, label).toBe(false);
			if (!result.ok) expect(result.reasons.join('|'), label).toContain(expected);
		}

		const badRating = validChunkUse();
		(badRating.results[0] as { rating: string }).rating = 'excellent';
		expect(
			content.creative.validateChunkUseOutput({ output: badRating, learnerText: LEARNER_TEXT, chunks: CHUNKS }).ok
		).toBe(false);

		const longFeedback = validChunkUse();
		longFeedback.results[0].feedback = 'x'.repeat(241);
		const longFeedbackResult = content.creative.validateChunkUseOutput({
			output: longFeedback,
			learnerText: LEARNER_TEXT,
			chunks: CHUNKS
		});
		expect(longFeedbackResult.ok).toBe(false);
		if (!longFeedbackResult.ok) expect(longFeedbackResult.reasons.join('|')).toContain('schema.results.0.feedback');

		const longExample = validChunkUse();
		longExample.results[0].example = 'y'.repeat(161);
		const longExampleResult = content.creative.validateChunkUseOutput({
			output: longExample,
			learnerText: LEARNER_TEXT,
			chunks: CHUNKS
		});
		expect(longExampleResult.ok).toBe(false);
		if (!longExampleResult.ok) expect(longExampleResult.reasons.join('|')).toContain('schema.results.0.example');

		// No reescritura: 5+ palabras seguidas del texto en feedback/example.
		const rewriteFeedback = validChunkUse();
		rewriteFeedback.results[0].feedback = 'You wrote last summer I found an old map in my grandparents house.';
		const rewriteFeedbackResult = content.creative.validateChunkUseOutput({
			output: rewriteFeedback,
			learnerText: LEARNER_TEXT,
			chunks: CHUNKS
		});
		expect(rewriteFeedbackResult.ok).toBe(false);
		if (!rewriteFeedbackResult.ok) {
			expect(rewriteFeedbackResult.reasons).toContain('results.li-1: no_rewrite_5_words');
		}
		const rewriteExample = validChunkUse();
		rewriteExample.results[0].example = 'Last summer I found an old map in my grandparents house.';
		const rewriteExampleResult = content.creative.validateChunkUseOutput({
			output: rewriteExample,
			learnerText: LEARNER_TEXT,
			chunks: CHUNKS
		});
		expect(rewriteExampleResult.ok).toBe(false);
		if (!rewriteExampleResult.ok) {
			expect(rewriteExampleResult.reasons).toContain('results.li-1: no_rewrite_5_words');
		}

		// Cita corta (1â€“4 palabras) en feedback: permitida.
		const shortQuote = validChunkUse();
		shortQuote.results[0].feedback = 'The phrase "old map" is used correctly here.';
		expect(
			content.creative.validateChunkUseOutput({
				output: shortQuote,
				learnerText: LEARNER_TEXT,
				chunks: CHUNKS
			}).ok
		).toBe(true);

		const pii = validChunkUse();
		pii.results[0].example = 'Write to helper@example.test while it is true that the trip was long.';
		const piiResult = content.creative.validateChunkUseOutput({
			output: pii,
			learnerText: LEARNER_TEXT,
			chunks: CHUNKS
		});
		expect(piiResult.ok).toBe(false);
		if (!piiResult.ok) expect(piiResult.reasons).toContain('results.li-1: pii_in_output');

		// Texto vacÃ­o no se puede validar para reescritura.
		expect(
			content.creative.validateChunkUseOutput({
				output: validChunkUse(),
				learnerText: '   ',
				chunks: CHUNKS
			}).ok
		).toBe(false);
	});
});

describe('H-503 Â· H-411 renderPrompt con taskText custom solo weekly', () => {
	it('writing + purpose weekly_writing + taskRef WEEKLY usa taskText custom; H-411 base/PW-1 intactos; otro purpose con taskText â†’ null', async () => {
		const content = contentService();
		const custom = await content.evaluation.renderPrompt({
			kind: 'writing',
			genre: 'essay',
			taskRef: 'WEEKLY',
			learnerText: LEARNER_TEXT,
			taskText: CUSTOM_TASK,
			purpose: 'weekly_writing'
		});
		expect(custom).not.toBeNull();
		if (!custom) return;
		expect(custom.prompt).toContain(CUSTOM_TASK);
		expect(custom.prompt).toContain(LEARNER_TEXT);
		expect(custom.taskRef).toBe('WEEKLY');
		expect(custom.genre).toBe('essay');
		expect(custom.promptVersion).toMatch(/^writing-eval@v1\+[0-9a-f]{8}$/);

		// Base H-411 sin taskText: se mantiene la consigna del taskRef.
		const base = await content.evaluation.renderPrompt({
			kind: 'writing',
			genre: 'essay',
			taskRef: 'AT-E2',
			learnerText: LEARNER_TEXT
		});
		expect(base).not.toBeNull();
		if (base) {
			expect(base.prompt).not.toContain(CUSTOM_TASK);
			expect(base.taskRef).toBe('AT-E2');
		}

		// taskText custom con purpose distinto (o sin purpose): no se acepta.
		const notWeekly = await content.evaluation.renderPrompt({
			kind: 'writing',
			genre: 'essay',
			taskRef: 'WEEKLY',
			learnerText: LEARNER_TEXT,
			taskText: CUSTOM_TASK,
			purpose: 'writing_eval'
		});
		expect(notWeekly).toBeNull();
		const withoutPurpose = await content.evaluation.renderPrompt({
			kind: 'writing',
			genre: 'essay',
			taskRef: 'WEEKLY',
			learnerText: LEARNER_TEXT,
			taskText: CUSTOM_TASK
		});
		expect(withoutPurpose).toBeNull();
		// weekly sin taskText y taskRef WEEKLY desconocido â†’ null (no inventa consigna).
		const weeklyNoTask = await content.evaluation.renderPrompt({
			kind: 'writing',
			genre: 'essay',
			taskRef: 'WEEKLY',
			learnerText: LEARNER_TEXT,
			purpose: 'weekly_writing'
		});
		expect(weeklyNoTask).toBeNull();
		// taskText vacÃ­o/too long â†’ null.
		expect(
			await content.evaluation.renderPrompt({
				kind: 'writing',
				genre: 'essay',
				taskRef: 'WEEKLY',
				learnerText: LEARNER_TEXT,
				taskText: '   ',
				purpose: 'weekly_writing'
			})
		).toBeNull();
	});
});


/**
 * Nota 43 · validador de `content/listening-practice` (Parte 2 = 8 huecos;
 * Partes 1/3 = 2 opción múltiple). Sin BD y sin copiar el guion/preguntas/
 * respuestas reales: los metadatos reales se leen en runtime y los casos de
 * error usan fixtures sintéticos propios.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { afterEach, describe, expect, it } from 'vitest';
import {
	LISTENING_PRACTICE_RELATIVE,
	validateListeningPracticeContent
} from '../../../src/lib/server/modules/content/infrastructure/listening-practice-content';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const REAL_CONTENT_DIR = path.join(REPO_ROOT, 'content');
const tempDirs: string[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const GUIDED_IDS = ['listen-01', 'listen-02', 'listen-03'];
const AUDIO_FILES = ['audio/lp1.mp3', 'audio/lp2.mp3', 'audio/lp3.mp3'];

function choiceItem(id: string, part: 1 | 3, overrides: Record<string, unknown> = {}) {
	return {
		id,
		subskill: `L${part}.1`,
		difficulty: 1,
		prompt: 'Choose the option that fits.',
		options: ['alpha', 'beta', 'gamma', 'delta'],
		answer: 0,
		explanation: 'Synthetic explanation.',
		status: 'validated',
		...overrides
	};
}

function gapItem(id: string, overrides: Record<string, unknown> = {}) {
	return {
		id,
		subskill: 'L2.1',
		difficulty: 2,
		prompt: 'Complete the sentence with ___.',
		accepted: ['alpha', 'beta'],
		explanation: 'Synthetic explanation.',
		status: 'validated',
		...overrides
	};
}

function choiceExtract(id: string, task: string, part: 1 | 3, itemCount = 2) {
	return {
		id,
		guided_task: task,
		part,
		variety: 'British',
		voices: [{ speaker: 'A', name: 'Speaker A' }],
		context: 'Synthetic context.',
		audio: `audio/lp${part}.mp3`,
		script: [{ speaker: 'A', text: 'Synthetic line.' }],
		items: Array.from({ length: itemCount }, (_, index) =>
			choiceItem(`${id}-${index + 1}`, part)
		)
	};
}

function gapExtract(id: string, task: string, itemCount = 8) {
	return {
		id,
		guided_task: task,
		part: 2,
		variety: 'British',
		voices: [{ speaker: 'A', name: 'Speaker A' }],
		context: 'Synthetic context.',
		audio: 'audio/lp3.mp3',
		script: [{ speaker: 'A', text: 'Synthetic line.' }],
		items: Array.from({ length: itemCount }, (_, index) => gapItem(`${id}-${index + 1}`))
	};
}

function baseExtracts(): Array<Record<string, unknown>> {
	return [
		choiceExtract('T1', 'listen-01', 1),
		gapExtract('T2', 'listen-03'),
		choiceExtract('T3', 'listen-02', 3)
	];
}

function writeFixture(
	extracts: unknown[],
	options: { guidedIds?: string[]; audioFiles?: string[] } = {}
): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp43-validator-'));
	tempDirs.push(dir);
	fs.mkdirSync(path.join(dir, 'guided-tasks'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'listening-practice', 'audio'), { recursive: true });
	const guided = options.guidedIds ?? GUIDED_IDS;
	fs.writeFileSync(
		path.join(dir, 'guided-tasks', 'guided-tasks.yaml'),
		YAML.stringify({ tasks: guided.map((id) => ({ id })) }),
		'utf8'
	);
	for (const audio of options.audioFiles ?? AUDIO_FILES) {
		fs.writeFileSync(path.join(dir, 'listening-practice', audio), Buffer.from('synthetic'));
	}
	fs.writeFileSync(
		path.join(dir, LISTENING_PRACTICE_RELATIVE),
		YAML.stringify({
			version: 'v-test',
			status: 'draft',
			plays: 1,
			extracts
		}),
		'utf8'
	);
	return dir;
}

function validate(extracts: unknown[], options?: { guidedIds?: string[]; audioFiles?: string[] }) {
	return validateListeningPracticeContent({
		contentDir: writeFixture(extracts, options),
		displayFile: (absolute) => path.basename(absolute)
	});
}

function messagesOf(result: ReturnType<typeof validateListeningPracticeContent>): string {
	return result.errors.map((error) => error.message).join(' | ');
}

describe('Nota 43 · metadatos reales de listening-practice', () => {
	it('LP3 es Part 2 con 8 huecos L2.*, un hueco por frase, accepted 1–4/1–5 y sin options/answer; LP1/LP2 siguen con 2 choice', () => {
		const result = validateListeningPracticeContent({
			contentDir: REAL_CONTENT_DIR,
			displayFile: (absolute) => path.relative(REPO_ROOT, absolute).replace(/\\/g, '/')
		});
		expect(result.errors).toEqual([]);
		const content = result.content;
		if (!content) throw new Error('expected real content');
		expect(result.filesChecked).toHaveLength(4);
		expect(result.filesChecked).toContain('content/listening-practice/listening-practice.yaml');
		expect(result.filesChecked).toContain('content/listening-practice/audio/lp3.mp3');

		const part2 = content.extracts.filter((extract) => extract.part === 2);
		expect(part2).toHaveLength(1);
		const gaps = part2[0];
		expect(gaps?.guided_task).toBe('listen-03');
		expect(gaps?.items).toHaveLength(8);
		for (const item of gaps?.items ?? []) {
			expect(item.kind).toBe('gap');
			if (item.kind !== 'gap') continue;
			expect(item.id.startsWith(`${gaps?.id}-`)).toBe(true);
			expect(item.subskill).toMatch(/^L2\.[A-Z0-9_]+$/);
			expect(item.prompt.match(/_{3,}/g) ?? []).toHaveLength(1);
			expect(item.accepted.length).toBeGreaterThanOrEqual(1);
			expect(item.accepted.length).toBeLessThanOrEqual(4);
			for (const accepted of item.accepted) {
				const words = accepted.trim().split(/\s+/).filter(Boolean);
				expect(words.length).toBeGreaterThanOrEqual(1);
				expect(words.length).toBeLessThanOrEqual(5);
			}
			expect('options' in item).toBe(false);
			expect('answer' in item).toBe(false);
		}

		const others = content.extracts.filter((extract) => extract.part !== 2);
		expect(others).toHaveLength(2);
		expect(others.map((extract) => extract.part).sort()).toEqual([1, 3]);
		for (const extract of others) {
			expect(extract.items).toHaveLength(2);
			for (const item of extract.items) {
				expect(item.kind).toBe('choice');
				if (item.kind !== 'choice') continue;
				expect(item.options).toHaveLength(4);
				expect(new Set(item.options).size).toBe(4);
				expect(Number.isInteger(item.answer)).toBe(true);
				expect(item.answer).toBeGreaterThanOrEqual(0);
				expect(item.answer).toBeLessThanOrEqual(3);
				expect('accepted' in item).toBe(false);
			}
		}
	});
});

describe('Nota 43 · fixtures sintéticos: base válida y Part 2', () => {
	it('la base sintética (P1 + P2 + P3) valida y cuenta YAML + 3 audios', () => {
		const result = validate(baseExtracts());
		expect(result.errors).toEqual([]);
		expect(result.content?.extracts).toHaveLength(3);
		expect(result.filesChecked).toHaveLength(4);
	});

	it('Part 2 exige exactamente 8 ítems', () => {
		const short = baseExtracts();
		(short[1].items as unknown[]).pop();
		expect(messagesOf(validate(short))).toContain('exactly 8 gap answers');
		const long = baseExtracts();
		(long[1].items as unknown[]).push(gapItem('T2-9'));
		expect(messagesOf(validate(long))).toContain('exactly 8 gap answers');
	});

	it('cada prompt tiene exactamente un hueco de 3+ guiones', () => {
		const noGap = baseExtracts();
		(noGap[1].items as Array<Record<string, unknown>>)[0].prompt = 'No gap here.';
		expect(messagesOf(validate(noGap))).toContain('exactly one gap');

		const twoGaps = baseExtracts();
		(twoGaps[1].items as Array<Record<string, unknown>>)[0].prompt = 'One ___ and ___ two.';
		expect(messagesOf(validate(twoGaps))).toContain('exactly one gap');

		const twoUnderscores = baseExtracts();
		(twoUnderscores[1].items as Array<Record<string, unknown>>)[0].prompt = 'Too short __ here.';
		expect(messagesOf(validate(twoUnderscores))).toContain('exactly one gap');
	});

	it('accepted: 1–4 variantes de 1–5 palabras', () => {
		const tooMany = baseExtracts();
		(tooMany[1].items as Array<Record<string, unknown>>)[0].accepted = [
			'a',
			'b',
			'c',
			'd',
			'e'
		];
		expect(validate(tooMany).errors.length).toBeGreaterThan(0);
		expect(messagesOf(validate(tooMany))).toContain('accepted');

		const tooLong = baseExtracts();
		(tooLong[1].items as Array<Record<string, unknown>>)[0].accepted = ['one two three four five six'];
		expect(messagesOf(validate(tooLong))).toContain('1 to 5 words');

		const empty = baseExtracts();
		(empty[1].items as Array<Record<string, unknown>>)[0].accepted = [];
		expect(validate(empty).errors.length).toBeGreaterThan(0);
	});

	it('ids, subskill L2.*, duplicados y ausencia de options/answer', () => {
		const wrongPrefix = baseExtracts();
		(wrongPrefix[1].items as Array<Record<string, unknown>>)[0].id = 'OTRO-1';
		expect(messagesOf(validate(wrongPrefix))).toContain('prefix with');

		const wrongSubskill = baseExtracts();
		(wrongSubskill[1].items as Array<Record<string, unknown>>)[0].subskill = 'L1.1';
		expect(messagesOf(validate(wrongSubskill))).toContain('L2.*');

		const duplicateId = baseExtracts();
		const items = duplicateId[1].items as Array<Record<string, unknown>>;
		items[1].id = items[0].id as string;
		expect(messagesOf(validate(duplicateId))).toContain('duplicate item id');

		const withOptions = baseExtracts();
		(withOptions[1].items as Array<Record<string, unknown>>)[0].options = ['a', 'b', 'c', 'd'];
		expect(messagesOf(validate(withOptions))).toContain('must not include options or answer');

		const withAnswer = baseExtracts();
		(withAnswer[1].items as Array<Record<string, unknown>>)[0].answer = 0;
		expect(messagesOf(validate(withAnswer))).toContain('must not include options or answer');
	});

	it('Part 1/3 siguen exigiendo 2 choice sin accepted; opciones únicas y answer 0–3', () => {
		const withAccepted = baseExtracts();
		(withAccepted[0].items as Array<Record<string, unknown>>)[0].accepted = ['alpha'];
		expect(messagesOf(validate(withAccepted))).toContain('must not include accepted');

		const oneItem = baseExtracts();
		(oneItem[0].items as unknown[]).pop();
		expect(messagesOf(validate(oneItem))).toContain('exactly 2 questions');

		const repeatedOption = baseExtracts();
		(repeatedOption[0].items as Array<Record<string, unknown>>)[0].options = ['a', 'a', 'b', 'c'];
		expect(messagesOf(validate(repeatedOption))).toContain('options: must be unique');

		const badAnswer = baseExtracts();
		(badAnswer[0].items as Array<Record<string, unknown>>)[0].answer = 4;
		expect(validate(badAnswer).errors.length).toBeGreaterThan(0);
	});

	it('audio ausente/vacío, guided_task desconocido y mapeo duplicado', () => {
		const missingAudio = baseExtracts();
		missingAudio[0].audio = 'audio/missing.mp3';
		expect(messagesOf(validate(missingAudio))).toContain('audio: file not found or empty');

		const unknownTask = baseExtracts();
		unknownTask[1].guided_task = 'listen-99';
		expect(messagesOf(validate(unknownTask))).toContain('must reference a task');

		const duplicateTask = baseExtracts();
		duplicateTask[1].guided_task = 'listen-01';
		expect(messagesOf(validate(duplicateTask))).toContain('duplicate guided task mapping');
	});
});

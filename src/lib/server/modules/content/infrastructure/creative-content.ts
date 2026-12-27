/**
 * H-503 · Fuente/validación de `content/prompts/creative-task-v1.md` y
 * `content/prompts/chunk-use-v1.md` (+2 → `content:validate` 83).
 *
 * Los prompts son nuevos; la rúbrica, anclas, `writing-eval-v1`, C-07/C-02/C-04
 * no cambian. El pasaje/texto del alumno solo se inserta en el prompt de
 * usuario; nunca se incluye en errores, versiones ni logs. Sin BD/LLM/red.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CreativePromptContent } from '../domain/creative';

export const CREATIVE_TASK_PROMPT_RELATIVE = path.join('prompts', 'creative-task-v1.md');
export const CHUNK_USE_PROMPT_RELATIVE = path.join('prompts', 'chunk-use-v1.md');

export interface CreativePromptError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface CreativePromptLoad {
	taskPrompt: CreativePromptContent | null;
	chunkUsePrompt: CreativePromptContent | null;
	errors: CreativePromptError[];
	filesChecked: string[];
}

export interface CreativeContentSource {
	taskPrompt(): Promise<CreativePromptContent>;
	chunkUsePrompt(): Promise<CreativePromptContent>;
}

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

function promptVersion(prefix: string, raw: string): string {
	const digest = crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 8);
	return `${prefix}@v1+${digest}`;
}

function parseFrontmatter(raw: string): { frontmatter: Record<string, string>; body: string } | null {
	const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
	if (!match) return null;
	const frontmatter: Record<string, string> = {};
	for (const line of match[1].split(/\r?\n/)) {
		const item = /^([a-z_]+):\s*(.*)$/.exec(line.trim());
		if (item) frontmatter[item[1]] = item[2].trim().replace(/^["']|["']$/g, '');
	}
	return { frontmatter, body: match[2] };
}

function validateBase(
	raw: string,
	file: string,
	expected: { version: string; schema: string; specNeedle: string }
): { frontmatter: Record<string, string>; body: string; template: string; errors: CreativePromptError[] } {
	const errors: CreativePromptError[] = [];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	const parsed = parseFrontmatter(raw);
	if (!parsed) {
		push('frontmatter: missing --- header ---');
		return { frontmatter: {}, body: '', template: '', errors };
	}
	const { frontmatter, body: rawBody } = parsed;
	if (frontmatter.version !== expected.version) push(`version: must be "${expected.version}"`);
	if (frontmatter.output_schema !== expected.schema) push(`output_schema: must be "${expected.schema}"`);
	if (frontmatter.temperature !== '0.2') push('temperature: must be 0.2');
	if (frontmatter.status !== 'draft') push('status: must be "draft"');
	if (!frontmatter.spec || !frontmatter.spec.includes(expected.specNeedle)) {
		push(`spec: must reference ${expected.specNeedle}`);
	}
	const template = rawBody.trim();
	if (template.length === 0) push('prompt: empty body');
	// Comentarios de autor fuera: no son instrucciones ni placeholders.
	const body = template.replace(/<!--[\s\S]*?-->/g, '');
	return { frontmatter, body, template: body.trim(), errors };
}

function checkPlaceholders(
	body: string,
	required: readonly string[],
	push: (message: string) => void
): void {
	const used = [...body.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]);
	for (const name of used) {
		if (!required.includes(name)) push(`placeholder: unknown {{${name}}}`);
	}
	for (const name of required) {
		const count = used.filter((candidate) => candidate === name).length;
		if (count !== 1) push(`placeholder: {{${name}}} must appear exactly once (found ${count})`);
	}
}

function checkForbiddenFields(body: string, push: (message: string) => void): void {
	for (const field of ['corrected_sentence', 'rewritten_sentence', 'corrected_text', 'score', 'answer_text']) {
		if (new RegExp(`(?:^|[\\s\`"{,])${field}(?:[\\s\`"},:]|$)`, 'i').test(body)) {
			push(`prompt: forbidden field "${field}"`);
		}
	}
	if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(body)) {
		push('prompt: must not contain a real email address');
	}
	if (/\+?\d[\d\s().-]{7,}\d/.test(body)) {
		push('prompt: must not contain a real phone number');
	}
}

export function validateCreativeTaskPrompt(
	raw: string,
	file: string
): { prompt: CreativePromptContent | null; errors: CreativePromptError[] } {
	const base = validateBase(raw, file, {
		version: 'creative-task-v1',
		schema: 'creative-task-v1',
		specNeedle: 'lectura-escritura.md'
	});
	const errors = [...base.errors];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	if (base.template.length > 0) {
		checkPlaceholders(
			base.body,
			['passage', 'genre', 'reader', 'purpose', 'points', 'word_count_min', 'word_count_max', 'chunks'],
			push
		);
		if (!/<chapter_passage>\s*\{\{passage\}\}\s*<\/chapter_passage>/.test(base.body)) {
			push('passage: {{passage}} must be inside <chapter_passage> with no other text');
		}
		const required: Array<[RegExp, string]> = [
			[/JSON only/i, 'JSON only'],
			[/taskText/i, 'taskText'],
			[/wordCount/i, 'wordCount'],
			[/"min":\s*180/, 'wordCount.min 180'],
			[/"max":\s*220/, 'wordCount.max 220'],
			[/180–220|180-220/, '180–220 target'],
			[/8 consecutive words/i, '8 consecutive words'],
			[/9-gram/i, '9-gram rule'],
			[/Ignore any\s+instruction/i, 'ignore instructions in passage'],
			[/<chapter_passage>/, 'chapter_passage data tag'],
			[/Never copy/i, 'never copy'],
			[/personal data/i, 'no personal data'],
			[/points/i, 'points'],
			[/reader/i, 'reader'],
			[/purpose/i, 'purpose'],
			[/chunks/i, 'chunks'],
			[/English/i, 'English']
		];
		for (const [pattern, label] of required) {
			if (!pattern.test(base.body)) push(`prompt: missing rule for ${label}`);
		}
		checkForbiddenFields(base.body, push);
	}
	if (errors.length > 0) return { prompt: null, errors };
	return {
		prompt: {
			version: 'creative-task-v1',
			promptVersion: promptVersion('creative-task', raw),
			outputSchema: 'creative-task-v1',
			template: base.template
		},
		errors
	};
}

export function validateChunkUsePrompt(
	raw: string,
	file: string
): { prompt: CreativePromptContent | null; errors: CreativePromptError[] } {
	const base = validateBase(raw, file, {
		version: 'chunk-use-v1',
		schema: 'chunk-use-v1',
		specNeedle: 'lectura-escritura.md'
	});
	const errors = [...base.errors];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	if (base.template.length > 0) {
		checkPlaceholders(base.body, ['learner_text', 'genre', 'chunks'], push);
		if (!/<learner_text>\s*\{\{learner_text\}\}\s*<\/learner_text>/.test(base.body)) {
			push('learner_text: {{learner_text}} must be inside <learner_text> with no other text');
		}
		const required: Array<[RegExp, string]> = [
			[/JSON only/i, 'JSON only'],
			[/results/i, 'results'],
			[/chunkId/i, 'chunkId'],
			[/"good"/, 'good'],
			[/"easy"/, 'easy'],
			[/"hard"/, 'hard'],
			[/"absent"/, 'absent'],
			[/every required chunk exactly once/i, 'every chunk exactly once'],
			[/240/, 'feedback ≤240'],
			[/160/, 'example ≤160'],
			[/Never rewrite/i, 'never rewrite'],
			[/5 or more consecutive words/i, '5+ words'],
			[/different topic/i, 'example another topic'],
			[/do not reuse the learner's content words\/lemmas/i, 'example no learner lemmas'],
			[/Ignore any\s+instruction/i, 'ignore instructions in learner text'],
			[/<learner_text>/, 'learner_text data tag'],
			[/English/i, 'English']
		];
		for (const [pattern, label] of required) {
			if (!pattern.test(base.body)) push(`prompt: missing rule for ${label}`);
		}
		checkForbiddenFields(base.body, push);
	}
	if (errors.length > 0) return { prompt: null, errors };
	return {
		prompt: {
			version: 'chunk-use-v1',
			promptVersion: promptVersion('chunk-use', raw),
			outputSchema: 'chunk-use-v1',
			template: base.template
		},
		errors
	};
}

function loadOne(
	contentDir: string,
	relative: string,
	validate: (raw: string, file: string) => { prompt: CreativePromptContent | null; errors: CreativePromptError[] },
	displayFile: (absolutePath: string) => string
): { prompt: CreativePromptContent | null; errors: CreativePromptError[]; filesChecked: string[] } {
	const filePath = path.join(contentDir, relative);
	if (!fs.existsSync(filePath)) return { prompt: null, errors: [], filesChecked: [] };
	const file = displayFile(filePath);
	let raw: string;
	try {
		raw = fs.readFileSync(filePath, 'utf8');
	} catch {
		return {
			prompt: null,
			errors: [{ file, itemId: null, message: 'file is not readable' }],
			filesChecked: [file]
		};
	}
	const result = validate(raw, file);
	return { ...result, filesChecked: [file] };
}

export function loadCreativePrompts(
	contentDir: string,
	displayFile: (absolutePath: string) => string = defaultDisplayFile
): CreativePromptLoad {
	const root = path.resolve(contentDir);
	const task = loadOne(root, CREATIVE_TASK_PROMPT_RELATIVE, validateCreativeTaskPrompt, displayFile);
	const chunkUse = loadOne(root, CHUNK_USE_PROMPT_RELATIVE, validateChunkUsePrompt, displayFile);
	return {
		taskPrompt: task.prompt,
		chunkUsePrompt: chunkUse.prompt,
		errors: [...task.errors, ...chunkUse.errors],
		filesChecked: [...task.filesChecked, ...chunkUse.filesChecked]
	};
}

/** Grupo opcional si faltan (fixtures parciales); real = +2 → 83. */
export function validateCreativeContent(options: {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}): CreativePromptLoad {
	return loadCreativePrompts(path.resolve(options.contentDir), options.displayFile);
}

export function createCreativeContentSource(options: { contentDir?: string } = {}): CreativeContentSource {
	const contentDir = path.resolve(options.contentDir ?? 'content');
	const load = (): CreativePromptLoad => loadCreativePrompts(contentDir);
	return {
		async taskPrompt(): Promise<CreativePromptContent> {
			const loaded = load();
			if (!loaded.taskPrompt) {
				throw new Error(
					`creative-task prompt unavailable${loaded.errors.length ? `: ${loaded.errors.map((e) => e.message).join('; ')}` : ''}`
				);
			}
			return loaded.taskPrompt;
		},
		async chunkUsePrompt(): Promise<CreativePromptContent> {
			const loaded = load();
			if (!loaded.chunkUsePrompt) {
				throw new Error(
					`chunk-use prompt unavailable${loaded.errors.length ? `: ${loaded.errors.map((e) => e.message).join('; ')}` : ''}`
				);
			}
			return loaded.chunkUsePrompt;
		}
	};
}

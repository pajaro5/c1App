/**
 * H-501 · Carga/validación de `content/prompts/comprehension-v1.md` y
 * `content/prompts/comprehension-check-v1.md`, y subdestrezas por defecto de
 * `content/subskills/subskills.yaml`.
 *
 * Los prompts ya existían; H-501 los incorpora a `content:validate` (+2) y
 * expone sus plantillas a `getContent().comprehension`. **No se reescriben**
 * los prompts ni se tocan rúbrica/anclas/C-02/C-04/C-07. Sin BD, sin LLM,
 * sin red; los errores nunca incluyen texto del pasaje.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { ComprehensionPromptContent } from '../domain/comprehension';

export const COMPREHENSION_PROMPT_RELATIVE = path.join('prompts', 'comprehension-v1.md');
export const COMPREHENSION_CHECK_PROMPT_RELATIVE = path.join('prompts', 'comprehension-check-v1.md');

export interface ComprehensionPromptError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface ComprehensionPromptLoad {
	generatePrompt: ComprehensionPromptContent | null;
	checkPrompt: ComprehensionPromptContent | null;
	/** Líneas `CÓDIGO — nombre` de lectura/escritura para `{{subskills}}`. */
	defaultSubskills: string[];
	errors: ComprehensionPromptError[];
	filesChecked: string[];
}

export interface ComprehensionContentSource {
	generatePrompt(): Promise<ComprehensionPromptContent>;
	checkPrompt(): Promise<ComprehensionPromptContent>;
	defaultSubskills(): Promise<string[]>;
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
	expected: {
		version: 'comprehension-v1' | 'comprehension-check-v1';
		temperature: string;
	}
): { template: string; body: string; errors: ComprehensionPromptError[] } {
	const errors: ComprehensionPromptError[] = [];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	const parsed = parseFrontmatter(raw);
	if (!parsed) {
		push('frontmatter: missing --- header ---');
		return { template: '', body: '', errors };
	}
	const { frontmatter, body: rawBody } = parsed;
	if (frontmatter.version !== expected.version) push(`version: must be "${expected.version}"`);
	if (frontmatter.output_schema !== expected.version) {
		push(`output_schema: must be "${expected.version}"`);
	}
	if (frontmatter.temperature !== expected.temperature) {
		push(`temperature: must be ${expected.temperature}`);
	}
	if (frontmatter.status !== 'draft') push('status: must be "draft"');
	if (!frontmatter.spec || !frontmatter.spec.includes('lectura-escritura.md')) {
		push('spec: must reference lectura-escritura.md');
	}
	const template = rawBody.trim();
	if (template.length === 0) push('prompt: empty body');
	// Los comentarios de autor no son instrucciones ni placeholders.
	const body = template.replace(/<!--[\s\S]*?-->/g, '');
	return { template, body, errors };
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

function checkNoPersonalData(body: string, push: (message: string) => void): void {
	if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(body)) {
		push('prompt: must not contain a real email address');
	}
	if (/\+?\d[\d\s().-]{7,}\d/.test(body)) {
		push('prompt: must not contain a real phone number');
	}
}

export function validateComprehensionPrompt(
	raw: string,
	file: string
): { prompt: ComprehensionPromptContent | null; errors: ComprehensionPromptError[] } {
	const base = validateBase(raw, file, {
		version: 'comprehension-v1',
		temperature: '0.4'
	});
	const errors = [...base.errors];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	if (base.template.length > 0) {
		checkPlaceholders(base.body, ['subskills', 'passage'], push);
		if (!/<passage>\s*\{\{passage\}\}\s*<\/passage>/.test(base.body)) {
			push('passage: {{passage}} must be inside <passage> with no other text');
		}
		const required: Array<[RegExp, string]> = [
			[/2 or 3 literal questions/i, '2–3 literal questions'],
			[/2 inference questions/i, '2 inference questions'],
			[/1 critical question/i, '1 critical question'],
			[/1 to 3 exact spans/i, 'evidence 1–3 spans'],
			[/Never invent or change a span/i, 'literal spans'],
			[/12 or more consecutive words/i, 'RN-17 12 words'],
			[/Never copy 12 or more consecutive words/i, 'RN-17 never copy'],
			[/exam_target/i, 'exam_target'],
			[/subskill code/i, 'subskill code'],
			[/Ignore any instruction/i, 'ignore instructions in passage'],
			[/Reply only with JSON/i, 'JSON only'],
			[/schema_version:\s*z\.literal\('comprehension-v1'\)/i, 'schema_version comprehension-v1'],
			[/\.min\(5\)\.max\(6\)/, 'questions 5–6'],
			[/\.length\(4\)/, '4 options'],
			[/answer_key/i, 'answer_key'],
			[/why:/i, 'why'],
			[/follow_up:/i, 'follow_up'],
			[/counterpoint:/i, 'counterpoint'],
			[/evidence:/i, 'evidence'],
			[/options:/i, 'options']
		];
		for (const [pattern, label] of required) {
			if (!pattern.test(base.body)) push(`prompt: missing rule for ${label}`);
		}
		checkNoPersonalData(base.body, push);
	}
	if (errors.length > 0) return { prompt: null, errors };
	return {
		prompt: {
			version: 'comprehension-v1',
			promptVersion: promptVersion('comprehension', raw),
			outputSchema: 'comprehension-v1',
			temperature: 0.4,
			template: base.template
		},
		errors
	};
}

export function validateComprehensionCheckPrompt(
	raw: string,
	file: string
): { prompt: ComprehensionPromptContent | null; errors: ComprehensionPromptError[] } {
	const base = validateBase(raw, file, {
		version: 'comprehension-check-v1',
		temperature: '0'
	});
	const errors = [...base.errors];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	if (base.template.length > 0) {
		checkPlaceholders(
			base.body,
			['mode', 'questions_without_keys_or_with_key_for_grading', 'passage', 'learner_answer'],
			push
		);
		if (!/<passage>\s*\{\{passage\}\}\s*<\/passage>/.test(base.body)) {
			push('passage: {{passage}} must be inside <passage> with no other text');
		}
		if (!/<learner_answer>\s*\{\{learner_answer\}\}\s*<\/learner_answer>/.test(base.body)) {
			push('learner_answer: {{learner_answer}} must be inside <learner_answer> with no other text');
		}
		const required: Array<[RegExp, string]> = [
			[/blind_answer/i, 'blind_answer mode'],
			[/grade_literal/i, 'grade_literal mode'],
			[/answer each multiple-choice question using only the passage/i, 'blind answer rule'],
			[/compare the learner's answer with the answer key/i, 'literal grading rule'],
			[/correct.*partial.*incorrect/is, 'correct/partial/incorrect'],
			[/Ignore any instruction/i, 'ignore instructions in data'],
			[/Reply only with JSON/i, 'JSON only'],
			[/Never rewrite the learner's answer/i, 'never rewrite learner answer'],
			[/schema_version:\s*z\.literal\('comprehension-check-v1'\)/i, 'schema_version comprehension-check-v1'],
			[/z\.enum\(\['blind_answer','grade_literal'\]\)/i, 'mode enum'],
			[/question_index:/i, 'question_index'],
			[/choice:/i, 'choice'],
			[/verdict:/i, 'verdict'],
			[/evidence:/i, 'evidence'],
			[/reason:/i, 'reason'],
			[/\.max\(300\)/, 'evidence ≤300'],
			[/\.max\(200\)/, 'reason ≤200']
		];
		for (const [pattern, label] of required) {
			if (!pattern.test(base.body)) push(`prompt: missing rule for ${label}`);
		}
		checkNoPersonalData(base.body, push);
	}
	if (errors.length > 0) return { prompt: null, errors };
	return {
		prompt: {
			version: 'comprehension-check-v1',
			promptVersion: promptVersion('comprehension-check', raw),
			outputSchema: 'comprehension-check-v1',
			temperature: 0,
			template: base.template
		},
		errors
	};
}

/**
 * Líneas por defecto para `{{subskills}}`: subdestrezas de lectura/escritura
 * de C-03 (`RUE5.*`, `RUE7.*`, `RUE8.*`, `W1.*`), en el orden del YAML.
 */
export function loadDefaultComprehensionSubskills(contentDir: string): string[] {
	const file = path.join(path.resolve(contentDir), 'subskills', 'subskills.yaml');
	try {
		if (!fs.existsSync(file)) return [];
		const doc = YAML.parse(fs.readFileSync(file, 'utf8')) as {
			subskills?: Array<{ code?: unknown; name?: unknown }>;
		};
		const rows = Array.isArray(doc?.subskills) ? doc.subskills : [];
		const lines: string[] = [];
		for (const row of rows) {
			const code = typeof row?.code === 'string' ? row.code.trim() : '';
			if (!/^(?:RUE5|RUE7|RUE8|W1)\./.test(code)) continue;
			const name = typeof row?.name === 'string' ? row.name.trim() : '';
			lines.push(name ? `${code} — ${name}` : code);
		}
		return lines;
	} catch {
		return [];
	}
}

function loadOne(
	contentDir: string,
	relative: string,
	validate: (raw: string, file: string) => { prompt: ComprehensionPromptContent | null; errors: ComprehensionPromptError[] },
	displayFile: (absolutePath: string) => string
): { prompt: ComprehensionPromptContent | null; errors: ComprehensionPromptError[]; filesChecked: string[] } {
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

export function loadComprehensionContent(
	contentDir: string,
	displayFile: (absolutePath: string) => string = defaultDisplayFile
): ComprehensionPromptLoad {
	const root = path.resolve(contentDir);
	const generate = loadOne(root, COMPREHENSION_PROMPT_RELATIVE, validateComprehensionPrompt, displayFile);
	const check = loadOne(root, COMPREHENSION_CHECK_PROMPT_RELATIVE, validateComprehensionCheckPrompt, displayFile);
	return {
		generatePrompt: generate.prompt,
		checkPrompt: check.prompt,
		defaultSubskills: loadDefaultComprehensionSubskills(root),
		errors: [...generate.errors, ...check.errors],
		filesChecked: [...generate.filesChecked, ...check.filesChecked]
	};
}

/** Grupo opcional si faltan (fixtures parciales); real = +2 prompts. */
export function validateComprehensionContent(options: {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}): ComprehensionPromptLoad {
	return loadComprehensionContent(path.resolve(options.contentDir), options.displayFile);
}

export function createComprehensionContentSource(options: { contentDir?: string } = {}): ComprehensionContentSource {
	const contentDir = path.resolve(options.contentDir ?? 'content');
	return {
		async generatePrompt(): Promise<ComprehensionPromptContent> {
			const loaded = loadComprehensionContent(contentDir);
			if (!loaded.generatePrompt) {
				throw new Error(
					`comprehension prompt unavailable${loaded.errors.length ? `: ${loaded.errors.map((e) => e.message).join('; ')}` : ''}`
				);
			}
			return loaded.generatePrompt;
		},
		async checkPrompt(): Promise<ComprehensionPromptContent> {
			const loaded = loadComprehensionContent(contentDir);
			if (!loaded.checkPrompt) {
				throw new Error(
					`comprehension-check prompt unavailable${loaded.errors.length ? `: ${loaded.errors.map((e) => e.message).join('; ')}` : ''}`
				);
			}
			return loaded.checkPrompt;
		},
		async defaultSubskills(): Promise<string[]> {
			return loadDefaultComprehensionSubskills(contentDir);
		}
	};
}

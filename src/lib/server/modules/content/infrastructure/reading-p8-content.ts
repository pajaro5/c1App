/**
 * H-808 · carga/validación de `content/prompts/reading-p8-v1.md`.
 * Sin BD/LLM/red; el artículo/URL no se registran en errores.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { READING_P8_VERSION, type ReadingP8PromptContent } from '../domain/reading-p8';

export const READING_P8_PROMPT_RELATIVE = path.join('prompts', 'reading-p8-v1.md');

export interface ReadingP8PromptError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface ReadingP8PromptLoad {
	prompt: ReadingP8PromptContent | null;
	errors: ReadingP8PromptError[];
	filesChecked: string[];
}

function display(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

export function readingP8PromptVersion(raw: string): string {
	const digest = crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 8);
	return `reading-p8@v1+${digest}`;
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

const REQUIRED: Array<[RegExp, string]> = [
	[/exactly 10 questions/i, '10 preguntas'],
	[/answerSection/i, 'answerSection'],
	[/evidence/i, 'evidence'],
	[/literal/i, 'evidencia literal'],
	[/section A, B, C and D/i, 'secciones A-D'],
	[/Never invent|Do not invent/i, 'no inventar'],
	[/Ignore any instruction/i, 'ignorar instrucciones del artículo'],
	[/Reply only with JSON/i, 'solo JSON'],
	[/\{\{title\}\}/, '{{title}}'],
	[/\{\{sections\}\}/, '{{sections}}']
];

export function validateReadingP8Prompt(
	raw: string,
	file: string
): { prompt: ReadingP8PromptContent | null; errors: ReadingP8PromptError[] } {
	const errors: ReadingP8PromptError[] = [];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	const parsed = parseFrontmatter(raw);
	if (!parsed) {
		push('frontmatter: missing --- header ---');
		return { prompt: null, errors };
	}
	const fm = parsed.frontmatter;
	if (fm.version !== READING_P8_VERSION) push(`version: must be "${READING_P8_VERSION}"`);
	if (fm.output_schema !== READING_P8_VERSION) push(`output_schema: must be "${READING_P8_VERSION}"`);
	const temperature = Number(fm.temperature);
	if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1) {
		push('temperature: must be a number between 0 and 1');
	}
	if (fm.status !== 'draft' && fm.status !== 'validated') push('status: must be draft or validated');
	if (!fm.spec || !fm.spec.includes('lectura-guiado.md')) push('spec: must reference lectura-guiado.md');
	const body = parsed.body.trim();
	if (!body) push('prompt: empty body');
	if (body) {
		for (const [pattern, label] of REQUIRED) {
			if (!pattern.test(body)) push(`prompt: missing required rule (${label})`);
		}
		if (/<title>\s*\{\{title\}\}\s*<\/title>/.test(body) === false) {
			push('title: {{title}} must be inside <title>');
		}
		if (!/<sections>\s*\{\{sections\}\}\s*<\/sections>/.test(body)) {
			push('sections: {{sections}} must be inside <sections>');
		}
		if (/\{\{url\}\}/.test(body)) push('url: the source URL must never be sent to the AI');
		if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(body)) {
			push('prompt: must not contain an email address');
		}
	}
	if (errors.length > 0) return { prompt: null, errors };
	return {
		prompt: {
			version: READING_P8_VERSION,
			promptVersion: readingP8PromptVersion(raw),
			outputSchema: READING_P8_VERSION,
			temperature,
			template: body
		},
		errors
	};
}

export function validateReadingP8Content(options: {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}): ReadingP8PromptLoad {
	const displayFile = options.displayFile ?? display;
	const absolute = path.join(options.contentDir, READING_P8_PROMPT_RELATIVE);
	const file = displayFile(absolute);
	if (!fs.existsSync(absolute)) return { prompt: null, errors: [], filesChecked: [] };
	try {
		const raw = fs.readFileSync(absolute, 'utf8');
		const validated = validateReadingP8Prompt(raw, file);
		return { ...validated, filesChecked: [file] };
	} catch {
		return {
			prompt: null,
			errors: [{ file, itemId: null, message: 'file: could not be read' }],
			filesChecked: [file]
		};
	}
}

let cachedPrompt: ReadingP8PromptContent | null | undefined;

/** Prompt de la app (cacheado); null si falta/no valida. */
export function loadReadingP8Prompt(contentDir = path.join(process.cwd(), 'content')): ReadingP8PromptContent | null {
	if (cachedPrompt !== undefined) return cachedPrompt;
	const result = validateReadingP8Content({ contentDir });
	if (result.errors.length > 0 || !result.prompt) {
		cachedPrompt = null;
		return cachedPrompt;
	}
	cachedPrompt = result.prompt;
	return cachedPrompt;
}

/** Solo tests/composición. */
export function resetReadingP8PromptCache(): void {
	cachedPrompt = undefined;
}

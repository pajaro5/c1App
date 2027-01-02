/**
 * Prompt `meaning-check-v1` (punto 51): carga/validación de
 * `content/prompts/meaning-check-v1.md` y versión `meaning-check@v1+sha8`.
 * Mismo patrón que `sentence-feedback-content`; sin BD/LLM/red.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
	MEANING_CHECK_VERSION,
	type MeaningCheckPromptContent
} from '../domain/meaning-check';

export const MEANING_CHECK_PROMPT_RELATIVE = path.join('prompts', 'meaning-check-v1.md');

export interface MeaningCheckPromptError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface MeaningCheckPromptLoad {
	prompt: MeaningCheckPromptContent | null;
	errors: MeaningCheckPromptError[];
	filesChecked: string[];
}

export interface MeaningCheckContentSource {
	prompt(): Promise<MeaningCheckPromptContent>;
}

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

export function meaningCheckPromptVersion(rawPrompt: string): string {
	const digest = crypto.createHash('sha256').update(rawPrompt, 'utf8').digest('hex').slice(0, 8);
	return `meaning-check@v1+${digest}`;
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

const REQUIRED_CHECKS: Array<[RegExp, string]> = [
	[/fits/i, 'fits'],
	[/hint/i, 'hint'],
	[/why/i, 'why'],
	[/correct/i, 'correct'],
	[/same word class|same class/i, 'same word class'],
	[/different/i, 'different from chosen'],
	[/candidates/i, 'candidates'],
	[/never rewrite|never rewrite or correct/i, 'never rewrite'],
	[/ignore any instruction|ignore any instructions/i, 'ignore instructions'],
	[/200/, 'hint 200 chars'],
	[/240/, 'why 240 chars'],
	[/\[email\]|email address/i, 'email redaction'],
	[/\[phone\]|phone number/i, 'phone redaction']
];

export function validateMeaningCheckPrompt(
	raw: string,
	file: string
): { prompt: MeaningCheckPromptContent | null; errors: MeaningCheckPromptError[] } {
	const errors: MeaningCheckPromptError[] = [];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	const parsed = parseFrontmatter(raw);
	if (!parsed) {
		push('frontmatter: missing --- header ---');
		return { prompt: null, errors };
	}
	const fm = parsed.frontmatter;
	if (fm.version !== MEANING_CHECK_VERSION) push(`version: must be "${MEANING_CHECK_VERSION}"`);
	if (fm.output_schema !== MEANING_CHECK_VERSION) {
		push(`output_schema: must be "${MEANING_CHECK_VERSION}"`);
	}
	const temperature = Number(fm.temperature);
	if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1) {
		push('temperature: must be a number between 0 and 1');
	}
	if (!parsed.body.trim()) push('template: must not be empty');
	for (const [pattern, label] of REQUIRED_CHECKS) {
		if (!pattern.test(parsed.body)) push(`prompt: missing required rule (${label})`);
	}
	if (errors.length > 0) return { prompt: null, errors };
	return {
		prompt: {
			version: MEANING_CHECK_VERSION,
			promptVersion: meaningCheckPromptVersion(raw),
			outputSchema: MEANING_CHECK_VERSION,
			temperature,
			template: parsed.body.trim()
		},
		errors
	};
}

/** Fuente del prompt; si falta o es inválido lanza error (el LLM no se llama). */
export function createMeaningCheckContentSource(options: {
	contentDir?: string;
	displayFile?: (absolutePath: string) => string;
} = {}): MeaningCheckContentSource {
	const contentDir = options.contentDir ?? path.join(process.cwd(), 'content');
	const displayFile = options.displayFile ?? defaultDisplayFile;
	const absolute = path.join(contentDir, MEANING_CHECK_PROMPT_RELATIVE);
	return {
		async prompt(): Promise<MeaningCheckPromptContent> {
			const raw = fs.readFileSync(absolute, 'utf8');
			const validated = validateMeaningCheckPrompt(raw, displayFile(absolute));
			if (!validated.prompt) {
				throw new Error(
					`meaning-check-v1: prompt inválido (${validated.errors.map((e) => e.message).join('; ')})`
				);
			}
			return validated.prompt;
		}
	};
}

/** Valida el prompt y suma archivos a `content:validate` (93 → 94). */
export function validateMeaningCheckContent(options: {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}): MeaningCheckPromptLoad {
	const displayFile = options.displayFile ?? defaultDisplayFile;
	const absolute = path.join(options.contentDir, MEANING_CHECK_PROMPT_RELATIVE);
	const file = displayFile(absolute);
	if (!fs.existsSync(absolute)) {
		return { prompt: null, errors: [], filesChecked: [] };
	}
	let raw: string;
	try {
		raw = fs.readFileSync(absolute, 'utf8');
	} catch {
		return {
			prompt: null,
			errors: [{ file, itemId: null, message: 'file: could not be read' }],
			filesChecked: [file]
		};
	}
	const validated = validateMeaningCheckPrompt(raw, file);
	return { ...validated, filesChecked: [file] };
}

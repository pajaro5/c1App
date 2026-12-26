/**
 * H-307 · Fuente YAML/Markdown del prompt `sentence-feedback-v1`
 * (`content/prompts/sentence-feedback-v1.md`) y validador de content.
 *
 * El prompt es el único archivo content nuevo de H-307 (`content:validate`
 * 80→81). El validador de salida y el fake viven en `domain/sentence-feedback`;
 * aquí solo se carga/valida el prompt, se calcula `promptVersion` y se exponen
 * `template`/`promptVersion` para auth/H-410. Sin BD, sin LLM, sin red.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
	SENTENCE_FEEDBACK_OUTPUT_SCHEMA,
	SENTENCE_FEEDBACK_PLACEHOLDERS,
	SENTENCE_FEEDBACK_TEMPERATURE,
	SENTENCE_FEEDBACK_VERSION,
	type SentenceFeedbackPromptContent
} from '../domain/sentence-feedback';

export const SENTENCE_FEEDBACK_PROMPT_RELATIVE = path.join('prompts', 'sentence-feedback-v1.md');

export interface SentenceFeedbackPromptError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface SentenceFeedbackPromptLoad {
	prompt: SentenceFeedbackPromptContent | null;
	errors: SentenceFeedbackPromptError[];
	filesChecked: string[];
}

export interface SentenceFeedbackContentSource {
	prompt(): Promise<SentenceFeedbackPromptContent>;
}

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

/** `sentence-feedback@v1+<sha256-8>` (mismo formato que otros prompts). */
export function sentenceFeedbackPromptVersion(rawPrompt: string): string {
	const digest = crypto.createHash('sha256').update(rawPrompt, 'utf8').digest('hex').slice(0, 8);
	return `sentence-feedback@v1+${digest}`;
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

/**
 * Valida el prompt (frontmatter, placeholders, reglas de §5.5 y ausencia de
 * campos de salida prohibidos). No valida el prompt contra ítems del banco:
 * el prompt es genérico y no contiene ítems/claves.
 */
export function validateSentenceFeedbackPrompt(
	raw: string,
	file: string
): { prompt: SentenceFeedbackPromptContent | null; errors: SentenceFeedbackPromptError[] } {
	const errors: SentenceFeedbackPromptError[] = [];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	const parsed = parseFrontmatter(raw);
	if (!parsed) {
		push('frontmatter: missing --- header ---');
		return { prompt: null, errors };
	}
	const fm = parsed.frontmatter;
	if (fm.version !== SENTENCE_FEEDBACK_VERSION) push(`version: must be "${SENTENCE_FEEDBACK_VERSION}"`);
	if (fm.output_schema !== SENTENCE_FEEDBACK_OUTPUT_SCHEMA) {
		push(`output_schema: must be "${SENTENCE_FEEDBACK_OUTPUT_SCHEMA}"`);
	}
	if (fm.temperature !== String(SENTENCE_FEEDBACK_TEMPERATURE)) {
		push(`temperature: must be ${SENTENCE_FEEDBACK_TEMPERATURE}`);
	}
	if (!fm.spec || !fm.spec.includes('primer-encuentro.md')) {
		push('spec: must reference docs/specs/primer-encuentro.md §5.5');
	}

	const template = parsed.body.trim();
	if (template.length === 0) push('prompt: empty body');
	// Los comentarios de autor (<!-- -->) no son instrucciones del prompt.
	const promptBody = template.replace(/<!--[\s\S]*?-->/g, '');

	// Placeholders declarados y exactos; cada uno se usa; no hay desconocidos.
	const used = [...template.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]);
	for (const name of used) {
		if (!(SENTENCE_FEEDBACK_PLACEHOLDERS as readonly string[]).includes(name)) {
			push(`placeholder: unknown {{${name}}}`);
		}
	}
	for (const name of SENTENCE_FEEDBACK_PLACEHOLDERS) {
		const count = used.filter((candidate) => candidate === name).length;
		if (count !== 1) push(`placeholder: {{${name}}} must appear exactly once (found ${count})`);
	}

	// La frase va dentro de <learner_sentence> como datos.
	const openTags = (promptBody.match(/<learner_sentence>/g) ?? []).length;
	const closeTags = (promptBody.match(/<\/learner_sentence>/g) ?? []).length;
	if (openTags < 1 || openTags !== closeTags) {
		push('learner_sentence: tags must be balanced and appear at least once');
	}
	const learnerBlock = /<learner_sentence>\s*\{\{learner_sentence\}\}\s*<\/learner_sentence>/.test(
		promptBody
	);
	if (!learnerBlock) {
		push('placeholder: {{learner_sentence}} must be inside <learner_sentence> with no other text');
	}

	// Reglas de §5.5 que el prompt debe enunciar (comparación robusta).
	const requiredChecks: Array<[RegExp, string]> = [
		[/verdict/i, 'verdict'],
		[/explanation/i, 'explanation'],
		[/example/i, 'example'],
		[/correct/i, 'correct'],
		[/minor/i, 'minor'],
		[/incorrect/i, 'incorrect'],
		[/never rewrite|never rewrite or correct/i, 'never rewrite'],
		[/5 or more consecutive words/i, '5+ words'],
		[/240/, '240 chars'],
		[/160/, '160 chars'],
		[/null/i, 'example null'],
		[/different topic/i, 'example different topic'],
		[/same\s+(?:chunk and the same\s+)?pattern/i, 'example same pattern'],
		[/start the explanation with the chunk/i, 'explanation starts with chunk'],
		[/another meaning|different meaning|another sense|different sense/i, 'other sense'],
		[/ignore any instruction|ignore any instructions/i, 'ignore instructions'],
		[/\[email\]|email address/i, 'email redaction'],
		[/\[phone\]|phone number/i, 'phone redaction'],
		[/B2|B2 level/i, 'B2']
	];
	for (const [pattern, label] of requiredChecks) {
		if (!pattern.test(promptBody)) push(`prompt: missing rule for ${label}`);
	}

	// La salida no puede pedir campos de corrección/reescritura ni claves.
	const forbiddenOutputFields = [
		'corrected_sentence',
		'rewritten_sentence',
		'corrected_text',
		'feedback',
		'score',
		'rubric',
		'answer',
		'answer_text'
	];
	for (const field of forbiddenOutputFields) {
		if (new RegExp(`(?:^|[\\s\`"{,])${field}(?:[\\s\`"},:]|$)`, 'i').test(promptBody)) {
			push(`prompt: forbidden field "${field}"`);
		}
	}
	// PII real en el prompt (los marcadores [email]/[phone] sí están permitidos).
	if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(promptBody)) {
		push('prompt: must not contain a real email address');
	}
	if (/\+?\d[\d\s().-]{7,}\d/.test(promptBody)) {
		push('prompt: must not contain a real phone number');
	}
	if (errors.length > 0) return { prompt: null, errors };
	return {
		prompt: {
			version: SENTENCE_FEEDBACK_VERSION,
			promptVersion: sentenceFeedbackPromptVersion(raw),
			outputSchema: SENTENCE_FEEDBACK_OUTPUT_SCHEMA,
			temperature: SENTENCE_FEEDBACK_TEMPERATURE,
			template
		},
		errors
	};
}

export function loadSentenceFeedbackPrompt(
	contentDir: string,
	displayFile: (absolutePath: string) => string = defaultDisplayFile
): SentenceFeedbackPromptLoad {
	const promptPath = path.join(path.resolve(contentDir), SENTENCE_FEEDBACK_PROMPT_RELATIVE);
	if (!fs.existsSync(promptPath)) return { prompt: null, errors: [], filesChecked: [] };
	const file = displayFile(promptPath);
	let raw: string;
	try {
		raw = fs.readFileSync(promptPath, 'utf8');
	} catch {
		return {
			prompt: null,
			errors: [{ file, itemId: null, message: 'file is not readable' }],
			filesChecked: [file]
		};
	}
	const result = validateSentenceFeedbackPrompt(raw, file);
	return { ...result, filesChecked: [file] };
}

/** Grupo opcional si falta el prompt (fixtures parciales); real = 81. */
export function validateSentenceFeedbackContent(options: {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}): SentenceFeedbackPromptLoad {
	return loadSentenceFeedbackPrompt(path.resolve(options.contentDir), options.displayFile);
}

export function createSentenceFeedbackContentSource(options: {
	contentDir?: string;
} = {}): SentenceFeedbackContentSource {
	const contentDir = path.resolve(options.contentDir ?? 'content');
	return {
		async prompt(): Promise<SentenceFeedbackPromptContent> {
			const loaded = loadSentenceFeedbackPrompt(contentDir);
			if (!loaded.prompt) {
				const detail = loaded.errors.map((error) => error.message).join('; ');
				throw new Error(`sentence-feedback prompt unavailable${detail ? `: ${detail}` : ''}`);
			}
			return loaded.prompt;
		}
	};
}

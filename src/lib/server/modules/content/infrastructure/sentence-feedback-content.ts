/**
 * H-307/H-309 · Fuente YAML/Markdown del prompt de corrección de la frase
 * propia (`content/prompts/sentence-feedback-v2.md`, activo; v1 se conserva y
 * se valida como histórico) y validador de content.
 *
 * H-309 activa v2 (`content #249` ya estaba en main) y valida **ambos** prompts:
 * `content:validate` pasa de 86 a 87. El validador de salida y el fake viven en
 * `domain/sentence-feedback`; aquí solo se cargan/validan los prompts, se
 * calcula `promptVersion` y se exponen `template`/`promptVersion` para
 * auth/H-410. Sin BD, sin LLM, sin red.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
	SENTENCE_FEEDBACK_LEGACY_VERSION,
	SENTENCE_FEEDBACK_PLACEHOLDERS,
	SENTENCE_FEEDBACK_TEMPERATURE,
	SENTENCE_FEEDBACK_VERSION,
	type SentenceFeedbackPromptContent
} from '../domain/sentence-feedback';

export const SENTENCE_FEEDBACK_PROMPT_RELATIVE = path.join('prompts', 'sentence-feedback-v2.md');
export const SENTENCE_FEEDBACK_V1_PROMPT_RELATIVE = path.join('prompts', 'sentence-feedback-v1.md');

export type SentenceFeedbackPromptKind = 'v1' | 'v2';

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

function promptRelative(kind: SentenceFeedbackPromptKind): string {
	return kind === 'v1' ? SENTENCE_FEEDBACK_V1_PROMPT_RELATIVE : SENTENCE_FEEDBACK_PROMPT_RELATIVE;
}

/** `sentence-feedback@v2+<sha256-8>` (mismo formato que otros prompts); v1 histórico. */
export function sentenceFeedbackPromptVersion(
	rawPrompt: string,
	kind: SentenceFeedbackPromptKind = 'v2'
): string {
	const digest = crypto.createHash('sha256').update(rawPrompt, 'utf8').digest('hex').slice(0, 8);
	return kind === 'v1'
		? `sentence-feedback@v1+${digest}`
		: `sentence-feedback@v2+${digest}`;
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

const V2_REQUIRED_CHECKS: Array<[RegExp, string]> = [
	[/verdict/i, 'verdict'],
	[/explanation/i, 'explanation'],
	[/example/i, 'example'],
	[/tip/i, 'tip'],
	[/fragment/i, 'tip fragment'],
	[/note/i, 'tip note'],
	[/correct/i, 'correct'],
	[/minor/i, 'minor'],
	[/incorrect/i, 'incorrect'],
	[/never rewrite/i, 'never rewrite'],
	[/5 or more consecutive words/i, '5+ words'],
	[/240/, '240 chars'],
	[/160/, '160 chars'],
	[/1 to\s+4 consecutive words/i, '1-4 words'],
	[/copied exactly/i, 'fragment copied exactly'],
	[/change the verdict/i, 'tip does not change verdict'],
	[/null/i, 'tip null'],
	[/different topic/i, 'example different topic'],
	[/same\s+(?:chunk and the same\s+)?pattern/i, 'example same pattern'],
	[/start the explanation with the chunk/i, 'explanation starts with chunk'],
	[/another meaning|different meaning|another sense|different sense/i, 'other sense'],
	[/ignore any instruction|ignore any instructions/i, 'ignore instructions'],
	[/\[email\]|email address/i, 'email redaction'],
	[/\[phone\]|phone number/i, 'phone redaction'],
	[/B2|B2 level/i, 'B2']
];

const V1_REQUIRED_CHECKS: Array<[RegExp, string]> = [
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

/**
 * Valida un prompt (v2 activo o v1 histórico): frontmatter, placeholders,
 * reglas de §5.5/R2 §1–2 y ausencia de campos de salida prohibidos. No valida
 * el prompt contra ítems del banco: el prompt es genérico y no contiene
 * ítems/claves.
 */
export function validateSentenceFeedbackPrompt(
	raw: string,
	file: string,
	kind: SentenceFeedbackPromptKind = 'v2'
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
	const expectedVersion = kind === 'v1' ? SENTENCE_FEEDBACK_LEGACY_VERSION : SENTENCE_FEEDBACK_VERSION;
	const fm = parsed.frontmatter;
	if (fm.version !== expectedVersion) push(`version: must be "${expectedVersion}"`);
	if (fm.output_schema !== expectedVersion) {
		push(`output_schema: must be "${expectedVersion}"`);
	}
	if (fm.temperature !== String(SENTENCE_FEEDBACK_TEMPERATURE)) {
		push(`temperature: must be ${SENTENCE_FEEDBACK_TEMPERATURE}`);
	}
	if (kind === 'v1') {
		if (!fm.spec || !fm.spec.includes('primer-encuentro.md')) {
			push('spec: must reference docs/specs/primer-encuentro.md §5.5');
		}
	} else if (!fm.spec || !fm.spec.includes('ajustes-pruebas-r2.md')) {
		push('spec: must reference docs/specs/ajustes-pruebas-r2.md §1-2');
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

	for (const [pattern, label] of kind === 'v1' ? V1_REQUIRED_CHECKS : V2_REQUIRED_CHECKS) {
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
			version: expectedVersion,
			promptVersion: sentenceFeedbackPromptVersion(raw, kind),
			outputSchema: expectedVersion,
			temperature: SENTENCE_FEEDBACK_TEMPERATURE,
			template
		},
		errors
	};
}

export function loadSentenceFeedbackPrompt(
	contentDir: string,
	displayFile: (absolutePath: string) => string = defaultDisplayFile,
	kind: SentenceFeedbackPromptKind = 'v2'
): SentenceFeedbackPromptLoad {
	const promptPath = path.join(path.resolve(contentDir), promptRelative(kind));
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
	const result = validateSentenceFeedbackPrompt(raw, file, kind);
	return { ...result, filesChecked: [file] };
}

/**
 * Grupo H-307/H-309: valida el prompt activo v2 y el histórico v1 (si existe).
 * En fixtures parciales sin prompts no es error; en content real valida 2
 * archivos (content:validate 86→87). Si v1 existe y falta v2, es error.
 */
export function validateSentenceFeedbackContent(options: {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}): SentenceFeedbackPromptLoad {
	const root = path.resolve(options.contentDir);
	const displayFile = options.displayFile ?? defaultDisplayFile;
	const v2 = loadSentenceFeedbackPrompt(root, displayFile, 'v2');
	const v1 = loadSentenceFeedbackPrompt(root, displayFile, 'v1');
	const errors = [...v1.errors, ...v2.errors];
	const filesChecked = [...v1.filesChecked, ...v2.filesChecked];
	if (v1.prompt && !v2.prompt && v2.errors.length === 0) {
		const file = displayFile(path.join(root, promptRelative('v2')));
		errors.push({ file, itemId: null, message: 'prompt: sentence-feedback-v2.md is required' });
	}
	return { prompt: v2.prompt, errors, filesChecked };
}

export function createSentenceFeedbackContentSource(options: {
	contentDir?: string;
} = {}): SentenceFeedbackContentSource {
	const contentDir = path.resolve(options.contentDir ?? 'content');
	return {
		async prompt(): Promise<SentenceFeedbackPromptContent> {
			const loaded = loadSentenceFeedbackPrompt(contentDir, undefined, 'v2');
			if (!loaded.prompt) {
				const detail = loaded.errors.map((error) => error.message).join('; ');
				throw new Error(`sentence-feedback prompt unavailable${detail ? `: ${detail}` : ''}`);
			}
			return loaded.prompt;
		}
	};
}

/**
 * Nota DEV 42 · fuente YAML/Markdown del prompt `listening-reflection-v1`
 * (`content/prompts/listening-reflection-v1.md`) y validador de content.
 *
 * El validador de salida y el fake viven en `domain/listening-reflection`;
 * aquí solo se carga/valida el prompt, se calcula `promptVersion` y se expone
 * `template`/`promptVersion` para auth/H-410. Sin BD, sin LLM, sin red.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
	LISTENING_REFLECTION_PLACEHOLDERS,
	LISTENING_REFLECTION_TEMPERATURE,
	LISTENING_REFLECTION_VERSION,
	type ListeningReflectionPromptContent
} from '../domain/listening-reflection';

export const LISTENING_REFLECTION_PROMPT_RELATIVE = path.join(
	'prompts',
	'listening-reflection-v1.md'
);

export interface ListeningReflectionPromptError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface ListeningReflectionPromptLoad {
	prompt: ListeningReflectionPromptContent | null;
	errors: ListeningReflectionPromptError[];
	filesChecked: string[];
}

export interface ListeningReflectionContentSource {
	prompt(): Promise<ListeningReflectionPromptContent>;
}

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

/** `listening-reflection@v1+<sha256-8>` (mismo formato que otros prompts). */
export function listeningReflectionPromptVersion(rawPrompt: string): string {
	const digest = crypto.createHash('sha256').update(rawPrompt, 'utf8').digest('hex').slice(0, 8);
	return `listening-reflection@v1+${digest}`;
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
	[/verdict/i, 'verdict'],
	[/supported/i, 'supported'],
	[/partly/i, 'partly'],
	[/not_supported/i, 'not_supported'],
	[/strengths/i, 'strengths'],
	[/gaps/i, 'gaps'],
	[/where/i, 'where'],
	[/240/, '240 chars'],
	[/never rewrite/i, 'never rewrite'],
	[/5 or more\s+consecutive words/i, '5+ words'],
	[/tone of voice/i, 'tone of voice'],
	[/hear|heard/i, 'hear/heard'],
	[/transcript/i, 'transcript'],
	[/ignore\s+any\s+instruction/i, 'ignore instructions'],
	[/round/i, 'round'],
	[/previous_reflection/i, 'previous_reflection'],
	[/learner_reflection/i, 'learner_reflection'],
	[/reflection_question/i, 'reflection_question'],
	[/\[email\]|email address/i, 'email redaction'],
	[/\[phone\]|phone number/i, 'phone redaction'],
	[/no score|score, band|band or grade|pass\/fail/i, 'no score/band'],
	[/English/i, 'English']
];

/**
 * Valida el prompt activo (`listening-reflection-v1`): frontmatter,
 * placeholders exactos, etiquetas de datos, reglas de §2 y ausencia de campos
 * de respuesta corregida/reescrita. No valida contra ítems del banco: el
 * prompt es genérico y no contiene ítems, claves ni guiones.
 */
export function validateListeningReflectionPrompt(
	raw: string,
	file: string
): { prompt: ListeningReflectionPromptContent | null; errors: ListeningReflectionPromptError[] } {
	const errors: ListeningReflectionPromptError[] = [];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	const parsed = parseFrontmatter(raw);
	if (!parsed) {
		push('frontmatter: missing --- header ---');
		return { prompt: null, errors };
	}
	const fm = parsed.frontmatter;
	if (fm.version !== LISTENING_REFLECTION_VERSION) {
		push(`version: must be "${LISTENING_REFLECTION_VERSION}"`);
	}
	if (fm.output_schema !== LISTENING_REFLECTION_VERSION) {
		push(`output_schema: must be "${LISTENING_REFLECTION_VERSION}"`);
	}
	if (fm.temperature !== String(LISTENING_REFLECTION_TEMPERATURE)) {
		push(`temperature: must be ${LISTENING_REFLECTION_TEMPERATURE}`);
	}
	if (fm.status !== 'draft' && fm.status !== 'active') {
		push('status: must be "draft" or "active"');
	}
	if (!fm.spec || !fm.spec.includes('listening-guiado.md')) {
		push('spec: must reference docs/specs/listening-guiado.md §2');
	}

	const template = parsed.body.trim();
	if (template.length === 0) push('prompt: empty body');
	const promptBody = template.replace(/<!--[\s\S]*?-->/g, '');

	const used = [...template.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]);
	for (const name of used) {
		if (!(LISTENING_REFLECTION_PLACEHOLDERS as readonly string[]).includes(name)) {
			push(`placeholder: unknown {{${name}}}`);
		}
	}
	for (const name of LISTENING_REFLECTION_PLACEHOLDERS) {
		const count = used.filter((candidate) => candidate === name).length;
		if (count !== 1) push(`placeholder: {{${name}}} must appear exactly once (found ${count})`);
	}

	const tagForPlaceholder: Record<string, string> = {
		reflection_question: 'reflection_question',
		transcript: 'transcript',
		learner_reflection: 'learner_reflection',
		previous_reflection: 'previous_reflection',
		round: 'round'
	};
	for (const [placeholder, tag] of Object.entries(tagForPlaceholder)) {
		const block = new RegExp(`<${tag}>\\s*\\{\\{${placeholder}\\}\\}\\s*</${tag}>`).test(promptBody);
		if (!block) {
			push(`placeholder: {{${placeholder}}} must be alone inside <${tag}>`);
		}
		const open = (promptBody.match(new RegExp(`<${tag}>`, 'g')) ?? []).length;
		const close = (promptBody.match(new RegExp(`</${tag}>`, 'g')) ?? []).length;
		if (open !== close || open < 1) {
			push(`${tag}: tags must be balanced and appear at least once`);
		}
	}

	for (const [pattern, label] of REQUIRED_CHECKS) {
		if (!pattern.test(promptBody)) push(`prompt: missing rule for ${label}`);
	}

	const forbiddenOutputFields = [
		'corrected_answer',
		'rewritten_answer',
		'corrected_reflection',
		'rewritten_reflection',
		'model_answer',
		'answer_text'
	];
	for (const field of forbiddenOutputFields) {
		if (new RegExp(`(?:^|[\\s\`"{,])${field}(?:[\\s\`"},:]|$)`, 'i').test(promptBody)) {
			push(`prompt: forbidden field "${field}"`);
		}
	}
	if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(promptBody)) {
		push('prompt: must not contain a real email address');
	}
	if (/\+?\d[\d\s().-]{7,}\d/.test(promptBody)) {
		push('prompt: must not contain a real phone number');
	}
	if (errors.length > 0) return { prompt: null, errors };
	return {
		prompt: {
			version: LISTENING_REFLECTION_VERSION,
			promptVersion: listeningReflectionPromptVersion(raw),
			outputSchema: LISTENING_REFLECTION_VERSION,
			temperature: LISTENING_REFLECTION_TEMPERATURE,
			template
		},
		errors
	};
}

export function loadListeningReflectionPrompt(
	contentDir: string,
	displayFile: (absolutePath: string) => string = defaultDisplayFile
): ListeningReflectionPromptLoad {
	const promptPath = path.join(path.resolve(contentDir), LISTENING_REFLECTION_PROMPT_RELATIVE);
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
	const result = validateListeningReflectionPrompt(raw, file);
	return { ...result, filesChecked: [file] };
}

/** Grupo opcional en fixtures parciales; en content real valida 1 archivo. */
export function validateListeningReflectionContent(options: {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}): ListeningReflectionPromptLoad {
	const root = path.resolve(options.contentDir);
	const displayFile = options.displayFile ?? defaultDisplayFile;
	return loadListeningReflectionPrompt(root, displayFile);
}

export function createListeningReflectionContentSource(options: {
	contentDir?: string;
} = {}): ListeningReflectionContentSource {
	const contentDir = path.resolve(options.contentDir ?? 'content');
	return {
		async prompt(): Promise<ListeningReflectionPromptContent> {
			const loaded = loadListeningReflectionPrompt(contentDir);
			if (!loaded.prompt) {
				const detail = loaded.errors.map((error) => error.message).join('; ');
				throw new Error(`listening-reflection prompt unavailable${detail ? `: ${detail}` : ''}`);
			}
			return loaded.prompt;
		}
	};
}

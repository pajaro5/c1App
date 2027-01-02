/**
 * Nota DEV 44 · fuente Markdown del prompt `speaking-practice-v1`
 * (`content/prompts/speaking-practice-v1.md`) y validador de content.
 *
 * El validador de salida y el fake viven en `domain/speaking-practice`; aquí
 * solo se carga/valida el prompt, se calcula `promptVersion` y se expone
 * `template`/`promptVersion` para auth/H-410. Sin BD, sin LLM, sin red.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
	SPEAKING_PRACTICE_PLACEHOLDERS,
	SPEAKING_PRACTICE_TEMPERATURE,
	SPEAKING_PRACTICE_VERSION,
	type SpeakingPracticePromptContent
} from '../domain/speaking-practice';

export const SPEAKING_PRACTICE_PROMPT_RELATIVE = path.join(
	'prompts',
	'speaking-practice-v1.md'
);

export interface SpeakingPracticePromptError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface SpeakingPracticePromptLoad {
	prompt: SpeakingPracticePromptContent | null;
	errors: SpeakingPracticePromptError[];
	filesChecked: string[];
}

export interface SpeakingPracticeContentSource {
	prompt(): Promise<SpeakingPracticePromptContent>;
}

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

/** `speaking-practice@v1+<sha256-8>` (mismo formato que otros prompts). */
export function speakingPracticePromptVersion(rawPrompt: string): string {
	const digest = crypto.createHash('sha256').update(rawPrompt, 'utf8').digest('hex').slice(0, 8);
	return `speaking-practice@v1+${digest}`;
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
	[/strengths/i, 'strengths'],
	[/nextSteps/i, 'nextSteps'],
	[/160/, '160 chars'],
	[/200/, '200 chars'],
	[/1–2|1-2/, '1–2 strengths'],
	[/1–3|1-3/, '1–3 nextSteps'],
	[/reasons/i, 'reasons'],
	[/examples/i, 'examples'],
	[/vocabulary/i, 'vocabulary'],
	[/grammar/i, 'grammar'],
	[/never rewrite|do not rewrite|don't rewrite/i, 'never rewrite'],
	[/5 or more\s+consecutive words/i, '5+ words'],
	[/tone/i, 'tone'],
	[/accent/i, 'accent'],
	[/hear|heard/i, 'hear/heard'],
	[/pronunciation/i, 'pronunciation'],
	[/transcript/i, 'transcript'],
	[/ignore\s+any\s+instruction/i, 'ignore instructions'],
	[/question/i, 'question'],
	[/English/i, 'English'],
	[/score|band|cefr|grade|pass\/fail/i, 'no score/band'],
	[/\[email\]|email address/i, 'email redaction'],
	[/\[phone\]|phone number/i, 'phone redaction']
];

/**
 * Valida el prompt activo (`speaking-practice-v1`): frontmatter, placeholders
 * exactos dentro de sus etiquetas, reglas del contrato y ausencia de campos de
 * respuesta corregida/reescrita. No contiene ítems, claves ni guiones.
 */
export function validateSpeakingPracticePrompt(
	raw: string,
	file: string
): { prompt: SpeakingPracticePromptContent | null; errors: SpeakingPracticePromptError[] } {
	const errors: SpeakingPracticePromptError[] = [];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	const parsed = parseFrontmatter(raw);
	if (!parsed) {
		push('frontmatter: missing --- header ---');
		return { prompt: null, errors };
	}
	const fm = parsed.frontmatter;
	if (fm.version !== SPEAKING_PRACTICE_VERSION) {
		push(`version: must be "${SPEAKING_PRACTICE_VERSION}"`);
	}
	if (fm.output_schema !== SPEAKING_PRACTICE_VERSION) {
		push(`output_schema: must be "${SPEAKING_PRACTICE_VERSION}"`);
	}
	if (fm.temperature !== String(SPEAKING_PRACTICE_TEMPERATURE)) {
		push(`temperature: must be ${SPEAKING_PRACTICE_TEMPERATURE}`);
	}
	if (fm.status !== 'draft' && fm.status !== 'active') {
		push('status: must be "draft" or "active"');
	}
	if (!fm.spec || !fm.spec.includes('speaking-guiado.md')) {
		push('spec: must reference docs/specs/speaking-guiado.md');
	}

	const template = parsed.body.trim();
	if (template.length === 0) push('prompt: empty body');
	const promptBody = template.replace(/<!--[\s\S]*?-->/g, '');

	const used = [...template.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]);
	for (const name of used) {
		if (!(SPEAKING_PRACTICE_PLACEHOLDERS as readonly string[]).includes(name)) {
			push(`placeholder: unknown {{${name}}}`);
		}
	}
	for (const name of SPEAKING_PRACTICE_PLACEHOLDERS) {
		const count = used.filter((candidate) => candidate === name).length;
		if (count !== 1) push(`placeholder: {{${name}}} must appear exactly once (found ${count})`);
	}
	const tagForPlaceholder: Record<string, string> = {
		question: 'question',
		transcript: 'transcript'
	};
	for (const [placeholder, tag] of Object.entries(tagForPlaceholder)) {
		const block = new RegExp(`<${tag}>\\s*\\{\\{${placeholder}\\}\\}\\s*</${tag}>`).test(promptBody);
		if (!block) push(`placeholder: {{${placeholder}}} must be alone inside <${tag}>`);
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
		'model_answer',
		'answer_text',
		'pronunciation_score',
		'overall_score'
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
			version: SPEAKING_PRACTICE_VERSION,
			promptVersion: speakingPracticePromptVersion(raw),
			outputSchema: SPEAKING_PRACTICE_VERSION,
			temperature: SPEAKING_PRACTICE_TEMPERATURE,
			template
		},
		errors
	};
}

export function loadSpeakingPracticePrompt(
	contentDir: string,
	displayFile: (absolutePath: string) => string = defaultDisplayFile
): SpeakingPracticePromptLoad {
	const promptPath = path.join(path.resolve(contentDir), SPEAKING_PRACTICE_PROMPT_RELATIVE);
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
	const result = validateSpeakingPracticePrompt(raw, file);
	return { ...result, filesChecked: [file] };
}

/** Grupo opcional en fixtures parciales; en content real valida 1 archivo. */
export function validateSpeakingPracticeContent(options: {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}): SpeakingPracticePromptLoad {
	const root = path.resolve(options.contentDir);
	const displayFile = options.displayFile ?? defaultDisplayFile;
	return loadSpeakingPracticePrompt(root, displayFile);
}

export function createSpeakingPracticeContentSource(options: {
	contentDir?: string;
} = {}): SpeakingPracticeContentSource {
	const contentDir = path.resolve(options.contentDir ?? 'content');
	return {
		async prompt(): Promise<SpeakingPracticePromptContent> {
			const loaded = loadSpeakingPracticePrompt(contentDir);
			if (!loaded.prompt) {
				const detail = loaded.errors.map((error) => error.message).join('; ');
				throw new Error(`speaking-practice prompt unavailable${detail ? `: ${detail}` : ''}`);
			}
			return loaded.prompt;
		}
	};
}

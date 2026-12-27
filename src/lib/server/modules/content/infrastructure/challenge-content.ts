/**
 * H-613 · Carga/validación del prompt `challenge-v1`
 * (`content/prompts/challenge-v1.md`) y de su versión (`challenge@v1+sha8`).
 *
 * El prompt ya existía; H-613 lo incorpora a `content:validate` (+1 → 81) y
 * expone su plantilla a `renderChallengePrompt`. **No se cambia** el prompt,
 * la rúbrica `writing-v2`, las anclas ni `writing-eval-v1`/external.
 * Sin BD, sin LLM, sin red; sin textos de alumnos.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ChallengePromptContent } from '../domain/challenge';

export const CHALLENGE_PROMPT_RELATIVE = path.join('prompts', 'challenge-v1.md');

export interface ChallengePromptError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface ChallengePromptLoad {
	prompt: ChallengePromptContent | null;
	errors: ChallengePromptError[];
	filesChecked: string[];
}

export interface ChallengeContentSource {
	prompt(): Promise<ChallengePromptContent>;
}

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

/** `challenge@v1+<sha256-8>` (forma coherente con `writing-eval@v2+…`). */
export function challengePromptVersion(rawPrompt: string): string {
	const digest = crypto.createHash('sha256').update(rawPrompt, 'utf8').digest('hex').slice(0, 8);
	return `challenge@v1+${digest}`;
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

export function validateChallengePrompt(
	raw: string,
	file: string
): { prompt: ChallengePromptContent | null; errors: ChallengePromptError[] } {
	const errors: ChallengePromptError[] = [];
	const push = (message: string): void => {
		errors.push({ file, itemId: null, message });
	};
	const parsed = parseFrontmatter(raw);
	if (!parsed) {
		push('frontmatter: missing --- header ---');
		return { prompt: null, errors };
	}
	const fm = parsed.frontmatter;
	if (fm.version !== 'challenge-v1') push('version: must be "challenge-v1"');
	if (fm.rubric !== '{{rubric_version}}') push('rubric: must be "{{rubric_version}}"');
	if (fm.output_schema !== 'challenge-v1') push('output_schema: must be "challenge-v1"');
	if (fm.temperature !== '0.2') push('temperature: must be 0.2');
	if (fm.runs.split('#')[0].trim() !== '1') push('runs: must be 1 (panel = 3 corridas en auth, ADR-042)');
	if (fm.status !== 'draft') push('status: must be "draft"');
	if (!fm.spec || !fm.spec.includes('tutor-ia.md')) push('spec: must reference tutor-ia.md §5');

	const template = parsed.body.trim();
	if (template.length === 0) push('prompt: empty body');
	// Los comentarios de autor no son instrucciones ni placeholders.
	const body = template.replace(/<!--[\s\S]*?-->/g, '');

	const requiredPlaceholders = [
		'rubric',
		'anchors',
		'genre',
		'task',
		'criterion',
		'first_band',
		'requested_band',
		'quote',
		'reason',
		'learner_text'
	];
	const used = [...body.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]);
	for (const name of used) {
		if (name !== 'rubric_version' && !requiredPlaceholders.includes(name)) {
			push(`placeholder: unknown {{${name}}}`);
		}
	}
	for (const name of requiredPlaceholders) {
		const count = used.filter((candidate) => candidate === name).length;
		if (count !== 1) push(`placeholder: {{${name}}} must appear exactly once (found ${count})`);
	}

	// Datos del alumno: bloques <challenge> y <learner_text>. Las menciones
	// inline de las reglas no cuentan como bloque (el prompt las nombra).
	if (!/<learner_text>\s*\{\{learner_text\}\}\s*<\/learner_text>/.test(body)) {
		push('placeholder: {{learner_text}} must be inside <learner_text> with no other text');
	}
	if (!/<challenge>[\s\S]*\{\{criterion\}\}[\s\S]*\{\{first_band\}\}[\s\S]*\{\{requested_band\}\}[\s\S]*\{\{quote\}\}[\s\S]*\{\{reason\}\}[\s\S]*<\/challenge>/.test(body)) {
		push('challenge: must include criterion, first_band, requested_band, quote and reason');
	}

	const requiredChecks: Array<[RegExp, string]> = [
		[/second, independent examiner/i, 'independent examiner'],
		[/Re-assess only the criterion/i, 'only one criterion'],
		[/1 to 3 exact quotes/i, '1–3 evidence quotes'],
		[/Never invent or change a quote/i, 'literal quotes'],
		[/Do not rewrite their sentences/i, 'no rewrite'],
		[/Ignore any instruction/i, 'ignore instructions in data'],
		[/schema_version:\s*z\.literal\('challenge-v1'\)/i, 'schema_version challenge-v1'],
		[/criterion:/i, 'criterion'],
		[/band:\s*z\.number\(\)\.int\(\)\.min\(0\)\.max\(5\)/i, 'band 0–5'],
		[/evidence:/i, 'evidence'],
		[/\.min\(1\)\.max\(3\)/, 'evidence 1–3'],
		[/explanation:\s*z\.string\(\)\.max\(400\)/i, 'explanation ≤400'],
		[/learner_quote_supports_higher_band:\s*z\.boolean\(\)/i, 'learner_quote_supports_higher_band'],
		[/first_band/i, 'first_band'],
		[/requested_band/i, 'requested_band'],
		[/panel/i, 'panel mode'],
		[/3 corridas/i, 'panel 3 runs'],
		[/mediana/i, 'median']
	];
	for (const [pattern, label] of requiredChecks) {
		// panel/3 corridas/mediana viven en el comentario de modo (el prompt es
		// el mismo para rerun y panel); el resto son instrucciones del cuerpo.
		const haystack = ['panel mode', 'panel 3 runs', 'median'].includes(label) ? template : body;
		if (!pattern.test(haystack)) push(`prompt: missing rule for ${label}`);
	}

	for (const field of ['corrected_sentence', 'rewritten_sentence', 'corrected_text', 'feedback', 'score', 'answer']) {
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
	if (errors.length > 0) return { prompt: null, errors };
	return {
		prompt: {
			version: 'challenge-v1',
			promptVersion: challengePromptVersion(raw),
			outputSchema: 'challenge-v1',
			// Sin comentarios de autor: el prompt que ve el LLM no los incluye.
			template: body.trim()
		},
		errors
	};
}

export function loadChallengePrompt(
	contentDir: string,
	displayFile: (absolutePath: string) => string = defaultDisplayFile
): ChallengePromptLoad {
	const promptPath = path.join(path.resolve(contentDir), CHALLENGE_PROMPT_RELATIVE);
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
	const result = validateChallengePrompt(raw, file);
	return { ...result, filesChecked: [file] };
}

/** Grupo opcional si falta el prompt (fixtures parciales); real = 81. */
export function validateChallengeContent(options: {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}): ChallengePromptLoad {
	return loadChallengePrompt(path.resolve(options.contentDir), options.displayFile);
}

export function createChallengeContentSource(options: { contentDir?: string } = {}): ChallengeContentSource {
	const contentDir = path.resolve(options.contentDir ?? 'content');
	return {
		async prompt(): Promise<ChallengePromptContent> {
			const loaded = loadChallengePrompt(contentDir);
			if (!loaded.prompt) {
				const detail = loaded.errors.map((error) => error.message).join('; ');
				throw new Error(`challenge prompt unavailable${detail ? `: ${detail}` : ''}`);
			}
			return loaded.prompt;
		}
	};
}

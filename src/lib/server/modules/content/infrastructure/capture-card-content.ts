/**
 * H-304 · Carga y validación del prompt/schema `capture-card-v1`
 * (`content/prompts/capture-card-v1.md` y `content/schemas/capture-card-v1.json`).
 *
 * Lo comparten `content:validate` (grupo opcional si faltan ambos archivos) y
 * `getContent().captureCards.prompt()` / `.request()`. El prompt NO lleva
 * placeholders: el input va como mensaje JSON de usuario con SOLO
 * `{chunk, definition, category}`; el validador exige que la sección
 * `## Input (JSON)` no incluya frase, título, learner ni ids. La salida no
 * puede incluir `example_context` (la frase del libro es privada).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import YAML from 'yaml';
import {
	CAPTURE_CARD_CONTENT_VERSION,
	CAPTURE_CARD_OUTPUT_SCHEMA,
	CAPTURE_CARD_PROMPT_VERSION
} from '../domain/capture-card';
import type { CaptureCardContentSource, CaptureCardPromptContent } from '../../../ports/content';

export interface CaptureCardValidationIssue {
	file: string;
	itemId: string | null;
	message: string;
}

export class CaptureCardContentError extends Error {
	readonly issues: CaptureCardValidationIssue[];
	constructor(issues: CaptureCardValidationIssue[]) {
		super(issues.map((issue) => `${issue.file} · ${issue.itemId ?? '-'} · ${issue.message}`).join('\n'));
		this.name = 'CaptureCardContentError';
		this.issues = issues;
	}
}

interface LoadOptions {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}

function sha256Hex(value: string): string {
	return createHash('sha256').update(value).digest('hex');
}

function promptVersionFor(fileVersion: string, raw: string): string {
	const hash = sha256Hex(raw).slice(0, 8);
	const match = /^(.*)-v(\d+)$/.exec(fileVersion);
	if (!match) return `${fileVersion}+${hash}`;
	return `${match[1]}@v${match[2]}+${hash}`;
}

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

function parseFrontmatter(
	file: string,
	raw: string,
	push: (file: string, itemId: string | null, message: string) => void
): { header: Record<string, unknown>; body: string } | null {
	const normalized = raw.replace(/\r\n/g, '\n');
	if (!normalized.startsWith('---\n')) {
		push(file, null, 'frontmatter: file must start with ---');
		return null;
	}
	const end = normalized.indexOf('\n---\n', 4);
	if (end < 0) {
		push(file, null, 'frontmatter: closing --- not found');
		return null;
	}
	let header: unknown;
	try {
		header = YAML.parse(normalized.slice(4, end));
	} catch (error) {
		push(file, null, `frontmatter: invalid YAML: ${(error as Error).message}`);
		return null;
	}
	if (!header || typeof header !== 'object' || Array.isArray(header)) {
		push(file, null, 'frontmatter: must be a YAML mapping');
		return null;
	}
	return { header: header as Record<string, unknown>, body: normalized.slice(end + 5) };
}

function validatePromptText(
	file: string,
	header: Record<string, unknown>,
	body: string,
	push: (file: string, itemId: string | null, message: string) => void
): void {
	for (const key of Object.keys(header)) {
		if (!['version', 'output_schema', 'temperature', 'status', 'spec'].includes(key)) {
			push(file, null, `frontmatter.${key}: unknown field`);
		}
	}
	if (header.version !== CAPTURE_CARD_PROMPT_VERSION) {
		push(file, null, `frontmatter.version: must be "${CAPTURE_CARD_PROMPT_VERSION}"`);
	}
	if (header.output_schema !== CAPTURE_CARD_OUTPUT_SCHEMA) {
		push(file, null, `frontmatter.output_schema: must be "${CAPTURE_CARD_OUTPUT_SCHEMA}"`);
	}
	if (header.temperature !== 0.2) push(file, null, 'frontmatter.temperature: must be 0.2');
	if (!['draft', 'validated', 'retired'].includes(String(header.status))) {
		push(file, null, 'frontmatter.status: must be draft, validated or retired');
	}
	if (/\{\{\s*\w+\s*\}\}/.test(body)) {
		push(file, null, 'template: capture-card-v1 has no placeholders; the input is the user JSON message');
	}
	// Sección de entrada: SOLO chunk, definition y category.
	const inputStart = body.indexOf('## Input (JSON)');
	if (inputStart < 0) {
		push(file, null, 'template: "## Input (JSON)" section is required');
	} else {
		const rest = body.slice(inputStart + '## Input (JSON)'.length);
		const nextSection = rest.indexOf('\n## ');
		const inputSection = nextSection >= 0 ? rest.slice(0, nextSection) : rest;
		for (const required of ['chunk', 'definition', 'category']) {
			if (!inputSection.includes(`"${required}"`)) {
				push(file, null, `input: must document "${required}"`);
			}
		}
		for (const forbidden of ['sentence', 'transcript', 'title', 'book', 'learner', 'learner_id', 'chapter', 'passage']) {
			if (inputSection.includes(`"${forbidden}"`)) {
				push(file, null, `input: must not include "${forbidden}" (only chunk, definition and category)`);
			}
		}
	}
	// La salida no puede pedir campos prohibidos de la ficha compartida.
	const outputStart = body.indexOf('## Output (JSON only)');
	if (outputStart < 0) {
		push(file, null, 'template: "## Output (JSON only)" section is required');
	} else {
		const outputSection = body.slice(outputStart);
		for (const required of [
			'form',
			'definition',
			'example_other_register',
			'partners',
			'family',
			'now_you',
			'accepted_lemmas'
		]) {
			if (!outputSection.includes(required)) {
				push(file, null, `output: must document "${required}"`);
			}
		}
		for (const forbidden of ['example_context', 'usage_pct', 'book_sentence']) {
			if (outputSection.includes(`"${forbidden}"`)) {
				push(file, null, `output: must not include "${forbidden}"`);
			}
		}
	}
	for (const phrase of ['"chunk": string', '"definition": string', '"category": string']) {
		if (!body.includes(phrase)) {
			push(file, null, `input: JSON shape must include ${phrase}`);
		}
	}
}

function validateSchemaJson(
	file: string,
	schema: unknown,
	push: (file: string, itemId: string | null, message: string) => void
): void {
	const isRecord = (value: unknown): value is Record<string, unknown> =>
		typeof value === 'object' && value !== null && !Array.isArray(value);
	if (!isRecord(schema)) {
		push(file, null, 'schema must be a JSON object');
		return;
	}
	const schemaUrl = typeof schema.$schema === 'string' ? schema.$schema : '';
	if (!schemaUrl.includes('json-schema.org')) push(file, null, '$schema: must be a JSON Schema URL');
	if (schema.title !== 'CaptureCard') push(file, null, 'title: must be "CaptureCard"');
	if (schema.type !== 'object') push(file, null, 'type: must be object');
	if (schema.additionalProperties !== false) {
		push(file, null, 'additionalProperties: must be false (no extra output fields)');
	}
	const required = Array.isArray(schema.required) ? schema.required : [];
	for (const field of ['form', 'definition', 'example_other_register', 'partners', 'family', 'now_you']) {
		if (!required.includes(field)) push(file, null, `required: must include ${field}`);
	}
	const properties = isRecord(schema.properties) ? schema.properties : {};
	const allowed = new Set([
		'form',
		'definition',
		'example_other_register',
		'partners',
		'family',
		'metaphor',
		'now_you'
	]);
	for (const key of Object.keys(properties)) {
		if (!allowed.has(key)) push(file, null, `properties.${key}: not allowed in a generated capture card`);
	}
	for (const forbidden of ['example_context', 'usage_pct', 'status', 'source', 'image', 'audio_key', 'learnability']) {
		if (forbidden in properties) {
			push(file, null, `properties.${forbidden}: must not be in the generated card schema`);
		}
	}
	const partners = isRecord(properties.partners) ? properties.partners : null;
	if (!partners || partners.type !== 'array' || partners.minItems !== 2 || partners.maxItems !== 3) {
		push(file, null, 'properties.partners: must be an array of 2–3 partners');
	}
	const family = isRecord(properties.family) ? properties.family : null;
	if (!family || family.type !== 'array' || !isRecord(family.items)) {
		push(file, null, 'properties.family: must be an array of strings');
	}
	const definition = isRecord(properties.definition) ? properties.definition : null;
	if (!definition || definition.type !== 'string') {
		push(file, null, 'properties.definition: must be a string');
	}
	const nowYou = isRecord(properties.now_you) ? properties.now_you : null;
	if (!nowYou || nowYou.type !== 'object' || nowYou.additionalProperties !== false) {
		push(file, null, 'properties.now_you: must be a strict object');
	} else {
		const nowRequired = Array.isArray(nowYou.required) ? nowYou.required : [];
		for (const field of ['sentence', 'gap', 'accepted_lemmas']) {
			if (!nowRequired.includes(field)) push(file, null, `properties.now_you.required: must include ${field}`);
		}
		const nowProps = isRecord(nowYou.properties) ? nowYou.properties : {};
		const gap = isRecord(nowProps.gap) ? nowProps.gap : null;
		const gapEnum = gap && Array.isArray(gap.enum) ? gap.enum : [];
		if (!gapEnum.includes('full') || !gapEnum.includes('verb_only')) {
			push(file, null, 'properties.now_you.properties.gap.enum: must be full, verb_only');
		}
		const accepted = isRecord(nowProps.accepted_lemmas) ? nowProps.accepted_lemmas : null;
		if (!accepted || accepted.type !== 'array' || accepted.minItems !== 1) {
			push(file, null, 'properties.now_you.properties.accepted_lemmas: must be a non-empty array');
		}
	}
}

interface LoadedCaptureCardContent {
	prompt: CaptureCardPromptContent | null;
	errors: CaptureCardValidationIssue[];
	filesChecked: string[];
}

function loadCaptureCardContent(options: LoadOptions): LoadedCaptureCardContent {
	const displayFile = options.displayFile ?? defaultDisplayFile;
	const root = path.resolve(options.contentDir);
	const promptPath = path.join(root, 'prompts', 'capture-card-v1.md');
	const schemaPath = path.join(root, 'schemas', 'capture-card-v1.json');
	const errors: CaptureCardValidationIssue[] = [];
	const filesChecked: string[] = [];
	const push = (file: string, itemId: string | null, message: string): void => {
		errors.push({ file, itemId, message });
	};
	const promptExists = fs.existsSync(promptPath);
	const schemaExists = fs.existsSync(schemaPath);
	if (!promptExists && !schemaExists) return { prompt: null, errors, filesChecked };
	const promptFile = displayFile(promptPath);
	const schemaFile = displayFile(schemaPath);
	if (!promptExists) push(promptFile, null, 'file is missing');
	if (!schemaExists) push(schemaFile, null, 'file is missing');
	let rawPrompt: string | null = null;
	let body: string | null = null;
	if (promptExists) {
		filesChecked.push(promptFile);
		try {
			rawPrompt = fs.readFileSync(promptPath, 'utf8');
		} catch {
			push(promptFile, null, 'file cannot be read');
		}
		if (rawPrompt !== null) {
			const parsed = parseFrontmatter(promptFile, rawPrompt, push);
			if (parsed) {
				body = parsed.body;
				validatePromptText(promptFile, parsed.header, body, push);
			}
		}
	}
	let schemaJson: Record<string, unknown> | null = null;
	let rawSchema: string | null = null;
	if (schemaExists) {
		filesChecked.push(schemaFile);
		try {
			rawSchema = fs.readFileSync(schemaPath, 'utf8');
		} catch {
			push(schemaFile, null, 'file cannot be read');
		}
		if (rawSchema !== null) {
			try {
				const parsed: unknown = JSON.parse(rawSchema);
				validateSchemaJson(schemaFile, parsed, push);
				if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
					schemaJson = parsed as Record<string, unknown>;
				}
			} catch (error) {
				push(schemaFile, null, `invalid JSON: ${(error as Error).message}`);
			}
		}
	}
	if (errors.length > 0 || rawPrompt === null || body === null || schemaJson === null || rawSchema === null) {
		return { prompt: null, errors, filesChecked };
	}
	const promptVersion = promptVersionFor(CAPTURE_CARD_PROMPT_VERSION, rawPrompt);
	return {
		prompt: {
			version: CAPTURE_CARD_PROMPT_VERSION,
			promptVersion,
			contentVersion: CAPTURE_CARD_CONTENT_VERSION,
			outputSchema: CAPTURE_CARD_OUTPUT_SCHEMA,
			template: body,
			raw: rawPrompt,
			digest: sha256Hex(rawPrompt),
			outputSchemaJson: schemaJson,
			outputSchemaText: JSON.stringify(schemaJson, null, 2)
		},
		errors,
		filesChecked
	};
}

export function validateCaptureCardContent(options: LoadOptions): {
	errors: CaptureCardValidationIssue[];
	filesChecked: string[];
} {
	const loaded = loadCaptureCardContent(options);
	return { errors: loaded.errors, filesChecked: loaded.filesChecked };
}

export function createCaptureCardContentSource(
	options: { contentDir?: string; displayFile?: (absolutePath: string) => string } = {}
): CaptureCardContentSource {
	const contentDir = path.resolve(options.contentDir ?? 'content');
	return {
		prompt: async () => {
			const loaded = loadCaptureCardContent({
				contentDir,
				...(options.displayFile ? { displayFile: options.displayFile } : {})
			});
			if (loaded.errors.length > 0 || !loaded.prompt) {
				throw new CaptureCardContentError(
					loaded.errors.length > 0
						? loaded.errors
						: [
								{
									file: path.join(contentDir, 'prompts', 'capture-card-v1.md'),
									itemId: null,
									message: 'capture-card-v1 prompt/schema are missing'
								}
							]
				);
			}
			return loaded.prompt;
		}
	};
}

/**
 * H-502 · Fuente/validación de `content/writing/genres.yaml` y API
 * `getContent().writingPlan.genres()`.
 *
 * H-502 lo incorpora a `content:validate` (+1 → 81). **No se redacta contenido
 * nuevo**: el archivo existente se valida y se expone (géneros/plantillas/
 * párrafos `{function, guide}`, `register` del género, `part`). Los chunks y
 * las estructuras C1 no se exponen aquí (ver `domain/writing-plan.ts`).
 * Sin BD, sin LLM, sin red; sin ítems/claves/PII.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import {
	WRITING_PLAN_GENRES,
	WRITING_PLAN_REGISTERS,
	type WritingPlanCatalog,
	type WritingPlanGenre,
	type WritingPlanParagraph,
	type WritingPlanRegister,
	type WritingPlanTemplate
} from '../domain/writing-plan';

export const WRITING_PLAN_CONTENT_RELATIVE = path.join('writing', 'genres.yaml');

export interface WritingPlanError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface WritingPlanLoad {
	catalog: WritingPlanCatalog | null;
	errors: WritingPlanError[];
	filesChecked: string[];
}

export interface WritingPlanContentSource {
	genres(): Promise<WritingPlanGenre[]>;
}

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
	return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function parseYaml(raw: string): unknown {
	return YAML.parse(raw) as unknown;
}

/**
 * Valida la forma de `writing/genres.yaml` (5 géneros; plantillas/párrafos
 * `function`/`guide`; register/part; email con plantillas formal e informal;
 * sin campos de ítems/claves/feedback). No cambia el contenido.
 */
export function validateWritingPlanContentFile(
	raw: string,
	file: string
): { catalog: WritingPlanCatalog | null; errors: WritingPlanError[] } {
	const errors: WritingPlanError[] = [];
	const push = (itemId: string | null, message: string): void => {
		errors.push({ file, itemId, message });
	};
	let parsed: unknown;
	try {
		parsed = parseYaml(raw);
	} catch (error) {
		push(null, `yaml: ${(error as Error).message}`);
		return { catalog: null, errors };
	}
	if (!isRecord(parsed)) {
		push(null, 'root: must be an object');
		return { catalog: null, errors };
	}
	const version = nonEmptyString(parsed.version);
	if (!version) push(null, 'version: must be a non-empty string');
	const status = nonEmptyString(parsed.status);
	if (!status) push(null, 'status: must be a non-empty string');
	if (!isRecord(parsed.genres)) {
		push(null, 'genres: must be an object');
		return { catalog: null, errors };
	}
	const genreKeys = Object.keys(parsed.genres);
	for (const key of genreKeys) {
		if (!(WRITING_PLAN_GENRES as readonly string[]).includes(key)) {
			push(key, 'genres: unknown genre');
		}
	}
	for (const genreKey of WRITING_PLAN_GENRES) {
		if (!(genreKey in parsed.genres)) {
			push(genreKey, 'genres: missing genre');
			continue;
		}
		const rawGenre = parsed.genres[genreKey];
		if (!isRecord(rawGenre)) {
			push(genreKey, 'genre: must be an object');
			continue;
		}
		for (const key of Object.keys(rawGenre)) {
			if (
				!['part', 'register', 'reader', 'purpose', 'conventions', 'templates', 'useful_functions'].includes(
					key
				)
			) {
				push(genreKey, `genre: unknown field "${key}"`);
			}
		}
		if (rawGenre.part !== 1 && rawGenre.part !== 2) {
			push(genreKey, 'part: must be 1 or 2');
		}
		if (!Array.isArray(rawGenre.register) || rawGenre.register.length === 0) {
			push(genreKey, 'register: must be a non-empty array');
		} else {
			const seen = new Set<string>();
			for (const register of rawGenre.register) {
				if (
					typeof register !== 'string' ||
					!(WRITING_PLAN_REGISTERS as readonly string[]).includes(register)
				) {
					push(genreKey, `register: invalid value ${String(register)}`);
				} else if (seen.has(register)) {
					push(genreKey, `register: duplicated ${register}`);
				} else {
					seen.add(register);
				}
			}
		}
		if (!nonEmptyString(rawGenre.reader)) push(genreKey, 'reader: must be a non-empty string');
		if (!nonEmptyString(rawGenre.purpose)) push(genreKey, 'purpose: must be a non-empty string');
		for (const field of ['conventions', 'useful_functions'] as const) {
			if (!Array.isArray(rawGenre[field]) || rawGenre[field].length === 0) {
				push(genreKey, `${field}: must be a non-empty array`);
			} else {
				for (const entry of rawGenre[field]) {
					if (!nonEmptyString(entry)) push(genreKey, `${field}: entries must be non-empty strings`);
				}
			}
		}
		if (!Array.isArray(rawGenre.templates) || rawGenre.templates.length === 0) {
			push(genreKey, 'templates: must be a non-empty array');
			continue;
		}
		const templateIds = new Set<string>();
		let formalTemplates = 0;
		let informalTemplates = 0;
		const rawTemplates = rawGenre.templates as unknown[];
		for (let index = 0; index < rawTemplates.length; index += 1) {
			const rawTemplate = rawTemplates[index];
			const itemId = `${genreKey}.templates[${index}]`;
			if (!isRecord(rawTemplate)) {
				push(itemId, 'template: must be an object');
				continue;
			}
			for (const key of Object.keys(rawTemplate)) {
				if (!['id', 'label', 'paragraphs'].includes(key)) {
					push(itemId, `template: unknown field "${key}"`);
				}
			}
			const id = nonEmptyString(rawTemplate.id);
			if (!id) push(itemId, 'id: must be a non-empty string');
			else if (templateIds.has(id)) push(itemId, `id: duplicated "${id}"`);
			else templateIds.add(id);
			if (!nonEmptyString(rawTemplate.label)) push(itemId, 'label: must be a non-empty string');
			if (id?.endsWith('-informal')) informalTemplates += 1;
			if (id?.endsWith('-formal')) formalTemplates += 1;
			if (!Array.isArray(rawTemplate.paragraphs) || rawTemplate.paragraphs.length === 0) {
				push(itemId, 'paragraphs: must be a non-empty array');
				continue;
			}
			const functions = new Set<string>();
			const rawParagraphs = rawTemplate.paragraphs as unknown[];
			for (let pIndex = 0; pIndex < rawParagraphs.length; pIndex += 1) {
				const rawParagraph = rawParagraphs[pIndex];
				const paragraphId = `${itemId}.paragraphs[${pIndex}]`;
				if (!isRecord(rawParagraph)) {
					push(paragraphId, 'paragraph: must be an object');
					continue;
				}
				for (const key of Object.keys(rawParagraph)) {
					if (!['function', 'guide'].includes(key)) {
						push(paragraphId, `paragraph: unknown field "${key}"`);
					}
				}
				const fn = nonEmptyString(rawParagraph.function);
				if (!fn) push(paragraphId, 'function: must be a non-empty string');
				else if (functions.has(fn)) push(paragraphId, `function: duplicated "${fn}"`);
				else functions.add(fn);
				if (!nonEmptyString(rawParagraph.guide)) {
					push(paragraphId, 'guide: must be a non-empty string');
				}
			}
		}
		if (genreKey === 'email_letter') {
			if (formalTemplates === 0) push(genreKey, 'templates: missing -formal template');
			if (informalTemplates === 0) push(genreKey, 'templates: missing -informal template');
		}
	}
	if (errors.length > 0) return { catalog: null, errors };
	const genres: WritingPlanGenre[] = WRITING_PLAN_GENRES.map((genreKey) => {
		const rawGenre = (parsed.genres as Record<string, Record<string, unknown>>)[genreKey];
		const templates: WritingPlanTemplate[] = (
			rawGenre.templates as Array<Record<string, unknown>>
		).map((template) => ({
			id: String(template.id),
			label: String(template.label),
			paragraphs: (template.paragraphs as Array<Record<string, unknown>>).map(
				(paragraph): WritingPlanParagraph => ({
					function: String(paragraph.function),
					guide: String(paragraph.guide)
				})
			)
		}));
		return {
			genre: genreKey,
			part: Number(rawGenre.part),
			register: (rawGenre.register as WritingPlanRegister[]).map((register) => register),
			templates
		};
	});
	return {
		catalog: { version: version as string, status: status as string, genres },
		errors
	};
}

export function loadWritingPlanContent(
	contentDir: string,
	displayFile: (absolutePath: string) => string = defaultDisplayFile
): WritingPlanLoad {
	const filePath = path.join(path.resolve(contentDir), WRITING_PLAN_CONTENT_RELATIVE);
	if (!fs.existsSync(filePath)) return { catalog: null, errors: [], filesChecked: [] };
	const file = displayFile(filePath);
	let raw: string;
	try {
		raw = fs.readFileSync(filePath, 'utf8');
	} catch {
		return {
			catalog: null,
			errors: [{ file, itemId: null, message: 'file is not readable' }],
			filesChecked: [file]
		};
	}
	const result = validateWritingPlanContentFile(raw, file);
	return { ...result, filesChecked: [file] };
}

/** Grupo opcional si falta el archivo (fixtures parciales); real = 81. */
export function validateWritingPlanContent(options: {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}): WritingPlanLoad {
	return loadWritingPlanContent(path.resolve(options.contentDir), options.displayFile);
}

export function createWritingPlanContentSource(options: {
	contentDir?: string;
} = {}): WritingPlanContentSource {
	const contentDir = path.resolve(options.contentDir ?? 'content');
	return {
		async genres(): Promise<WritingPlanGenre[]> {
			const loaded = loadWritingPlanContent(contentDir);
			if (!loaded.catalog) {
				const detail = loaded.errors.map((error) => error.message).join('; ');
				throw new Error(`writing-plan genres unavailable${detail ? `: ${detail}` : ''}`);
			}
			return loaded.catalog.genres;
		}
	};
}

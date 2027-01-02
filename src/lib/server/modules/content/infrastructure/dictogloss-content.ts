/** H-802 · carga/validación de C-13 (`content/dictogloss/dictogloss.yaml` + audio). */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import type { DictoglossContent, DictoglossContentText } from '$lib/shared/dictogloss';

export const DICTOGLOSS_RELATIVE = path.join('dictogloss', 'dictogloss.yaml');

export interface DictoglossContentError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface DictoglossValidation {
	content: DictoglossContent | null;
	errors: DictoglossContentError[];
	filesChecked: string[];
}

export interface DictoglossValidationOptions {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}

const statusSchema = z.enum(['draft', 'validated', 'retired']);
const targetSchema = z
	.object({
		kind: z.enum(['sense', 'frame']),
		id: z.string().trim().min(1).max(120)
	})
	.passthrough();
const textSchema = z
	.object({
		id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/).max(80),
		title: z.string().min(1).max(120).optional(),
		text: z.string().min(1).max(2000),
		targets: z.array(targetSchema).min(1).max(8),
		audio: z.string().min(1),
		wordCount: z.number().int().min(1).optional(),
		status: statusSchema,
		validated_by: z.string().min(1).nullable().optional(),
		validated_at: z.string().min(1).nullable().optional()
	})
	.passthrough();
const fileSchema = z
	.object({
		version: z.string().min(1),
		status: statusSchema,
		validated_by: z.string().min(1).optional(),
		validated_at: z.string().min(1).optional(),
		source: z.string().min(1).optional(),
		plays: z.number().int().min(1).max(3).optional(),
		max_plays: z.number().int().min(1).max(3).optional(),
		texts: z.array(textSchema).min(1)
	})
	.passthrough();

const AUDIO_PATH = /^audio\/[A-Za-z0-9][A-Za-z0-9._-]*\.(mp3|wav|m4a|ogg)$/;

export function wordCountOf(text: string): number {
	return text.trim().split(/\s+/).filter(Boolean).length;
}

function defaultDisplay(absolute: string): string {
	const relative = path.relative(process.cwd(), absolute);
	return (relative || absolute).replace(/\\/g, '/');
}

function pushIssues(errors: DictoglossContentError[], file: string, itemId: string | null, error: z.ZodError): void {
	for (const issue of error.issues) {
		const where = issue.path.length > 0 ? issue.path.join('.') : '(root)';
		errors.push({ file, itemId, message: `${where}: ${issue.message}` });
	}
}

/**
 * Grupo OPCIONAL en content:validate (sin C-13 devuelve content:null sin errores).
 * Targets: se valida forma/duplicados; la resolución contra catálogo PHaVE (DB)
 * y C-07 (content/functions/frames.yaml) se hace en runtime (`dictogloss.ts`);
 * un target inexistente invalida la ruta (404) y no se sirve. No hay catálogo
 * PHaVE offline en content/ para resolver sentidos en content:validate.
 * Si el YAML existe, cuenta el YAML y cada audio; validado exige ≥6 textos y
 * todos validated; draft permite parciales para desarrollo.
 */
/**
 * Resuelve IDs de target contra catálogos offline de content: sentidos PHaVE
 * en content/phave/encounters/band-*.yaml y marcos C-07 en
 * content/functions/frames.yaml. Si los catálogos no están (fixtures
 * parciales), no se exige resolución; con C-13 real sí se rechaza un ID
 * inexistente.
 */
function loadTargetCatalogs(contentDir: string): { senses: Set<string>; frames: Set<string> } {
	const senses = new Set<string>();
	const frames = new Set<string>();
	const encountersDir = path.join(contentDir, 'phave', 'encounters');
	try {
		for (const entry of fs.readdirSync(encountersDir)) {
			if (!/^band-\d+\.yaml$/.test(entry)) continue;
			const doc = YAML.parse(fs.readFileSync(path.join(encountersDir, entry), 'utf8')) as { cards?: Array<{ id?: unknown }> } | null;
			for (const card of doc?.cards ?? []) {
				if (typeof card?.id === 'string') senses.add(card.id);
			}
		}
	} catch {
		// Sin catálogo PHaVE offline (fixtures): no se exige resolución de sentidos.
	}
	try {
		const doc = YAML.parse(fs.readFileSync(path.join(contentDir, 'functions', 'frames.yaml'), 'utf8')) as { frames?: Array<{ id?: unknown }> } | null;
		for (const frame of doc?.frames ?? []) {
			if (typeof frame?.id === 'string') frames.add(frame.id);
		}
	} catch {
		// Sin catálogo C-07 offline (fixtures): no se exige resolución de marcos.
	}
	return { senses, frames };
}

export function validateDictoglossContent(options: DictoglossValidationOptions): DictoglossValidation {
	const { contentDir } = options;
	const displayFile = options.displayFile ?? defaultDisplay;
	const yamlPath = path.join(contentDir, DICTOGLOSS_RELATIVE);
	const yamlDisplay = displayFile(yamlPath);
	const errors: DictoglossContentError[] = [];
	const filesChecked: string[] = [];
	if (!fs.existsSync(yamlPath)) return { content: null, errors, filesChecked };
	filesChecked.push(yamlDisplay);
	let doc: unknown;
	try {
		doc = YAML.parse(fs.readFileSync(yamlPath, 'utf8'));
	} catch {
		errors.push({ file: yamlDisplay, itemId: null, message: 'file: invalid YAML' });
		return { content: null, errors, filesChecked };
	}
	const parsed = fileSchema.safeParse(doc);
	if (!parsed.success) {
		pushIssues(errors, yamlDisplay, null, parsed.error);
		return { content: null, errors, filesChecked };
	}
	const data = parsed.data;
	const seenIds = new Set<string>();
	const targetCatalogs = loadTargetCatalogs(contentDir);
	const texts: DictoglossContentText[] = [];
	for (let index = 0; index < data.texts.length; index += 1) {
		const raw = data.texts[index];
		const itemId = raw.id || `texts[${index}]`;
		if (seenIds.has(raw.id)) {
			errors.push({ file: yamlDisplay, itemId, message: 'id: duplicate text id' });
		}
		seenIds.add(raw.id);
		const words = wordCountOf(raw.text);
		if (words < 60 || words > 120) {
			errors.push({ file: yamlDisplay, itemId, message: `text: must be 60-120 words (found ${words})` });
		}
		if (raw.wordCount !== undefined && raw.wordCount !== words) {
			errors.push({ file: yamlDisplay, itemId, message: `wordCount: expected ${words}, found ${raw.wordCount}` });
		}
		const seenTargets = new Set<string>();
		for (const target of raw.targets) {
			const key = `${target.kind}:${target.id}`;
			if (seenTargets.has(key)) {
				errors.push({ file: yamlDisplay, itemId, message: `targets: duplicate ${target.kind} target` });
			}
			seenTargets.add(key);
			if (target.kind === 'sense' && targetCatalogs.senses.size > 0 && !targetCatalogs.senses.has(target.id)) {
				errors.push({ file: yamlDisplay, itemId, message: `targets: sense "${target.id}" does not exist in PHaVE (C-08)` });
			} else if (target.kind === 'frame' && targetCatalogs.frames.size > 0 && !targetCatalogs.frames.has(target.id)) {
				errors.push({ file: yamlDisplay, itemId, message: `targets: frame "${target.id}" does not exist in C-07` });
			}
		}
		if (!AUDIO_PATH.test(raw.audio)) {
			errors.push({ file: yamlDisplay, itemId, message: 'audio: must match audio/<id>.(mp3|wav|m4a|ogg)' });
		} else {
			const audioPath = path.join(contentDir, 'dictogloss', raw.audio);
			const audioDisplay = displayFile(audioPath);
			if (!fs.existsSync(audioPath)) {
				errors.push({ file: yamlDisplay, itemId, message: 'audio: file is missing' });
			} else {
				filesChecked.push(audioDisplay);
			}
		}
		if (raw.status === 'validated') {
			if (!raw.validated_by) errors.push({ file: yamlDisplay, itemId, message: 'validated_by: is required when status is validated' });
			if (!raw.validated_at) errors.push({ file: yamlDisplay, itemId, message: 'validated_at: is required when status is validated' });
		}
		texts.push({
			id: raw.id,
			...(raw.title ? { title: raw.title } : {}),
			text: raw.text,
			targets: raw.targets.map((target) => ({ kind: target.kind, id: target.id })),
			audio: raw.audio,
			wordCount: words,
			status: raw.status,
			validated_by: raw.validated_by ?? null,
			validated_at: raw.validated_at ?? null
		});
	}
	if (data.status === 'validated') {
		// r5 muestra validated_by/at por texto; ux puede añadirlos también en la
		// raíz. Aceptamos raíz O todos los textos validados con sus campos.
		const validatedTexts = texts.filter((text) => text.status === 'validated');
		const textsHaveProvenance = validatedTexts.every((text) => Boolean(text.validated_by && text.validated_at));
		if (!data.validated_by && !textsHaveProvenance) {
			errors.push({ file: yamlDisplay, itemId: null, message: 'validated_by: is required when status is validated (root or every validated text)' });
		}
		if (!data.validated_at && !textsHaveProvenance) {
			errors.push({ file: yamlDisplay, itemId: null, message: 'validated_at: is required when status is validated (root or every validated text)' });
		}
		if (validatedTexts.length < 6) {
			errors.push({ file: yamlDisplay, itemId: null, message: 'texts: validated requires at least 6 validated texts (C-13)' });
		}
	}
	const content: DictoglossContent = {
		version: data.version,
		status: data.status,
		...(data.validated_by ? { validated_by: data.validated_by } : {}),
		...(data.validated_at ? { validated_at: data.validated_at } : {}),
		...(data.source ? { source: data.source } : {}),
		...(data.plays ? { plays: data.plays } : {}),
		...(data.max_plays ? { max_plays: data.max_plays } : {}),
		texts
	};
	return errors.length === 0 ? { content, errors, filesChecked } : { content: null, errors, filesChecked };
}

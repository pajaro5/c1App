/**
 * H-801 · Carga/validación de `content/listening-bank/listening-bank.yaml`
 * (C-12, Listening auténtico: Parts 1, 3 y 4).
 *
 * - Grupo OPCIONAL en `content:validate` (si falta, los fixtures parciales
 *   siguen pasando), como `listening-practice` (H-321). El loader de la app usa
 *   el mismo validador.
 * - Formas del contenido: Parts 1 y 3 traen `items` (prompt/options/answer/
 *   explanation/subskill/difficulty); Part 4 trae `tasks` con 8 opciones y un
 *   array `answers` de 5 (una por hablante). En Part 4 **no hay** explanation ni
 *   difficulty: el validador no los exige ni los inventa.
 * - Validado exige 12 extractos (C-12) y todos los ítems/tareas `validated`;
 *   un fixture en `draft` puede ser parcial (2 extractos o más) para desarrollo.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';

export const LISTENING_BANK_RELATIVE = path.join('listening-bank', 'listening-bank.yaml');

export interface ListeningBankError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface ListeningBankVoice {
	speaker: string;
	name?: string;
	description?: string;
}

export interface ListeningBankScriptLine {
	speaker: string;
	text: string;
}

export interface ListeningBankItem {
	id: string;
	subskill: string;
	difficulty: number;
	prompt: string;
	options: string[];
	answer: number;
	explanation: string;
	status: 'draft' | 'validated' | 'retired';
}

export interface ListeningBankTask {
	id: string;
	subskill: string;
	prompt: string;
	options: string[];
	answers: number[];
	status: 'draft' | 'validated' | 'retired';
}

export interface ListeningBankExtract {
	id: string;
	part: number;
	variety: string;
	voices: ListeningBankVoice[];
	context: string;
	audio: string;
	script: ListeningBankScriptLine[];
	items: ListeningBankItem[];
	tasks: ListeningBankTask[];
}

export interface ListeningBankContent {
	version: string;
	status: 'draft' | 'validated' | 'retired';
	validated_by?: string;
	validated_at?: string;
	source?: string;
	plays: number;
	extracts: ListeningBankExtract[];
}

export interface ListeningBankValidation {
	content: ListeningBankContent | null;
	errors: ListeningBankError[];
	filesChecked: string[];
}

export interface ListeningBankValidationOptions {
	contentDir: string;
	displayFile?: (absolutePath: string) => string;
}

const statusSchema = z.enum(['draft', 'validated', 'retired']);
const voiceSchema = z
	.object({
		speaker: z.string().min(1),
		name: z.string().min(1).optional(),
		description: z.string().min(1).optional()
	})
	.passthrough();
const scriptLineSchema = z
	.object({
		speaker: z.string().min(1),
		text: z.string().min(1)
	})
	.passthrough();
const itemSchema = z
	.object({
		id: z.string().min(1),
		subskill: z.string().min(1),
		difficulty: z.number().int().min(1).max(3),
		prompt: z.string().min(1),
		options: z.array(z.string().min(1)).length(4),
		answer: z.number().int().min(0).max(3),
		explanation: z.string().min(1),
		status: statusSchema
	})
	.passthrough();
const taskSchema = z
	.object({
		id: z.string().min(1),
		subskill: z.string().min(1),
		prompt: z.string().min(1),
		options: z.array(z.string().min(1)).length(8),
		answers: z.array(z.number().int().min(0).max(7)).length(5),
		status: statusSchema
	})
	.passthrough();
const extractSchema = z
	.object({
		id: z.string().min(1),
		part: z.number().int().refine((part) => part === 1 || part === 3 || part === 4, {
			message: 'must be 1, 3 or 4'
		}),
		variety: z.string().min(1),
		voices: z.array(voiceSchema).min(1),
		context: z.string().min(1),
		audio: z.string().min(1),
		script: z.array(scriptLineSchema).min(1),
		items: z.array(z.unknown()).optional(),
		tasks: z.array(z.unknown()).optional()
	})
	.passthrough();
const fileSchema = z
	.object({
		version: z.string().min(1),
		status: statusSchema,
		validated_by: z.string().min(1).optional(),
		validated_at: z.union([z.string().min(1), z.date()]).optional(),
		source: z.string().min(1).optional(),
		plays: z.number().int().min(1).max(2),
		extracts: z.array(extractSchema).min(1)
	})
	.passthrough();

const AUDIO_PATH = /^audio\/[A-Za-z0-9][A-Za-z0-9._-]*\.(mp3|wav|m4a|ogg)$/;
const EXTRACT_ID = /^[A-Z0-9][A-Z0-9_-]*$/;

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pushZodIssues(
	errors: ListeningBankError[],
	file: string,
	itemId: string | null,
	error: z.ZodError
): void {
	for (const issue of error.issues) {
		const where = issue.path.length > 0 ? issue.path.join('.') : '(root)';
		errors.push({ file, itemId, message: `${where}: ${issue.message}` });
	}
}

/**
 * Valida el YAML de C-12. Si el archivo no existe devuelve `content: null` sin
 * errores (grupo opcional en fixtures parciales de `content:validate`).
 */
export function validateListeningBankContent(
	options: ListeningBankValidationOptions
): ListeningBankValidation {
	const { contentDir } = options;
	const displayFile = options.displayFile ?? defaultDisplayFile;
	const yamlPath = path.join(contentDir, LISTENING_BANK_RELATIVE);
	const yamlDisplay = displayFile(yamlPath);
	const errors: ListeningBankError[] = [];
	const filesChecked: string[] = [];

	if (!fs.existsSync(yamlPath)) {
		return { content: null, errors, filesChecked };
	}
	filesChecked.push(yamlDisplay);
	let doc: unknown;
	try {
		doc = YAML.parse(fs.readFileSync(yamlPath, 'utf8'));
	} catch {
		errors.push({ file: yamlDisplay, itemId: null, message: 'file: invalid YAML' });
		return { content: null, errors, filesChecked };
	}
	if (!isRecord(doc)) {
		errors.push({ file: yamlDisplay, itemId: null, message: 'file: must be a YAML mapping' });
		return { content: null, errors, filesChecked };
	}

	const parsed = fileSchema.safeParse(doc);
	if (!parsed.success) {
		pushZodIssues(errors, yamlDisplay, null, parsed.error);
	}
	if (doc.status === 'validated') {
		if (!doc.validated_by) {
			errors.push({
				file: yamlDisplay,
				itemId: null,
				message: 'validated_by: is required when status is "validated"'
			});
		}
		if (!doc.validated_at) {
			errors.push({
				file: yamlDisplay,
				itemId: null,
				message: 'validated_at: is required when status is "validated"'
			});
		}
	}

	const rawExtracts = Array.isArray(doc.extracts) ? doc.extracts : [];
	const validated = doc.status === 'validated';
	if (validated && rawExtracts.length !== 12) {
		errors.push({
			file: yamlDisplay,
			itemId: null,
			message: `extracts: C-12 validated content has 12 extracts (found ${rawExtracts.length})`
		});
	}

	const seenExtractIds = new Set<string>();
	const seenQuestionIds = new Set<string>();
	const extracts: ListeningBankExtract[] = [];

	for (let extractIndex = 0; extractIndex < rawExtracts.length; extractIndex += 1) {
		const rawExtract: unknown = rawExtracts[extractIndex];
		const extractId =
			isRecord(rawExtract) && typeof rawExtract.id === 'string' && rawExtract.id.trim()
				? rawExtract.id.trim()
				: `extracts[${extractIndex}]`;
		const extractParsed = extractSchema.safeParse(rawExtract);
		if (!extractParsed.success) {
			pushZodIssues(errors, yamlDisplay, extractId, extractParsed.error);
			continue;
		}
		const extract = extractParsed.data;
		if (!EXTRACT_ID.test(extract.id)) {
			errors.push({
				file: yamlDisplay,
				itemId: extract.id,
				message: 'id: use uppercase letters, digits, - or _'
			});
		}
		if (seenExtractIds.has(extract.id)) {
			errors.push({ file: yamlDisplay, itemId: extract.id, message: 'id: duplicate extract id' });
		}
		seenExtractIds.add(extract.id);

		if (!AUDIO_PATH.test(extract.audio)) {
			errors.push({
				file: yamlDisplay,
				itemId: extract.id,
				message: 'audio: must be a file under audio/ (.mp3, .wav, .m4a or .ogg)'
			});
		} else {
			const audioPath = path.join(contentDir, 'listening-bank', extract.audio);
			filesChecked.push(displayFile(audioPath));
			const ok = (() => {
				try {
					const stat = fs.statSync(audioPath);
					return stat.isFile() && stat.size > 0;
				} catch {
					return false;
				}
			})();
			if (!ok) {
				errors.push({
					file: yamlDisplay,
					itemId: extract.id,
					message: 'audio: file not found or empty under content/listening-bank/audio'
				});
			}
		}

		const rawItems = Array.isArray(extract.items) ? extract.items : [];
		const rawTasks = Array.isArray(extract.tasks) ? extract.tasks : [];
		if (extract.part === 4) {
			if (rawItems.length > 0) {
				errors.push({
					file: yamlDisplay,
					itemId: extract.id,
					message: 'part 4: uses tasks (not items)'
				});
			}
			if (rawTasks.length === 0) {
				errors.push({
					file: yamlDisplay,
					itemId: extract.id,
					message: 'part 4: needs at least one task'
				});
			}
		} else {
			if (rawTasks.length > 0) {
				errors.push({
					file: yamlDisplay,
					itemId: extract.id,
					message: `part ${extract.part}: uses items (not tasks)`
				});
			}
			if (rawItems.length === 0) {
				errors.push({
					file: yamlDisplay,
					itemId: extract.id,
					message: `part ${extract.part}: needs at least one item`
				});
			}
		}

		const items: ListeningBankItem[] = [];
		for (let itemIndex = 0; itemIndex < rawItems.length; itemIndex += 1) {
			const rawItem: unknown = rawItems[itemIndex];
			const itemId =
				isRecord(rawItem) && typeof rawItem.id === 'string' && rawItem.id.trim()
					? rawItem.id.trim()
					: `items[${itemIndex}]`;
			const itemParsed = itemSchema.safeParse(rawItem);
			if (!itemParsed.success) {
				pushZodIssues(errors, yamlDisplay, itemId, itemParsed.error);
				continue;
			}
			const item = itemParsed.data;
			if (seenQuestionIds.has(item.id)) {
				errors.push({ file: yamlDisplay, itemId: item.id, message: 'id: duplicate item/task id' });
			}
			seenQuestionIds.add(item.id);
			if (!item.id.startsWith(`${extract.id}-`)) {
				errors.push({
					file: yamlDisplay,
					itemId: item.id,
					message: `id: prefix with ${extract.id}-`
				});
			}
			if (!new RegExp(`^L${extract.part}\\.[A-Z0-9_]+$`).test(item.subskill)) {
				errors.push({
					file: yamlDisplay,
					itemId: item.id,
					message: `subskill: must be an L${extract.part}.* code`
				});
			}
			if (validated && item.status !== 'validated') {
				errors.push({
					file: yamlDisplay,
					itemId: item.id,
					message: 'status: item must be "validated" in validated content'
				});
			}
			if (new Set(item.options).size !== item.options.length) {
				errors.push({ file: yamlDisplay, itemId: item.id, message: 'options: must be unique' });
			}
			items.push({
				id: item.id,
				subskill: item.subskill,
				difficulty: item.difficulty,
				prompt: item.prompt,
				options: item.options,
				answer: item.answer,
				explanation: item.explanation,
				status: item.status
			});
		}

		const tasks: ListeningBankTask[] = [];
		for (let taskIndex = 0; taskIndex < rawTasks.length; taskIndex += 1) {
			const rawTask: unknown = rawTasks[taskIndex];
			const taskId =
				isRecord(rawTask) && typeof rawTask.id === 'string' && rawTask.id.trim()
					? rawTask.id.trim()
					: `tasks[${taskIndex}]`;
			const taskParsed = taskSchema.safeParse(rawTask);
			if (!taskParsed.success) {
				pushZodIssues(errors, yamlDisplay, taskId, taskParsed.error);
				continue;
			}
			const task = taskParsed.data;
			if (seenQuestionIds.has(task.id)) {
				errors.push({ file: yamlDisplay, itemId: task.id, message: 'id: duplicate item/task id' });
			}
			seenQuestionIds.add(task.id);
			if (!new RegExp(`^L${extract.part}\\.[A-Z0-9_]+$`).test(task.subskill)) {
				errors.push({
					file: yamlDisplay,
					itemId: task.id,
					message: `subskill: must be an L${extract.part}.* code`
				});
			}
			if (validated && task.status !== 'validated') {
				errors.push({
					file: yamlDisplay,
					itemId: task.id,
					message: 'status: task must be "validated" in validated content'
				});
			}
			if (new Set(task.options).size !== task.options.length) {
				errors.push({ file: yamlDisplay, itemId: task.id, message: 'options: must be unique' });
			}
			tasks.push({
				id: task.id,
				subskill: task.subskill,
				prompt: task.prompt,
				options: task.options,
				answers: task.answers,
				status: task.status
			});
		}

		extracts.push({
			id: extract.id,
			part: extract.part,
			variety: extract.variety,
			voices: extract.voices.map((voice) => ({
				speaker: voice.speaker,
				...(voice.name ? { name: voice.name } : {}),
				...(voice.description ? { description: voice.description } : {})
			})),
			context: extract.context,
			audio: extract.audio,
			script: extract.script.map((line) => ({ speaker: line.speaker, text: line.text })),
			items,
			tasks
		});
	}

	if (errors.length > 0 || !parsed.success) {
		return { content: null, errors, filesChecked };
	}
	return {
		content: {
			version: parsed.data.version,
			status: parsed.data.status,
			validated_by: parsed.data.validated_by,
			validated_at:
				parsed.data.validated_at instanceof Date
					? parsed.data.validated_at.toISOString()
					: parsed.data.validated_at,
			source: parsed.data.source,
			plays: parsed.data.plays,
			extracts
		},
		errors,
		filesChecked
	};
}

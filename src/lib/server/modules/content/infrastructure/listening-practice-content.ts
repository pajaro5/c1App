/**
 * H-321 · Carga/validación de `content/listening-practice/listening-practice.yaml`
 * (práctica de Listening de las tareas guiadas; C-10/H-321).
 *
 * - Contenido NUEVO, no es el banco de la evaluación (`placement/listening.yaml`
 *   no se toca): extractos con guion original; Part 1/3 con 2 preguntas de
 *   opción múltiple cada uno y Part 2 (nota DEV 43) con exactamente 8 frases de
 *   hueco (`prompt` con `___`, `accepted` 1–4 variantes); audio local en
 *   `content/listening-practice/audio/`.
 * - El YAML no se reescribe. `content:validate` lo incluye como grupo opcional
 *   (si falta, los fixtures parciales siguen pasando) y suma el YAML + sus
 *   audios a `filesChecked`; el loader de la app usa el mismo validador.
 * - Las claves (`answer`, `accepted`, `explanation`) y el guion (`script`) no
 *   salen de aquí hacia el cliente: la ruta de H-321 los filtra y solo entrega
 *   la corrección tras responder y la transcripción al terminar.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';

export const LISTENING_PRACTICE_RELATIVE = path.join(
	'listening-practice',
	'listening-practice.yaml'
);

export interface ListeningPracticeError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface ListeningPracticeVoice {
	speaker: string;
	name?: string;
	description?: string;
}

export interface ListeningPracticeScriptLine {
	speaker: string;
	text: string;
}

interface ListeningPracticeItemBase {
	id: string;
	subskill: string;
	difficulty: number;
	prompt: string;
	explanation: string;
	status: 'draft' | 'validated' | 'retired';
}

/** Part 1/3: una pregunta de opción múltiple (4 opciones + índice). */
export interface ListeningPracticeChoiceItem extends ListeningPracticeItemBase {
	kind: 'choice';
	options: string[];
	answer: number;
}

/**
 * Part 2: una frase con un hueco; `accepted` son 1–4 variantes aceptadas
 * (la primera es la canónica) y nunca salen hacia el cliente.
 */
export interface ListeningPracticeGapItem extends ListeningPracticeItemBase {
	kind: 'gap';
	accepted: string[];
}

export type ListeningPracticeItem = ListeningPracticeChoiceItem | ListeningPracticeGapItem;

export interface ListeningPracticeExtract {
	id: string;
	guided_task: string;
	part: number;
	variety: string;
	voices: ListeningPracticeVoice[];
	context: string;
	audio: string;
	script: ListeningPracticeScriptLine[];
	items: ListeningPracticeItem[];
}

export interface ListeningPracticeContent {
	version: string;
	status: 'draft' | 'validated' | 'retired';
	validated_by?: string;
	validated_at?: string;
	source?: string;
	plays: number;
	extracts: ListeningPracticeExtract[];
}

export interface ListeningPracticeValidation {
	content: ListeningPracticeContent | null;
	errors: ListeningPracticeError[];
	filesChecked: string[];
}

export interface ListeningPracticeValidationOptions {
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
const choiceItemSchema = z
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
const gapItemSchema = z
	.object({
		id: z.string().min(1),
		subskill: z.string().min(1),
		difficulty: z.number().int().min(1).max(3),
		prompt: z.string().min(1),
		accepted: z.array(z.string().min(1)).min(1).max(4),
		explanation: z.string().min(1),
		status: statusSchema
	})
	.passthrough();
const extractSchema = z
	.object({
		id: z.string().min(1),
		guided_task: z.string().min(1),
		part: z.number().int().min(1).max(4),
		variety: z.string().min(1),
		voices: z.array(voiceSchema).min(1),
		context: z.string().min(1),
		audio: z.string().min(1),
		script: z.array(scriptLineSchema).min(1),
		items: z.array(z.unknown())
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

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return (relative || absolutePath).replace(/\\/g, '/');
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pushZodIssues(
	errors: ListeningPracticeError[],
	file: string,
	itemId: string | null,
	error: z.ZodError
): void {
	for (const issue of error.issues) {
		const where = issue.path.length > 0 ? issue.path.join('.') : '(root)';
		errors.push({ file, itemId, message: `${where}: ${issue.message}` });
	}
}

function guidedTaskIds(contentDir: string): Set<string> | null {
	const file = path.join(contentDir, 'guided-tasks', 'guided-tasks.yaml');
	if (!fs.existsSync(file)) return null;
	try {
		const parsed: unknown = YAML.parse(fs.readFileSync(file, 'utf8'));
		if (!isRecord(parsed) || !Array.isArray(parsed.tasks)) return null;
		const ids = new Set<string>();
		for (const task of parsed.tasks) {
			if (isRecord(task) && typeof task.id === 'string' && task.id.trim()) {
				ids.add(task.id.trim());
			}
		}
		return ids;
	} catch {
		return null;
	}
}

/**
 * Valida el YAML nuevo. Si el archivo no existe devuelve `content: null` sin
 * errores (grupo opcional en fixtures parciales de content:validate).
 */
export function validateListeningPracticeContent(
	options: ListeningPracticeValidationOptions
): ListeningPracticeValidation {
	const { contentDir } = options;
	const displayFile = options.displayFile ?? defaultDisplayFile;
	const yamlPath = path.join(contentDir, LISTENING_PRACTICE_RELATIVE);
	const yamlDisplay = displayFile(yamlPath);
	const errors: ListeningPracticeError[] = [];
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
	const knownGuidedTasks = guidedTaskIds(contentDir);
	const seenExtractIds = new Set<string>();
	const seenGuidedTasks = new Set<string>();
	const seenItemIds = new Set<string>();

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
		if (!/^[A-Z0-9][A-Z0-9_-]*$/.test(extract.id)) {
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

		if (seenGuidedTasks.has(extract.guided_task)) {
			errors.push({
				file: yamlDisplay,
				itemId: extract.id,
				message: 'guided_task: duplicate guided task mapping'
			});
		}
		seenGuidedTasks.add(extract.guided_task);
		if (knownGuidedTasks && !knownGuidedTasks.has(extract.guided_task)) {
			errors.push({
				file: yamlDisplay,
				itemId: extract.id,
				message: 'guided_task: must reference a task in content/guided-tasks/guided-tasks.yaml'
			});
		}

		if (!AUDIO_PATH.test(extract.audio)) {
			errors.push({
				file: yamlDisplay,
				itemId: extract.id,
				message: 'audio: must be a file under audio/ (.mp3, .wav, .m4a or .ogg)'
			});
		} else {
			const audioPath = path.join(contentDir, 'listening-practice', extract.audio);
			const audioDisplay = displayFile(audioPath);
			filesChecked.push(audioDisplay);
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
					message: 'audio: file not found or empty under content/listening-practice/audio'
				});
			}
		}

		const isPart2 = extract.part === 2;
		const expectedCount = isPart2 ? 8 : 2;
		if (extract.items.length !== expectedCount) {
			errors.push({
				file: yamlDisplay,
				itemId: extract.id,
				message: isPart2
					? 'items: Part 2 practice extracts must have exactly 8 gap answers'
					: 'items: H-321 practice extracts have exactly 2 questions'
			});
		}
		for (let itemIndex = 0; itemIndex < extract.items.length; itemIndex += 1) {
			const rawItem: unknown = extract.items[itemIndex];
			const itemId =
				isRecord(rawItem) && typeof rawItem.id === 'string' && rawItem.id.trim()
					? rawItem.id.trim()
					: `items[${itemIndex}]`;
			if (isRecord(rawItem)) {
				if (isPart2 && ('options' in rawItem || 'answer' in rawItem)) {
					errors.push({
						file: yamlDisplay,
						itemId,
						message: 'Part 2 gaps: must not include options or answer'
					});
				}
				if (!isPart2 && 'accepted' in rawItem) {
					errors.push({
						file: yamlDisplay,
						itemId,
						message: 'Part 1/3 questions: must not include accepted'
					});
				}
			}
			const itemParsed = (isPart2 ? gapItemSchema : choiceItemSchema).safeParse(rawItem);
			if (!itemParsed.success) {
				pushZodIssues(errors, yamlDisplay, itemId, itemParsed.error);
				continue;
			}
			const item = itemParsed.data;
			if (seenItemIds.has(item.id)) {
				errors.push({ file: yamlDisplay, itemId: item.id, message: 'id: duplicate item id' });
			}
			seenItemIds.add(item.id);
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
			if (isPart2) {
				const gapItem = item as z.infer<typeof gapItemSchema>;
				const gaps = gapItem.prompt.match(/_{3,}/g) ?? [];
				if (gaps.length !== 1) {
					errors.push({
						file: yamlDisplay,
						itemId: gapItem.id,
						message: 'prompt: must contain exactly one gap of three or more underscores'
					});
				}
				for (const canonical of gapItem.accepted) {
					const trimmed = canonical.trim();
					const words = trimmed === '' ? [] : trimmed.split(/\s+/);
					if (trimmed === '' || words.length < 1 || words.length > 5) {
						errors.push({
							file: yamlDisplay,
							itemId: gapItem.id,
							message: 'accepted: each answer must have 1 to 5 words'
						});
						break;
					}
				}
			} else {
				const choiceItem = item as z.infer<typeof choiceItemSchema>;
				if (new Set(choiceItem.options).size !== choiceItem.options.length) {
					errors.push({
						file: yamlDisplay,
						itemId: choiceItem.id,
						message: 'options: must be unique'
					});
				}
			}
		}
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
			extracts: parsed.data.extracts.map((extract) => ({
				...extract,
				items: extract.items.map((rawItem) => {
					const base =
						typeof rawItem === 'object' && rawItem !== null
							? (rawItem as Record<string, unknown>)
							: {};
					return {
						...base,
						kind: extract.part === 2 ? 'gap' : 'choice'
					} as unknown as ListeningPracticeItem;
				})
			}))
		},
		errors,
		filesChecked
	};
}

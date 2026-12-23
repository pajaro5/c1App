/**
 * Validación de `content/` con Zod (ADR-033; H-103, RN-65/RN-66).
 *
 * Alcance de R1 (C-01, C-02 placement y C-03):
 * - `content/exam-parts.yaml` (deriva las partes: RUE1…8, W1, W2, L1…4, S1…4, S)
 * - `content/subskills/subskills.yaml` (taxonomía C-03)
 * - los 8 `content/placement/*.yaml` (evaluación inicial C-01/C-02)
 *
 * NO valida bank/, anchors/, rubrics/, prompts/, strategies/, functions/,
 * grammar/, etc. (son de otras historias; ver `modules/content/README.md`).
 *
 * Reglas de ExamTarget (ontología §2):
 * - Todo ítem tiene exactamente una parte y al menos una subdestreza.
 * - La subdestreza existe en C-03, está `validated` y pertenece a esa parte
 *   (`RUE3.NEG` → `RUE3`). En Speaking se admiten las transversales `S.*`.
 * - Subskill de otra parte: mensaje exacto `subskill <code> does not belong to <PART>`.
 * - El archivo y el id del ítem acompañan siempre al error.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';

export interface ContentValidationError {
	/** Ruta mostrada (relativa al repo si es posible). */
	file: string;
	/** Id del ítem afectado; null en errores de archivo/cabecera. */
	itemId: string | null;
	message: string;
}

export interface ContentValidationResult {
	errors: ContentValidationError[];
	filesChecked: string[];
}

export interface ValidateContentOptions {
	/** Raíz para mostrar rutas relativas (por defecto, cwd). */
	displayRoot?: string;
}

type Paper = 'reading_use_of_english' | 'writing' | 'listening' | 'speaking';
type ScoreSection = 'reading' | 'use_of_english' | 'writing' | 'listening' | 'speaking';
type ItemStatus = 'draft' | 'validated' | 'retired';

interface ExamPartDef {
	code: string;
	paper: Paper;
	part: number | null;
	scoreSection: ScoreSection;
	label: string;
}

interface SubskillDef {
	code: string;
	paper: Paper;
	part: number | null;
	scoreSection: ScoreSection;
	status: ItemStatus;
	partCode: string;
}

interface ValidationContext {
	examParts: Map<string, ExamPartDef>;
	subskills: Map<string, SubskillDef>;
}

const PAPER_VALUES = ['reading_use_of_english', 'writing', 'listening', 'speaking'] as const;
const SCORE_SECTIONS = ['reading', 'use_of_english', 'writing', 'listening', 'speaking'] as const;
const SELF_ASSESSMENT_SKILLS = [
	'reading',
	'use_of_english',
	'writing',
	'listening',
	'speaking'
] as const;
const SELF_ASSESSMENT_LABELS = ['Not yet', 'With difficulty', 'Quite well', 'Easily'] as const;

const statusSchema = z.enum(['draft', 'validated', 'retired']);

const headerSchema = z.object({
	version: z.string().min(1),
	status: statusSchema,
	validated_by: z.string().min(1).optional(),
	validated_at: z.union([z.string().min(1), z.date()]).optional()
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

function pushZodIssues(
	errors: ContentValidationError[],
	file: string,
	itemId: string | null,
	error: z.ZodError
): void {
	for (const issue of error.issues) {
		const where = issue.path.length > 0 ? issue.path.join('.') : '(root)';
		errors.push({ file, itemId, message: `${where}: ${issue.message}` });
	}
}

/** `content/exam-parts.yaml` · id · mensaje (o sin id en errores de archivo). */
export function formatContentValidationError(error: ContentValidationError): string {
	return error.itemId
		? `${error.file} · ${error.itemId} · ${error.message}`
		: `${error.file} · ${error.message}`;
}

// ---------------------------------------------------------------------------
// exam-parts.yaml
// ---------------------------------------------------------------------------

const examPartSchema = z.object({
	part: z.number().int().min(1),
	task: z.string().min(1),
	score_section: z.string().min(1).optional()
});

const EXAM_PART_SECTIONS: Array<{
	key: keyof ExamPartsSections;
	paper: Paper;
	codePrefix: string;
	expectedParts: number[];
}> = [
	{
		key: 'reading_and_use_of_english',
		paper: 'reading_use_of_english',
		codePrefix: 'RUE',
		expectedParts: [1, 2, 3, 4, 5, 6, 7, 8]
	},
	{ key: 'writing', paper: 'writing', codePrefix: 'W', expectedParts: [1, 2] },
	{ key: 'listening', paper: 'listening', codePrefix: 'L', expectedParts: [1, 2, 3, 4] },
	{ key: 'speaking', paper: 'speaking', codePrefix: 'S', expectedParts: [1, 2, 3, 4] }
];

interface ExamPartsSections {
	reading_and_use_of_english?: unknown;
	writing?: unknown;
	listening?: unknown;
	speaking?: unknown;
}

function collectExamParts(
	doc: unknown,
	file: string,
	errors: ContentValidationError[],
	out: Map<string, ExamPartDef>
): void {
	// Parte transversal de Speaking (criterios S.*): no está en exam-parts.yaml.
	out.set('S', {
		code: 'S',
		paper: 'speaking',
		part: null,
		scoreSection: 'speaking',
		label: 'Speaking · assessment criteria'
	});

	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return;
	}
	const header = headerSchema.safeParse(doc);
	if (!header.success) {
		pushZodIssues(errors, file, null, header.error);
	} else if (header.data.status === 'validated') {
		if (!header.data.validated_by) {
			errors.push({
				file,
				itemId: null,
				message: 'validated_by: is required when status is "validated"'
			});
		}
		if (!header.data.validated_at) {
			errors.push({
				file,
				itemId: null,
				message: 'validated_at: is required when status is "validated"'
			});
		}
	}

	const sections = doc.sections;
	if (!isRecord(sections)) {
		errors.push({ file, itemId: null, message: 'sections: must be a mapping' });
		return;
	}

	for (const spec of EXAM_PART_SECTIONS) {
		const section = sections[spec.key];
		if (!isRecord(section)) {
			errors.push({
				file,
				itemId: null,
				message: `sections.${spec.key}: is required`
			});
			continue;
		}
		const parts = section.parts;
		if (!Array.isArray(parts)) {
			errors.push({
				file,
				itemId: null,
				message: `sections.${spec.key}.parts: must be an array`
			});
			continue;
		}
		const seenParts = new Map<number, number>();
		for (let index = 0; index < parts.length; index += 1) {
			const parsed = examPartSchema.safeParse(parts[index]);
			const label = `sections.${spec.key}.parts[${index}]`;
			if (!parsed.success) {
				pushZodIssues(errors, file, null, parsed.error);
				continue;
			}
			const partNo = parsed.data.part;
			if (!spec.expectedParts.includes(partNo)) {
				errors.push({
					file,
					itemId: null,
					message: `${label}.part: unexpected part ${partNo} for ${spec.key}`
				});
				continue;
			}
			if (seenParts.has(partNo)) {
				errors.push({
					file,
					itemId: null,
					message: `${label}.part: duplicate part ${partNo} for ${spec.key}`
				});
				continue;
			}
			seenParts.set(partNo, index);

			let scoreSection: ScoreSection;
			let partLabel: string;
			if (spec.key === 'reading_and_use_of_english') {
				// Parts 1 y 5–8 puntúan en Reading; 2–4 en Use of English (subskills.yaml).
				const expectedSection: ScoreSection =
					partNo === 1 || partNo >= 5 ? 'reading' : 'use_of_english';
				const declared = parsed.data.score_section;
				if (declared !== 'reading' && declared !== 'use_of_english') {
					errors.push({
						file,
						itemId: null,
						message: `${label}.score_section: must be "reading" or "use_of_english"`
					});
					continue;
				}
				if (declared !== expectedSection) {
					errors.push({
						file,
						itemId: null,
						message: `${label}.score_section: expected "${expectedSection}" for part ${partNo}`
					});
					continue;
				}
				scoreSection = declared;
				partLabel =
					partNo <= 4 ? `Use of English · Part ${partNo}` : `Reading · Part ${partNo}`;
			} else if (spec.key === 'writing') {
				scoreSection = 'writing';
				partLabel = `Writing · Part ${partNo}`;
			} else if (spec.key === 'listening') {
				scoreSection = 'listening';
				partLabel = `Listening · Part ${partNo}`;
			} else {
				scoreSection = 'speaking';
				partLabel = `Speaking · Part ${partNo}`;
			}

			const code = `${spec.codePrefix}${partNo}`;
			if (out.has(code)) continue;
			out.set(code, {
				code,
				paper: spec.paper,
				part: partNo,
				scoreSection,
				label: partLabel
			});
		}
		for (const expectedPart of spec.expectedParts) {
			if (!seenParts.has(expectedPart)) {
				errors.push({
					file,
					itemId: null,
					message: `sections.${spec.key}: missing part ${expectedPart}`
				});
			}
		}
	}
}

// ---------------------------------------------------------------------------
// subskills/subskills.yaml (C-03)
// ---------------------------------------------------------------------------

const subskillSchema = z.object({
	code: z.string().min(1),
	paper: z.enum(PAPER_VALUES),
	part: z.number().int().min(1).max(8).nullable().optional(),
	score_section: z.enum(SCORE_SECTIONS),
	task_type: z.string().min(1),
	name: z.string().min(1),
	source: z.enum(['handbook', 'expert']),
	status: statusSchema
});

const SUBKILL_CODE_RE = /^[A-Z0-9]+(\.[A-Z0-9_]+)+$/;

function collectSubskills(
	doc: unknown,
	file: string,
	errors: ContentValidationError[],
	examParts: Map<string, ExamPartDef>,
	out: Map<string, SubskillDef>
): void {
	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return;
	}
	const header = headerSchema.safeParse(doc);
	if (!header.success) {
		pushZodIssues(errors, file, null, header.error);
	} else if (header.data.status === 'validated') {
		if (!header.data.validated_by) {
			errors.push({
				file,
				itemId: null,
				message: 'validated_by: is required when status is "validated"'
			});
		}
		if (!header.data.validated_at) {
			errors.push({
				file,
				itemId: null,
				message: 'validated_at: is required when status is "validated"'
			});
		}
	}

	const rawList = doc.subskills;
	if (!Array.isArray(rawList)) {
		errors.push({ file, itemId: null, message: 'subskills: must be an array' });
		return;
	}

	for (let index = 0; index < rawList.length; index += 1) {
		const raw: unknown = rawList[index];
		const itemId =
			isRecord(raw) && typeof raw.code === 'string' && raw.code.trim()
				? raw.code.trim()
				: `subskills[${index}]`;
		const parsed = subskillSchema.safeParse(raw);
		if (!parsed.success) {
			pushZodIssues(errors, file, itemId, parsed.error);
			continue;
		}
		const def = parsed.data;
		const partCode = def.code.split('.')[0] ?? '';

		if (!SUBKILL_CODE_RE.test(def.code)) {
			errors.push({
				file,
				itemId,
				message: 'code: must look like "RUE3.NEG" (part code, dot, uppercase suffix)'
			});
		}
		if (out.has(def.code)) {
			errors.push({ file, itemId, message: 'code: duplicate subskill code' });
			continue;
		}
		const examPart = examParts.get(partCode);
		if (!examPart) {
			errors.push({
				file,
				itemId,
				message: `code: part code "${partCode}" does not exist in content/exam-parts.yaml`
			});
		} else {
			if (def.paper !== examPart.paper) {
				errors.push({
					file,
					itemId,
					message: `paper: "${def.paper}" does not match exam part ${partCode} ("${examPart.paper}")`
				});
			}
			const part = def.part ?? null;
			if (part !== examPart.part) {
				errors.push({
					file,
					itemId,
					message: `part: ${part === null ? 'null' : part} does not match exam part ${partCode} (${examPart.part === null ? 'null' : examPart.part})`
				});
			}
			if (def.score_section !== examPart.scoreSection) {
				errors.push({
					file,
					itemId,
					message: `score_section: "${def.score_section}" does not match exam part ${partCode} ("${examPart.scoreSection}")`
				});
			}
		}

		// Se registra aunque tenga errores semánticos para que los ítems que la
		// referencian no generen además un "does not exist" engañoso.
		out.set(def.code, {
			code: def.code,
			paper: def.paper,
			part: def.part ?? null,
			scoreSection: def.score_section,
			status: def.status,
			partCode
		});
	}
}

// ---------------------------------------------------------------------------
// Comprobación de ExamTarget de un ítem/tarea
// ---------------------------------------------------------------------------

interface TargetCheckInput {
	file: string;
	itemId: string;
	partCode: string;
	codes: readonly string[];
	missingMessage: string;
	ctx: ValidationContext;
	errors: ContentValidationError[];
}

function checkTargets(input: TargetCheckInput): void {
	const { file, itemId, partCode, codes, missingMessage, ctx, errors } = input;
	if (codes.length === 0) {
		errors.push({ file, itemId, message: missingMessage });
		return;
	}
	const part = ctx.examParts.get(partCode);
	for (const code of codes) {
		const def = ctx.subskills.get(code);
		if (!def) {
			errors.push({ file, itemId, message: `subskill ${code} does not exist` });
			continue;
		}
		if (def.status !== 'validated') {
			errors.push({
				file,
				itemId,
				message: `subskill ${code} is not validated (status: ${def.status})`
			});
			continue;
		}
		if (def.partCode === partCode) continue;
		// En Speaking, las subdestrezas transversales S.* valen para cualquier parte.
		if (part?.paper === 'speaking' && def.partCode === 'S') continue;
		errors.push({
			file,
			itemId,
			message: `subskill ${code} does not belong to ${partCode}`
		});
	}
}

/** Códigos de subdestreza declarados en un ítem (`subskill` o `subskills`). */
function targetCodes(raw: {
	subskill?: string;
	subskills?: readonly string[];
}): { codes: string[]; conflict: boolean } {
	const hasSingle = raw.subskill !== undefined;
	const hasList = raw.subskills !== undefined;
	if (hasSingle && hasList) return { codes: [], conflict: true };
	if (hasList) return { codes: [...(raw.subskills ?? [])], conflict: false };
	if (hasSingle) return { codes: raw.subskill ? [raw.subskill] : [], conflict: false };
	return { codes: [], conflict: false };
}

// ---------------------------------------------------------------------------
// Archivos de placement
// ---------------------------------------------------------------------------

const practiceItemSchema = z.object({
	id: z.string().min(1),
	part: z.number().int().min(1).max(8),
	subskill: z.string().min(1).optional(),
	subskills: z.array(z.string().min(1)).optional(),
	difficulty: z.number().int().min(1).max(3),
	prompt: z.string().min(1),
	options: z.array(z.string().min(1)).optional(),
	answer: z.union([z.number(), z.string(), z.array(z.string())]).optional(),
	answer_text: z.union([z.array(z.string().min(1)), z.string().min(1)]).optional(),
	explanation: z.string().min(1),
	status: statusSchema,
	passage: z.string().optional()
});

type PracticeItem = z.infer<typeof practiceItemSchema>;

function validatePracticeFile(params: {
	name: string;
	file: string;
	doc: unknown;
	ctx: ValidationContext;
	errors: ContentValidationError[];
	expectedCount: { min: number; max?: number };
}): void {
	const { file, doc, ctx, errors, expectedCount } = params;
	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return;
	}
	validateHeader(file, doc, errors);

	const itemsRaw = doc.items;
	if (!Array.isArray(itemsRaw)) {
		errors.push({ file, itemId: null, message: 'items: must be an array' });
		return;
	}
	const max = expectedCount.max ?? expectedCount.min;
	if (itemsRaw.length < expectedCount.min || itemsRaw.length > max) {
		errors.push({
			file,
			itemId: null,
			message:
				expectedCount.min === max
					? `items: expected ${expectedCount.min} items, found ${itemsRaw.length}`
					: `items: expected ${expectedCount.min}–${max} items, found ${itemsRaw.length}`
		});
	}

	const seen = new Map<string, number>();
	for (let index = 0; index < itemsRaw.length; index += 1) {
		const raw: unknown = itemsRaw[index];
		const itemId =
			isRecord(raw) && typeof raw.id === 'string' && raw.id.trim()
				? raw.id.trim()
				: `items[${index}]`;
		const parsed = practiceItemSchema.safeParse(raw);
		if (!parsed.success) {
			pushZodIssues(errors, file, itemId, parsed.error);
			continue;
		}
		const item: PracticeItem = parsed.data;
		validateItemId(file, item.id, index, seen, errors);
		validateAnswerShape(file, item, errors);

		const targets = targetCodes(item);
		if (targets.conflict) {
			errors.push({
				file,
				itemId: item.id,
				message: 'subskill: use either subskill or subskills, not both'
			});
			continue;
		}
		checkTargets({
			file,
			itemId: item.id,
			partCode: `RUE${item.part}`,
			codes: targets.codes,
			missingMessage: 'subskill is required',
			ctx,
			errors
		});
	}
}

function validateHeader(file: string, doc: Record<string, unknown>, errors: ContentValidationError[]): void {
	const header = headerSchema.safeParse(doc);
	if (!header.success) {
		pushZodIssues(errors, file, null, header.error);
		return;
	}
	if (header.data.status === 'validated') {
		if (!header.data.validated_by) {
			errors.push({
				file,
				itemId: null,
				message: 'validated_by: is required when status is "validated"'
			});
		}
		if (!header.data.validated_at) {
			errors.push({
				file,
				itemId: null,
				message: 'validated_at: is required when status is "validated"'
			});
		}
	}
}

function validateItemId(
	file: string,
	id: string,
	index: number,
	seen: Map<string, number>,
	errors: ContentValidationError[]
): void {
	const previous = seen.get(id);
	if (previous !== undefined) {
		errors.push({
			file,
			itemId: id,
			message: `id: duplicate item id (first at items[${previous}])`
		});
		return;
	}
	seen.set(id, index);
}

function validateAnswerShape(
	file: string,
	item: Pick<PracticeItem, 'id' | 'options' | 'answer' | 'answer_text'>,
	errors: ContentValidationError[]
): void {
	if (item.options) {
		if (item.options.length < 2) {
			errors.push({ file, itemId: item.id, message: 'options: must have at least 2 options' });
		}
		if (item.answer === undefined) {
			errors.push({
				file,
				itemId: item.id,
				message: 'answer: is required when options are present'
			});
		}
		return;
	}
	const answerText = item.answer_text;
	if (answerText === undefined || (Array.isArray(answerText) && answerText.length === 0)) {
		errors.push({
			file,
			itemId: item.id,
			message: 'answer_text: is required when the item has no options'
		});
	}
}

// --- phave-recognition.yaml (C-01; 20 ítems, 10 por banda 1 y 2) ---

const phaveRecognitionItemSchema = z.object({
	id: z.string().min(1),
	verb: z.string().min(1),
	sense: z.number().int().min(1).max(4),
	rank: z.number().int().min(1).max(150),
	band: z.number().int().min(1).max(6),
	context: z.string().min(1),
	options: z.array(z.string().min(1)).min(2),
	answer: z.number().int().min(0),
	status: statusSchema
});

/** `UoE Part 1`, `Use of English · Part 1`, `Reading Part 5`, `Writing · Part 1`… */
function partCodeFromExamTarget(value: string | null): string | null {
	if (!value) return null;
	const match = value
		.trim()
		.match(/^(Use of English|UoE|Reading|Writing|Listening|Speaking)\s*(?:·|-|–)?\s*Part\s*(\d+)$/i);
	if (!match) return null;
	const label = (match[1] ?? '').toLowerCase();
	const partNo = Number(match[2]);
	if (!Number.isInteger(partNo)) return null;
	if (label === 'use of english' || label === 'uoe') {
		return partNo >= 1 && partNo <= 8 ? `RUE${partNo}` : null;
	}
	if (label === 'reading') return partNo >= 5 && partNo <= 8 ? `RUE${partNo}` : null;
	if (label === 'writing') return partNo === 1 || partNo === 2 ? `W${partNo}` : null;
	if (label === 'listening') return partNo >= 1 && partNo <= 4 ? `L${partNo}` : null;
	if (label === 'speaking') return partNo >= 1 && partNo <= 4 ? `S${partNo}` : null;
	return null;
}

function validatePhaveRecognitionFile(
	doc: unknown,
	file: string,
	ctx: ValidationContext,
	errors: ContentValidationError[]
): void {
	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return;
	}
	validateHeader(file, doc, errors);

	for (const field of ['source_list', 'citation', 'instructions'] as const) {
		if (typeof doc[field] !== 'string' || !doc[field].trim()) {
			errors.push({ file, itemId: null, message: `${field}: must be a non-empty string` });
		}
	}
	if (typeof doc.source_list === 'string' && doc.source_list.trim() !== 'phave-list-2014') {
		errors.push({
			file,
			itemId: null,
			message: 'source_list: must be "phave-list-2014"'
		});
	}

	const fileSubskill =
		typeof doc.subskill === 'string' && doc.subskill.trim() ? doc.subskill.trim() : null;
	const examTarget =
		typeof doc.exam_target === 'string' && doc.exam_target.trim()
			? doc.exam_target.trim()
			: null;
	if (!examTarget) {
		errors.push({ file, itemId: null, message: 'exam_target: must be a non-empty string' });
	}
	if (!fileSubskill) {
		errors.push({ file, itemId: null, message: 'subskill: is required' });
	}

	// Parte esperada: la del exam_target si se puede interpretar; si no, la del
	// prefijo de la subskill de archivo.
	const declaredPart = partCodeFromExamTarget(examTarget);
	const filePartCode = declaredPart ?? (fileSubskill ? fileSubskill.split('.')[0] ?? null : null);

	const itemsRaw = doc.items;
	if (!Array.isArray(itemsRaw)) {
		errors.push({ file, itemId: null, message: 'items: must be an array' });
		return;
	}

	const seen = new Map<string, number>();
	const bandCounts = new Map<number, number>();
	for (let index = 0; index < itemsRaw.length; index += 1) {
		const raw: unknown = itemsRaw[index];
		const itemId =
			isRecord(raw) && typeof raw.id === 'string' && raw.id.trim()
				? raw.id.trim()
				: `items[${index}]`;
		const parsed = phaveRecognitionItemSchema.safeParse(raw);
		if (!parsed.success) {
			pushZodIssues(errors, file, itemId, parsed.error);
			continue;
		}
		const item = parsed.data;
		validateItemId(file, item.id, index, seen, errors);
		const expectedBand = Math.ceil(item.rank / 25);
		if (item.band !== expectedBand) {
			errors.push({
				file,
				itemId: item.id,
				message: `band: must be ${expectedBand} for rank ${item.rank} (ceil(rank/25)), found ${item.band}`
			});
		}
		if (item.answer >= item.options.length) {
			errors.push({
				file,
				itemId: item.id,
				message: `answer: index ${item.answer} is out of range (${item.options.length} options)`
			});
		}
		bandCounts.set(item.band, (bandCounts.get(item.band) ?? 0) + 1);

		if (!fileSubskill) {
			// Cada ítem hereda la subskill del archivo; si falta, se reporta por
			// ítem para que el error nombre archivo e id (Gherkin H-103).
			errors.push({ file, itemId: item.id, message: 'subskill is required' });
		} else if (filePartCode) {
			checkTargets({
				file,
				itemId: item.id,
				partCode: filePartCode,
				codes: [fileSubskill],
				missingMessage: 'subskill is required',
				ctx,
				errors
			});
		}
	}

	if (itemsRaw.length !== 20) {
		errors.push({
			file,
			itemId: null,
			message: `items: expected 20 PHaVE recognition items, found ${itemsRaw.length}`
		});
	} else if ((bandCounts.get(1) ?? 0) !== 10 || (bandCounts.get(2) ?? 0) !== 10) {
		errors.push({
			file,
			itemId: null,
			message: `items: expected 10 items from band 1 and 10 from band 2, found ${bandCounts.get(1) ?? 0} and ${bandCounts.get(2) ?? 0}`
		});
	}
}

// --- self-assessment.yaml (C-01; H-105: 10 descriptores, escala de 4) ---

const selfAssessmentDescriptorSchema = z.object({
	id: z.string().min(1),
	skill: z.enum(SELF_ASSESSMENT_SKILLS),
	level: z.enum(['B2', 'C1']),
	text: z.string().min(1),
	status: statusSchema
});

const selfAssessmentScaleSchema = z.object({
	value: z.number().int(),
	label: z.string().min(1)
});

function validateSelfAssessmentFile(
	doc: unknown,
	file: string,
	errors: ContentValidationError[]
): void {
	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return;
	}
	validateHeader(file, doc, errors);
	if (typeof doc.instructions !== 'string' || !doc.instructions.trim()) {
		errors.push({ file, itemId: null, message: 'instructions: must be a non-empty string' });
	}

	const scaleRaw = doc.scale;
	if (!Array.isArray(scaleRaw)) {
		errors.push({ file, itemId: null, message: 'scale: must be an array' });
	} else {
		const values: number[] = [];
		const labels: string[] = [];
		for (let index = 0; index < scaleRaw.length; index += 1) {
			const parsed = selfAssessmentScaleSchema.safeParse(scaleRaw[index]);
			if (!parsed.success) {
				pushZodIssues(errors, file, `scale[${index}]`, parsed.error);
				continue;
			}
			values.push(parsed.data.value);
			labels.push(parsed.data.label);
		}
		if (values.join(',') !== '1,2,3,4') {
			errors.push({
				file,
				itemId: null,
				message: `scale: expected values 1,2,3,4 in order, found ${values.join(',') || 'none'}`
			});
		}
		if (labels.join('|') !== SELF_ASSESSMENT_LABELS.join('|')) {
			errors.push({
				file,
				itemId: null,
				message: `scale: expected labels ${SELF_ASSESSMENT_LABELS.map((label) => `"${label}"`).join(', ')} in order`
			});
		}
	}

	if (!isRecord(doc.scoring) || typeof doc.scoring.rule !== 'string' || !doc.scoring.rule.trim()) {
		errors.push({ file, itemId: null, message: 'scoring.rule: must be a non-empty string' });
	}

	const descriptorsRaw = doc.descriptors;
	if (!Array.isArray(descriptorsRaw)) {
		errors.push({ file, itemId: null, message: 'descriptors: must be an array' });
		return;
	}
	if (descriptorsRaw.length !== 10) {
		errors.push({
			file,
			itemId: null,
			message: `descriptors: expected 10 descriptors, found ${descriptorsRaw.length}`
		});
	}
	const seen = new Map<string, number>();
	for (let index = 0; index < descriptorsRaw.length; index += 1) {
		const raw: unknown = descriptorsRaw[index];
		const itemId =
			isRecord(raw) && typeof raw.id === 'string' && raw.id.trim()
				? raw.id.trim()
				: `descriptors[${index}]`;
		const parsed = selfAssessmentDescriptorSchema.safeParse(raw);
		if (!parsed.success) {
			pushZodIssues(errors, file, itemId, parsed.error);
			continue;
		}
		validateItemId(file, parsed.data.id, index, seen, errors);
	}
}

// --- vocab-yes-no.yaml (C-01; H-106: 60 reales + 20 pseudopalabras) ---

const vocabBandSchema = z.object({
	id: z.string().min(1),
	size: z.number().int().positive(),
	words: z.array(z.string().min(1)).min(1)
});

const vocabRealTotal = 60;
const vocabPseudoTotal = 20;

function validateVocabFile(doc: unknown, file: string, errors: ContentValidationError[]): void {
	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return;
	}
	validateHeader(file, doc, errors);
	if (typeof doc.instructions !== 'string' || !doc.instructions.trim()) {
		errors.push({ file, itemId: null, message: 'instructions: must be a non-empty string' });
	}
	if (!isRecord(doc.scoring)) {
		errors.push({ file, itemId: null, message: 'scoring: must be a mapping' });
	}

	const realWords: Array<{ word: string; bandId: string | null }> = [];
	const bandsRaw = doc.bands;
	if (!Array.isArray(bandsRaw)) {
		errors.push({ file, itemId: null, message: 'bands: must be an array' });
	} else {
		const seenBandIds = new Set<string>();
		for (let index = 0; index < bandsRaw.length; index += 1) {
			const parsed = vocabBandSchema.safeParse(bandsRaw[index]);
			if (!parsed.success) {
				pushZodIssues(errors, file, `bands[${index}]`, parsed.error);
				continue;
			}
			if (seenBandIds.has(parsed.data.id)) {
				errors.push({
					file,
					itemId: parsed.data.id,
					message: 'bands: duplicate band id'
				});
			}
			seenBandIds.add(parsed.data.id);
			for (const word of parsed.data.words) {
				realWords.push({ word, bandId: parsed.data.id });
			}
		}
	}

	const pseudoRaw = doc.pseudowords;
	const pseudoWords: string[] = [];
	if (!Array.isArray(pseudoRaw)) {
		errors.push({ file, itemId: null, message: 'pseudowords: must be an array' });
	} else {
		for (let index = 0; index < pseudoRaw.length; index += 1) {
			const value: unknown = pseudoRaw[index];
			if (typeof value !== 'string' || !value.trim()) {
				errors.push({
					file,
					itemId: null,
					message: `pseudowords[${index}]: must be a non-empty string`
				});
				continue;
			}
			pseudoWords.push(value.trim());
		}
	}

	if (realWords.length !== vocabRealTotal) {
		errors.push({
			file,
			itemId: null,
			message: `bands: expected ${vocabRealTotal} real words, found ${realWords.length}`
		});
	}
	if (pseudoWords.length !== vocabPseudoTotal) {
		errors.push({
			file,
			itemId: null,
			message: `pseudowords: expected ${vocabPseudoTotal} pseudowords, found ${pseudoWords.length}`
		});
	}

	const seenReal = new Map<string, string | null>();
	for (const { word, bandId } of realWords) {
		if (seenReal.has(word)) {
			errors.push({
				file,
				itemId: bandId,
				message: `bands: duplicate real word in the vocabulary list (also in band ${seenReal.get(word) ?? '?'})`
			});
		} else {
			seenReal.set(word, bandId);
		}
	}
	const seenPseudo = new Set<string>();
	for (const word of pseudoWords) {
		if (seenPseudo.has(word)) {
			errors.push({ file, itemId: word, message: 'pseudowords: duplicate pseudoword' });
		}
		seenPseudo.add(word);
		if (seenReal.has(word)) {
			errors.push({
				file,
				itemId: word,
				message: 'pseudowords: a pseudoword cannot be a real word in bands'
			});
		}
	}
}

// --- listening.yaml (C-02; subskill por extracto/parte) ---

const listeningItemSchema = z.object({
	id: z.string().min(1),
	subskill: z.string().min(1).optional(),
	subskills: z.array(z.string().min(1)).optional(),
	difficulty: z.number().int().min(1).max(3),
	prompt: z.string().min(1),
	options: z.array(z.string().min(1)).min(2),
	answer: z.union([z.number(), z.string()]),
	explanation: z.string().min(1),
	status: statusSchema
});

const listeningExtractSchema = z.object({
	id: z.string().min(1),
	part: z.number().int().min(1).max(4),
	items: z.array(z.unknown())
});

function validateListeningFile(
	doc: unknown,
	file: string,
	ctx: ValidationContext,
	errors: ContentValidationError[]
): void {
	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return;
	}
	validateHeader(file, doc, errors);

	const extractsRaw = doc.extracts;
	if (!Array.isArray(extractsRaw)) {
		errors.push({ file, itemId: null, message: 'extracts: must be an array' });
		return;
	}
	const seenItemIds = new Map<string, number>();
	const seenExtractIds = new Set<string>();
	let itemIndex = 0;
	for (let extractIndex = 0; extractIndex < extractsRaw.length; extractIndex += 1) {
		const rawExtract: unknown = extractsRaw[extractIndex];
		const extractId =
			isRecord(rawExtract) && typeof rawExtract.id === 'string' && rawExtract.id.trim()
				? rawExtract.id.trim()
				: `extracts[${extractIndex}]`;
		const parsedExtract = listeningExtractSchema.safeParse(rawExtract);
		if (!parsedExtract.success) {
			pushZodIssues(errors, file, extractId, parsedExtract.error);
			continue;
		}
		const extract = parsedExtract.data;
		if (seenExtractIds.has(extract.id)) {
			errors.push({ file, itemId: extract.id, message: 'id: duplicate extract id' });
		}
		seenExtractIds.add(extract.id);

		for (const rawItem of extract.items) {
			const itemId =
				isRecord(rawItem) && typeof rawItem.id === 'string' && rawItem.id.trim()
					? rawItem.id.trim()
					: `items[${itemIndex}]`;
			const parsed = listeningItemSchema.safeParse(rawItem);
			if (!parsed.success) {
				pushZodIssues(errors, file, itemId, parsed.error);
				itemIndex += 1;
				continue;
			}
			const item = parsed.data;
			validateItemId(file, item.id, itemIndex, seenItemIds, errors);
			itemIndex += 1;

			const targets = targetCodes(item);
			if (targets.conflict) {
				errors.push({
					file,
					itemId: item.id,
					message: 'subskill: use either subskill or subskills, not both'
				});
				continue;
			}
			checkTargets({
				file,
				itemId: item.id,
				partCode: `L${extract.part}`,
				codes: targets.codes,
				missingMessage: 'subskill is required',
				ctx,
				errors
			});
		}
	}
}

// --- production-prompts.yaml (C-02; subskills por tarea) ---

const productionTaskSchema = z.object({
	id: z.string().min(1),
	part: z.number().int().min(1).max(4),
	subskills: z.array(z.string().min(1)).optional()
});

function validateProductionPromptsFile(
	doc: unknown,
	file: string,
	ctx: ValidationContext,
	errors: ContentValidationError[]
): void {
	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return;
	}
	validateHeader(file, doc, errors);

	const validateTask = (
		raw: unknown,
		fallbackId: string,
		paper: 'writing' | 'speaking',
		maxPart: number
	) => {
		const itemId =
			isRecord(raw) && typeof raw.id === 'string' && raw.id.trim()
				? raw.id.trim()
				: fallbackId;
		const parsed = productionTaskSchema.safeParse(raw);
		if (!parsed.success) {
			pushZodIssues(errors, file, itemId, parsed.error);
			return;
		}
		const task = parsed.data;
		if (task.part > maxPart) {
			errors.push({
				file,
				itemId: task.id,
				message: `part: must be between 1 and ${maxPart} for ${paper}`
			});
			return;
		}
		const prefix = paper === 'writing' ? 'W' : 'S';
		const codes = task.subskills ?? [];
		checkTargets({
			file,
			itemId: task.id,
			partCode: `${prefix}${task.part}`,
			codes,
			missingMessage: 'subskills is required',
			ctx,
			errors
		});
	};

	validateTask(doc.writing, 'writing', 'writing', 2);

	if (!isRecord(doc.speaking)) {
		errors.push({ file, itemId: null, message: 'speaking: must be a mapping' });
		return;
	}
	validateTask(doc.speaking.long_turn, 'long_turn', 'speaking', 4);
	validateTask(doc.speaking.discussion, 'discussion', 'speaking', 4);

	const criteria = doc.speaking.criteria;
	if (!Array.isArray(criteria) || criteria.some((code) => typeof code !== 'string' || !code.trim())) {
		errors.push({
			file,
			itemId: null,
			message: 'speaking.criteria: must be an array of subskill codes'
		});
	} else {
		// Criterios transversales de Speaking: parte `S`.
		checkTargets({
			file,
			itemId: 'criteria',
			partCode: 'S',
			codes: criteria as string[],
			missingMessage: 'speaking.criteria: at least one transversal subskill is required',
			ctx,
			errors
		});
	}
}

// ---------------------------------------------------------------------------
// Entrada principal
// ---------------------------------------------------------------------------

const PLACEMENT_FILES: Array<{
	name: string;
	kind:
		| 'practice'
		| 'listening'
		| 'phave-recognition'
		| 'self-assessment'
		| 'vocab'
		| 'production';
	expectedCount?: { min: number; max?: number };
}> = [
	{ name: 'self-assessment.yaml', kind: 'self-assessment' },
	{ name: 'vocab-yes-no.yaml', kind: 'vocab' },
	{ name: 'phave-recognition.yaml', kind: 'phave-recognition' },
	{ name: 'routing-stage1.yaml', kind: 'practice', expectedCount: { min: 12 } },
	{ name: 'stage2-easy.yaml', kind: 'practice', expectedCount: { min: 12, max: 16 } },
	{ name: 'stage2-hard.yaml', kind: 'practice', expectedCount: { min: 12, max: 16 } },
	{ name: 'listening.yaml', kind: 'listening' },
	{ name: 'production-prompts.yaml', kind: 'production' }
];

function displayPath(absolute: string, displayRoot: string): string {
	const relative = path.relative(displayRoot, absolute);
	const chosen =
		relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : absolute;
	return chosen.split(path.sep).join('/');
}

/**
 * Valida los archivos de content/ en alcance de R1. No lanza por errores de
 * contenido: los devuelve en `errors` (el CLI decide el código de salida).
 */
export function validateContentDir(
	contentDir: string,
	options: ValidateContentOptions = {}
): ContentValidationResult {
	const root = path.resolve(contentDir);
	const displayRoot = path.resolve(options.displayRoot ?? process.cwd());
	const errors: ContentValidationError[] = [];
	const filesChecked: string[] = [];

	const readYaml = (
		relativePath: string
	): { display: string; data: unknown } | null => {
		const absolute = path.join(root, relativePath);
		const file = displayPath(absolute, displayRoot);
		if (!fs.existsSync(absolute)) {
			errors.push({ file, itemId: null, message: 'file is missing' });
			return null;
		}
		let text: string;
		try {
			text = fs.readFileSync(absolute, 'utf8');
		} catch {
			errors.push({ file, itemId: null, message: 'file cannot be read' });
			return null;
		}
		filesChecked.push(file);
		try {
			return { display: file, data: YAML.parse(text) };
		} catch (error) {
			errors.push({
				file,
				itemId: null,
				message: `invalid YAML: ${(error as Error).message}`
			});
			return null;
		}
	};

	const ctx: ValidationContext = { examParts: new Map(), subskills: new Map() };

	const examPartsFile = readYaml('exam-parts.yaml');
	if (examPartsFile) {
		collectExamParts(examPartsFile.data, examPartsFile.display, errors, ctx.examParts);
	}
	const subskillsFile = readYaml('subskills/subskills.yaml');
	if (subskillsFile) {
		collectSubskills(
			subskillsFile.data,
			subskillsFile.display,
			errors,
			ctx.examParts,
			ctx.subskills
		);
	}

	for (const spec of PLACEMENT_FILES) {
		const file = readYaml(`placement/${spec.name}`);
		if (!file) continue;
		switch (spec.kind) {
			case 'practice':
				validatePracticeFile({
					name: spec.name,
					file: file.display,
					doc: file.data,
					ctx,
					errors,
					expectedCount: spec.expectedCount ?? { min: 1 }
				});
				break;
			case 'listening':
				validateListeningFile(file.data, file.display, ctx, errors);
				break;
			case 'phave-recognition':
				validatePhaveRecognitionFile(file.data, file.display, ctx, errors);
				break;
			case 'self-assessment':
				validateSelfAssessmentFile(file.data, file.display, errors);
				break;
			case 'vocab':
				validateVocabFile(file.data, file.display, errors);
				break;
			case 'production':
				validateProductionPromptsFile(file.data, file.display, ctx, errors);
				break;
		}
	}

	// Un YAML nuevo en placement/ sin esquema no debe pasar desapercibido.
	const placementDir = path.join(root, 'placement');
	if (fs.existsSync(placementDir)) {
		const known = new Set(PLACEMENT_FILES.map((spec) => spec.name));
		for (const entry of fs.readdirSync(placementDir).sort()) {
			if (!entry.endsWith('.yaml') && !entry.endsWith('.yml')) continue;
			if (known.has(entry)) continue;
			errors.push({
				file: displayPath(path.join(placementDir, entry), displayRoot),
				itemId: null,
				message:
					'no validation schema for this file in content:validate (R1 scope: exam-parts, subskills, placement C-01/C-02/C-03)'
			});
		}
	}

	return { errors, filesChecked };
}

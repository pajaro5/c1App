/**
 * Validación de `content/` con Zod (ADR-033; H-103, RN-65/RN-66).
 *
 * Alcance de R1 (C-01, C-02 placement, C-03 y tareas guiadas de H-108):
 * - `content/exam-parts.yaml` (deriva las partes: RUE1…8, W1, W2, L1…4, S1…4, S)
 * - `content/subskills/subskills.yaml` (taxonomía C-03)
 * - los 8 `content/placement/*.yaml` (evaluación inicial C-01/C-02)
 * - `content/guided-tasks/guided-tasks.yaml` (tareas guiadas fuera de la app,
 *   plan.md §4.6; H-108)
 * - `content/practice/phave-practice.yaml` (contextos de práctica con hueco
 *   para H-203: 288 acepciones PHaVE, round-trip del ejemplo oficial)
 * - `content/phave/encounters/band-*.yaml` (C-08 · H-207: 288 fichas, una por
 *   acepción, esquema §5.1, definición ≤ 15 palabras, `now_you` con un hueco y
 *   lemas/gap coherentes, `partners` 2–3, `metaphor` si `idiomatic`, imagen
 *   opcional, status/source/validación; sin campos de clave; si no hay
 *   `band-*.yaml` se omite para no romper copias de fixtures sin C-08)
 * - `content/notifications/*.yaml` (H-208: N-L1 y plantillas de mensaje): sin
 *   "streak"/"missed"/"lost" en claves ni valores; variables tipadas; N-L1 con
 *   canales app/push, título ≤ 60, cuerpo ≤ 180, acción con href interno
 *   `/app/…` y placeholders declarados; `weekly-review.yaml` con variables
 *   tipadas, placeholders y condiciones `when` declaradas. Si no hay archivos
 *   en `notifications/`, se omite.
 *
 * H-107: `routing-stage1.yaml` y `stage2-easy/hard.yaml` se validan además para
 * que se puedan calificar sin ambigüedad: una sola forma de respuesta por ítem
 * (Part 1/5: `options` + `answer` índice 0-based; Part 2/3/4: `answer_text`),
 * formatos por parte, `answer_text` sin duplicados tras la normalización canónica
 * (`normalizeAnswerForComparison`: trim, colapsar espacios, minúsculas, apóstrofos
 * rectos), Part 4 con ≥2 aceptadas, pasajes referenciados y umbral de enrutamiento.
 *
 * H-305: añade C-07 (`functions/frames.yaml` 40 marcos en 2 olas, `grammar/
 * structures.yaml` 19 estructuras y 3 de cohesión, `grammar/patterns.yaml` 13
 * patrones): `use` obligatorio (RN-95), 2+2 por función, `seed_order`, grupos
 * 7/4/4/4 no decrecientes, patrones/regex resolubles y coherencia marcos ↔
 * estructuras (grupos 3/4 solo ola 2).
 *
 * H-410: añade C-04/evaluación (grupos opcionales si su directorio no existe):
 * 40 anclas + tasks + external-references + external-check (43), 3 rúbricas,
 * 2 prompts de evaluación, scoring `conversion-v1` y schema JSON
 * `eval-output-v1` (50): en total 77 con H-410 (27 base/R1/R2/C-07 + 50).
 * `writing/_template.yaml` no se valida.
 *
 * H-304: añade el prompt y el schema JSON de la ficha de captura
 * (`prompts/capture-card-v1.md` + `schemas/capture-card-v1.json`; 2 archivos,
 * grupo opcional si faltan ambos) → 79 con H-304. H-411 añade
 * `schemas/writing-feedback-v1.json` (+1) → 80 archivos; H-502 añade
 * `writing/genres.yaml` (+1); H-307 añade `prompts/sentence-feedback-v1.md` (+1);
 * H-613 añade `prompts/challenge-v1.md` (+1); H-309 añade
 * `prompts/sentence-feedback-v2.md` (+1); H-503 añade `prompts/creative-task-v1.md`
 * y `prompts/chunk-use-v1.md` (+2); H-504 añade `prompts/upgrade-v1.md` (+1);
 * H-501 añade `prompts/comprehension-v1.md` y `prompts/comprehension-check-v1.md`
 * (+2); H-321 añade `listening-practice/listening-practice.yaml` y los dos audios
 * (+3); la nota DEV 42 añade `prompts/listening-reflection-v1.md` (+1); la nota
 * DEV 43 añade `listening-practice/audio/lp3.mp3` (+1); la nota 51 añade
 * `prompts/meaning-check-v1.md` (+1); la nota 44 añade `prompts/speaking-practice-v1.md`
 * (+1); la nota 45 añade `prompts/reading-p8-v1.md` (+1); la nota 48 añade
 * `prompts/error-review-v1.md` (+1) → 98 archivos; H-702/59 añade `bank/uoe/part1.yaml` (+1) → 99; H-810 añade
 * `exercise-generation-v1`/`exercise-validation-v1` (+2) → **101 archivos**
 * (sin LP3, 96). El prompt
 * de captura no lleva placeholders: el input JSON es solo
 * `{chunk, definition, category}` y la salida no incluye `example_context`
 * (la frase del libro es privada).
 *
 * Valida `bank/uoe/part1.yaml` (H-702/59; grupo opcional). NO valida el resto
 * de bank/, strategies/, etc. (otras historias; ver
 * `modules/content/README.md`).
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
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { z } from 'zod';
import {
	PRIVACY_NOTICE_DOCUMENT_VERSION,
	PRIVACY_NOTICE_DOCUMENT_VERSIONS
} from '../../../../shared/legal';
import { normalizeAnswerForComparison } from '../domain/answers';
import { encounterCardSchema, type EncounterYamlCard } from './encounter-schema';
import { encounterAudioKey } from '../domain/encounter-audio';
import { validatePrivacyNoticeDocument } from '../domain/legal';
import { messageTemplateSchema, notificationTemplateSchema } from './notification-schema';
import { loadC07Content } from './c07-content';
import { validateCaptureCardContent } from './capture-card-content';
import { validateEvaluationContent } from './evaluation-content';
import { validateWritingFeedbackContent } from './writing-feedback-content';
import { validateWritingPlanContent } from './writing-plan-content';
import { validateCreativeContent } from './creative-content';
import { validateChallengeContent } from './challenge-content';
import { validateComprehensionContent } from './comprehension-content';
import { validateListeningPracticeContent } from './listening-practice-content';
import { validateReadingP8Content } from './reading-p8-content';
import { validateExerciseGenerationPrompt, validateExerciseValidationPrompt } from './generated-exercise-content';
import { validateListeningBankContent } from './listening-bank-content';
import { validateDictoglossContent } from './dictogloss-content';
import { validateUoePart1BankContent } from './uoe-bank-content';
import { validateSentenceFeedbackContent } from './sentence-feedback-content';
import { validateListeningReflectionContent } from './listening-reflection-content';
import { validateSpeakingPracticeContent } from './speaking-practice-content';
import { validateMeaningCheckContent } from './meaning-check-content';
import { validateUpgradeContent } from './upgrade-content';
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
	score_section: z.string().min(1).optional(),
	// H-108: la etapa 1 puntúa con las marcas por ítem de C-03 (1 o 2).
	marks_per_item: z.number().int().min(1).max(2).optional()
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
				// H-108 (assessment) lee marks_per_item de C-03 para puntuar la etapa 1
				// (Reading = P1×1 + P5×2; UoE = P2×1 + P3×1 + P4×2). Debe existir.
				if (parsed.data.marks_per_item === undefined) {
					errors.push({
						file,
						itemId: null,
						message: `${label}.marks_per_item: is required for reading_and_use_of_english parts`
					});
				}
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

/** Partes de la etapa 1 y 2 de la evaluación inicial: UoE 1–4 y Reading 5. */
const PRACTICE_PARTS = [1, 2, 3, 4, 5] as const;

const passageSchema = z.object({
	id: z.string().min(1),
	title: z.string().min(1),
	text: z.string().min(1)
});

/**
 * Ítem de `routing-stage1.yaml` o `stage2-*.yaml`. `answer` es siempre el
 * índice 0-based de la opción correcta (Part 1/5) y `answer_text` la lista de
 * respuestas aceptadas (Part 2/3/4); las reglas de exclusión están en
 * `validatePracticeAnswer`.
 */
const practiceItemSchema = z.object({
	id: z.string().min(1),
	part: z.number().int().min(1).max(5),
	subskill: z.string().min(1).optional(),
	subskills: z.array(z.string().min(1)).optional(),
	difficulty: z.number().int().min(1).max(3),
	prompt: z.string().min(1),
	options: z.array(z.string().min(1)).optional(),
	answer: z.number().int().optional(),
	answer_text: z.array(z.string().min(1)).optional(),
	explanation: z.string().min(1),
	status: statusSchema,
	passage: z.string().min(1).optional()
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
	const { name, file, doc, ctx, errors, expectedCount } = params;
	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return;
	}
	validateHeader(file, doc, errors);

	// stage2-easy / stage2-hard declaran su etapa; routing-stage1 no la tiene.
	const expectedStage =
		name === 'stage2-easy.yaml' ? 'easy' : name === 'stage2-hard.yaml' ? 'hard' : null;
	const isRoutingStage1 = name === 'routing-stage1.yaml';
	if (expectedStage !== null && doc.stage !== expectedStage) {
		errors.push({ file, itemId: null, message: `stage: must be "${expectedStage}"` });
	}

	// Instrucciones específicas de Part 4 (key word transformation) para la UI.
	if (typeof doc.part4_instructions !== 'string' || !doc.part4_instructions.trim()) {
		errors.push({
			file,
			itemId: null,
			message: 'part4_instructions: must be a non-empty string'
		});
	}

	// Pasajes de Reading (Part 5): los ítems los referencian por id.
	const passageIds = new Set<string>();
	if (doc.passages !== undefined) {
		if (!Array.isArray(doc.passages)) {
			errors.push({ file, itemId: null, message: 'passages: must be an array' });
		} else {
			for (let index = 0; index < doc.passages.length; index += 1) {
				const parsed = passageSchema.safeParse(doc.passages[index]);
				if (!parsed.success) {
					pushZodIssues(errors, file, `passages[${index}]`, parsed.error);
					continue;
				}
				if (passageIds.has(parsed.data.id)) {
					errors.push({
						file,
						itemId: parsed.data.id,
						message: 'id: duplicate passage id'
					});
				}
				passageIds.add(parsed.data.id);
			}
		}
	}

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

	// Umbral de enrutamiento (RN-44): routing-stage1 lo exige; stage2 lo admite.
	if (isRoutingStage1 || doc.routing_threshold !== undefined) {
		const threshold = doc.routing_threshold;
		if (
			typeof threshold !== 'number' ||
			!Number.isInteger(threshold) ||
			threshold < 1 ||
			threshold > itemsRaw.length
		) {
			errors.push({
				file,
				itemId: null,
				message: `routing_threshold: must be an integer between 1 and ${itemsRaw.length}`
			});
		}
	}

	const seen = new Map<string, number>();
	const partsSeen = new Set<number>();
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
		partsSeen.add(item.part);
		validateItemId(file, item.id, index, seen, errors);

		// C-01/C-02: solo ítems validados; los loaders de placement no filtran.
		if (item.status !== 'validated') {
			errors.push({
				file,
				itemId: item.id,
				message: `status: must be "validated" for placement items (found "${item.status}")`
			});
		}

		validatePracticeAnswer(file, item, errors);

		// Pasaje: Part 5 lo exige; si aparece en otro ítem, también debe existir.
		if (item.part === 5 && item.passage === undefined) {
			errors.push({
				file,
				itemId: item.id,
				message: 'passage: Part 5 items must reference a passage declared in passages'
			});
		} else if (item.passage !== undefined && !passageIds.has(item.passage)) {
			errors.push({
				file,
				itemId: item.id,
				message: `passage: "${item.passage}" does not reference a declared passage`
			});
		}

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

	// C-01/C-02: el enrutamiento cubre UoE 1–4 y Reading 5 (H-107).
	for (const part of PRACTICE_PARTS) {
		if (!partsSeen.has(part)) {
			errors.push({
				file,
				itemId: null,
				message: `items: expected at least one item of part ${part} (UoE 1–4 / Reading 5)`
			});
		}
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

/**
 * Reglas de respuesta para calificar H-107 sin ambigüedad:
 * - Part 1 y 5 (UoE 1 / Reading 5): opción múltiple de 4 opciones con `answer`
 *   índice entero 0-based; sin `answer_text`.
 * - Part 2, 3 y 4: abiertas con `answer_text` (lista de aceptadas); sin
 *   `options` ni `answer`. Part 4 exige ≥2 aceptadas (variantes equivalentes).
 * - Aceptadas únicas tras `normalizeAnswerForComparison` (H-107 normaliza
 *   mayúsculas, espacios y apóstrofos rectos); no hay corrección parcial.
 */
function validatePracticeAnswer(
	file: string,
	item: PracticeItem,
	errors: ContentValidationError[]
): void {
	const push = (message: string) => errors.push({ file, itemId: item.id, message });
	const multipleChoice = item.part === 1 || item.part === 5;
	const hasOptions = item.options !== undefined;
	const hasAccepted = item.answer_text !== undefined;

	if (multipleChoice) {
		if (!hasOptions) push('options: is required for Part 1/5 items (multiple choice)');
		if (hasAccepted) {
			push('answer_text: must not be present for multiple-choice items (use options + answer)');
		}
		if (item.answer === undefined) {
			push('answer: is required for multiple-choice items (0-based option index)');
		}
	} else {
		if (hasOptions) push('options: must not be present for open items (use answer_text)');
		if (item.answer !== undefined) {
			push('answer: must not be present for open items (use answer_text)');
		}
		if (!hasAccepted || (item.answer_text?.length ?? 0) === 0) {
			push('answer_text: is required for open items (non-empty list of accepted answers)');
		}
	}

	if (item.options) {
		const options = item.options;
		if (options.length < 2) push('options: must have at least 2 options');
		if (multipleChoice && options.length !== 4) {
			push('options: Part 1 and Part 5 items have exactly 4 options (A–D)');
		}
		const seenOptions = new Set<string>();
		for (const option of options) {
			const key = option.trim().toLowerCase();
			if (seenOptions.has(key)) {
				push('options: option texts must be unique');
				break;
			}
			seenOptions.add(key);
		}
		if (item.answer !== undefined) {
			if (!Number.isInteger(item.answer) || item.answer < 0 || item.answer >= options.length) {
				push(`answer: must be an integer index between 0 and ${options.length - 1}`);
			}
		}
	}

	if (item.answer_text) {
		const accepted = item.answer_text;
		const seenAccepted = new Set<string>();
		const duplicates = new Set<string>();
		for (const raw of accepted) {
			const key = normalizeAnswerForComparison(raw);
			if (seenAccepted.has(key)) {
				if (!duplicates.has(key)) {
					push(
						'answer_text: accepted answers are ambiguous after normalization (two variants are equivalent)'
					);
				}
				duplicates.add(key);
			}
			seenAccepted.add(key);
		}
		if (item.part === 4 && accepted.length < 2) {
			push('answer_text: Part 4 items need at least 2 accepted answers (list of variants)');
		}
	}
}

// --- phave-recognition.yaml (C-01; 20 ítems, 10 por banda 1 y 2; #191/#192) ---

/**
 * PHaVE List oficial (misma fuente que importa H-101). Se lee para contrastar
 * `(rank, verb, sense, band)` y para saber si la acepción lleva partícula
 * marcada `(+ X)` (p. ej. `(+ with)`): en ese caso `display_verb` es obligatorio.
 * Ruta relativa al repo (este archivo vive en src/lib/server/modules/content/infrastructure).
 */
const PHAVE_LIST_PATH = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../../../../docs/referencias/phave/phave-list-2014.json'
);

interface PhaveReferenceSense {
	sense: number;
	definition: string;
	example: string;
	/** Porcentaje de uso de la PHaVE List (opcional si el JSON no lo trae). */
	usage_pct?: number;
	/** Aprendibilidad de la PHaVE List (hoy nula en las 288). */
	learnability?: string | null;
}
interface PhaveReferenceVerb {
	rank: number;
	band: number;
	verb: string;
	senses: PhaveReferenceSense[];
}
type PhaveListIndex = Map<number, PhaveReferenceVerb>;

function loadPhaveList(file: string, errors: ContentValidationError[]): PhaveListIndex | null {
	let raw: unknown;
	try {
		raw = JSON.parse(fs.readFileSync(PHAVE_LIST_PATH, 'utf8'));
	} catch {
		errors.push({
			file,
			itemId: null,
			message:
				'PHaVE reference list is not available at docs/referencias/phave/phave-list-2014.json'
		});
		return null;
	}
	const verbs = isRecord(raw) && Array.isArray(raw.verbs) ? raw.verbs : null;
	if (!verbs) {
		errors.push({ file, itemId: null, message: 'PHaVE reference list has an unexpected shape' });
		return null;
	}
	const index: PhaveListIndex = new Map();
	for (const rawVerb of verbs) {
		if (
			!isRecord(rawVerb) ||
			typeof rawVerb.rank !== 'number' ||
			typeof rawVerb.verb !== 'string' ||
			!Array.isArray(rawVerb.senses)
		) {
			continue;
		}
		const senses: PhaveReferenceSense[] = [];
		for (const rawSense of rawVerb.senses) {
			if (
				!isRecord(rawSense) ||
				typeof rawSense.sense !== 'number' ||
				typeof rawSense.definition !== 'string'
			) {
				continue;
			}
			senses.push({
				sense: rawSense.sense,
				definition: rawSense.definition,
				example: typeof rawSense.example === 'string' ? rawSense.example : '',
				usage_pct: typeof rawSense.usage_pct === 'number' ? rawSense.usage_pct : undefined,
				learnability:
					rawSense.learnability === 'directional' ||
					rawSense.learnability === 'aspectual' ||
					rawSense.learnability === 'idiomatic'
						? rawSense.learnability
						: null
			});
		}
		index.set(rawVerb.rank, {
			rank: rawVerb.rank,
			band: typeof rawVerb.band === 'number' ? rawVerb.band : Math.ceil(rawVerb.rank / 25),
			verb: rawVerb.verb,
			senses
		});
	}
	return index;
}

/**
 * Partículas candidatas. Tras la forma mostrada, una palabra de esta lista que
 * NO sea una preposición normal de `NORMAL_PREPOSITIONS` se considera una
 * partícula no mostrada (p. ej. `up`, `down`, `out`, `off`, `back`, `away`).
 */
const PARTICLE_WORDS = new Set([
	'up',
	'down',
	'out',
	'off',
	'on',
	'in',
	'over',
	'back',
	'away',
	'through',
	'around',
	'about',
	'along',
	'apart',
	'aside',
	'ahead',
	'together',
	'by',
	'for',
	'with',
	'to',
	'into',
	'onto',
	'from',
	'at',
	'of',
	'against',
	'upon',
	'after',
	'before',
	'across',
	'beyond',
	'under',
	'past',
	'round'
]);

/**
 * EXCEPCIÓN DECLARADA (#192): preposiciones normales que, tras la forma
 * mostrada, introducen un complemento preposicional o una oración de infinitivo
 * y NO se consideran partícula no mostrada. Ejemplos legítimos del banco:
 * "turn out to be", "held up by an accident", "going on in the street".
 * La excepción NO exime de mostrar la partícula que la acepción PHaVE marca con
 * "(+ X)": si el marcador es `with`, `for`, `to`…, la partícula es obligatoria
 * en `display_verb` aunque sea una preposición normal.
 */
const NORMAL_PREPOSITIONS = new Set([
	'about',
	'above',
	'across',
	'after',
	'against',
	'along',
	'among',
	'around',
	'as',
	'at',
	'before',
	'behind',
	'below',
	'beneath',
	'beside',
	'between',
	'beyond',
	'by',
	'despite',
	'during',
	'for',
	'from',
	'in',
	'inside',
	'into',
	'like',
	'near',
	'of',
	'off',
	'on',
	'onto',
	'outside',
	'over',
	'past',
	'per',
	'round',
	'since',
	'through',
	'throughout',
	'till',
	'to',
	'toward',
	'towards',
	'under',
	'underneath',
	'unlike',
	'until',
	'upon',
	'via',
	'with',
	'within',
	'without'
]);

/** Formas irregulares de verbos frecuentes en phrasal verbs (para encontrar el verbo en la frase). */
const IRREGULAR_VERB_FORMS: Record<string, readonly string[]> = {
	go: ['went', 'gone', 'goes', 'going'],
	come: ['came', 'comes', 'coming'],
	take: ['took', 'taken', 'takes', 'taking'],
	give: ['gave', 'given', 'gives', 'giving'],
	make: ['made', 'makes', 'making'],
	show: ['showed', 'shown', 'shows', 'showing'],
	hold: ['held', 'holds', 'holding'],
	bring: ['brought', 'brings', 'bringing'],
	put: ['puts', 'putting'],
	get: ['got', 'gotten', 'gets', 'getting'],
	find: ['found', 'finds', 'finding'],
	set: ['sets', 'setting'],
	stand: ['stood', 'stands', 'standing'],
	run: ['ran', 'runs', 'running'],
	keep: ['kept', 'keeps', 'keeping'],
	leave: ['left', 'leaves', 'leaving'],
	let: ['lets', 'letting'],
	cut: ['cuts', 'cutting'],
	begin: ['began', 'begun', 'begins', 'beginning'],
	break: ['broke', 'broken', 'breaks', 'breaking'],
	choose: ['chose', 'chosen', 'chooses', 'choosing'],
	do: ['does', 'did', 'done', 'doing'],
	drive: ['drove', 'driven', 'drives', 'driving'],
	eat: ['ate', 'eaten', 'eats', 'eating'],
	fall: ['fell', 'fallen', 'falls', 'falling'],
	feel: ['felt', 'feels', 'feeling'],
	fly: ['flew', 'flown', 'flies', 'flying'],
	forget: ['forgot', 'forgotten', 'forgets', 'forgetting'],
	grow: ['grew', 'grown', 'grows', 'growing'],
	hear: ['heard', 'hears', 'hearing'],
	know: ['knew', 'known', 'knows', 'knowing'],
	lose: ['lost', 'loses', 'losing'],
	mean: ['meant', 'means', 'meaning'],
	meet: ['met', 'meets', 'meeting'],
	pay: ['paid', 'pays', 'paying'],
	read: ['reads', 'reading'],
	ride: ['rode', 'ridden', 'rides', 'riding'],
	rise: ['rose', 'risen', 'rises', 'rising'],
	say: ['said', 'says', 'saying'],
	see: ['saw', 'seen', 'sees', 'seeing'],
	sell: ['sold', 'sells', 'selling'],
	send: ['sent', 'sends', 'sending'],
	sit: ['sat', 'sits', 'sitting'],
	sleep: ['slept', 'sleeps', 'sleeping'],
	speak: ['spoke', 'spoken', 'speaks', 'speaking'],
	spend: ['spent', 'spends', 'spending'],
	swim: ['swam', 'swum', 'swims', 'swimming'],
	tell: ['told', 'tells', 'telling'],
	think: ['thought', 'thinks', 'thinking'],
	understand: ['understood', 'understands', 'understanding'],
	wake: ['woke', 'woken', 'wakes', 'waking'],
	wear: ['wore', 'worn', 'wears', 'wearing'],
	win: ['won', 'wins', 'winning'],
	write: ['wrote', 'written', 'writes', 'writing'],
	buy: ['bought', 'buys', 'buying'],
	catch: ['caught', 'catches', 'catching'],
	deal: ['dealt', 'deals', 'dealing'],
	draw: ['drew', 'drawn', 'draws', 'drawing'],
	drink: ['drank', 'drunk', 'drinks', 'drinking'],
	hang: ['hung', 'hangs', 'hanging'],
	hide: ['hid', 'hidden', 'hides', 'hiding'],
	hit: ['hits', 'hitting'],
	lay: ['laid', 'lays', 'laying'],
	lie: ['lay', 'lain', 'lies', 'lying'],
	light: ['lit', 'lights', 'lighting'],
	shoot: ['shot', 'shoots', 'shooting'],
	shut: ['shuts', 'shutting'],
	sing: ['sang', 'sung', 'sings', 'singing'],
	slide: ['slid', 'slides', 'sliding'],
	stick: ['stuck', 'sticks', 'sticking'],
	strike: ['struck', 'strikes', 'striking'],
	teach: ['taught', 'teaches', 'teaching'],
	throw: ['threw', 'thrown', 'throws', 'throwing']
};

function verbForms(base: string): Set<string> {
	const forms = new Set<string>([base, `${base}s`, `${base}es`, `${base}ed`, `${base}d`, `${base}ing`]);
	if (/[^aeiou]y$/.test(base)) {
		forms.add(`${base.slice(0, -1)}ies`);
		forms.add(`${base.slice(0, -1)}ied`);
	}
	if (/e$/.test(base)) forms.add(`${base.slice(0, -1)}ing`);
	if (/[^aeiou][aeiou][^aeiouwxy]$/.test(base)) {
		const last = base.slice(-1);
		forms.add(`${base}${last}ed`);
		forms.add(`${base}${last}ing`);
	}
	for (const form of IRREGULAR_VERB_FORMS[base] ?? []) forms.add(form);
	return forms;
}

function contextTokens(context: string): string[] {
	return context.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) ?? [];
}

/**
 * Posiciones donde una forma del verbo (`firstWord`) va seguida de las
 * partículas indicadas. La regla asume que verbo y partícula(s) son contiguos
 * en la frase (es el caso de los 20 ítems; documentado en el README).
 */
function findVerbParticleMatches(
	tokens: readonly string[],
	firstWord: string,
	particles: readonly string[]
): number[] {
	const forms = verbForms(firstWord);
	const matches: number[] = [];
	for (let index = 0; index < tokens.length; index += 1) {
		if (!forms.has(tokens[index] ?? '')) continue;
		let found = particles.length > 0;
		for (let offset = 0; offset < particles.length; offset += 1) {
			if (tokens[index + 1 + offset] !== particles[offset]) {
				found = false;
				break;
			}
		}
		if (found) matches.push(index);
	}
	return matches;
}

/** Partícula marcada en la definición PHaVE: "(+ with)" → "with"; "(+ well/badly)" → null. */
function particleMarker(definition: string): string | null {
	const match = definition.match(/\(\+\s*([A-Za-z]+)\)/);
	return match?.[1] ? match[1].toLowerCase() : null;
}

/** Texto normalizado para comparar definiciones/opciones con la PHaVE List. */
function normalizeDefinitionText(value: string): string {
	return value
		.toLowerCase()
		.replace(/\([^)]*\)/g, ' ')
		.replace(/[^a-z0-9 ]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Definiciones PHaVE normalizadas por banda (para los distractores). */
function phaveDefinitionsByBand(index: PhaveListIndex): Map<number, Set<string>> {
	const byBand = new Map<number, Set<string>>();
	for (const verb of index.values()) {
		const band = Math.ceil(verb.rank / 25);
		for (const sense of verb.senses) {
			const key = normalizeDefinitionText(sense.definition);
			if (!key) continue;
			if (!byBand.has(band)) byBand.set(band, new Set());
			byBand.get(band)?.add(key);
		}
	}
	return byBand;
}

const PHAVE_WORD_RE = /^[A-Za-z][A-Za-z'’-]*$/;

const phaveRecognitionItemSchema = z.object({
	id: z.string().min(1),
	verb: z.string().min(1),
	// #192: forma a mostrar (verbo base + 1 partícula) cuando la frase usa 3 palabras.
	display_verb: z.string().min(1).optional(),
	sense: z.number().int().min(1).max(4),
	rank: z.number().int().min(1).max(150),
	band: z.number().int().min(1).max(6),
	context: z.string().min(1),
	options: z.array(z.string().min(1)).min(2),
	answer: z.number().int().min(0),
	status: statusSchema
});

type PhaveRecognitionItem = z.infer<typeof phaveRecognitionItemSchema>;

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

/**
 * Reglas de un ítem de reconocimiento PHaVE (#191/#192), deterministas:
 * - 4 opciones únicas; definiciones con forma de frase verbal (sin "Said to…"/"!");
 * - `verb` = verbo PHaVE base de 2 palabras, coherente con `(rank, verb, sense, band)`
 *   de la PHaVE List oficial;
 * - `display_verb` opcional = `verb` + 1 partícula; OBLIGATORIO si la acepción
 *   PHaVE está marcada con "(+ X)" (p. ej. `come up` #1 → `(+ with)`), y la
 *   frase debe usar esa forma completa; si la acepción no tiene marcador,
 *   `display_verb` no debe estar;
 * - la frase no puede usar una partícula extra que el encabezado no muestre,
 *   salvo preposición normal de `NORMAL_PREPOSITIONS` (excepción declarada);
 * - los 3 distractores son definiciones de la PHaVE List de la misma banda,
 *   distintos de la correcta; y la definición correcta no aparece en campos
 *   visibles (`verb`, `display_verb`, `context`, `instructions`).
 */
function validatePhaveRecognitionItem(params: {
	item: PhaveRecognitionItem;
	instructions: string;
	file: string;
	phaveIndex: PhaveListIndex | null;
	errors: ContentValidationError[];
}): void {
	const { item, instructions, file, phaveIndex, errors } = params;
	const push = (message: string) => errors.push({ file, itemId: item.id, message });

	// --- opciones ---
	if (item.options.length !== 4) {
		push('options: must have exactly 4 options (1 correct definition + 3 distractors)');
	}
	const normalizedOptions = item.options.map(normalizeDefinitionText);
	if (new Set(normalizedOptions).size !== item.options.length) {
		push('options: option texts must be unique');
	}
	item.options.forEach((option, optionIndex) => {
		// Defecto #191: definiciones tipo exclamación ("Said to …") que se
		// descartan por la forma sin saber el verbo.
		if (/^said to\b/i.test(option.trim()) || option.includes('!')) {
			push(
				`options[${optionIndex}]: must be a verb-phrase definition, not a speech-act/exclamation formula ("Said to …", "!")`
			);
		}
	});
	if (item.answer >= item.options.length) {
		push(`answer: index ${item.answer} is out of range (${item.options.length} options)`);
	}

	// --- verb: 2 palabras y coherencia con la PHaVE List ---
	const verb = item.verb.trim();
	const verbParts = verb.split(/\s+/);
	const verbShapeOk =
		verb === item.verb &&
		verbParts.length === 2 &&
		verbParts.every((part) => PHAVE_WORD_RE.test(part));
	if (!verbShapeOk) {
		push('verb: must be exactly 2 words (the PHaVE base verb, e.g. "come up")');
	}
	const firstWord = verbParts[0] ?? '';
	const baseParticles = verbParts.slice(1);
	const reference = phaveIndex?.get(item.rank) ?? null;
	const referenceSense = reference?.senses.find((sense) => sense.sense === item.sense) ?? null;
	if (phaveIndex) {
		if (!reference) {
			push(`rank: ${item.rank} does not exist in the PHaVE list`);
		} else {
			if (verbShapeOk && reference.verb !== verb) {
				push(`verb: must be the PHaVE verb at rank ${item.rank} ("${reference.verb}")`);
			}
			if (!referenceSense) {
				push(
					`sense: ${item.sense} does not exist in the PHaVE list for "${reference.verb}" (rank ${item.rank}, ${reference.senses.length} sense(s))`
				);
			}
		}
	}

	// --- display_verb: forma mostrada y partícula obligatoria de la acepción ---
	const marker = referenceSense ? particleMarker(referenceSense.definition) : null;
	const expectedDisplay = marker && verbShapeOk ? `${verb} ${marker}` : null;
	const display = item.display_verb ?? null;
	if (display !== null) {
		const displayParts = display.split(/\s+/);
		if (display !== display.trim() || /\s{2,}/.test(display)) {
			push('display_verb: must not contain leading, trailing or repeated spaces');
		} else if (
			verbShapeOk &&
			(displayParts.length !== 3 ||
				displayParts[0] !== verbParts[0] ||
				displayParts[1] !== verbParts[1] ||
				!PHAVE_WORD_RE.test(displayParts[2] ?? ''))
		) {
			push(`display_verb: must be "${verb}" plus exactly one particle (3 words)`);
		}
	}
	if (marker && expectedDisplay) {
		if (display === null) {
			push(
				`display_verb: is required: the PHaVE sense at rank ${item.rank}#${item.sense} is marked "(+ ${marker})" (show "${expectedDisplay}")`
			);
		} else if (display !== expectedDisplay) {
			push(
				`display_verb: must be "${expectedDisplay}": the PHaVE sense at rank ${item.rank}#${item.sense} is marked "(+ ${marker})"`
			);
		}
	} else if (marker === null && referenceSense && display !== null) {
		push(
			`display_verb: must not be set: the PHaVE sense at rank ${item.rank}#${item.sense} has no particle marker (the header shows "${verb}")`
		);
	}

	// --- frase: forma usada y partícula no mostrada ---
	if (verbShapeOk) {
		const displayParts = display !== null ? display.split(/\s+/) : null;
		const displayIsCoherent =
			displayParts !== null &&
			displayParts.length === 3 &&
			displayParts[0] === verbParts[0] &&
			displayParts[1] === verbParts[1];
		const shownParticles = displayIsCoherent && displayParts ? displayParts.slice(1) : baseParticles;
		const shownForm = displayIsCoherent && display ? display : verb;
		const tokens = contextTokens(item.context);

		if (marker && expectedDisplay) {
			const requiredParticles = [...baseParticles, marker];
			if (findVerbParticleMatches(tokens, firstWord, requiredParticles).length === 0) {
				push(
					`context: does not use the full form "${expectedDisplay}" required by the PHaVE sense at rank ${item.rank}#${item.sense} ("+ ${marker}")`
				);
			}
		}

		const matches = findVerbParticleMatches(tokens, firstWord, shownParticles);
		if (marker === null && matches.length === 0) {
			push(`context: does not use "${verb}" (or an inflected form) followed by its particle(s)`);
		}
		for (const matchIndex of matches) {
			const extra = tokens[matchIndex + 1 + shownParticles.length];
			if (!extra) continue;
			// Si la partícula obligatoria no está mostrada, el error ya está en display_verb.
			if (marker !== null && extra === marker) continue;
			if (NORMAL_PREPOSITIONS.has(extra)) continue;
			if (PARTICLE_WORDS.has(extra)) {
				push(
					`context: uses the particle "${extra}" after "${shownForm}" but the header does not show it; set display_verb to "${shownForm} ${extra}" or rewrite the context`
				);
			}
		}
	}

	// --- distractores: definiciones PHaVE de la misma banda ---
	if (phaveIndex && item.band >= 1 && item.band <= 6) {
		const bandDefinitions = phaveDefinitionsByBand(phaveIndex).get(item.band) ?? new Set<string>();
		item.options.forEach((_option, optionIndex) => {
			if (optionIndex === item.answer) return;
			if (!bandDefinitions.has(normalizedOptions[optionIndex] ?? '')) {
				push(`options[${optionIndex}]: distractor must be a PHaVE List definition from band ${item.band}`);
			}
		});
	}

	// --- la clave no aparece en campos visibles ---
	const correctOption = item.options[item.answer];
	if (correctOption) {
		const correctText = normalizeDefinitionText(correctOption);
		if (correctText.length >= 12) {
			const visible: Array<[string, string]> = [
				['verb', item.verb],
				['display_verb', item.display_verb ?? ''],
				['context', item.context],
				['instructions', instructions]
			];
			for (const [field, value] of visible) {
				if (normalizeDefinitionText(value).includes(correctText)) {
					push(`${field}: must not contain the correct answer text (it would reveal the key)`);
				}
			}
		}
	}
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

	const phaveIndex = loadPhaveList(file, errors);
	const instructionsText = typeof doc.instructions === 'string' ? doc.instructions : '';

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
		validatePhaveRecognitionItem({
			item,
			instructions: instructionsText,
			file,
			phaveIndex,
			errors
		});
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

const listeningScriptLineSchema = z.object({
	speaker: z.string().min(1),
	text: z.string().min(1)
});

const listeningExtractSchema = z.object({
	id: z.string().min(1),
	part: z.number().int().min(1).max(4),
	/** Variedad/voces/contexto del extracto (C-02; H-401). */
	variety: z.string().min(1),
	voices: z
		.array(
			z.object({
				speaker: z.string().min(1),
				description: z.string().min(1)
			})
		)
		.min(1),
	context: z.string().min(1),
	/** Ruta relativa a `content/placement/` (p. ej. `audio/lx1.mp3`). */
	audio: z.string().min(1),
	/** Transcripción (se muestra en review solo tras entregar; H-401). */
	script: z.array(listeningScriptLineSchema).min(1),
	items: z.array(z.unknown())
});

/** C-02/H-401: audio C-02 pregenerado bajo `content/placement/audio/`. */
const LISTENING_AUDIO_PATH = /^audio\/[A-Za-z0-9][A-Za-z0-9._-]*\.(mp3|wav|m4a|ogg)$/;

function validateListeningFile(
	doc: unknown,
	file: string,
	ctx: ValidationContext,
	errors: ContentValidationError[],
	contentDir: string
): void {
	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return;
	}
	validateHeader(file, doc, errors);

	// H-401 · máximo 2 reproducciones por extracto (C-02: plays: 2).
	if (typeof doc.plays !== 'number' || !Number.isInteger(doc.plays) || doc.plays < 1 || doc.plays > 2) {
		errors.push({
			file,
			itemId: null,
			message: 'plays: must be an integer between 1 and 2 (max two plays)'
		});
	}

	const extractsRaw = doc.extracts;
	if (!Array.isArray(extractsRaw)) {
		errors.push({ file, itemId: null, message: 'extracts: must be an array' });
		return;
	}
	if (extractsRaw.length !== 2) {
		errors.push({
			file,
			itemId: null,
			message: 'extracts: expected 2 extracts (Listening 1 and Listening 3)'
		});
	}
	const seenItemIds = new Map<string, number>();
	const seenExtractIds = new Set<string>();
	const partsSeen = new Set<number>();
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
		partsSeen.add(extract.part);
		if (!LISTENING_AUDIO_PATH.test(extract.audio)) {
			errors.push({
				file,
				itemId: extract.id,
				message: 'audio: must be a file under audio/ (.mp3, .wav, .m4a or .ogg)'
			});
		} else {
			const absolute = path.join(contentDir, 'placement', extract.audio);
			const ok = (() => {
				try {
					const stat = fs.statSync(absolute);
					return stat.isFile() && stat.size > 0;
				} catch {
					return false;
				}
			})();
			if (!ok) {
				errors.push({
					file,
					itemId: extract.id,
					message: 'audio: file not found or empty under content/placement/audio'
				});
			}
		}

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
	// H-401 · Listening 1 y 3 (C-02): exactamente un extracto de cada parte.
	if (extractsRaw.length === 2 && (partsSeen.size !== 2 || !partsSeen.has(1) || !partsSeen.has(3))) {
		errors.push({
			file,
			itemId: null,
			message: 'extracts: must be Listening Part 1 and Part 3 (one each)'
		});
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

	// H-402 · PW-1 (C-02): ensayo de 150–180 palabras, 25 min, con notes; sin
	// claves ni feedback. El prompt no es un banco de ítems: solo consigna,
	// notas y consigna de escritura.
	const FORBIDDEN_PROMPT_FIELDS = [
		'answer',
		'answers',
		'answer_text',
		'feedback',
		'key',
		'keys',
		'score',
		'scores',
		'rubric',
		'correction'
	] as const;
	const rejectPromptFields = (value: unknown, label: string): void => {
		if (!isRecord(value)) return;
		for (const field of FORBIDDEN_PROMPT_FIELDS) {
			if (field in value) {
				errors.push({
					file,
					itemId: label,
					message: `${label}.${field}: not allowed in a production prompt (no keys/feedback)`
				});
			}
		}
	};
	rejectPromptFields(doc.writing, 'writing');
	const writing = doc.writing;
	if (!isRecord(writing)) {
		errors.push({ file, itemId: null, message: 'writing: must be a mapping' });
	} else {
		if (writing.id !== 'PW-1') {
			errors.push({ file, itemId: 'writing', message: 'id: must be "PW-1"' });
		}
		if (writing.genre !== 'essay') {
			errors.push({ file, itemId: 'PW-1', message: 'genre: must be "essay"' });
		}
		const words = writing.words;
		if (
			!isRecord(words) ||
			typeof words.min !== 'number' ||
			typeof words.max !== 'number' ||
			words.min !== 150 ||
			words.max !== 180
		) {
			errors.push({
				file,
				itemId: 'PW-1',
				message: 'words: must be { min: 150, max: 180 } (H-402)'
			});
		}
		if (writing.time_minutes !== 25) {
			errors.push({
				file,
				itemId: 'PW-1',
				message: 'time_minutes: must be 25 (H-402)'
			});
		}
		if (typeof writing.instructions !== 'string' || !writing.instructions.trim()) {
			errors.push({
				file,
				itemId: 'PW-1',
				message: 'instructions: must be a non-empty string'
			});
		}
		const notes = writing.notes;
		if (
			!isRecord(notes) ||
			typeof notes.title !== 'string' ||
			!notes.title.trim() ||
			!Array.isArray(notes.methods) ||
			notes.methods.length === 0 ||
			!Array.isArray(notes.opinions) ||
			notes.opinions.length === 0
		) {
			errors.push({
				file,
				itemId: 'PW-1',
				message: 'notes: must include title, methods[] and opinions[] (H-402)'
			});
		}
	}
	if (isRecord(doc.speaking)) {
		rejectPromptFields(doc.speaking, 'speaking');
		rejectPromptFields(doc.speaking.long_turn, 'speaking.long_turn');
		rejectPromptFields(doc.speaking.discussion, 'speaking.discussion');
	}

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

// --- guided-tasks/guided-tasks.yaml (H-108; plan.md §4.6) ---

const GUIDED_SKILLS = [
	'reading',
	'use_of_english',
	'writing',
	'listening',
	'speaking'
] as const;
type GuidedSkill = (typeof GUIDED_SKILLS)[number];

/** Parte del examen a la que corresponde `examPart` según la destreza. */
const GUIDED_SKILL_PARTS: Record<GuidedSkill, { min: number; max: number; prefix: string }> = {
	reading: { min: 5, max: 8, prefix: 'RUE' },
	use_of_english: { min: 1, max: 4, prefix: 'RUE' },
	writing: { min: 1, max: 2, prefix: 'W' },
	listening: { min: 1, max: 4, prefix: 'L' },
	speaking: { min: 1, max: 4, prefix: 'S' }
};

/** Destrezas `self_reported` en R1 (auth-dev/H-108): el YAML debe cubrirlas. */
const R1_SELF_REPORTED_SKILLS = ['reading', 'listening', 'speaking'] as const;

const guidedTaskSchema = z.object({
	id: z.string().min(1),
	skill: z.enum(GUIDED_SKILLS),
	examPart: z.number().int().min(1),
	subskills: z.array(z.string().min(1)).min(1),
	minutes: z.number().int().min(1).max(60),
	title: z.string().min(1),
	instruction: z.string().min(1),
	reflectionQuestion: z.string().min(1)
});

/**
 * Tareas guiadas fuera de la app (H-108): cada tarea lleva su ExamTarget
 * (skill + examPart + subskills validated de esa parte; `S.*` transversal en
 * Speaking), título/instrucción en inglés y una pregunta de reflexión de una
 * línea. Debe haber tareas para las tres destrezas `self_reported` de R1.
 */
function validateGuidedTasksFile(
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
	// Política de contenido: fuente y licencia explícitas.
	if (typeof doc.source !== 'string' || !doc.source.trim()) {
		errors.push({ file, itemId: null, message: 'source: must be a non-empty string' });
	}
	if (typeof doc.license !== 'string' || !doc.license.trim()) {
		errors.push({ file, itemId: null, message: 'license: must be a non-empty string' });
	}

	const tasksRaw = doc.tasks;
	if (!Array.isArray(tasksRaw)) {
		errors.push({ file, itemId: null, message: 'tasks: must be an array' });
		return;
	}

	const seen = new Map<string, number>();
	const skillsSeen = new Set<string>();
	for (let index = 0; index < tasksRaw.length; index += 1) {
		const raw: unknown = tasksRaw[index];
		const itemId =
			isRecord(raw) && typeof raw.id === 'string' && raw.id.trim()
				? raw.id.trim()
				: `tasks[${index}]`;
		const parsed = guidedTaskSchema.safeParse(raw);
		if (!parsed.success) {
			pushZodIssues(errors, file, itemId, parsed.error);
			continue;
		}
		const task = parsed.data;
		skillsSeen.add(task.skill);

		const previous = seen.get(task.id);
		if (previous !== undefined) {
			errors.push({
				file,
				itemId: task.id,
				message: `id: duplicate task id (first at tasks[${previous}])`
			});
		} else {
			seen.set(task.id, index);
		}

		if (/[\r\n]/.test(task.title)) {
			errors.push({ file, itemId: task.id, message: 'title: must be a single line' });
		}
		if (/[\r\n]/.test(task.reflectionQuestion) || !task.reflectionQuestion.trim().endsWith('?')) {
			errors.push({
				file,
				itemId: task.id,
				message: 'reflectionQuestion: must be a one-line question ending with "?"'
			});
		}

		const range = GUIDED_SKILL_PARTS[task.skill];
		if (task.examPart < range.min || task.examPart > range.max) {
			errors.push({
				file,
				itemId: task.id,
				message: `examPart: must be between ${range.min} and ${range.max} for ${task.skill}`
			});
			continue;
		}
		const partCode = `${range.prefix}${task.examPart}`;
		if (!ctx.examParts.has(partCode)) {
			errors.push({
				file,
				itemId: task.id,
				message: `examPart: ${partCode} does not exist in content/exam-parts.yaml`
			});
			continue;
		}
		checkTargets({
			file,
			itemId: task.id,
			partCode,
			codes: task.subskills,
			missingMessage: 'subskills is required',
			ctx,
			errors
		});
	}

	if (tasksRaw.length === 0) {
		errors.push({ file, itemId: null, message: 'tasks: must contain at least one guided task' });
	}
	for (const skill of R1_SELF_REPORTED_SKILLS) {
		if (!skillsSeen.has(skill)) {
			errors.push({
				file,
				itemId: null,
				message: `tasks: expected at least one guided task for ${skill} (self_reported in R1)`
			});
		}
	}
}

// --- practice/phave-practice.yaml (H-203: contextos con hueco) ---

const practiceGapItemSchema = z.object({
	verb: z.string().min(1),
	sense: z.number().int().min(1).max(4),
	rank: z.number().int().min(1).max(150),
	band: z.number().int().min(1).max(6),
	context: z.string().min(1),
	answer: z.string().min(1),
	gap: z.enum(['full', 'verb_only']),
	lemmas: z.array(z.string().min(1)).min(1),
	source: z.enum(['phave_example', 'now_you'])
});

/**
 * Contextos de práctica de H-203: una entrada por acepción PHaVE (288).
 * - `phave_example` (271): `context` es el `example` oficial con el hueco
 *   `____` en lugar de la forma verbal (verbo flexionado + partícula base);
 *   `answer` es esa forma superficial y debe reconstruir el ejemplo.
 * - `now_you` (17, verbos separables): `context` es una frase con un hueco;
 *   `answer` es la forma superficial (con partícula si `gap: full`, solo el
 *   verbo si `gap: verb_only`).
 */
function validatePracticeGapFile(
	doc: unknown,
	file: string,
	errors: ContentValidationError[]
): void {
	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return;
	}
	validateHeader(file, doc, errors);
	for (const field of ['source_list', 'citation', 'license'] as const) {
		if (typeof doc[field] !== 'string' || !doc[field].trim()) {
			errors.push({ file, itemId: null, message: `${field}: must be a non-empty string` });
		}
	}
	if (typeof doc.source_list === 'string' && doc.source_list.trim() !== 'phave-list-2014') {
		errors.push({ file, itemId: null, message: 'source_list: must be "phave-list-2014"' });
	}

	const phaveIndex = loadPhaveList(file, errors);
	const itemsRaw = doc.items;
	if (!Array.isArray(itemsRaw)) {
		errors.push({ file, itemId: null, message: 'items: must be an array' });
		return;
	}

	const seen = new Set<string>();
	for (let index = 0; index < itemsRaw.length; index += 1) {
		const raw: unknown = itemsRaw[index];
		const itemId =
			isRecord(raw) && typeof raw.verb === 'string' && typeof raw.sense === 'number'
				? `${raw.verb}#${raw.sense}`
				: `items[${index}]`;
		const parsed = practiceGapItemSchema.safeParse(raw);
		if (!parsed.success) {
			pushZodIssues(errors, file, itemId, parsed.error);
			continue;
		}
		const item = parsed.data;
		const push = (message: string) => errors.push({ file, itemId, message });

		const key = `${item.rank}:${item.sense}`;
		if (seen.has(key)) push('items: duplicate entry for the same PHaVE sense');
		seen.add(key);

		const verbParts = item.verb.trim().split(/\s+/);
		const baseParticles = verbParts.slice(1);
		const baseParticle = baseParticles[0] ?? '';
		const answerTokens = item.answer.split(/\s+/);
		const expectedBand = Math.ceil(item.rank / 25);
		if (item.band !== expectedBand) {
			push(`band: must be ${expectedBand} for rank ${item.rank} (ceil(rank/25)), found ${item.band}`);
		}
		const reference = phaveIndex?.get(item.rank) ?? null;
		const referenceSense = reference?.senses.find((sense) => sense.sense === item.sense) ?? null;
		if (phaveIndex) {
			if (!reference) {
				push(`rank: ${item.rank} does not exist in the PHaVE list`);
			} else {
				if (reference.verb !== item.verb) {
					push(`verb: must be the PHaVE verb at rank ${item.rank} ("${reference.verb}")`);
				}
				if (!referenceSense) {
					push(
						`sense: ${item.sense} does not exist in the PHaVE list for "${reference.verb}" (rank ${item.rank})`
					);
				}
			}
		}

		const gapCount = (item.context.match(/____/g) ?? []).length;
		if (gapCount !== 1) push('context: must contain exactly one gap "____"');
		if (item.answer.includes('____')) push('answer: must not contain the gap marker');
		if (item.answer !== item.answer.trim()) {
			push('answer: must not have leading or trailing spaces');
		}

		if (item.source === 'phave_example') {
			if (item.gap !== 'full') {
				push('gap: must be "full" for entries derived from the PHaVE example');
			}
			if (
				referenceSense?.example &&
				item.context.replace('____', item.answer) !== referenceSense.example
			) {
				push(
					'context/answer: inserting the answer into the gap must reproduce the PHaVE example of this sense'
				);
			}
			if (
				verbParts.length !== 2 ||
				answerTokens.length !== 2 ||
				answerTokens[1]?.toLowerCase() !== baseParticle.toLowerCase()
			) {
				push(`answer: must be the verb form followed by the base particle "${baseParticle}"`);
			}
			if (item.lemmas.length !== 1 || item.lemmas[0] !== item.verb) {
				push(`lemmas: must be ["${item.verb}"]`);
			}
			if (referenceSense) {
				const marker = particleMarker(referenceSense.definition);
				if (marker) {
					const afterGap = item.context.split('____')[1] ?? '';
					if (!new RegExp(`^\\s*${marker}\\b`, 'i').test(afterGap)) {
						push(
							`context: the particle "${marker}" marked by PHaVE must stay visible right after the gap`
						);
					}
				}
			}
		} else {
			// now_you: frase con hueco; answer superficial.
			if (item.gap === 'full') {
				if (
					verbParts.length !== 2 ||
					answerTokens[answerTokens.length - 1]?.toLowerCase() !== baseParticle.toLowerCase()
				) {
					push(`answer: with gap "full" it must end with the base particle "${baseParticle}"`);
				}
				if (item.lemmas.length !== 1 || item.lemmas[0] !== item.verb) {
					push(`lemmas: with gap "full" it must be ["${item.verb}"]`);
				}
			} else {
				if (answerTokens.length !== 1) {
					push('answer: with gap "verb_only" it must be a single verb form');
				} else if (verbForms(verbParts[0] ?? '').has((answerTokens[0] ?? '').toLowerCase())) {
					// forma verbal válida
				} else {
					push(`answer: "${answerTokens[0]}" is not a form of "${verbParts[0]}"`);
				}
				if (item.lemmas.length !== 1 || item.lemmas[0] !== verbParts[0]) {
					push(`lemmas: with gap "verb_only" it must be ["${verbParts[0]}"]`);
				}
				const afterGap = item.context.split('____')[1] ?? '';
				if (baseParticle && !new RegExp(`\\b${baseParticle}\\b`, 'i').test(afterGap)) {
					push(
						`context: with gap "verb_only" the base particle "${baseParticle}" must appear in the sentence`
					);
				}
			}
		}
	}

	if (phaveIndex) {
		const senseKeys = [...phaveIndex.values()].flatMap((verb) =>
			verb.senses.map((sense) => `${verb.rank}:${sense.sense}`)
		);
		if (itemsRaw.length !== senseKeys.length) {
			errors.push({
				file,
				itemId: null,
				message: `items: expected ${senseKeys.length} entries (one per PHaVE sense), found ${itemsRaw.length}`
			});
		} else {
			const missing = senseKeys.filter((key) => !seen.has(key)).length;
			if (missing > 0) {
				errors.push({
					file,
					itemId: null,
					message: `items: missing entries for ${missing} PHaVE sense(s)`
				});
			}
		}
	}
}

// --- phave/encounters/band-*.yaml (C-08 · H-207) ---

const ENCOUNTER_BAND_NUMBERS = [1, 2, 3, 4, 5, 6] as const;
const ENCOUNTER_BAND_FILE_RE = /^band-(\d+)\.yaml$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const encounterFileHeaderSchema = z
	.object({
		version: z.string().regex(/^\d+\.\d+\.\d+$/),
		status: z.enum(['unreviewed', 'validated', 'reported']),
		source: z.enum(['ai', 'author']),
		source_list: z.literal('phave-list-2014'),
		citation: z.string().min(1),
		subskill: z.string().min(1).optional(),
		band: z.number().int().min(1).max(6),
		cards: z.array(z.unknown()).min(1)
	})
	.strict();

const wordCount = (value: string): number =>
	value
		.trim()
		.split(/\s+/)
		.filter((word) => word.length > 0).length;

function sameNormalizedText(a: string, b: string): boolean {
	return normalizeDefinitionText(a) === normalizeDefinitionText(b);
}

function uniqueNormalized(values: readonly string[]): boolean {
	return new Set(values.map((value) => normalizeDefinitionText(value))).size === values.length;
}

function validateEncounterCard(params: {
	card: EncounterYamlCard;
	file: string;
	headerBand: number | null;
	phaveIndex: PhaveListIndex | null;
	seen: Set<string>;
	seenIds: Set<string>;
	bandCounts: Map<number, number>;
	errors: ContentValidationError[];
}): void {
	const { card, file, headerBand, phaveIndex, seen, seenIds, bandCounts, errors } = params;
	const itemId = card.id;
	const push = (message: string) => errors.push({ file, itemId, message });

	// Identidad PHaVE: (rank, form, sense, band) y coherencia con la lista oficial.
	const reference = phaveIndex?.get(card.rank) ?? null;
	const referenceSense = reference?.senses.find((sense) => sense.sense === card.sense) ?? null;
	const expectedBand = Math.ceil(card.rank / 25);
	const expectedId = `PHV-${String(card.rank).padStart(3, '0')}-${card.sense}`;
	if (card.id !== expectedId) {
		push(`id: must be "${expectedId}" for rank ${card.rank} and sense ${card.sense}`);
	}
	if (card.band !== expectedBand) {
		push(`band: must be ${expectedBand} for rank ${card.rank} (ceil(rank/25)), found ${card.band}`);
	}
	if (headerBand !== null && card.band !== headerBand) {
		push(`band: must match the file band (${headerBand}), found ${card.band}`);
	}
	if (phaveIndex) {
		if (!reference) {
			push(`rank: ${card.rank} does not exist in the PHaVE list`);
		} else {
			if (reference.verb !== card.form) {
				push(`form: must be the PHaVE verb at rank ${card.rank} ("${reference.verb}")`);
			}
			if (!referenceSense) {
				push(
					`sense: ${card.sense} does not exist in the PHaVE list for "${reference.verb}" (rank ${card.rank})`
				);
			} else {
				if (card.definition_list !== referenceSense.definition) {
					push(
						`definition_list: must equal the PHaVE definition for rank ${card.rank} sense ${card.sense}`
					);
				}
				if (card.example_context !== referenceSense.example) {
					push(
						`example_context: must equal the PHaVE example for rank ${card.rank} sense ${card.sense}`
					);
				}
				if (
					referenceSense.usage_pct !== undefined &&
					Math.abs(card.usage_pct - referenceSense.usage_pct) > 0.001
				) {
					push(
						`usage_pct: must equal the PHaVE usage percentage for rank ${card.rank} sense ${card.sense} (${referenceSense.usage_pct})`
					);
				}
				if (referenceSense.learnability === 'idiomatic' && !card.metaphor) {
					push('metaphor: is required when the PHaVE sense is idiomatic');
				}
			}
		}
	}
	if (card.form.trim().split(/\s+/).length !== 2) {
		push('form: must be the 2-word PHaVE base verb');
	}

	// Contenido de la ficha.
	if (wordCount(card.definition) > 15) {
		push(`definition: must have 15 words or fewer, found ${wordCount(card.definition)}`);
	}
	if (sameNormalizedText(card.example_other_register, card.example_context)) {
		push('example_other_register: must differ from example_context');
	}
	if (card.partners.length < 2 || card.partners.length > 3) {
		push(`partners: must have 2 or 3 items, found ${card.partners.length}`);
	}
	if (!uniqueNormalized(card.partners)) push('partners: items must be unique');
	if (!uniqueNormalized(card.family)) push('family: items must be unique');
	if (card.learnability === 'idiomatic' && !card.metaphor) {
		push('metaphor: is required when learnability is "idiomatic"');
	}

	// Now you: un hueco, lemas aceptados coherentes con `gap`, sin filtrar la respuesta.
	const nowYou = card.now_you;
	const sentence = nowYou.sentence;
	const gapCount = (sentence.match(/____/g) ?? []).length;
	if (gapCount !== 1) push('now_you.sentence: must contain exactly one gap "____"');
	if (sentence.replace('____', '').includes('_')) {
		push('now_you.sentence: must not contain other underscores besides the single gap');
	}
	const verbParts = card.form.trim().split(/\s+/);
	const firstWord = verbParts[0] ?? '';
	const baseParticles = verbParts.slice(1);
	if (nowYou.gap === 'full') {
		if (nowYou.accepted_lemmas[0] !== card.form) {
			push('now_you.accepted_lemmas: with gap "full" the first accepted lemma must equal the base verb (form)');
		}
	} else {
		if (nowYou.accepted_lemmas[0] !== firstWord) {
			push(
				'now_you.accepted_lemmas: with gap "verb_only" the first accepted lemma must be the base verb without particle'
			);
		}
		const afterGap = sentence.split('____')[1] ?? '';
		for (const particle of baseParticles) {
			if (!new RegExp(`\\b${particle}\\b`, 'i').test(afterGap)) {
				push(
					`now_you.sentence: with gap "verb_only" the base particle "${particle}" must appear in the sentence`
				);
			}
		}
	}
	const normalizedSentence = ` ${normalizeDefinitionText(sentence)} `;
	for (const lemma of nowYou.accepted_lemmas) {
		const normalizedLemma = normalizeDefinitionText(lemma);
		if (normalizedLemma && normalizedSentence.includes(` ${normalizedLemma} `)) {
			push('now_you.sentence: must not contain an accepted answer (the gap is the answer)');
			break;
		}
	}

	// Status/source y validación (spec §9: validated_by es UUID de usuario; el YAML
	// lo identifica por id, que es lo que guarda la FK de encounter_cards).
	if (card.status === 'validated') {
		if (!card.validated_by) {
			push('validated_by: is required when status is "validated"');
		} else if (!UUID_RE.test(card.validated_by)) {
			push('validated_by: must be the user id (uuid) when status is "validated"');
		}
		if (!card.validated_at) {
			push('validated_at: is required when status is "validated"');
		} else if (Number.isNaN(Date.parse(card.validated_at))) {
			push('validated_at: must be an ISO date when status is "validated"');
		}
	} else {
		if (card.validated_by !== null && card.validated_by !== undefined) {
			push('validated_by: must be empty unless status is "validated"');
		}
		if (card.validated_at !== null && card.validated_at !== undefined) {
			push('validated_at: must be empty unless status is "validated"');
		}
	}

	// Imagen opcional: H-207 funciona sin imagen; si se declara, debe ser coherente.
	const image = card.image;
	if (image) {
		if (image.source === 'gemini' && !image.prompt) {
			push('image.prompt: is required when image.source is "gemini"');
		}
		if (image.source === 'pexels' && !image.search) {
			push('image.search: is required when image.source is "pexels"');
		}
		if (image.status === 'generated') {
			if (!image.key) push('image.key: is required when image.status is "generated"');
			if (!image.alt) {
				push('image.alt: is required when image.status is "generated" (an image without alt is not shown)');
			}
		}
		if (image.key && !image.alt) {
			push('image.alt: is required when image.key is set (an image without alt is not shown)');
		}
		if (image.alt && wordCount(image.alt) > 15) {
			push(`image.alt: must have 15 words or fewer, found ${wordCount(image.alt)}`);
		}
	}

	// H-210: `audio_key` opcional; si viene, es la clave lógica del MP3 de ESTA
	// ficha (`phave/{cardId}.mp3`), nunca una URL ni una ruta arbitraria.
	if (card.audio_key !== null && card.audio_key !== undefined) {
		const expectedAudioKey = encounterAudioKey(expectedId);
		if (card.audio_key !== expectedAudioKey) {
			push(`audio_key: must be "${expectedAudioKey}" for this card (logical MP3 key, not a URL/path)`);
		}
	}

	// Cobertura: una ficha por acepción PHaVE, sin duplicados.
	const key = `${card.rank}:${card.sense}`;
	if (seen.has(key)) {
		push('cards: duplicate card for the same PHaVE sense');
	}
	seen.add(key);
	if (seenIds.has(card.id)) push('id: duplicate card id');
	seenIds.add(card.id);
	bandCounts.set(card.band, (bandCounts.get(card.band) ?? 0) + 1);
}

/**
 * Valida las bandas C-08 de `content/phave/encounters` si existe alguna
 * (si no hay `band-*.yaml`, se omite: las copias de fixtures sin C-08 siguen
 * validando). Devuelve las rutas mostradas de los archivos leídos.
 */
function validateEncounterBands(params: {
	encountersDir: string;
	displayFile: (fileName: string) => string;
	errors: ContentValidationError[];
	subskills?: Map<string, SubskillDef>;
}): string[] {
	const { encountersDir, displayFile, errors, subskills } = params;
	let entries: string[];
	try {
		entries = fs
			.readdirSync(encountersDir)
			.filter((entry) => ENCOUNTER_BAND_FILE_RE.test(entry))
			.sort((a, b) => Number(a.match(ENCOUNTER_BAND_FILE_RE)?.[1]) - Number(b.match(ENCOUNTER_BAND_FILE_RE)?.[1]));
	} catch {
		return [];
	}
	if (entries.length === 0) return [];

	const aggregateFile = displayFile('band-1.yaml');
	const phaveIndex = loadPhaveList(aggregateFile, errors);
	const filesChecked: string[] = [];
	const seen = new Set<string>();
	const seenIds = new Set<string>();
	const bandCounts = new Map<number, number>();
	const bandsPresent = new Set<number>();
	let totalCards = 0;

	for (const entry of entries) {
		const file = displayFile(entry);
		const absolute = path.join(encountersDir, entry);
		const entryBand = Number(entry.match(ENCOUNTER_BAND_FILE_RE)?.[1]);
		let text: string;
		try {
			text = fs.readFileSync(absolute, 'utf8');
		} catch {
			errors.push({ file, itemId: null, message: 'file cannot be read' });
			continue;
		}
		filesChecked.push(file);
		let doc: unknown;
		try {
			doc = YAML.parse(text);
		} catch (error) {
			errors.push({ file, itemId: null, message: `invalid YAML: ${(error as Error).message}` });
			continue;
		}
		if (!isRecord(doc)) {
			errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
			continue;
		}
		const header = encounterFileHeaderSchema.safeParse(doc);
		if (!header.success) {
			pushZodIssues(errors, file, null, header.error);
		}
		const rawCards: unknown[] = Array.isArray(doc.cards) ? doc.cards : [];
		totalCards += rawCards.length;
		bandsPresent.add(entryBand);
		if (header.success) {
			if (header.data.band !== entryBand) {
				errors.push({
					file,
					itemId: null,
					message: `band: must match the file name (band-${entryBand}.yaml)`
				});
			}
			if (header.data.subskill && subskills && subskills.size > 0) {
				const subskill = subskills.get(header.data.subskill);
				if (!subskill) {
					errors.push({
						file,
						itemId: null,
						message: `subskill: "${header.data.subskill}" does not exist in C-03`
					});
				} else if (subskill.status !== 'validated') {
					errors.push({
						file,
						itemId: null,
						message: `subskill: "${header.data.subskill}" must be "validated"`
					});
				}
			}
		}
		for (let index = 0; index < rawCards.length; index += 1) {
			const raw: unknown = rawCards[index];
			const itemId = isRecord(raw) && typeof raw.id === 'string' ? raw.id : `cards[${index}]`;
			const parsed = encounterCardSchema.safeParse(raw);
			if (!parsed.success) {
				pushZodIssues(errors, file, itemId, parsed.error);
				continue;
			}
			validateEncounterCard({
				card: parsed.data,
				file,
				headerBand: header.success ? header.data.band : null,
				phaveIndex,
				seen,
				seenIds,
				bandCounts,
				errors
			});
		}
	}

	for (const band of ENCOUNTER_BAND_NUMBERS) {
		if (!bandsPresent.has(band)) {
			errors.push({
				file: displayFile(`band-${band}.yaml`),
				itemId: null,
				message: 'file is missing'
			});
		}
	}

	if (phaveIndex) {
		const expectedKeys = [...phaveIndex.values()].flatMap((verb) =>
			verb.senses.map((sense) => ({ key: `${verb.rank}:${sense.sense}`, band: Math.ceil(verb.rank / 25) }))
		);
		if (totalCards !== expectedKeys.length) {
			errors.push({
				file: aggregateFile,
				itemId: null,
				message: `cards: expected ${expectedKeys.length} cards (one per PHaVE sense), found ${totalCards}`
			});
		}
		const expectedBandCounts = new Map<number, number>();
		for (const expected of expectedKeys) {
			expectedBandCounts.set(expected.band, (expectedBandCounts.get(expected.band) ?? 0) + 1);
		}
		for (const [band, expectedCount] of expectedBandCounts) {
			const foundCount = bandCounts.get(band) ?? 0;
			if (foundCount !== expectedCount) {
				errors.push({
					file: aggregateFile,
					itemId: null,
					message: `cards: band ${band} must have ${expectedCount} cards (one per PHaVE sense), found ${foundCount}`
				});
			}
		}
		const missing = expectedKeys.filter((expected) => !seen.has(expected.key)).length;
		if (missing > 0) {
			errors.push({
				file: aggregateFile,
				itemId: null,
				message: `cards: missing cards for ${missing} PHaVE sense(s)`
			});
		}
	}

	return filesChecked;
}

/**
 * Valida solo C-08 (bandas de `content/phave/encounters`). Lo usa
 * `content:import encounters` para rechazar el archivo antes de escribir nada.
 */
export function validateEncounterCardsDir(encountersDir: string): ContentValidationResult {
	const errors: ContentValidationError[] = [];
	const filesChecked = validateEncounterBands({
		encountersDir: path.resolve(encountersDir),
		displayFile: (fileName) => `content/phave/encounters/${fileName}`,
		errors
	});
	return { errors, filesChecked };
}

// --- notifications/*.yaml (H-208 · N-L1 y plantillas de mensaje) ---

/** Sin rachas ni culpa (notificaciones.md §1 y §8): se busca en claves y valores parseados. */
const NOTIFICATION_BANNED_RE = /\b(streaks?|missed|lost)\b/gi;
const NOTIFICATION_PLACEHOLDER_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
/** Tipos admitidos en avisos: ids/textos de plantilla, nunca contenido de aprendizaje. */
const NOTIFICATION_SAFE_VAR_TYPES = new Set(['int', 'number', 'string', 'bool', 'time', 'date']);
const NOTIFICATION_CONTENT_VAR_RE = /(answer|definition|example|context|translation|gloss|sense|item|word|phrase|option|prompt)/i;
const NOTIFICATION_CONDITION_KEYWORDS = new Set(['true', 'false', 'null', 'and', 'or', 'not']);

function notificationStrings(
	value: unknown,
	pathParts: string[] = []
): Array<{ path: string; value: string }> {
	if (typeof value === 'string') return [{ path: pathParts.join('.') || '(root)', value }];
	if (Array.isArray(value)) {
		return value.flatMap((entry, index) => notificationStrings(entry, [...pathParts, String(index)]));
	}
	if (isRecord(value)) {
		return Object.entries(value).flatMap(([key, entry]) =>
			notificationStrings(entry, [...pathParts, key])
		);
	}
	return [];
}

function notificationKeys(value: unknown, pathParts: string[] = []): string[] {
	if (Array.isArray(value)) {
		return value.flatMap((entry, index) => notificationKeys(entry, [...pathParts, String(index)]));
	}
	if (isRecord(value)) {
		return Object.entries(value).flatMap(([key, entry]) => [
			[...pathParts, key].join('.'),
			...notificationKeys(entry, [...pathParts, key])
		]);
	}
	return [];
}

function notificationWhenConditions(
	value: unknown,
	pathParts: string[] = []
): Array<{ path: string; value: string }> {
	if (Array.isArray(value)) {
		return value.flatMap((entry, index) =>
			notificationWhenConditions(entry, [...pathParts, String(index)])
		);
	}
	if (isRecord(value)) {
		return Object.entries(value).flatMap(([key, entry]) => {
			const nextPath = [...pathParts, key];
			if (key === 'when' && typeof entry === 'string') {
				return [{ path: nextPath.join('.'), value: entry }];
			}
			return notificationWhenConditions(entry, nextPath);
		});
	}
	return [];
}

function validateNotificationTone(
	doc: unknown,
	file: string,
	errors: ContentValidationError[]
): void {
	// Palabras prohibidas en TODAS las plantillas del estudiante: claves y valores.
	const strings = notificationStrings(doc);
	const found = new Set<string>();
	for (const entry of strings) {
		for (const match of entry.value.matchAll(NOTIFICATION_BANNED_RE)) {
			const word = match[0].toLowerCase();
			const key = `${entry.path}:${word}`;
			if (found.has(key)) continue;
			found.add(key);
			errors.push({
				file,
				itemId: null,
				message: `${entry.path}: must not contain "${word}" (sin rachas ni culpa; notificaciones.md §1 y §8)`
			});
		}
	}
	for (const keyPath of notificationKeys(doc)) {
		for (const match of keyPath.matchAll(NOTIFICATION_BANNED_RE)) {
			const word = match[0].toLowerCase();
			const key = `key:${keyPath}:${word}`;
			if (found.has(key)) continue;
			found.add(key);
			errors.push({
				file,
				itemId: null,
				message: `text: must not contain "${word}" (sin rachas ni culpa; notificaciones.md §1 y §8)`
			});
		}
	}
}

function validateNotificationStatus(
	status: 'draft' | 'validated',
	validatedBy: string | null | undefined,
	validatedAt: string | null | undefined,
	file: string,
	errors: ContentValidationError[]
): void {
	const push = (message: string) => errors.push({ file, itemId: null, message });
	if (status === 'validated') {
		if (!validatedBy) push('validated_by: is required when status is "validated"');
		if (!validatedAt) {
			push('validated_at: is required when status is "validated"');
		} else if (Number.isNaN(Date.parse(validatedAt))) {
			push('validated_at: must be an ISO date when status is "validated"');
		}
	} else {
		if (validatedBy !== null && validatedBy !== undefined) {
			push('validated_by: must be empty unless status is "validated"');
		}
		if (validatedAt !== null && validatedAt !== undefined) {
			push('validated_at: must be empty unless status is "validated"');
		}
	}
}

/**
 * Valida un archivo de `content/notifications/`:
 * - `template` presente → aviso N-L1 (`notificaciones.md` §2/§3.1/§6): canales,
 *   variables tipadas sin contenido de aprendizaje, título/cuerpo/acción,
 *   longitudes push-safe, href interno, placeholders declarados.
 * - sin `template` → plantilla de mensaje (p. ej. `weekly-review.yaml`):
 *   variables tipadas, placeholders declarados y condiciones `when` con
 *   variables declaradas.
 * En ambos casos: sin "streak"/"missed"/"lost" (claves y valores parseados).
 */
function validateNotificationFile(
	doc: unknown,
	file: string,
	errors: ContentValidationError[]
): void {
	if (!isRecord(doc)) {
		errors.push({ file, itemId: null, message: 'file must be a YAML mapping' });
		return;
	}
	validateNotificationTone(doc, file, errors);
	const push = (message: string) => errors.push({ file, itemId: null, message });

	if ('template' in doc) {
		const parsed = notificationTemplateSchema.safeParse(doc);
		if (!parsed.success) {
			pushZodIssues(errors, file, null, parsed.error);
			return;
		}
		const tpl = parsed.data;
		if (tpl.template !== 'N-L1') {
			push(`template: only "N-L1" is supported in R1 (H-208), found "${tpl.template}"`);
		}
		validateNotificationStatus(tpl.status, tpl.validated_by, tpl.validated_at, file, errors);

		const uniqueChannels = new Set(tpl.channels);
		if (uniqueChannels.size !== tpl.channels.length) push('channels: must be unique');
		if (!uniqueChannels.has('app')) push('channels: must include "app"');
		if (tpl.template === 'N-L1' && uniqueChannels.has('email')) {
			push('channels: N-L1 supports only app and push');
		}

		for (const [name, type] of Object.entries(tpl.variables)) {
			const baseType = type.split('|')[0] ?? '';
			if (!NOTIFICATION_SAFE_VAR_TYPES.has(baseType)) {
				push(
					`variables.${name}: type "${type}" is not allowed for a notification (only ids/texts: int, number, string, bool, time, date)`
				);
			}
			if (NOTIFICATION_CONTENT_VAR_RE.test(name)) {
				push(`variables.${name}: must not hold learning content (only ids/text of the template)`);
			}
		}

		const declared = new Set(Object.keys(tpl.variables));
		const fields: Array<[string, string]> = [
			['title', tpl.title],
			['body', tpl.body],
			['action.label', tpl.action.label]
		];
		for (const [field, text] of fields) {
			for (const match of text.matchAll(NOTIFICATION_PLACEHOLDER_RE)) {
				const name = match[1] ?? '';
				if (!declared.has(name)) {
					push(`${field}: placeholder "{{${name}}}" is not declared in variables`);
				}
			}
		}
		for (const [field, text] of fields) {
			if (/[\r\n]/.test(text)) push(`${field}: must be a single line`);
		}
		if (tpl.title.length > 60) push(`title: must be 60 characters or fewer, found ${tpl.title.length}`);
		if (tpl.body.length > 180) push(`body: must be 180 characters or fewer, found ${tpl.body.length}`);
		if (tpl.action.label.length > 24) {
			push(`action.label: must be 24 characters or fewer, found ${tpl.action.label.length}`);
		}
		if (tpl.action.href.length > 120) {
			push(`action.href: must be 120 characters or fewer, found ${tpl.action.href.length}`);
		}
		if (/\s/.test(tpl.action.href)) push('action.href: must not contain spaces');
		if (
			!/^\/app\//.test(tpl.action.href) ||
			tpl.action.href.includes('://') ||
			tpl.action.href.startsWith('//')
		) {
			push('action.href: must be an internal app path starting with "/app/"');
		}
		return;
	}

	// Plantilla de mensaje (weekly-review): variables tipadas, placeholders y `when`.
	const parsed = messageTemplateSchema.safeParse(doc);
	if (!parsed.success) {
		pushZodIssues(errors, file, null, parsed.error);
		return;
	}
	const tpl = parsed.data;
	validateNotificationStatus(tpl.status, tpl.validated_by, tpl.validated_at, file, errors);
	const declared = new Set(Object.keys(tpl.variables));
	for (const entry of notificationStrings(doc)) {
		for (const match of entry.value.matchAll(NOTIFICATION_PLACEHOLDER_RE)) {
			const name = match[1] ?? '';
			if (!declared.has(name)) {
				push(`${entry.path}: placeholder "{{${name}}}" is not declared in variables`);
			}
		}
	}
	for (const condition of notificationWhenConditions(doc)) {
		for (const identifier of condition.value.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) {
			if (NOTIFICATION_CONDITION_KEYWORDS.has(identifier)) continue;
			if (!declared.has(identifier)) {
				push(`${condition.path}: identifier "${identifier}" is not declared in variables`);
			}
		}
	}
}

/**
 * Valida `content/notifications/*.yaml` si el directorio existe (si no hay
 * archivos, se omite para no romper copias de fixtures sin notifications).
 */
function validateNotificationsDir(params: {
	notificationsDir: string;
	displayFile: (fileName: string) => string;
	errors: ContentValidationError[];
}): string[] {
	const { notificationsDir, displayFile, errors } = params;
	let entries: string[];
	try {
		entries = fs
			.readdirSync(notificationsDir)
			.filter((entry) => /\.ya?ml$/.test(entry))
			.sort();
	} catch {
		return [];
	}
	if (entries.length === 0) return [];
	const filesChecked: string[] = [];
	for (const entry of entries) {
		const file = displayFile(entry);
		let text: string;
		try {
			text = fs.readFileSync(path.join(notificationsDir, entry), 'utf8');
		} catch {
			errors.push({ file, itemId: null, message: 'file cannot be read' });
			continue;
		}
		filesChecked.push(file);
		let doc: unknown;
		try {
			doc = YAML.parse(text);
		} catch (error) {
			errors.push({ file, itemId: null, message: `invalid YAML: ${(error as Error).message}` });
			continue;
		}
		validateNotificationFile(doc, file, errors);
	}
	return filesChecked;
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
 * H-306 / #231 · Valida los textos legales versionados de `content/legal`:
 * **v1 (registro histórico) y v2 (vigente)**, cada uno en EN sencillo
 * (`<versión>.md`) y ES legal (`<versión>.es.md`). Exige los 4 archivos, la
 * línea de borrador (no es asesoría legal ni está aprobado), los temas de
 * privacidad §3 y la auditoría R-01/R-02 (IA definitiva, sin tutor humano, sin
 * `llm_transfer` no hay evaluación IA), y rechaza afirmaciones viejas de tutor
 * humano. Un `privacy-notice-vN` no registrado en
 * `PRIVACY_NOTICE_DOCUMENT_VERSIONS` falla (una versión nueva requiere código
 * + validación + registro). Los mensajes no vuelcan el texto. Si `legal/` no
 * existe se omite (fixtures de content).
 */
function validateLegalDir(params: {
	legalDir: string;
	displayFile: (fileName: string) => string;
	errors: ContentValidationError[];
}): string[] {
	const { legalDir, displayFile, errors } = params;
	if (!fs.existsSync(legalDir)) return [];
	const filesChecked: string[] = [];
	const expected: Array<{ name: string; kind: 'en' | 'es'; version: string }> = [];
	for (const version of PRIVACY_NOTICE_DOCUMENT_VERSIONS) {
		expected.push({ name: `${version}.md`, kind: 'en', version });
		expected.push({ name: `${version}.es.md`, kind: 'es', version });
	}
	const known = new Set(expected.map((entry) => entry.name));
	for (const { name, kind, version } of expected) {
		const absolute = path.join(legalDir, name);
		const file = displayFile(name);
		if (!fs.existsSync(absolute)) {
			errors.push({ file, itemId: null, message: 'file is missing' });
			continue;
		}
		let text: string;
		try {
			text = fs.readFileSync(absolute, 'utf8');
		} catch {
			errors.push({ file, itemId: null, message: 'file cannot be read' });
			continue;
		}
		filesChecked.push(file);
		for (const message of validatePrivacyNoticeDocument(kind, text)) {
			errors.push({
				file,
				itemId: null,
				message: `${message} (${version}${version === PRIVACY_NOTICE_DOCUMENT_VERSION ? ', current' : ', historical record'})`
			});
		}
	}
	for (const entry of fs.readdirSync(legalDir).sort()) {
		if (entry === 'README.md' || known.has(entry)) continue;
		errors.push({
			file: displayFile(entry),
			itemId: null,
			message: `no validation schema for this legal file (expected ${PRIVACY_NOTICE_DOCUMENT_VERSIONS.map((version) => `${version}.md/${version}.es.md`).join(' and ')}; a new version needs code + validation + registration)`
		});
	}
	return filesChecked;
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
	const guidedTasksFile = readYaml('guided-tasks/guided-tasks.yaml');
	if (guidedTasksFile) {
		validateGuidedTasksFile(guidedTasksFile.data, guidedTasksFile.display, ctx, errors);
	}
	const practiceFile = readYaml('practice/phave-practice.yaml');
	if (practiceFile) {
		validatePracticeGapFile(practiceFile.data, practiceFile.display, errors);
	}
	const encountersDir = path.join(root, 'phave', 'encounters');
	filesChecked.push(
		...validateEncounterBands({
			encountersDir,
			displayFile: (fileName) => displayPath(path.join(encountersDir, fileName), displayRoot),
			errors,
			subskills: ctx.subskills
		})
	);
	const notificationsDir = path.join(root, 'notifications');
	filesChecked.push(
		...validateNotificationsDir({
			notificationsDir,
			displayFile: (fileName) => displayPath(path.join(notificationsDir, fileName), displayRoot),
			errors
		})
	);
	const legalDir = path.join(root, 'legal');
	filesChecked.push(
		...validateLegalDir({
			legalDir,
			displayFile: (fileName) => displayPath(path.join(legalDir, fileName), displayRoot),
			errors
		})
	);

	// H-305 · C-07 (marcos, estructuras y patrones): mismo validador que usa
	// `content:import frames`; los objetivos se comprueban contra C-03/C-01.
	const c07 = loadC07Content({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot),
		checkTarget: ({ file, itemId, partCode, codes }) => {
			checkTargets({
				file,
				itemId,
				partCode,
				codes,
				missingMessage: 'exam_target.subskills is required',
				ctx,
				errors
			});
		}
	});
	filesChecked.push(...c07.filesChecked);
	errors.push(...c07.errors);
	// H-410 · C-04/evaluación (anclas, rúbricas, prompts, scoring y schema JSON).
	// Mismo validador que expone `getContent().evaluation`; sin volcar textos.
	const evaluation = validateEvaluationContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot),
		checkSubskills: (file, itemId, codes) => {
			for (const code of codes) {
				const def = ctx.subskills.get(code);
				if (!def) {
					errors.push({ file, itemId, message: `subskill ${code} does not exist` });
				} else if (def.status !== 'validated') {
					errors.push({
						file,
						itemId,
						message: `subskill ${code} is not validated (status: ${def.status})`
					});
				}
			}
		}
	});
	filesChecked.push(...evaluation.filesChecked);
	errors.push(...evaluation.errors);
	// H-304 · prompt/schema de la ficha de captura generada (grupo opcional si
	// faltan ambos archivos en fixtures que copian solo una parte de content/).
	const captureCard = validateCaptureCardContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...captureCard.filesChecked);
	errors.push(...captureCard.errors);
	// H-411 · schema de la vista de feedback de Writing (grupo opcional si falta
	// el archivo en fixtures que copian solo una parte de content/).
	const writingFeedback = validateWritingFeedbackContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...writingFeedback.filesChecked);
	errors.push(...writingFeedback.errors);
	// H-502 · géneros/plantillas de Writing (grupo opcional si falta en fixtures parciales).
	const writingPlan = validateWritingPlanContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...writingPlan.filesChecked);
	errors.push(...writingPlan.errors);
	// H-503 · prompts creative-task-v1 y chunk-use-v1 (opcionales en fixtures parciales).
	const creative = validateCreativeContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...creative.filesChecked);
	errors.push(...creative.errors);
	// H-307 · prompt sentence-feedback-v1 (grupo opcional si falta en fixtures
	// parciales; el content real tiene el archivo).
	const sentenceFeedback = validateSentenceFeedbackContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...sentenceFeedback.filesChecked);
	errors.push(...sentenceFeedback.errors);
	// Nota DEV 42 · prompt listening-reflection-v1 (grupo opcional si falta en
	// fixtures parciales; el content real tiene el archivo).
	// H-808 · prompt reading-p8-v1 (opcional en fixtures parciales).
	const readingP8 = validateReadingP8Content({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...readingP8.filesChecked);
	errors.push(...readingP8.errors);
	// H-810 · prompts exercise-generation-v1 / exercise-validation-v1 (opcionales en fixtures parciales).
	if (fs.existsSync(path.join(root, 'prompts', 'exercise-generation-v1.md'))) {
		const rawGen = fs.readFileSync(path.join(root, 'prompts', 'exercise-generation-v1.md'), 'utf8');
		const rawVal = fs.readFileSync(path.join(root, 'prompts', 'exercise-validation-v1.md'), 'utf8');
		errors.push(...validateExerciseGenerationPrompt(rawGen, 'content/prompts/exercise-generation-v1.md').errors);
		errors.push(...validateExerciseValidationPrompt(rawVal, 'content/prompts/exercise-validation-v1.md').errors);
		filesChecked.push('content/prompts/exercise-generation-v1.md', 'content/prompts/exercise-validation-v1.md');
	}
	const listeningReflection = validateListeningReflectionContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...listeningReflection.filesChecked);
	errors.push(...listeningReflection.errors);
	// Nota DEV 44 · prompt speaking-practice-v1 (grupo opcional en fixtures
	// parciales; el content real tiene el archivo).
	const speakingPractice = validateSpeakingPracticeContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...speakingPractice.filesChecked);
	errors.push(...speakingPractice.errors);
	// Punto 51 · prompt meaning-check-v1 (opcional en fixtures parciales).
	const meaningCheck = validateMeaningCheckContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...meaningCheck.filesChecked);
	errors.push(...meaningCheck.errors);
	// Nota DEV 48 · prompt error-review-v1 (H-809; opcional en fixtures
	// parciales). Comprueba el contrato mínimo del prompt de extracción.
	const errorReviewPromptPath = path.join(root, 'prompts', 'error-review-v1.md');
	if (fs.existsSync(errorReviewPromptPath)) {
		const errorReviewPromptFile = displayPath(errorReviewPromptPath, displayRoot);
		filesChecked.push(errorReviewPromptFile);
		try {
			const promptText = fs.readFileSync(errorReviewPromptPath, 'utf8');
			if (promptText.trim().length < 80) {
				errors.push({
					file: errorReviewPromptFile,
					itemId: null,
					message: 'error-review-v1: prompt is too short'
				});
			}
			for (const token of ['candidates', 'quote', 'correction', 'type', 'JSON']) {
				if (!promptText.includes(token)) {
					errors.push({
						file: errorReviewPromptFile,
						itemId: null,
						message: `error-review-v1: missing required token "${token}"`
					});
				}
			}
		} catch {
			errors.push({
				file: errorReviewPromptFile,
				itemId: null,
				message: 'file cannot be read'
			});
		}
	}
	// H-613 · prompt challenge-v1 (grupo opcional si falta en fixtures parciales).
	const challenge = validateChallengeContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...challenge.filesChecked);
	errors.push(...challenge.errors);
	// H-504 · prompt upgrade-v1 (opcional en fixtures parciales).
	const upgrade = validateUpgradeContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...upgrade.filesChecked);
	errors.push(...upgrade.errors);
	// H-501 · prompts comprehension-v1 y comprehension-check-v1 (opcionales en fixtures parciales).
	const comprehension = validateComprehensionContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...comprehension.filesChecked);
	errors.push(...comprehension.errors);
	// H-321 · práctica de Listening de las tareas guiadas (C-10; grupo opcional
	// en fixtures parciales): YAML nuevo + sus audios locales.
	const listeningPractice = validateListeningPracticeContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...listeningPractice.filesChecked);
	errors.push(...listeningPractice.errors);
	// H-801 · Listening auténtico (C-12; grupo opcional: en main el contenido de
	// R5 vive en el PR #130 y el loader de desarrollo usa R5_CONTENT_DIR).
	const listeningBank = validateListeningBankContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...listeningBank.filesChecked);
	errors.push(...listeningBank.errors);
	// H-802 · C-13 Dictogloss (grupo opcional mientras el contenido no exista:
	// `repo-final-60` aún no tiene C-13; si entra, cuenta YAML + audios) y su
	// prompt `dictogloss-v1` (siempre presente: 99→100 sin C-13).
	const dictogloss = validateDictoglossContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...dictogloss.filesChecked);
	errors.push(...dictogloss.errors);
	const dictoglossPromptPath = path.join(root, 'prompts', 'dictogloss-v1.md');
	if (fs.existsSync(dictoglossPromptPath)) {
		const dictoglossPromptFile = displayPath(dictoglossPromptPath, displayRoot);
		filesChecked.push(dictoglossPromptFile);
		const promptText = fs.readFileSync(dictoglossPromptPath, 'utf8');
		if (promptText.trim().length < 80) {
			errors.push({ file: dictoglossPromptFile, itemId: null, message: 'dictogloss-v1: prompt is too short' });
		}
		for (const token of ['paraphrased', 'missing', 'targetId', 'evidence', 'targets']) {
			if (!promptText.includes(token)) {
				errors.push({
					file: dictoglossPromptFile,
					itemId: null,
					message: `dictogloss-v1: missing required token "${token}"`
				});
			}
		}
	} else if (root === path.resolve('content')) {
		errors.push({ file: 'content/prompts/dictogloss-v1.md', itemId: null, message: 'file is missing' });
	}

	// H-702/59 · UoE Part 1 (C-05): grupo opcional; si falta part1.yaml no suma.
	// Las partes 2–4 siguen fuera de content:validate en esta rama (legado).
	const uoePart1 = validateUoePart1BankContent({
		contentDir: root,
		displayFile: (absolute) => displayPath(absolute, displayRoot)
	});
	filesChecked.push(...uoePart1.filesChecked);
	errors.push(...uoePart1.errors);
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
				validateListeningFile(file.data, file.display, ctx, errors, root);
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
					'no validation schema for this file in content:validate (R1 scope: exam-parts, subskills, guided-tasks, placement C-01/C-02/C-03)'
			});
		}
	}

	return { errors, filesChecked };
}

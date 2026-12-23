/**
 * Dominio puro de `ExamTarget` (H-103; ontología §2, ADR-012/ADR-038, RN-65).
 *
 * ExamTarget = exactamente una parte del examen + al menos una subdestreza de
 * C-03. Los códigos son estables (`RUE3.NEG` → parte `RUE3`); en Speaking se
 * admiten las transversales `S.*` además de las de la propia parte.
 *
 * Qué valida este constructor (puro, sin BD ni imports externos; H-002):
 * - forma del código de parte y del código de subdestreza;
 * - que la subdestreza pertenezca a la parte (prefijo del código).
 * Qué NO valida aquí: que la subdestreza exista en la taxonomía C-03 y esté
 * `validated`. Eso lo cubren `pnpm content:validate` (YAML) y la FK
 * `exam_item_subskills.subskill_code → content.subskills(code)`; la lista de
 * partes debe coincidir con `content/exam-parts.yaml` (hay un test que lo
 * comprueba). No importamos `content/domain` para respetar H-002
 * (`h002-no-cross-module-domain`).
 */

/** Partes con código estable: las de `content/exam-parts.yaml` más `S` (criterios transversales). */
export const EXAM_PART_CODES = [
	'RUE1',
	'RUE2',
	'RUE3',
	'RUE4',
	'RUE5',
	'RUE6',
	'RUE7',
	'RUE8',
	'W1',
	'W2',
	'L1',
	'L2',
	'L3',
	'L4',
	'S1',
	'S2',
	'S3',
	'S4',
	'S'
] as const;

export type ExamPartCode = (typeof EXAM_PART_CODES)[number];

/** `RUE3.NEG`, `W1.CONTENT`, `S.GR`: prefijo en mayúsculas, punto y sufijo. */
export const SUBSKILL_CODE_PATTERN = /^[A-Z0-9]+(\.[A-Z0-9_]+)+$/;

export interface ExamTarget {
	readonly examPart: ExamPartCode;
	readonly subskills: readonly string[];
}

export type ExamTargetIssueCode =
	| 'exam_target_required'
	| 'exam_part_required'
	| 'exam_part_unknown'
	| 'subskill_required'
	| 'subskill_invalid'
	| 'subskill_not_in_part';

export interface ExamTargetIssue {
	readonly code: ExamTargetIssueCode;
	readonly message: string;
	readonly subskill?: string;
}

/** Error de validación de ExamTarget/Task (H-103: "un error de validación"). */
export class ExamTargetValidationError extends Error {
	readonly issues: readonly ExamTargetIssue[];

	constructor(issues: readonly ExamTargetIssue[]) {
		super(issues.map((issue) => issue.message).join('; '));
		this.name = 'ExamTargetValidationError';
		this.issues = issues;
	}
}

export function isExamPartCode(value: string): value is ExamPartCode {
	return (EXAM_PART_CODES as readonly string[]).includes(value);
}

function isSpeakingPart(code: ExamPartCode): boolean {
	// S (transversal) y S1…S4.
	return code === 'S' || /^S[1-4]$/.test(code);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Constructor/validador de ExamTarget. Acepta `{ examPart, subskills }` (o los
 * alias `exam_part`, `subskill_codes` y `subskill` singular para mapear el YAML
 * de content/). Lanza `ExamTargetValidationError` con TODOS los problemas si el
 * target falta o no cumple RN-65; no hay forma de construir un ExamTarget
 * inválido.
 */
export function createExamTarget(input: unknown): ExamTarget {
	if (input === undefined || input === null) {
		throw new ExamTargetValidationError([
			{
				code: 'exam_target_required',
				message:
					'exam_target is required: a Task needs exactly one exam part and at least one subskill'
			}
		]);
	}
	if (!isRecord(input)) {
		throw new ExamTargetValidationError([
			{
				code: 'exam_target_required',
				message: 'exam_target must be an object with examPart and subskills'
			}
		]);
	}

	const issues: ExamTargetIssue[] = [];

	// --- parte: exactamente una ---
	const rawPart = input.examPart ?? input.exam_part;
	let examPart: ExamPartCode | null = null;
	if (rawPart === undefined || rawPart === null || rawPart === '') {
		issues.push({
			code: 'exam_part_required',
			message: 'exam_target.examPart is required (e.g. "RUE3")'
		});
	} else if (typeof rawPart !== 'string' || !isExamPartCode(rawPart)) {
		issues.push({
			code: 'exam_part_unknown',
			message: `unknown exam part ${JSON.stringify(rawPart)}; expected one of ${EXAM_PART_CODES.join(', ')}`
		});
	} else {
		examPart = rawPart;
	}

	// --- subdestrezas: al menos una ---
	const rawSubskills =
		input.subskills ??
		(typeof input.subskill === 'string' ? [input.subskill] : undefined) ??
		input.subskill_codes;

	let subskills: string[] = [];
	if (rawSubskills === undefined || rawSubskills === null) {
		issues.push({
			code: 'subskill_required',
			message: `exam_target for ${examPart ?? 'the exam part'} needs at least one subskill`
		});
	} else if (!Array.isArray(rawSubskills)) {
		issues.push({
			code: 'subskill_invalid',
			message: 'exam_target.subskills must be an array of subskill codes'
		});
	} else if (rawSubskills.length === 0) {
		issues.push({
			code: 'subskill_required',
			message: `exam_target for ${examPart ?? 'the exam part'} needs at least one subskill`
		});
	} else {
		const normalized: string[] = [];
		for (const rawSubskill of rawSubskills) {
			if (typeof rawSubskill !== 'string') {
				issues.push({
					code: 'subskill_invalid',
					message: `invalid subskill code ${JSON.stringify(rawSubskill)}: must be a string`
				});
				continue;
			}
			const code = rawSubskill.trim();
			if (!SUBSKILL_CODE_PATTERN.test(code)) {
				issues.push({
					code: 'subskill_invalid',
					message: `invalid subskill code ${JSON.stringify(rawSubskill)}: must look like "RUE3.NEG"`,
					subskill: code
				});
				continue;
			}
			const prefix = code.split('.')[0] ?? '';
			if (examPart && prefix !== examPart) {
				// En Speaking, las transversales S.* (criterios) valen para cualquier parte.
				const transversal = prefix === 'S' && isSpeakingPart(examPart);
				if (!transversal) {
					issues.push({
						code: 'subskill_not_in_part',
						message: `subskill ${code} does not belong to ${examPart}`,
						subskill: code
					});
					continue;
				}
			}
			if (!normalized.includes(code)) normalized.push(code);
		}
		subskills = normalized;
	}

	if (issues.length > 0 || examPart === null) {
		throw new ExamTargetValidationError(
			issues.length > 0
				? issues
				: [{ code: 'exam_part_required', message: 'exam_target.examPart is required (e.g. "RUE3")' }]
		);
	}
	return { examPart, subskills };
}

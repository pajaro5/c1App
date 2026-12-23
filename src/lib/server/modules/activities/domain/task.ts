/**
 * Dominio puro de `Task` (H-103; ADR-012, RN-65).
 *
 * Toda Task lleva `examTarget` (una parte + al menos una subdestreza): el
 * constructor `createTask` lo exige y lo valida con `createExamTarget`; sin él
 * lanza `ExamTargetValidationError` y no hay objeto que persistir. Este archivo
 * no importa nada externo (H-002) ni la infraestructura de content: la
 * existencia/estado `validated` de la subdestreza la garantizan
 * `pnpm content:validate` y la FK a `content.subskills`.
 *
 * Vive en `modules/activities/domain` porque la Task es una actividad de
 * aprendizaje (H-102/H-103), no contenido. La persistencia (si se añade una
 * tabla planning/activities) debe pasar siempre por este constructor.
 *
 * Campos de consigna en `docs/specs/consola-tutor.md` §4: ExamTarget, minutos
 * estimados, fecha de entrega y motivo visible para el estudiante; estados
 * `assigned` → `done`/`missed`.
 */
import {
	createExamTarget,
	ExamTargetValidationError,
	type ExamTarget
} from './exam-target';

export const TASK_STATUSES = ['assigned', 'done', 'missed'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface Task {
	/** Id generado por quien persiste; por defecto 'task' si no se pasa. */
	readonly id: string;
	readonly title: string;
	/** ADR-012: obligatorio; una parte + ≥1 subdestreza. */
	readonly examTarget: ExamTarget;
	/** Minutos estimados; null si no se indicó. */
	readonly estimatedMinutes: number | null;
	readonly dueAt: Date | null;
	/** Motivo que ve el estudiante; null si no se indicó. */
	readonly reason: string | null;
	readonly status: TaskStatus;
}

/**
 * Entrada de `createTask`. `examTarget` es obligatorio (se acepta también
 * `exam_target`); el resto de campos son opcionales para que el constructor
 * sirva en cualquier contexto. Ojo: no se pasan campos arbitrarios al objeto
 * resultante.
 */
export interface CreateTaskInput {
	id?: string;
	title?: string;
	examTarget?: unknown;
	exam_target?: unknown;
	estimatedMinutes?: number | null;
	dueAt?: Date | string | null;
	reason?: string | null;
	status?: TaskStatus;
}

export type TaskValidationErrorCode =
	| 'task_invalid_status'
	| 'task_invalid_estimated_minutes'
	| 'task_invalid_due_at'
	| 'task_invalid_reason';

export class TaskValidationError extends Error {
	readonly code: TaskValidationErrorCode;

	constructor(code: TaskValidationErrorCode, message: string) {
		super(message);
		this.name = 'TaskValidationError';
		this.code = code;
	}
}

/**
 * Crea una Task validada. Sin `examTarget`/`exam_target` lanza
 * `ExamTargetValidationError` (`exam_target_required`); con un target mal
 * formado lanza el mismo error con los issues de `createExamTarget` (p. ej.
 * `subskill_required`, o `subskill RUE1.COLLOC does not belong to RUE3`).
 * Es pura: no guarda nada.
 */
export function createTask(input: CreateTaskInput = {}): Task {
	const rawExamTarget = input.examTarget ?? input.exam_target;
	if (rawExamTarget === undefined || rawExamTarget === null) {
		throw new ExamTargetValidationError([
			{
				code: 'exam_target_required',
				message:
					'exam_target is required: a Task needs exactly one exam part and at least one subskill'
			}
		]);
	}
	const examTarget = createExamTarget(rawExamTarget);

	const status = input.status ?? 'assigned';
	if (!(TASK_STATUSES as readonly string[]).includes(status)) {
		throw new TaskValidationError(
			'task_invalid_status',
			`status must be one of ${TASK_STATUSES.join(', ')}`
		);
	}

	let estimatedMinutes: number | null = null;
	if (input.estimatedMinutes !== undefined && input.estimatedMinutes !== null) {
		const value = input.estimatedMinutes;
		if (typeof value !== 'number' || !Number.isFinite(value) || value < 1 || !Number.isInteger(value)) {
			throw new TaskValidationError(
				'task_invalid_estimated_minutes',
				'estimatedMinutes must be a positive integer number of minutes'
			);
		}
		estimatedMinutes = value;
	}

	let dueAt: Date | null = null;
	if (input.dueAt !== undefined && input.dueAt !== null) {
		const parsed = input.dueAt instanceof Date ? input.dueAt : new Date(input.dueAt);
		if (Number.isNaN(parsed.getTime())) {
			throw new TaskValidationError('task_invalid_due_at', 'dueAt must be a valid date');
		}
		dueAt = parsed;
	}

	let reason: string | null = null;
	if (input.reason !== undefined && input.reason !== null) {
		if (typeof input.reason !== 'string') {
			throw new TaskValidationError('task_invalid_reason', 'reason must be a string');
		}
		reason = input.reason.trim() || null;
	}

	const id = input.id?.trim() || 'task';
	const title = input.title?.trim() || '';

	return {
		id,
		title,
		examTarget,
		estimatedMinutes,
		dueAt,
		reason,
		status
	};
}

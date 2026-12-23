/**
 * H-103 · `ExamTarget` obligatorio (task) + refuerzo en base de datos.
 *
 * Gherkin:
 * - "Cuando el código intenta crear una Task sin exam_target → la operación
 *   falla con un error de validación y no se guarda nada".
 * - "Al menos una subdestreza" por ítem se comprueba con
 *   `content.assert_item_has_subskill()` (ontología §2.3).
 *
 * Dominio: `src/lib/server/modules/activities/domain/{exam-target,task}.ts`.
 * No hay persistencia en `createTask` (es pura): el test comprueba que no se
 * inserta nada en content al intentarlo.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import {
	EXAM_PART_CODES,
	ExamTargetValidationError,
	createExamTarget
} from '../../../src/lib/server/modules/activities/domain/exam-target';
import {
	TaskValidationError,
	createTask
} from '../../../src/lib/server/modules/activities/domain/task';
import {
	acquireContentTestLock,
	closeContentTest,
	CONTENT_DIR,
	pool,
	resetContentTables
} from './helpers';

function expectExamTargetError(fn: () => unknown): ExamTargetValidationError {
	try {
		fn();
	} catch (error) {
		expect(error).toBeInstanceOf(ExamTargetValidationError);
		return error as ExamTargetValidationError;
	}
	throw new Error('La operación debía lanzar ExamTargetValidationError y no lo hizo');
}

function expectTaskError(fn: () => unknown): TaskValidationError {
	try {
		fn();
	} catch (error) {
		expect(error).toBeInstanceOf(TaskValidationError);
		return error as TaskValidationError;
	}
	throw new Error('La operación debía lanzar TaskValidationError y no lo hizo');
}

describe('H-103 · Task/ExamTarget (dominio puro)', () => {
	it('crear una Task sin exam_target falla con error de validación y no guarda nada', async () => {
		const variants: Array<Record<string, unknown>> = [
			{},
			{ id: 'task-1', title: 'Tarea sin alineación' },
			{ id: 'task-2', examTarget: null },
			{ id: 'task-3', examTarget: undefined }
		];
		for (const input of variants) {
			const error = expectExamTargetError(() => createTask(input));
			expect(error.issues[0]?.code).toBe('exam_target_required');
			expect(error.message).toMatch(/exam_target is required/);
			expect(error.message).toMatch(/one exam part/i);
		}
		// La Task es pura: intentar crearla sin target no ha tocado la BD.
		const { rows } = await pool.query<{ n: number }>(
			'select count(*)::int as n from content.exam_items'
		);
		expect(rows[0]?.n).toBe(0);
	});

	it('una parte sin subdestrezas, o subdestrezas sin parte, también fallan', () => {
		const noSubskills = expectExamTargetError(() =>
			createTask({ id: 't', examTarget: { examPart: 'RUE3', subskills: [] } })
		);
		expect(noSubskills.issues.map((issue) => issue.code)).toContain('subskill_required');

		const noPart = expectExamTargetError(() =>
			createTask({ id: 't', examTarget: { subskills: ['RUE3.NEG'] } })
		);
		expect(noPart.issues.map((issue) => issue.code)).toContain('exam_part_required');

		const unknownPart = expectExamTargetError(() =>
			createTask({ id: 't', examTarget: { examPart: 'RUE9', subskills: ['RUE9.NEG'] } })
		);
		expect(unknownPart.issues.map((issue) => issue.code)).toContain('exam_part_unknown');

		const badCode = expectExamTargetError(() => createExamTarget({ examPart: 'RUE3', subskills: ['neg'] }));
		expect(badCode.issues.map((issue) => issue.code)).toContain('subskill_invalid');
	});

	it('subskill de otra parte: mensaje exacto de RN-65', () => {
		const error = expectExamTargetError(() =>
			createTask({ id: 't', examTarget: { examPart: 'RUE3', subskills: ['RUE1.COLLOC'] } })
		);
		expect(error.issues).toHaveLength(1);
		expect(error.issues[0]).toMatchObject({
			code: 'subskill_not_in_part',
			subskill: 'RUE1.COLLOC',
			message: 'subskill RUE1.COLLOC does not belong to RUE3'
		});
		expect(error.message).toBe('subskill RUE1.COLLOC does not belong to RUE3');
	});

	it('crea una Task válida con parte + subdestrezas (acepta exam_target y subskill singular)', () => {
		const task = createTask({
			id: 'task-1',
			title: 'Word formation practice',
			examTarget: { examPart: 'RUE3', subskills: ['RUE3.PREFIX', 'RUE3.SUFFIX'] },
			estimatedMinutes: 15,
			dueAt: '2026-12-30T12:00:00.000Z',
			reason: 'Practice word formation this week'
		});
		expect(task.id).toBe('task-1');
		expect(task.examTarget).toEqual({ examPart: 'RUE3', subskills: ['RUE3.PREFIX', 'RUE3.SUFFIX'] });
		expect(task.estimatedMinutes).toBe(15);
		expect(task.dueAt?.toISOString()).toBe('2026-12-30T12:00:00.000Z');
		expect(task.reason).toBe('Practice word formation this week');
		expect(task.status).toBe('assigned');

		const aliased = createTask({
			exam_target: { examPart: 'W1', subskill: 'W1.ORG' },
			status: 'done'
		});
		expect(aliased.examTarget).toEqual({ examPart: 'W1', subskills: ['W1.ORG'] });
		expect(aliased.status).toBe('done');

		// Deduplica códigos repetidos sin perder el orden.
		const deduped = createExamTarget({ examPart: 'RUE3', subskills: ['RUE3.NEG', 'RUE3.NEG'] });
		expect(deduped.subskills).toEqual(['RUE3.NEG']);
	});

	it('en Speaking se admiten las subdestrezas transversales S.*, pero no las de otra parte', () => {
		const speaking = createTask({
			examTarget: { examPart: 'S2', subskills: ['S2.COMPARE', 'S.LR'] }
		});
		expect(speaking.examTarget.subskills).toEqual(['S2.COMPARE', 'S.LR']);

		const crossPart = expectExamTargetError(() =>
			createTask({ examTarget: { examPart: 'S2', subskills: ['W1.CONTENT'] } })
		);
		expect(crossPart.issues[0]?.message).toBe('subskill W1.CONTENT does not belong to S2');

		const transversalOutsideSpeaking = expectExamTargetError(() =>
			createTask({ examTarget: { examPart: 'RUE3', subskills: ['S.LR'] } })
		);
		expect(transversalOutsideSpeaking.issues[0]?.message).toBe('subskill S.LR does not belong to RUE3');
	});

	it('valida los demás campos de la Task sin relajar el ExamTarget', () => {
		const status = expectTaskError(() =>
			createTask({ examTarget: { examPart: 'RUE3', subskills: ['RUE3.NEG'] }, status: 'pending' as never })
		);
		expect(status.code).toBe('task_invalid_status');

		const minutes = expectTaskError(() =>
			createTask({ examTarget: { examPart: 'RUE3', subskills: ['RUE3.NEG'] }, estimatedMinutes: 0 })
		);
		expect(minutes.code).toBe('task_invalid_estimated_minutes');

		const due = expectTaskError(() =>
			createTask({ examTarget: { examPart: 'RUE3', subskills: ['RUE3.NEG'] }, dueAt: 'not a date' })
		);
		expect(due.code).toBe('task_invalid_due_at');

		// Aunque los demás campos sean inválidos, sin target el error es de ExamTarget.
		const noTarget = expectExamTargetError(() => createTask({ status: 'done' }));
		expect(noTarget.issues[0]?.code).toBe('exam_target_required');
	});

	it('EXAM_PART_CODES coincide con las partes de content/exam-parts.yaml', () => {
		const doc = YAML.parse(
			fs.readFileSync(path.join(CONTENT_DIR, 'exam-parts.yaml'), 'utf8')
		) as {
			sections: Record<string, { parts: Array<{ part: number }> }>;
		};
		const expected = new Set<string>(['S']);
		const map: Array<[string, string]> = [
			['reading_and_use_of_english', 'RUE'],
			['writing', 'W'],
			['listening', 'L'],
			['speaking', 'S']
		];
		for (const [section, prefix] of map) {
			for (const part of doc.sections[section]?.parts ?? []) {
				expected.add(`${prefix}${part.part}`);
			}
		}
		expect([...EXAM_PART_CODES].sort()).toEqual([...expected].sort());
	});
});

describe('H-103 · refuerzo en base de datos (RN-65)', () => {
	beforeAll(async () => {
		await acquireContentTestLock();
	});

	beforeEach(async () => {
		await resetContentTables();
	});

	afterAll(async () => {
		try {
			await resetContentTables();
		} finally {
			await closeContentTest();
		}
	});

	async function seedTaxonomy(): Promise<void> {
		await pool.query(
			`insert into content.exam_parts (code, paper, part, score_section, label)
			 values ('RUE1', 'reading_use_of_english', 1, 'reading', 'Use of English · Part 1')`
		);
		await pool.query(
			`insert into content.subskills
			   (id, code, paper, part, score_section, task_type, name, source, status, part_code)
			 values ($1, 'RUE1.COLLOC', 'reading_use_of_english', 1, 'reading',
			         'Multiple-choice cloze', 'Collocations', 'handbook', 'validated', 'RUE1')`,
			[randomUUID()]
		);
	}

	async function insertExamItem(): Promise<string> {
		const id = randomUUID();
		await pool.query(
			`insert into content.exam_items
			   (id, source_file, source_id, source_version, exam_part, format, difficulty, body, status, pool)
			 values ($1, 'content/placement/routing-stage1.yaml', 'TEST-01', '1.0.0',
			         'RUE1', 'multiple_choice', 2, '{}'::jsonb, 'validated', 'placement')`,
			[id]
		);
		return id;
	}

	it('assert_item_has_subskill exige al menos una subdestreza por ítem', async () => {
		await seedTaxonomy();
		const itemId = await insertExamItem();

		await expect(
			pool.query('select content.assert_item_has_subskill($1)', [itemId])
		).rejects.toThrow(/has no subskill \(RN-65\)/);

		await pool.query(
			'insert into content.exam_item_subskills (exam_item_id, subskill_code) values ($1, $2)',
			[itemId, 'RUE1.COLLOC']
		);
		await expect(
			pool.query('select content.assert_item_has_subskill($1)', [itemId])
		).resolves.toBeDefined();

		await expect(
			pool.query('select content.assert_item_has_subskill($1)', [randomUUID()])
		).rejects.toThrow(/does not exist/);
	});

	it('las FK impiden ítems sin parte conocida o con subdestreza inexistente', async () => {
		await seedTaxonomy();

		await expect(
			pool.query(
				`insert into content.exam_items
				   (id, source_file, source_id, source_version, exam_part, format, body, status)
				 values ($1, 'x.yaml', 'X-1', '1.0.0', 'RUE9', 'multiple_choice', '{}'::jsonb, 'validated')`,
				[randomUUID()]
			)
		).rejects.toThrow(/foreign key|exam_items_exam_part_exam_parts_code_fk/i);

		const itemId = await insertExamItem();
		await expect(
			pool.query(
				'insert into content.exam_item_subskills (exam_item_id, subskill_code) values ($1, $2)',
				[itemId, 'RUE1.NOPE']
			)
		).rejects.toThrow(/foreign key|exam_item_subskills_subskill_code_subskills_code_fk/i);
	});
});

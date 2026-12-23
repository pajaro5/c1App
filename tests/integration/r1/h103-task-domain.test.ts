import { describe, expect, it } from 'vitest';
import { createTask } from '../../../src/lib/server/modules/activities/domain/task';
import { ExamTargetValidationError } from '../../../src/lib/server/modules/activities/domain/exam-target';

/**
 * H-103 · `Task` no se puede crear sin `ExamTarget` (ADR-012, RN-65).
 *
 * Comprueba el Gherkin desde el dominio público (`createTask`), sin duplicar
 * los tests internos de content-dev:
 * - Task sin exam_target → error de validación y no se devuelve ninguna Task
 *   (el constructor es puro: no hay nada que persistir);
 * - con ExamTarget válido (una parte + ≥ 1 subdestreza) sí se crea;
 * - una subdestreza de otra parte falla con el mensaje de ontología §4.
 */

function catchError(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('H-103 · Task exige ExamTarget', () => {
  it('una Task sin exam_target falla con un error de validación y no se crea', () => {
    for (const input of [
      { title: 'Write a short review' },
      { title: 'Write a short review', examTarget: undefined },
      { title: 'Write a short review', exam_target: undefined },
      { title: 'Write a short review', examTarget: null },
    ]) {
      const caught = catchError(() => createTask(input));
      expect(caught, `debía fallar para ${JSON.stringify(input)}`).toBeInstanceOf(
        ExamTargetValidationError,
      );
      const issues = (caught as ExamTargetValidationError).issues;
      expect(issues.map((issue) => issue.code)).toContain('exam_target_required');
      expect(issues[0]?.message).toContain('exam_target');
    }
  });

  it('una Task con ExamTarget pero sin subdestrezas falla con subskill_required', () => {
    const caught = catchError(() =>
      createTask({ title: 'Write a short review', examTarget: { examPart: 'RUE3', subskills: [] } }),
    );
    expect(caught).toBeInstanceOf(ExamTargetValidationError);
    const issues = (caught as ExamTargetValidationError).issues;
    expect(issues.map((issue) => issue.code)).toContain('subskill_required');
  });

  it('una subdestreza de otra parte falla con el mensaje "subskill RUE1.COLLOC does not belong to RUE3"', () => {
    const caught = catchError(() =>
      createTask({
        title: 'Write a short review',
        examTarget: { examPart: 'RUE3', subskills: ['RUE1.COLLOC'] },
      }),
    );
    expect(caught).toBeInstanceOf(ExamTargetValidationError);
    const error = caught as ExamTargetValidationError;
    expect(error.issues.map((issue) => issue.code)).toContain('subskill_not_in_part');
    expect(error.issues.some((issue) => issue.message.includes('subskill RUE1.COLLOC does not belong to RUE3'))).toBe(
      true,
    );
    expect(error.message).toContain('subskill RUE1.COLLOC does not belong to RUE3');
  });

  it('con una parte y al menos una subdestreza válidas la Task se crea con su ExamTarget', () => {
    const task = createTask({
      id: 'task-rue3-neg',
      title: 'Rewrite the sentences',
      examTarget: { examPart: 'RUE3', subskills: ['RUE3.NEG'] },
      estimatedMinutes: 15,
    });
    expect(task.examTarget).toEqual({ examPart: 'RUE3', subskills: ['RUE3.NEG'] });
    expect(task.status).toBe('assigned');
    expect(task.estimatedMinutes).toBe(15);
    // La Task es un objeto puro: no ha escrito nada en ninguna tabla.
    expect(task.id).toBe('task-rue3-neg');
  });

  it('acepta el alias exam_target y admite varias subdestrezas de la misma parte', () => {
    const task = createTask({
      title: 'Gapped text',
      exam_target: { examPart: 'RUE6', subskills: ['RUE6.GIST', 'RUE6.DETAIL'] },
    });
    expect(task.examTarget).toEqual({
      examPart: 'RUE6',
      subskills: ['RUE6.GIST', 'RUE6.DETAIL'],
    });
  });
});

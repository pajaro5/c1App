/**
 * H-108 · Tareas guiadas fuera de la app (`content/guided-tasks/guided-tasks.yaml`).
 *
 * Plan.md §4.6: en R1, las destrezas sin actividad propia (Reading, Listening y
 * Speaking son `self_reported`; Writing va como `weekly_writing` y Use of
 * English es `in_app`) se convierten en tareas guiadas con "Done" + una pregunta
 * de reflexión de una línea. Este test comprueba el YAML y las reglas que
 * `content:validate` le aplica; el consumo en planning/Today lo cubren auth-dev
 * y QA.
 *
 * No se imprimen ítems ni claves (aquí no hay): son prompts de tarea.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import {
	validateContentDir,
	type ContentValidationError
} from '../../../src/lib/server/modules/content/infrastructure/validate';

const CONTENT_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../content'
);
const GUIDED_REL = 'guided-tasks/guided-tasks.yaml';
const tempDirs: string[] = [];

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

interface GuidedTask {
	id: string;
	skill: string;
	examPart: number;
	subskills: string[];
	minutes: number;
	title: string;
	instruction: string;
	reflectionQuestion: string;
	[key: string]: unknown;
}

interface GuidedDoc {
	version?: unknown;
	status?: unknown;
	source?: unknown;
	license?: unknown;
	tasks: GuidedTask[];
	[key: string]: unknown;
}

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

/** Copia a un temporal solo lo que valida content:validate. */
function copyValidatedContent(): string {
	const dir = tempDir('c1-content-h108-');
	fs.mkdirSync(path.join(dir, 'subskills'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'guided-tasks'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'practice'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'placement'), { recursive: true });
	fs.copyFileSync(path.join(CONTENT_DIR, 'exam-parts.yaml'), path.join(dir, 'exam-parts.yaml'));
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'subskills', 'subskills.yaml'),
		path.join(dir, 'subskills', 'subskills.yaml')
	);
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'guided-tasks', 'guided-tasks.yaml'),
		path.join(dir, 'guided-tasks', 'guided-tasks.yaml')
	);
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'practice', 'phave-practice.yaml'),
		path.join(dir, 'practice', 'phave-practice.yaml')
	);
	for (const entry of fs.readdirSync(path.join(CONTENT_DIR, 'placement'))) {
		if (!entry.endsWith('.yaml')) continue;
		fs.copyFileSync(
			path.join(CONTENT_DIR, 'placement', entry),
			path.join(dir, 'placement', entry)
		);
	}
	// H-401: el validador de listening comprueba que el audio C-02 existe.
	fs.cpSync(
		path.join(CONTENT_DIR, 'placement', 'audio'),
		path.join(dir, 'placement', 'audio'),
		{ recursive: true }
	);
	return dir;
}

function readGuided(dir: string): GuidedDoc {
	return YAML.parse(fs.readFileSync(path.join(dir, GUIDED_REL), 'utf8')) as GuidedDoc;
}

function writeGuided(dir: string, doc: GuidedDoc): void {
	fs.writeFileSync(path.join(dir, GUIDED_REL), YAML.stringify(doc));
}

function validate(dir: string): ContentValidationError[] {
	return validateContentDir(dir).errors;
}

function hits(
	errors: ContentValidationError[],
	filePart: string,
	itemId?: string
): ContentValidationError[] {
	return errors.filter(
		(error) =>
			error.file.replace(/\\/g, '/').includes(filePart) &&
			(itemId === undefined || error.itemId === itemId)
	);
}

/** Mutación sobre una copia temporal del YAML de tareas guiadas. */
function mutate(change: (doc: GuidedDoc) => void): string {
	const dir = copyValidatedContent();
	const doc = readGuided(dir);
	change(doc);
	writeGuided(dir, doc);
	return dir;
}

const TASK_FIELDS = [
	'id',
	'skill',
	'examPart',
	'subskills',
	'minutes',
	'title',
	'instruction',
	'reflectionQuestion'
];

const SKILL_PARTS: Record<string, { min: number; max: number; prefix: string }> = {
	reading: { min: 5, max: 8, prefix: 'RUE' },
	use_of_english: { min: 1, max: 4, prefix: 'RUE' },
	writing: { min: 1, max: 2, prefix: 'W' },
	listening: { min: 1, max: 4, prefix: 'L' },
	speaking: { min: 1, max: 4, prefix: 'S' }
};

describe('H-108 · tareas guiadas fuera de la app (YAML)', () => {
	it('el YAML actual tiene la forma que consume planning y valida con content:validate', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toContain('content/guided-tasks/guided-tasks.yaml');

		const doc = readGuided(CONTENT_DIR);
		expect(doc.version).toBeTruthy();
		expect(['draft', 'validated']).toContain(doc.status);
		// Fuente y licencia explícitas (política de contenido).
		expect(typeof doc.source).toBe('string');
		expect(String(doc.source)).toContain('plan.md');
		expect(typeof doc.license).toBe('string');
		if (typeof doc.license === 'string') {
			expect(doc.license.trim().length).toBeGreaterThan(0);
		}
		// Si se marca validated, debe llevar validated_by (política/validador).
		if (doc.status === 'validated') {
			expect(typeof doc.validated_by).toBe('string');
		}

		expect(Array.isArray(doc.tasks)).toBe(true);
		expect(doc.tasks.length).toBeGreaterThanOrEqual(3);

		const ids = new Set<string>();
		const skills = new Set<string>();
		for (const task of doc.tasks) {
			// Forma exacta que auth-dev lee en planning (sin campos de más ni de menos).
			expect([...Object.keys(task)].sort(), task.id).toEqual([...TASK_FIELDS].sort());
			expect(typeof task.id).toBe('string');
			expect(ids.has(task.id), `id repetido: ${task.id}`).toBe(false);
			ids.add(task.id);
			expect(['reading', 'use_of_english', 'writing', 'listening', 'speaking']).toContain(
				task.skill
			);
			skills.add(task.skill);
			expect(Number.isInteger(task.examPart)).toBe(true);
			expect(Array.isArray(task.subskills)).toBe(true);
			expect(task.subskills.length).toBeGreaterThan(0);
			expect(Number.isInteger(task.minutes)).toBe(true);
			expect(task.minutes).toBeGreaterThan(0);
			expect(typeof task.title).toBe('string');
			expect(task.title.trim().length).toBeGreaterThan(0);
			expect(task.title).not.toMatch(/[\r\n]/);
			expect(typeof task.instruction).toBe('string');
			expect(task.instruction.trim().length).toBeGreaterThan(0);
			expect(typeof task.reflectionQuestion).toBe('string');
			// Reflexión de una línea (la UI acepta 1–280 sin saltos de línea).
			expect(task.reflectionQuestion).not.toMatch(/[\r\n]/);
			expect(task.reflectionQuestion.trim().endsWith('?')).toBe(true);
			expect(task.reflectionQuestion.length).toBeLessThanOrEqual(280);
			// Sin "pass"/"fail" ni equivalentes (RN-45).
			const visible = `${task.title} ${task.instruction} ${task.reflectionQuestion}`;
			expect(visible).not.toMatch(/\b(pass|fail|aprobado|reprobado)\b/i);

			// ExamTarget: subskill de la parte que corresponde a skill+examPart.
			const range = SKILL_PARTS[task.skill];
			expect(range).toBeDefined();
			expect(task.examPart).toBeGreaterThanOrEqual(range!.min);
			expect(task.examPart).toBeLessThanOrEqual(range!.max);
			const partCode = `${range!.prefix}${task.examPart}`;
			for (const code of task.subskills) {
				const prefix = code.split('.')[0];
				const transversal = task.skill === 'speaking' && prefix === 'S';
				expect(
					prefix === partCode || transversal,
					`${task.id}: subskill ${code} no pertenece a ${partCode}`
				).toBe(true);
			}
		}

		// R1: self_reported = reading, listening y speaking. Writing es semanal
		// (weekly_writing, la genera planning desde el género) y UoE es in_app.
		for (const skill of ['reading', 'listening', 'speaking']) {
			expect(skills.has(skill), `faltan tareas guiadas de ${skill}`).toBe(true);
		}
	});

	it('el ejemplo de Listening de plan.md §4.6 está literal y Speaking graba 1 minuto', () => {
		const doc = readGuided(CONTENT_DIR);
		const listening = doc.tasks.filter((task) => task.skill === 'listening');
		expect(
			listening.some(
				(task) =>
					task.instruction ===
					'Listen to 6–8 minutes of a podcast or interview of your choice. Note two opinions and how the speaker signals them.'
			)
		).toBe(true);
		const speaking = doc.tasks.filter((task) => task.skill === 'speaking');
		expect(speaking.length).toBeGreaterThan(0);
		expect(speaking.some((task) => task.instruction.includes('Record yourself for 1 minute answering:'))).toBe(
			true
		);
	});
});

describe('H-108 · reglas de tareas guiadas en content:validate (fixtures)', () => {
	it('subskill de otra parte: mensaje de RN-65 con el id de la tarea', () => {
		const dir = mutate((doc) => {
			const task = doc.tasks.find((candidate) => candidate.skill === 'listening');
			if (!task) throw new Error('falta una tarea de listening');
			const otherPart = task.examPart === 1 ? 2 : 1;
			task.examPart = otherPart;
			// La subskill sigue siendo de la parte original (p. ej. L3.*).
			void task;
		});
		const doc = readGuided(dir);
		const task = doc.tasks.find((candidate) => candidate.skill === 'listening')!;
		const original = readGuided(CONTENT_DIR).tasks.find((candidate) => candidate.id === task.id)!;
		const expectedPart = `L${task.examPart}`;
		const errors = hits(validate(dir), GUIDED_REL, task.id);
		expect(errors.map((error) => error.message)).toContain(
			`subskill ${original.subskills[0]} does not belong to ${expectedPart}`
		);
	});

	it('reflexión: obligatoria, de una línea y terminada en ?', () => {
		const missing = mutate((doc) => {
			delete (doc.tasks[0] as Partial<GuidedTask>).reflectionQuestion;
		});
		const missingId = readGuided(missing).tasks[0]!.id;
		const missingHits = hits(validate(missing), GUIDED_REL, missingId);
		expect(missingHits.some((error) => error.message.startsWith('reflectionQuestion:'))).toBe(true);

		const notQuestion = mutate((doc) => {
			doc.tasks[0]!.reflectionQuestion = 'Write one line about your task';
		});
		expect(
			hits(validate(notQuestion), GUIDED_REL, readGuided(notQuestion).tasks[0]!.id).map(
				(error) => error.message
			)
		).toContain('reflectionQuestion: must be a one-line question ending with "?"');

		const twoLines = mutate((doc) => {
			doc.tasks[0]!.reflectionQuestion = 'What did you notice?\nSecond line';
		});
		expect(
			hits(validate(twoLines), GUIDED_REL, readGuided(twoLines).tasks[0]!.id).map(
				(error) => error.message
			)
		).toContain('reflectionQuestion: must be a one-line question ending with "?"');
	});

	it('examPart fuera de rango para la destreza y subskill inexistente', () => {
		const badPart = mutate((doc) => {
			const task = doc.tasks.find((candidate) => candidate.skill === 'listening');
			if (!task) throw new Error('falta una tarea de listening');
			task.examPart = 5;
		});
		const badPartDoc = readGuided(badPart);
		expect(
			hits(validate(badPart), GUIDED_REL, badPartDoc.tasks.find((task) => task.skill === 'listening')!.id).map(
				(error) => error.message
			)
		).toContain('examPart: must be between 1 and 4 for listening');

		const unknownSubskill = mutate((doc) => {
			const task = doc.tasks.find((candidate) => candidate.skill === 'reading');
			if (!task) throw new Error('falta una tarea de reading');
			task.subskills = [`RUE${task.examPart}.NOPE`];
		});
		const unknownDoc = readGuided(unknownSubskill);
		const readingTask = unknownDoc.tasks.find((task) => task.skill === 'reading')!;
		expect(
			hits(validate(unknownSubskill), GUIDED_REL, readingTask.id).map((error) => error.message)
		).toContain(`subskill RUE${readingTask.examPart}.NOPE does not exist`);
	});

	it('subskill no validated (RN-66): la tarea no se puede usar', () => {
		const dir = copyValidatedContent();
		const doc = readGuided(dir);
		const task = doc.tasks.find((candidate) => candidate.skill === 'reading');
		if (!task) throw new Error('falta una tarea de reading');
		const code = task.subskills[0]!;

		const subskillsDoc = YAML.parse(
			fs.readFileSync(path.join(dir, 'subskills', 'subskills.yaml'), 'utf8')
		) as { subskills: Array<{ code: string; status: string }> };
		const subskill = subskillsDoc.subskills.find((entry) => entry.code === code);
		if (!subskill) throw new Error('La subskill de la tarea debe existir en la taxonomía');
		subskill.status = 'draft';
		fs.writeFileSync(path.join(dir, 'subskills', 'subskills.yaml'), YAML.stringify(subskillsDoc));

		expect(
			hits(validate(dir), GUIDED_REL, task.id).map((error) => error.message)
		).toContain(`subskill ${code} is not validated (status: draft)`);
	});

	it('ids únicos, cobertura de destrezas self_reported y source obligatorio', () => {
		const duplicate = mutate((doc) => {
			doc.tasks[1]!.id = doc.tasks[0]!.id;
		});
		const duplicateId = readGuided(duplicate).tasks[0]!.id;
		expect(
			hits(validate(duplicate), GUIDED_REL, duplicateId).map((error) => error.message).some(
				(message) => message.startsWith('id: duplicate task id')
			)
		).toBe(true);

		const noSpeaking = mutate((doc) => {
			doc.tasks = doc.tasks.filter((task) => task.skill !== 'speaking');
		});
		expect(hits(validate(noSpeaking), GUIDED_REL).map((error) => error.message)).toContain(
			'tasks: expected at least one guided task for speaking (self_reported in R1)'
		);

		const noSource = mutate((doc) => {
			delete doc.source;
		});
		expect(hits(validate(noSource), GUIDED_REL).map((error) => error.message)).toContain(
			'source: must be a non-empty string'
		);
	});
});

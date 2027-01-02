/**
 * H-702/59 · Validación de `content/bank/uoe/part1.yaml` (UoE Part 1,
 * multiple-choice cloze, RUE1). Grupo opcional: si falta el archivo no suma ni
 * falla (fixtures parciales). Solo lectura; los errores nunca incluyen el texto
 * de ítems/opciones/claves (sí id de ítem/tarea).
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

export const UOE_PART1_RELATIVE = path.join('bank', 'uoe', 'part1.yaml');

export interface UoePart1BankError {
	file: string;
	itemId: string | null;
	message: string;
}

export interface UoePart1ValidationResult {
	errors: UoePart1BankError[];
	filesChecked: string[];
}

interface SubskillInfo {
	part: number;
	status: string;
}

function loadSubskills(contentDir: string): Map<string, SubskillInfo> {
	const out = new Map<string, SubskillInfo>();
	try {
		const raw = YAML.parse(fs.readFileSync(path.join(contentDir, 'subskills', 'subskills.yaml'), 'utf8')) as
			| { subskills?: Array<Record<string, unknown>> }
			| null;
		for (const item of raw?.subskills ?? []) {
			if (typeof item.code !== 'string') continue;
			out.set(item.code, {
				part: typeof item.part === 'number' ? item.part : -1,
				status: typeof item.status === 'string' ? item.status : ''
			});
		}
	} catch {
		// sin subskills no se puede comprobar; los errores de C-03 los da el validador principal
	}
	return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function validateUoePart1BankContent(input: {
	contentDir: string;
	displayFile: (absolutePath: string) => string;
}): UoePart1ValidationResult {
	const errors: UoePart1BankError[] = [];
	const filesChecked: string[] = [];
	const filePath = path.join(input.contentDir, UOE_PART1_RELATIVE);
	if (!fs.existsSync(filePath)) return { errors, filesChecked };
	const file = input.displayFile(filePath);
	filesChecked.push(file);
	const push = (message: string, itemId: string | null = null) => errors.push({ file, itemId, message });

	let raw: unknown;
	try {
		raw = YAML.parse(fs.readFileSync(filePath, 'utf8'));
	} catch {
		push('YAML: cannot be parsed');
		return { errors, filesChecked };
	}
	if (!isRecord(raw)) {
		push('file: must be an object with tasks[]');
		return { errors, filesChecked };
	}
	const status = raw.status;
	if (status !== 'draft' && status !== 'validated') {
		push('status: must be "draft" or "validated"');
	}
	if (status === 'validated') {
		if (typeof raw.validated_by !== 'string' || !raw.validated_by.trim()) {
			push('validated_by: is required when status is "validated"');
		}
		if (raw.validated_at === undefined || raw.validated_at === null || raw.validated_at === '') {
			push('validated_at: is required when status is "validated"');
		}
	}
	if (raw.part !== 1) push('part: must be 1 (UoE Part 1 / RUE1)');
	const tasks = raw.tasks;
	if (!Array.isArray(tasks)) {
		push('tasks: must be an array');
		return { errors, filesChecked };
	}
	if (tasks.length !== 4) push(`tasks: expected 4 tasks, found ${tasks.length}`);
	const subskills = loadSubskills(input.contentDir);
	const seenTaskIds = new Set<string>();
	const seenItemIds = new Set<string>();

	for (const [taskIndex, rawTask] of tasks.entries()) {
		if (!isRecord(rawTask)) {
			push(`tasks[${taskIndex}]: must be an object`);
			continue;
		}
		const taskId = typeof rawTask.id === 'string' ? rawTask.id : null;
		if (!taskId) push(`tasks[${taskIndex}].id: is required`);
		else if (seenTaskIds.has(taskId)) push('id: duplicate task id', taskId);
		else seenTaskIds.add(taskId);
		if (typeof rawTask.title !== 'string' || !rawTask.title.trim()) {
			push('title: is required', taskId);
		}
		const examTarget = rawTask.exam_target;
		if (!isRecord(examTarget) || examTarget.part !== 'RUE1') {
			push('exam_target.part: must be "RUE1"', taskId);
		}
		const text = typeof rawTask.text === 'string' ? rawTask.text : '';
		if (!text.trim()) push('text: is required', taskId);
		const items = rawTask.items;
		if (!Array.isArray(items)) {
			push('items: must be an array', taskId);
			continue;
		}
		if (items.length !== 8) push(`items: expected 8 gaps, found ${items.length}`, taskId);
		const gaps: number[] = [];
		for (const [itemIndex, rawItem] of items.entries()) {
			if (!isRecord(rawItem)) {
				push(`items[${itemIndex}]: must be an object`, taskId);
				continue;
			}
			const itemId = typeof rawItem.id === 'string' ? rawItem.id : null;
			if (!itemId) push(`items[${itemIndex}].id: is required`, taskId);
			else if (seenItemIds.has(itemId)) push('id: duplicate item id', itemId);
			else seenItemIds.add(itemId);
			if (rawItem.answer_text !== undefined) {
				push('answer_text: must not be present for Part 1 multiple-choice items (use options + answer)', itemId);
			}
			if (rawItem.status !== 'validated' && rawItem.status !== 'draft') {
				push('status: must be "validated" or "draft"', itemId);
			}
			if (status === 'validated' && rawItem.status !== 'validated') {
				push('status: all items must be "validated" when the file is validated', itemId);
			}
			const gap = rawItem.gap;
			if (typeof gap !== 'number' || !Number.isInteger(gap) || gap < 1 || gap > 8) {
				push('gap: must be an integer 1–8', itemId);
			} else {
				gaps.push(gap);
				if (!new RegExp(`\\(${gap}\\)\\s*_{2,}`).test(text)) {
					push(`text: missing the gap marker for question ${gap}`, itemId);
				}
			}
			const options = rawItem.options;
			if (!Array.isArray(options) || options.length !== 4 || options.some((o) => typeof o !== 'string' || !o.trim())) {
				push('options: must contain exactly 4 non-empty options (A–D)', itemId);
			} else {
				const normalized = options.map((o) => (o as string).trim().toLowerCase());
				if (new Set(normalized).size !== 4) push('options: option texts must be unique', itemId);
			}
			const answer = rawItem.answer;
			if (typeof answer !== 'number' || !Number.isInteger(answer) || answer < 0 || answer > 3) {
				push('answer: must be an integer 0–3 (index of the correct option)', itemId);
			}
			if (typeof rawItem.explanation !== 'string' || !rawItem.explanation.trim()) {
				push('explanation: is required', itemId);
			}
			const difficulty = rawItem.difficulty;
			if (typeof difficulty !== 'number' || !Number.isInteger(difficulty) || difficulty < 1 || difficulty > 3) {
				push('difficulty: must be an integer 1–3', itemId);
			}
			const subskill = rawItem.subskill;
			if (typeof subskill !== 'string' || !subskill) {
				push('subskill: is required', itemId);
			} else {
				const info = subskills.get(subskill);
				if (!info) push('subskill: not found in content/subskills/subskills.yaml', itemId);
				else if (info.part !== 1) push(`subskill: ${subskill} does not belong to RUE1`, itemId);
				else if (info.status !== 'validated') push('subskill: must be validated in C-03', itemId);
				else if (!/^RUE1\.[A-Z_]+$/.test(subskill)) push('subskill: must look like RUE1.<SUFFIX>', itemId);
			}
		}
		gaps.sort((a, b) => a - b);
		if (gaps.length !== 8 || !gaps.every((gap, index) => gap === index + 1)) {
			push('items: gaps must be exactly 1–8 with no repeats', taskId);
		}
	}
	return { errors, filesChecked };
}

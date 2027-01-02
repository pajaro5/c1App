/**
 * H-702 · Carga en runtime de C-05 (banco UoE Parts 1–4), C-06 (estrategias) y
 * `content/exam-parts.yaml` (duración recomendada).
 *
 * Sigue el patrón de H-401/H-410: los YAML validados se leen del disco; no se
 * exponen ítems ni claves en logs/errores. Una parte solo se ofrece si su
 * archivo y TODOS sus ítems están `validated` (RN-21). Part 1 no existe en
 * C-05: no se carga ni se ofrece.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import { UOE_PART_META, type UoePart } from '../domain/uoe';

const UOE_FILES: Record<UoePart, string> = {
	1: 'part1.yaml',
	2: 'part2.yaml',
	3: 'part3.yaml',
	4: 'part4.yaml'
};

const strategyFile = (part: UoePart) => `rue-${part}.yaml`;

const taskBaseSchema = z
	.object({
		id: z.string().min(1),
		title: z.string().min(1),
		exam_target: z.object({ part: z.enum(['RUE1', 'RUE2', 'RUE3', 'RUE4']) }),
		text: z.string().optional(),
		instructions: z.string().optional(),
		items: z.array(z.record(z.string(), z.unknown())).min(1)
	})
	.passthrough();

const itemBaseSchema = z
	.object({
		id: z.string().min(1),
		subskill: z.string().min(1),
		explanation: z.string().min(1),
		status: z.string()
	})
	.passthrough();

const part23ItemSchema = itemBaseSchema.extend({
	gap: z.number().int().positive(),
	answer_text: z.array(z.string().min(1)).min(1),
	stem: z.string().min(1).optional()
});

const part1ItemSchema = itemBaseSchema.extend({
	gap: z.number().int().positive(),
	options: z.array(z.string().min(1)).length(4),
	answer: z.number().int().min(0).max(3)
});

const part4ItemSchema = itemBaseSchema.extend({
	first: z.string().min(1),
	key: z.string().min(1),
	second: z.string().min(1),
	answer_halves: z.array(z.array(z.string().min(1)).min(1)).length(2)
});

const strategySchema = z
	.object({
		id: z.string().min(1),
		part: z.string().min(1),
		task: z.string().min(1),
		status: z.string(),
		steps: z.array(z.string().min(1)).min(1)
	})
	.passthrough();

const examPartsSchema = z
	.object({
		parts: z.array(
			z
				.object({
					part: z.number().int(),
					score_section: z.string(),
					recommended_minutes: z.number().int().positive()
				})
				.passthrough()
		)
	})
	.passthrough();

export interface UoeValidatedItem {
	id: string;
	gap?: number;
	options?: string[];
	answerIndex?: number;
	stem?: string;
	first?: string;
	key?: string;
	second?: string;
	answer_text?: string[];
	answer_halves?: string[][];
	subskill: string;
	explanation: string;
}

export interface UoeValidatedTask {
	id: string;
	title: string;
	part: UoePart;
	instructions: string;
	text?: string;
	items: UoeValidatedItem[];
}

export interface UoeStrategy {
	id: string;
	part: string;
	task: string;
	steps: string[];
}

export interface UoePartBank {
	part: UoePart;
	available: boolean;
	reason: 'ok' | 'missing' | 'not_validated' | 'invalid';
	tasks: UoeValidatedTask[];
	recommendedMinutes: number;
	strategy: UoeStrategy | null;
}

export interface UoeBank {
	parts: Record<UoePart, UoePartBank>;
}

function defaultDisplayFile(absolutePath: string): string {
	const relative = path.relative(process.cwd(), absolutePath);
	return relative.startsWith('..') ? path.basename(absolutePath) : relative;
}

function readYaml(filePath: string, displayFile = defaultDisplayFile): unknown {
	if (!fs.existsSync(filePath)) return null;
	try {
		return YAML.parse(fs.readFileSync(filePath, 'utf8'));
	} catch {
		// No incluir el contenido ni la ruta completa (puede contener claves).
		throw new Error(`H-702: no se pudo leer ${displayFile(filePath)}`);
	}
}

function itemToValidated(part: UoePart, raw: Record<string, unknown>): UoeValidatedItem | null {
	const base = itemBaseSchema.safeParse(raw);
	if (!base.success || base.data.status !== 'validated') return null;
	if (part === 1) {
		// Part 1: 4 opciones y answer índice 0–3; nunca answer_text.
		if (raw.answer_text !== undefined) return null;
		const parsed = part1ItemSchema.safeParse(raw);
		if (!parsed.success) return null;
		return {
			id: parsed.data.id,
			gap: parsed.data.gap,
			options: parsed.data.options,
			answerIndex: parsed.data.answer,
			subskill: parsed.data.subskill,
			explanation: parsed.data.explanation
		};
	}
	if (part === 2 || part === 3) {
		const parsed = part23ItemSchema.safeParse(raw);
		if (!parsed.success) return null;
		const item: UoeValidatedItem = {
			id: parsed.data.id,
			gap: parsed.data.gap,
			answer_text: parsed.data.answer_text,
			subskill: parsed.data.subskill,
			explanation: parsed.data.explanation
		};
		if (parsed.data.stem) item.stem = parsed.data.stem;
		return item;
	}
	const parsed = part4ItemSchema.safeParse(raw);
	if (!parsed.success) return null;
	return {
		id: parsed.data.id,
		first: parsed.data.first,
		key: parsed.data.key,
		second: parsed.data.second,
		answer_halves: parsed.data.answer_halves,
		subskill: parsed.data.subskill,
		explanation: parsed.data.explanation
	};
}

function loadPart(
	contentDir: string,
	part: UoePart,
	recommendedMinutes: number,
	strategy: UoeStrategy | null
): UoePartBank {
	const filePath = path.join(contentDir, 'bank', 'uoe', UOE_FILES[part]);
	if (!fs.existsSync(filePath)) {
		return {
			part,
			available: false,
			reason: 'missing',
			tasks: [],
			recommendedMinutes,
			strategy
		};
	}
	let raw: unknown;
	try {
		raw = YAML.parse(fs.readFileSync(filePath, 'utf8'));
	} catch {
		return {
			part,
			available: false,
			reason: 'invalid',
			tasks: [],
			recommendedMinutes,
			strategy
		};
	}
	const top = z
		.object({
			status: z.string(),
			part: z.number().int(),
			tasks: z.array(taskBaseSchema)
		})
		.passthrough()
		.safeParse(raw);
	if (!top.success || top.data.part !== part || top.data.status !== 'validated') {
		return {
			part,
			available: false,
			reason: 'invalid',
			tasks: [],
			recommendedMinutes,
			strategy
		};
	}
	const expectedItems = part === 4 ? 6 : 8;
	const expectedExamPart = `RUE${part}`;
	const tasks: UoeValidatedTask[] = [];
	for (const [order, rawTask] of top.data.tasks.entries()) {
		if (rawTask.exam_target.part !== expectedExamPart) continue;
		if (rawTask.items.length !== expectedItems) continue;
		const items: UoeValidatedItem[] = [];
		let allValidated = true;
		for (const rawItem of rawTask.items) {
			const item = itemToValidated(part, rawItem);
			if (!item) {
				allValidated = false;
				break;
			}
			items.push(item);
		}
		if (!allValidated || items.length !== expectedItems) continue;
		// Los huecos deben ser 1..N sin repetir y el texto debe contener cada hueco.
		const gaps = items
			.map((item) => item.gap)
			.filter((gap): gap is number => typeof gap === 'number')
			.sort((a, b) => a - b);
		if (part !== 4) {
			if (gaps.length !== expectedItems) continue;
			if (!gaps.every((gap, index) => gap === index + 1)) continue;
			const text = rawTask.text ?? '';
			if (!gaps.every((gap) => new RegExp(`\\(${gap}\\)\\s*_{2,}`).test(text))) continue;
		} else {
			if (!items.every((item) => item.second?.includes('___'))) continue;
			// Part 4 no trae `gap` en el YAML: la numeración es el orden del banco.
			items.forEach((item, index) => {
				item.gap = index + 1;
			});
		}
		const instructions = rawTask.instructions ?? UOE_PART_META[part].instructions;
		tasks.push({
			id: rawTask.id,
			title: rawTask.title,
			part,
			instructions,
			text: rawTask.text,
			items
		});
		// `order` es el orden del banco; se conserva en el array.
		void order;
	}
	if (tasks.length === 0) {
		return {
			part,
			available: false,
			reason: 'not_validated',
			tasks: [],
			recommendedMinutes,
			strategy
		};
	}
	return { part, available: true, reason: 'ok', tasks, recommendedMinutes, strategy };
}

function loadStrategy(contentDir: string, part: UoePart): UoeStrategy | null {
	const raw = readYaml(path.join(contentDir, 'strategies', strategyFile(part)));
	if (raw === null) return null;
	const parsed = strategySchema.safeParse(raw);
	if (!parsed.success || parsed.data.status !== 'validated') return null;
	if (!parsed.data.part.toLowerCase().includes(`part ${part}`)) return null;
	return {
		id: parsed.data.id,
		part: parsed.data.part,
		task: parsed.data.task,
		steps: parsed.data.steps
	};
}

/** Carga C-05/C-06 + duración. Si falta un archivo, esa parte no se ofrece. */
export function loadUoeBank(contentDir = path.resolve(process.cwd(), 'content')): UoeBank {
	let minutes: Record<number, number> = {};
	try {
		const raw = readYaml(path.join(contentDir, 'exam-parts.yaml'));
		if (raw !== null) {
			const parsed = examPartsSchema.safeParse(raw);
			if (parsed.success) {
				for (const part of parsed.data.parts) {
					// Part 1 puntúa en Reading (exam-parts.yaml) pero H-702 la ofrece y
				// necesita su tiempo recomendado; Parts 2–4 son use_of_english.
				if (part.score_section === 'use_of_english' || part.part === 1) {
					minutes[part.part] = part.recommended_minutes;
				}
				}
			}
		}
	} catch {
		minutes = {};
	}
	const parts = {} as Record<UoePart, UoePartBank>;
	for (const part of [1, 2, 3, 4] as const) {
		const strategy = loadStrategy(contentDir, part);
		parts[part] = loadPart(contentDir, part, minutes[part] ?? (part === 4 ? 12 : 8), strategy);
	}
	return { parts };
}

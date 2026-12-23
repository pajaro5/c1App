/**
 * Fuente de contenido de planning (H-108).
 *
 * - `content/score-bands/score-bands.yaml` (C-09): foco y partes por banda.
 *   Se importa con `?raw` y se valida con Zod; si el YAML no cubre las 5
 *   destrezas, planning falla ruidosamente al arrancar (mejor que un plan sin
 *   foco).
 * - `content/guided-tasks/guided-tasks.yaml` (C-19, tareas guiadas de
 *   Reading/Listening/Speaking): se carga con `import.meta.glob` para que la
 *   app funcione igual si el archivo aún no existe o se añade después; si no
 *   está o no valida, se usan los textos de respaldo de plan.md §4.6. El
 *   archivo puede estar en `status: draft` (no exige revisión humana).
 */
import { z } from 'zod';
import yaml from 'yaml';
import scoreBandsRaw from '../../../../../../content/score-bands/score-bands.yaml?raw';
import type {
	PlanningContentGateway,
	PlanningGuidedTaskRecord,
	PlanningScoreBandRecord
} from '../../../ports/planning';

const skillSchema = z.enum(['reading', 'use_of_english', 'writing', 'listening', 'speaking']);

const scoreBandsFileSchema = z.object({
	version: z.string().min(1),
	status: z.string().optional(),
	bands: z
		.array(
			z.object({
				skill: skillSchema,
				min: z.number().int(),
				max: z.number().int(),
				focus: z.string().min(5),
				parts: z.array(z.number().int().min(1)).min(1)
			})
		)
		.min(1)
});

const guidedTaskSchema = z.object({
	id: z.string().min(1),
	skill: z.enum(['reading', 'listening', 'speaking']),
	examPart: z.number().int().min(1),
	subskills: z.array(z.string()).optional(),
	minutes: z.number().int().positive(),
	title: z.string().min(1),
	instruction: z.string().min(10),
	reflectionQuestion: z.string().min(5)
});

const guidedTasksFileSchema = z.object({
	version: z.string().optional(),
	status: z.string().optional(),
	tasks: z.array(guidedTaskSchema).min(1)
});

let scoreBandsCache: PlanningScoreBandRecord[] | null = null;
let guidedTasksCache: Partial<Record<string, PlanningGuidedTaskRecord[]>> | null = null;

function loadScoreBandsFromYaml(): PlanningScoreBandRecord[] {
	const parsed: unknown = yaml.parse(scoreBandsRaw);
	const result = scoreBandsFileSchema.safeParse(parsed);
	if (!result.success) {
		throw new Error('planning: content/score-bands/score-bands.yaml no tiene la forma esperada');
	}
	const bands: PlanningScoreBandRecord[] = result.data.bands.map((band) => ({
		skill: band.skill,
		min: band.min,
		max: band.max,
		focus: band.focus,
		parts: [...band.parts]
	}));
	for (const skill of ['reading', 'use_of_english', 'writing', 'listening', 'speaking'] as const) {
		if (!bands.some((band) => band.skill === skill)) {
			throw new Error(`planning: faltan bandas de ScoreBand para ${skill}`);
		}
	}
	return bands;
}

function loadGuidedTasksFromContent(): Partial<Record<string, PlanningGuidedTaskRecord[]>> {
	const modules = import.meta.glob<string>('../../../../../../content/guided-tasks/guided-tasks.yaml', {
		query: '?raw',
		import: 'default',
		eager: true
	});
	const raw = Object.values(modules)[0];
	if (!raw) return {};
	let parsed: unknown;
	try {
		parsed = yaml.parse(raw);
	} catch {
		console.warn('[planning] content/guided-tasks/guided-tasks.yaml no es YAML válido; uso los textos de respaldo');
		return {};
	}
	const result = guidedTasksFileSchema.safeParse(parsed);
	if (!result.success) {
		console.warn('[planning] content/guided-tasks/guided-tasks.yaml no tiene la forma esperada; uso los textos de respaldo');
		return {};
	}
	const bySkill: Partial<Record<string, PlanningGuidedTaskRecord[]>> = {};
	for (const task of result.data.tasks) {
		const list = bySkill[task.skill] ?? [];
		list.push({
			id: task.id,
			skill: task.skill,
			title: task.title,
			instructions: task.instruction,
			reflectionPrompt: task.reflectionQuestion,
			minutes: task.minutes,
			examPart: task.examPart
		});
		bySkill[task.skill] = list;
	}
	return bySkill;
}

export function createPlanningContentSource(): PlanningContentGateway {
	return {
		async loadScoreBands() {
			if (!scoreBandsCache) scoreBandsCache = loadScoreBandsFromYaml();
			return scoreBandsCache.map((band) => ({ ...band, parts: [...band.parts] }));
		},
		async loadGuidedTasks() {
			if (!guidedTasksCache) guidedTasksCache = loadGuidedTasksFromContent();
			return guidedTasksCache;
		}
	};
}

/** Solo para tests: limpia las cachés de contenido. */
export function resetPlanningContentCache(): void {
	scoreBandsCache = null;
	guidedTasksCache = null;
}

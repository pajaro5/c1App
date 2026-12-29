/**
 * H-611 · adaptador tsx-safe de planning para el worker de revisión semanal.
 *
 * El worker (`src/worker.ts`) no puede importar el composition root de la app
 * (`src/lib/server/planning.ts` -> `auth/planning.ts`): ese arrastra los
 * cargadores de content con `?raw`/`import.meta.glob` (YAML de placement y
 * score-bands), que tsx no resuelve. Este adaptador construye el MISMO
 * `createPlanningService` (guardas, snapshots, repositorio Drizzle) con:
 * - gateways de assessment/learner por SQL (mismas lecturas que H-108),
 * - content leído con `fs` + `yaml` (score-bands y guided-tasks),
 * - reloj/ids del worker.
 *
 * No es una segunda implementación de reglas: `validatePlanAdjustment`,
 * `proposeWeightAdjustment`, `applyPlanAdjustment` y la reconstrucción de
 * snapshots son las de `planning/application/service.ts`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { createPlanningService } from './modules/planning/application/service';
import { createDrizzlePlanningRepository } from './modules/planning/infrastructure/repository';
import { uuidv7 } from './modules/planning/infrastructure/ids';
import * as planningSchema from './modules/planning/infrastructure/schema';
import type {
	PlanningBlockStatus,
	PlanningContentGateway,
	PlanningEstimateRecord,
	PlanningGuidedTaskRecord,
	PlanningLearnerGateway,
	PlanningPlacementInfo,
	PlanningProfileRecord,
	PlanningScoreBandRecord,
	PlanningClock
} from './ports/planning';
import type { Skill } from './modules/planning/domain/plan';
import type { WeeklyPlanningApi } from './coaching-core';

const SKILLS: readonly Skill[] = ['reading', 'use_of_english', 'writing', 'listening', 'speaking'];
const GOAL = 193;

const scoreBandsFileSchema = z.object({
	bands: z
		.array(
			z.object({
				skill: z.enum(['reading', 'use_of_english', 'writing', 'listening', 'speaking']),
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
	tasks: z.array(guidedTaskSchema).min(1)
});

function contentFile(relative: string): string | null {
	const fromCwd = path.resolve(process.cwd(), 'content', relative);
	if (fs.existsSync(fromCwd)) return fromCwd;
	const fromModule = path.resolve(
		path.dirname(fileURLToPath(import.meta.url)),
		'../../../content',
		relative
	);
	return fs.existsSync(fromModule) ? fromModule : null;
}

function createFsContentGateway(): PlanningContentGateway {
	let scoreBands: PlanningScoreBandRecord[] | null = null;
	let guidedTasks: Partial<Record<string, PlanningGuidedTaskRecord[]>> | null = null;
	return {
		async loadScoreBands() {
			if (scoreBands) return scoreBands.map((band) => ({ ...band, parts: [...band.parts] }));
			const file = contentFile('score-bands/score-bands.yaml');
			if (!file) throw new Error('planning: falta content/score-bands/score-bands.yaml');
			const parsed: unknown = parseYaml(fs.readFileSync(file, 'utf8'));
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
			for (const skill of SKILLS) {
				if (!bands.some((band) => band.skill === skill)) {
					throw new Error(`planning: faltan bandas de ScoreBand para ${skill}`);
				}
			}
			scoreBands = bands;
			return bands.map((band) => ({ ...band, parts: [...band.parts] }));
		},
		async loadGuidedTasks() {
			if (guidedTasks) return guidedTasks;
			guidedTasks = {};
			const file = contentFile('guided-tasks/guided-tasks.yaml');
			if (!file) return guidedTasks;
			try {
				const parsed: unknown = parseYaml(fs.readFileSync(file, 'utf8'));
				const result = guidedTasksFileSchema.safeParse(parsed);
				if (!result.success) return guidedTasks;
				for (const task of result.data.tasks) {
					const list = guidedTasks[task.skill] ?? [];
					list.push({
						id: task.id,
						skill: task.skill,
						title: task.title,
						instructions: task.instruction,
						reflectionPrompt: task.reflectionQuestion,
						minutes: task.minutes,
						examPart: task.examPart
					});
					guidedTasks[task.skill] = list;
				}
			} catch {
				// Mismo criterio que content-source: sin guided-tasks válidos se
				// usan los textos de respaldo del plan.
				guidedTasks = {};
			}
			return guidedTasks;
		}
	};
}

function numberOr(value: unknown, fallback: number): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

async function getBlockStatus(pool: pg.Pool, learnerId: string): Promise<PlanningBlockStatus> {
	const rows = await pool.query<{ completed: number }>(
		`select count(*) filter (where status = 'completed')::int as completed
		   from assessment.placement_sessions where learner_id = $1`,
		[learnerId]
	);
	const blockOneComplete = (rows.rows[0]?.completed ?? 0) >= 1;
	return { blockOneComplete, nextStep: blockOneComplete ? 'result' : null };
}

async function getEstimates(
	pool: pg.Pool,
	learnerId: string
): Promise<Record<Skill, PlanningEstimateRecord> | null> {
	const block = await pool.query<{ status: string }>(
		`select status from assessment.placement_sessions where learner_id = $1 and block = 1`,
		[learnerId]
	);
	if (block.rows[0]?.status !== 'completed') return null;
	const rows = await pool.query<{
		skill: string;
		mean: string | number;
		lo: string | number;
		hi: string | number;
		provisional: boolean;
		source: string;
		model_version: string;
		computed_at: Date;
	}>(
		`select distinct on (skill) skill, mean, lo, hi, provisional, source, model_version, computed_at
		   from assessment.estimates
		  where learner_id = $1
		  order by skill, computed_at desc`,
		[learnerId]
	);
	const bySkill = new Map(rows.rows.map((row) => [row.skill, row]));
	const out = {} as Record<Skill, PlanningEstimateRecord>;
	for (const skill of SKILLS) {
		const row = bySkill.get(skill);
		if (!row) return null;
		out[skill] = {
			mean: Number(row.mean),
			lo: Number(row.lo),
			hi: Number(row.hi),
			provisional: row.provisional,
			source: row.source,
			modelVersion: row.model_version,
			computedAt: row.computed_at.toISOString()
		};
	}
	return out;
}

async function getPlacementInfo(
	pool: pg.Pool,
	learnerId: string
): Promise<PlanningPlacementInfo | null> {
	const rows = await pool.query<{
		result: {
			phave?: { initialBand?: unknown };
			vocabulary?: { range?: { lo?: unknown; hi?: unknown }; unreliable?: unknown };
		} | null;
	}>(
		`select result from assessment.placement_sessions where learner_id = $1 and block = 1`,
		[learnerId]
	);
	const result = rows.rows[0]?.result ?? null;
	if (!result) return null;
	const range = result.vocabulary?.range;
	const vocabulary =
		range && typeof range.lo === 'number' && typeof range.hi === 'number'
			? { range: { lo: range.lo, hi: range.hi }, reliable: result.vocabulary?.unreliable !== true }
			: null;
	return {
		vocabulary,
		phaveBand: typeof result.phave?.initialBand === 'number' ? result.phave.initialBand : null
	};
}

async function getProfile(pool: pg.Pool, learnerId: string): Promise<PlanningProfileRecord> {
	const rows = await pool.query<{
		session_target_minutes: number;
		sessions_per_week: number;
		session_days: number[] | null;
		timezone: string;
		exam_date: string | null;
		horizon_months: number;
		new_items_per_day: number;
		core_pace_per_day: number;
	}>(
		`select session_target_minutes, sessions_per_week, session_days, timezone, exam_date::text as exam_date,
		        horizon_months, new_items_per_day, core_pace_per_day
		   from learner.profiles where learner_id = $1`,
		[learnerId]
	);
	const row = rows.rows[0];
	if (!row) throw new Error('planning: falta el perfil del aprendiz');
	return {
		sessionTargetMinutes: row.session_target_minutes,
		sessionsPerWeek: row.sessions_per_week,
		sessionDays: Array.isArray(row.session_days) ? row.session_days.map(Number) : [],
		timezone: row.timezone,
		examDate: row.exam_date,
		horizonMonths: row.horizon_months,
		newItemsPerDay: numberOr(row.new_items_per_day, 10),
		corePacePerDay: numberOr(row.core_pace_per_day, 4)
	};
}

/**
 * Construye la API de planning que usa la revisión semanal del worker, sobre
 * `pool`. No abre/cierra el pool; el llamador lo hace.
 */
export function createWeeklyPlanningForPool(
	pool: pg.Pool,
	options: { clock?: PlanningClock; goal?: number } = {}
): WeeklyPlanningApi {
	const repository = createDrizzlePlanningRepository(
		drizzle(pool, { schema: planningSchema })
	);
	const assessment = {
		getEstimates: (learnerId: string) => getEstimates(pool, learnerId),
		getPlacementInfo: (learnerId: string) => getPlacementInfo(pool, learnerId),
		getBlockStatus: (learnerId: string) => getBlockStatus(pool, learnerId)
	};
	// La revisión semanal solo usa getProfile; el resto no se llama en este flujo.
	const learner = {
		getProfile: (learnerId: string) => getProfile(pool, learnerId)
	} as unknown as PlanningLearnerGateway;
	const content = createFsContentGateway();
	const service = createPlanningService({
		repository,
		content,
		assessment,
		learner,
		clock: options.clock ?? { now: () => new Date() },
		ids: { next: () => uuidv7() },
		goal: options.goal ?? GOAL
	});
	return service;
}

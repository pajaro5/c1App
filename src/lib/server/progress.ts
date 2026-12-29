/**
 * H-704 · Progreso y trayectoria (CU-20/CU-48) — composición de lectura.
 *
 * Lee, en paralelo y sin N+1:
 * - últimas estimaciones (`assessment.estimates`) y la primera no provisional
 *   de cada destreza (base de la trayectoria);
 * - `exam_date`/zona del perfil (RN-48: sin fecha, 52 semanas desde la base);
 * - la última revisión SEMANAL de H-611 con `signals.trajectory` (fuente de la
 *   alerta Off trajectory; misma definición/umbral que la revisión semanal).
 *
 * La línea esperada y el umbral viven en `src/lib/shared/trajectory.ts`, que
 * también usa H-611: no hay fórmulas divergentes. Progreso NO crea una
 * revisión ni emite N-L7; la señal semanal es la de H-611.
 *
 * H-702: los intentos `uoe_practice` con `timed`/`countsForEstimate` NO se
 * conectan aquí a estimaciones (ver nota H-704): no existe flujo/worker de
 * observaciones de parte en esta rama; no se afirma que muevan la estimación.
 */
import { pool as appPool } from './db/client';
import { getLatestTrajectoryReview } from './coaching';
import { addDays, localClock } from './modules/coaching/domain/weekly-review';
import {
	TRAJECTORY_GOAL,
	computeTrajectoryStep,
	gradeRangeLabel,
	predictedGradeFor,
	roundTrajectory,
	type TrajectoryTrend
} from '../shared/trajectory';

export const PROGRESS_SKILLS = [
	'reading',
	'use_of_english',
	'writing',
	'listening',
	'speaking'
] as const;
export type ProgressSkill = (typeof PROGRESS_SKILLS)[number];

interface EstimateDbRow {
	skill: string;
	mean: string;
	lo: string;
	hi: string;
	sd: string;
	provisional: boolean;
	source: string;
	computed_at: Date;
}

interface BaseDbRow {
	skill: string;
	mean: string;
	computed_at: Date;
}

interface ProfileDbRow {
	timezone: string | null;
	exam_date: string | null;
}

export interface ProgressSkillTrajectory {
	skill: ProgressSkill;
	hasEstimate: boolean;
	mean: number | null;
	lo: number | null;
	hi: number | null;
	sd: number | null;
	provisional: boolean;
	goal: number;
	/** Línea esperada hoy; null si aún no hay base no provisional. */
	expected: number | null;
	gap: number | null;
	trend: TrajectoryTrend;
	hasPath: boolean;
	/** Alerta de la última revisión semanal de H-611 (no recalculada aquí). */
	offTrack: boolean;
	offTrackWeeks: number;
	offTrackGap: number | null;
	alertReviewWeek: string | null;
}

export interface ProgressGlobalGrade {
	mean: number;
	lo: number;
	hi: number;
	sd: number;
	likelyGrade: string;
	gradeRange: string;
}

export interface ProgressTrajectoryView {
	skills: ProgressSkillTrajectory[];
	goal: number;
	alerts: ProgressSkillTrajectory[];
	latestReviewWeek: string | null;
	global: ProgressGlobalGrade | null;
}

function toNumber(value: string | number | null | undefined): number | null {
	if (value === null || value === undefined) return null;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Construye la vista de trayectoria para el aprendiz dueño. Si no hay
 * estimaciones, devuelve las cinco destrezas en estado honesto (`hasEstimate`
 * false); no inventa rangos ni línea esperada.
 */
export async function getProgressTrajectory(
	learnerId: string,
	options: { now?: Date; pool?: typeof appPool } = {}
): Promise<ProgressTrajectoryView> {
	const pool = options.pool ?? appPool;
	const now = options.now ?? new Date();

	const [latestRes, baseRes, profileRes, latestReview] = await Promise.all([
		pool.query<EstimateDbRow>(
			`select distinct on (skill) skill, mean::text as mean, lo::text as lo, hi::text as hi,
			        sd::text as sd, provisional, source, computed_at
			   from assessment.estimates
			  where learner_id = $1
			  order by skill, computed_at desc, id desc`,
			[learnerId]
		),
		pool.query<BaseDbRow>(
			`select distinct on (skill) skill, mean::text as mean, computed_at
			   from assessment.estimates
			  where learner_id = $1 and provisional = false
			  order by skill, computed_at asc, id asc`,
			[learnerId]
		),
		pool.query<ProfileDbRow>(
			`select timezone, exam_date::text as exam_date
			   from learner.profiles where learner_id = $1 limit 1`,
			[learnerId]
		),
		getLatestTrajectoryReview(learnerId, pool)
	]);

	const latest = new Map<string, EstimateDbRow>();
	for (const row of latestRes.rows) latest.set(row.skill, row);
	const base = new Map<string, BaseDbRow>();
	for (const row of baseRes.rows) base.set(row.skill, row);
	const profile = profileRes.rows[0] ?? { timezone: null, exam_date: null };
	const timezone = profile.timezone ?? 'UTC';
	const today = localClock(now, timezone).localDay;
	const examDate = profile.exam_date ?? null;
	const reviewEntries = new Map<string, { gap: number | null; consecutiveBelow: number; offTrack: boolean }>();
	for (const item of latestReview?.signals.trajectory ?? []) {
		reviewEntries.set(item.skill, {
			gap: item.gap,
			consecutiveBelow: item.consecutiveBelow,
			offTrack: item.offTrack === true
		});
	}

	const skills: ProgressSkillTrajectory[] = PROGRESS_SKILLS.map((skill) => {
		const current = latest.get(skill) ?? null;
		const baseRow = base.get(skill) ?? null;
		const meanRaw = current ? toNumber(current.mean) : null;
		const baseMean = baseRow ? toNumber(baseRow.mean) : null;
		const baseDay = baseRow ? localClock(baseRow.computed_at, timezone).localDay : null;
		const targetDay = baseDay ? (examDate ?? addDays(baseDay, 52 * 7)) : null;
		const previous = reviewEntries.get(skill) ?? null;
		const step = computeTrajectoryStep({
			mean: meanRaw,
			baseMean,
			baseDay,
			targetDay,
			today,
			provisional: current?.provisional ?? true,
			previous: previous
				? { gap: previous.gap, consecutiveBelow: previous.consecutiveBelow }
				: null
		});
		const alert = reviewEntries.get(skill) ?? null;
		return {
			skill,
			hasEstimate: current !== null && meanRaw !== null,
			mean: meanRaw === null ? null : roundTrajectory(meanRaw),
			lo: current ? toNumber(current.lo) : null,
			hi: current ? toNumber(current.hi) : null,
			sd: current ? toNumber(current.sd) : null,
			provisional: current?.provisional ?? true,
			goal: TRAJECTORY_GOAL,
			expected: step.path,
			gap: step.gap,
			trend: step.trend,
			hasPath: step.path !== null,
			// La alerta es EXACTAMENTE la de la última revisión semanal de H-611.
			offTrack: alert?.offTrack === true,
			offTrackWeeks: alert?.offTrack ? alert.consecutiveBelow : 0,
			offTrackGap: alert?.offTrack ? alert.gap : null,
			alertReviewWeek: alert?.offTrack ? (latestReview?.weekStart ?? null) : null
		};
	});

	let global: ProgressGlobalGrade | null = null;
	const withEstimates = skills.filter((skill) => skill.hasEstimate && skill.sd !== null && skill.mean !== null);
	if (withEstimates.length === PROGRESS_SKILLS.length) {
		const globalMean = withEstimates.reduce((sum, skill) => sum + (skill.mean ?? 0), 0) / PROGRESS_SKILLS.length;
		const globalSd =
			Math.sqrt(withEstimates.reduce((sum, skill) => sum + (skill.sd ?? 0) ** 2, 0)) /
			PROGRESS_SKILLS.length;
		const lo = Math.max(142, Math.min(210, globalMean - 1.2816 * globalSd));
		const hi = Math.max(142, Math.min(210, globalMean + 1.2816 * globalSd));
		global = {
			mean: roundTrajectory(globalMean),
			lo: roundTrajectory(lo),
			hi: roundTrajectory(hi),
			sd: roundTrajectory(globalSd),
			likelyGrade: predictedGradeFor(globalMean).label,
			gradeRange: gradeRangeLabel(lo, hi)
		};
	}

	return {
		skills,
		goal: TRAJECTORY_GOAL,
		alerts: skills.filter((skill) => skill.offTrack),
		latestReviewWeek: latestReview?.weekStart ?? null,
		global
	};
}

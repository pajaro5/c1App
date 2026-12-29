/**
 * H-611 · API de aplicación de `coaching` para la app (H-612, H-701 y rutas).
 *
 * La lógica y el composition root tsx-safe están en `coaching-core.ts`; este
 * archivo solo inyecta el planning de la app (`getPlanning()`: content por
 * Vite + assessment/learner de la app) y reexporta la API de lectura. El
 * worker/CLI usa `weekly-review-job.ts` + `coaching-planning.ts` (sin `?raw`).
 */
import type pg from 'pg';
import { getPlanning } from './planning';
import { createNotificationsForPool } from './reminder-job';
import * as core from './coaching-core';
import type { WeeklyPlanningApi, WeeklyReviewTickSummary } from './coaching-core';

export {
	getLatestWeeklyReviewView,
	getLatestTrajectoryReview,
	getWeeklyReviewView,
	openLatestWeeklyReview,
	saveWeeklyReviewResponse,
	completeWeeklyReview,
	WeeklyReviewActionError,
	WEEKLY_GOAL_MAX_LENGTH,
	WEEKLY_NOTE_MAX_LENGTH,
	normalizeWeeklyGoal,
	normalizeWeeklyNote,
	closeCoaching,
	WEEKLY_REVIEW_QUEUE,
	WEEKLY_REVIEW_CRON,
	WEEKLY_REVIEW_LLM_PURPOSE,
	WEEKLY_REVIEW_PROMPT_VERSION,
	NL11_ACTION_HREF,
	NL11_ACTION_LABEL,
	NL11_BODY,
	NL11_TEMPLATE,
	NL11_TITLE,
	adjustmentValidTo,
	buildWeeklyPromptData,
	buildWeeklyTemplateVars,
	proposeWeeklyDecision,
	reviewedWeekStart,
	skillLabel
} from './coaching-core';
export type {
	LatestTrajectoryReview,
	TrajectorySkillSignal,
	WeeklyDecision,
	WeeklyPlanSnapshot,
	WeeklyPlanningApi,
	WeeklyProposal,
	WeeklyReviewActionErrorCode,
	WeeklyReviewActionOptions,
	WeeklyReviewAdjustmentView,
	WeeklyReviewResponseInput,
	WeeklyReviewTickSummary,
	WeeklyReviewView,
	WeeklySignals
} from './coaching-core';

function appPlanningApi(): WeeklyPlanningApi {
	const planning = getPlanning();
	return {
		ensureProvisionalPlan: (learnerId) => planning.ensureProvisionalPlan(learnerId),
		proposeWeightAdjustment: async (learnerId, skill, deltaPoints = 10) => {
			const proposal = await planning.proposeWeightAdjustment(learnerId, skill, deltaPoints);
			return {
				ok: proposal.ok,
				targetWeightPercent: proposal.targetWeightPercent,
				deltaPoints: proposal.deltaPoints
			};
		},
		applyPlanAdjustment: async (learnerId, input) => {
			const applied = await planning.applyPlanAdjustment(learnerId, input);
			return { adjustment: { id: applied.adjustment.id, params: applied.adjustment.params } };
		}
	};
}

/** Tick H-611 desde la app (QA/operación); el worker usa `weekly-review-job.ts`. */
export async function runWeeklyReviewTick(
	params: {
		now?: Date;
		pool?: pg.Pool;
		notifications?: ReturnType<typeof createNotificationsForPool>;
	} = {}
): Promise<WeeklyReviewTickSummary> {
	return core.runWeeklyReviewTick({ ...params, planning: appPlanningApi() });
}

/** Un tick con la BD de la app (uso manual/CLI); no cierra el pool. */
export async function runWeeklyReviewsOnce(
	options: { now?: Date } = {}
): Promise<WeeklyReviewTickSummary> {
	return core.runWeeklyReviewTick({
		now: options.now ?? new Date(),
		planning: appPlanningApi()
	});
}

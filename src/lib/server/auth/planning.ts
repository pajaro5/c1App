/**
 * Composition root de planning para la app (`/app`, `/app/placement/result`,
 * `/app/today`, `GET /api/v1/plan/current` y la llamada de assessment a
 * `ensureProvisionalPlan`).
 *
 * H-002: las rutas no importan infrastructure; este archivo (capa auth, como
 * `auth/assessment.ts`) cablea el módulo planning con:
 * - Drizzle sobre el pool de la app (`$lib/server/db/client`).
 * - `content/` (ScoreBands C-09 y tareas guiadas C-19) mediante la fuente de
 *   contenido de planning (YAML con `?raw`/glob; no necesita `content/` en
 *   producción).
 * - Las APIs de application de assessment (`getPlanningEstimates`,
 *   `getPlacementResult`, `getPlacementState`) y learner
 *   (`getProfileForLearner`), sin consultar sus tablas.
 *
 * Los tests usan `createPlanningFor` con sus propios gateways y base.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { pool } from '$lib/server/db/client';
import { getAssessment } from '$lib/server/auth/assessment';
import { getContent } from '$lib/server/content';
import { getLearner } from '$lib/server/learner';
import * as schema from '$lib/server/modules/planning/infrastructure/schema';
import { createPlanningFor } from '$lib/server/modules/planning/infrastructure/composition';
import type { PlanningAssessmentGateway, PlanningProfileRecord } from '$lib/server/ports/planning';
import type { PlanningService } from '$lib/server/modules/planning/application/service';
import type { Skill } from '$lib/server/modules/planning/domain/plan';

/**
 * Contrato acordado con assessment (task-15). Se accede con comprobación en
 * runtime para que planning no rompa si los métodos aún no están desplegados
 * en una rama intermedia; con H-107/H-108 completos existen los tres.
 */
interface AssessmentPlanningApi {
	getPlanningEstimates?: (learnerId: string) => Promise<Record<string, unknown> | null>;
	getPlacementResult?: (learnerId: string) => Promise<{
		vocabulary?: { range: { lo: number; hi: number }; unreliable: boolean };
		phave?: { initialBand: number };
	} | null>;
	getPlacementState?: (learnerId: string) => Promise<{
		completedBlocks?: number;
		nextStep?: string | null;
	}>;
}

const PLACEMENT_NEXT_STEPS = ['profile', 'vocab', 'stage1', 'result', 'today'] as const;

function asAssessmentApi(): AssessmentPlanningApi {
	return getAssessment();
}

function asSkillRecord(raw: Record<string, unknown> | null): Record<Skill, {
	mean: number;
	lo: number;
	hi: number;
	provisional: boolean;
	source: string;
	modelVersion?: string;
	computedAt?: string;
}> | null {
	if (!raw) return null;
	const skills: Skill[] = ['reading', 'use_of_english', 'writing', 'listening', 'speaking'];
	const result = {} as Record<Skill, {
		mean: number;
		lo: number;
		hi: number;
		provisional: boolean;
		source: string;
		modelVersion?: string;
		computedAt?: string;
	}>;
	for (const skill of skills) {
		const value = raw[skill] as
			| {
					mean?: number;
					lo?: number;
					hi?: number;
					provisional?: boolean;
					source?: string;
					modelVersion?: string;
					computedAt?: string;
			  }
			| undefined;
		if (
			!value ||
			typeof value.mean !== 'number' ||
			typeof value.lo !== 'number' ||
			typeof value.hi !== 'number'
		) {
			throw new Error(`planning: assessment no devolvió una estimación válida para ${skill}`);
		}
		result[skill] = {
			mean: value.mean,
			lo: value.lo,
			hi: value.hi,
			provisional: value.provisional ?? true,
			source: value.source ?? 'self_assessment',
			modelVersion: value.modelVersion,
			computedAt: value.computedAt
		};
	}
	return result;
}

const assessmentGateway: PlanningAssessmentGateway = {
	async getEstimates(learnerId) {
		const api = asAssessmentApi();
		if (typeof api.getPlanningEstimates !== 'function') {
			throw new Error('planning: assessment.getPlanningEstimates no está disponible');
		}
		return asSkillRecord(await api.getPlanningEstimates(learnerId));
	},
	async getPlacementInfo(learnerId) {
		const api = asAssessmentApi();
		if (typeof api.getPlacementResult !== 'function') {
			throw new Error('planning: assessment.getPlacementResult no está disponible');
		}
		const result = await api.getPlacementResult(learnerId);
		if (!result) return null;
		return {
			vocabulary: result.vocabulary
				? {
						range: { lo: result.vocabulary.range.lo, hi: result.vocabulary.range.hi },
						reliable: !result.vocabulary.unreliable
					}
				: null,
			phaveBand: result.phave?.initialBand ?? null
		};
	},
	async getBlockStatus(learnerId) {
		const api = asAssessmentApi();
		if (typeof api.getPlacementState !== 'function') {
			throw new Error('planning: assessment.getPlacementState no está disponible');
		}
		const state = await api.getPlacementState(learnerId);
		const nextStep = PLACEMENT_NEXT_STEPS.includes(
			state.nextStep as (typeof PLACEMENT_NEXT_STEPS)[number]
		)
			? (state.nextStep as (typeof PLACEMENT_NEXT_STEPS)[number])
			: null;
		const blockOneComplete = (state.completedBlocks ?? 0) >= 1 || nextStep === 'result';
		return { blockOneComplete, nextStep };
	}
};

const learnerGateway = {
	async getProfile(learnerId: string): Promise<PlanningProfileRecord> {
		const profile = await getLearner().getProfileForLearner(learnerId);
		return {
			sessionTargetMinutes: profile.sessionTargetMinutes,
			sessionsPerWeek: profile.sessionsPerWeek,
			sessionDays: profile.sessionDays,
			timezone: profile.timezone,
			examDate: profile.examDate,
			horizonMonths: profile.horizonMonths,
			newItemsPerDay: profile.newItemsPerDay,
			corePacePerDay: profile.corePacePerDay
		};
	},
	/** H-202: ítems del aprendiz con sus tarjetas (la cola decide vencidos y pista). */
	async listLearnerItems(learnerId: string) {
		const items = await getLearner().listLearnerItems(learnerId);
		const card = (
			value: (typeof items)[number]['receptiveFsrs']
		): {
			dueAt: string;
			lastReviewAt: string | null;
			state: number;
			stability: number;
			difficulty: number;
			reps: number;
		} | null =>
			value
				? {
						dueAt: value.dueAt,
						lastReviewAt: value.lastReviewAt,
						state: value.state,
						stability: value.stability,
						difficulty: value.difficulty,
						reps: value.reps
					}
				: null;
		return items.map((item) => ({
			id: item.id,
			senseId: item.senseId,
			structureId: item.structureId,
			masteryState: item.masteryState,
			receptiveFsrs: card(item.receptiveFsrs),
			productiveFsrs: card(item.productiveFsrs),
			advanceDays: [...item.advanceDays],
			origin: item.origin,
			createdAt: item.createdAt
		}));
	},
	async listPendingEvaluationItemIds(learnerId: string) {
		return getLearner().listPendingEvaluationItemIds(learnerId);
	},
	async seedCapturedItem(
		learnerId: string,
		input: { senseId: string; origin: 'core'; now: Date }
	) {
		const result = await getLearner().seedCapturedItem(learnerId, {
			senseId: input.senseId,
			origin: input.origin,
			now: input.now
		});
		return { id: result.item.id, created: result.created };
	},
	async listReviewLogs(learnerId: string, filter: { from: Date; to: Date }) {
		const logs = await getLearner().listReviewLogs(learnerId, filter);
		return logs.map((log) => ({
			learnerItemId: log.learnerItemId,
			stateBefore: log.stateBefore,
			stateAfter: log.stateAfter,
			track: log.track,
			grade: log.grade,
			reviewedAt: log.reviewedAt
		}));
	}
};

/** H-202/H-204: catálogo PHaVE de content (band = ceil(rank/25), orden rank/sense). */
const phaveGateway = {
	async loadCatalog() {
		const list = await getContent().phave.list();
		return list.map((sense) => ({
			senseId: sense.senseId,
			lexicalItemId: sense.lexicalItemId,
			verb: sense.verb,
			displayVerb: sense.displayVerb,
			lemma: sense.lemma,
			rank: sense.rank,
			sense: sense.sense,
			band: sense.band
		}));
	}
};

let service: PlanningService | null = null;

export function getPlanning(): PlanningService {
	if (!service) {
		service = createPlanningFor(drizzle(pool, { schema }), {
			assessment: assessmentGateway,
			learner: learnerGateway,
			phave: phaveGateway,
			clock: { now: () => new Date() }
		});
	}
	return service;
}

/** Reinicia la instancia cacheada (tests que inyectan otra base no la usan). */
export function resetPlanning(): void {
	service = null;
}

export { createPlanningFor } from '$lib/server/modules/planning/infrastructure/composition';
export type { CreatePlanningOptions } from '$lib/server/modules/planning/infrastructure/composition';
export { createPlanningContentSource } from '$lib/server/modules/planning/infrastructure/content-source';
export {
	PlanningRuleError,
	type PlanningRuleErrorCode
} from '$lib/server/modules/planning/application/errors';
export {
	PlanValidationError,
	validateWeightAdjustment
} from '$lib/server/modules/planning/domain/plan';
export type {
	ClosePracticeResult,
	CompleteGuidedTaskInput,
	CompleteGuidedTaskResult,
	DailyQueueView,
	PlacementResultEstimate,
	PlacementResultPlan,
	PlacementResultView,
	PlanSnapshotView,
	PlanStatusForApp,
	PlanningService,
	PracticeCapView,
	PracticeCloseView,
	PracticeMovedUpView,
	PracticeStateView,
	PracticeTurnView,
	TodaySessionState,
	TodaySessionView,
	TodayTaskView,
	TodayView
} from '$lib/server/modules/planning/application/service';
export type { Skill } from '$lib/server/modules/planning/domain/plan';

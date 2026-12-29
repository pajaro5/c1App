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
import { getIdentity } from '$lib/server/auth/identity';
import { getContent } from '$lib/server/content';
import { getLearner } from '$lib/server/learner';
import * as schema from '$lib/server/modules/planning/infrastructure/schema';
import { createPlanningFor } from '$lib/server/modules/planning/infrastructure/composition';
import { getCaptureCardsGateway } from '../capture-cards';
import type {
	PlanningAssessmentGateway,
	PlanningAuditGateway,
	PlanningCaptureCardsGateway,
	PlanningEncounterCard,
	PlanningFramesGateway,
	PlanningLearnerGateway,
	PlanningPhaveGateway,
	PlanningProfileRecord
} from '$lib/server/ports/planning';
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

const learnerGateway: PlanningLearnerGateway = {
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
	},
	/** H-207 / RN-01: ítems con intento `first_encounter` completado en el rango (día local). */
	async listFirstEncounterItemIds(learnerId: string, filter: { from: Date; to: Date }) {
		const attempts = await getLearner().listAttempts(learnerId, { limit: 500 });
		const fromMs = filter.from.getTime();
		const toMs = filter.to.getTime();
		const ids = new Set<string>();
		for (const attempt of attempts) {
			if (attempt.activityType !== 'first_encounter') continue;
			if (!attempt.learnerItemId) continue;
			const at = new Date(attempt.occurredAt).getTime();
			if (at < fromMs || at > toMs) continue;
			ids.add(attempt.learnerItemId);
		}
		return [...ids];
	},
	/** H-311: ítems ya respondidos en la ronda rápida (día local). */
	async listQuickRoundItemIds(learnerId: string, filter: { from: Date; to: Date }) {
		const attempts = await getLearner().listAttempts(learnerId, { limit: 500 });
		const fromMs = filter.from.getTime();
		const toMs = filter.to.getTime();
		const ids = new Set<string>();
		for (const attempt of attempts) {
			if (attempt.activityType !== 'quick_round') continue;
			if (!attempt.learnerItemId) continue;
			const at = new Date(attempt.occurredAt).getTime();
			if (at < fromMs || at > toMs) continue;
			ids.add(attempt.learnerItemId);
		}
		return [...ids];
	},
	async recordQuickRound(learnerId, input) {
		return getLearner().recordQuickRoundAttempt(learnerId, input);
	},
	// H-305 · fin de capítulo / noticing C-07 / fallback
	async listChapterFinishes(learnerId) {
		return getLearner().listChapterFinishes(learnerId);
	},
	async finishChapter(learnerId, input) {
		return getLearner().finishChapter(learnerId, input);
	},
	async seedNoticedC07(learnerId, input) {
		return getLearner().seedNoticedC07(learnerId, [input], { now: input.now });
	},
	async listBookContextItemIds(learnerId) {
		return getLearner().listBookContextItemIds(learnerId);
	},
	async listPendingFirstEncounterItemIds(learnerId) {
		const rows = await getLearner().listPendingFirstEncounters(learnerId);
		return rows.map((row) => row.learnerItemId);
	},
	async recordFirstEncounter(learnerId, input) {
		const result = await getLearner().recordFirstEncounter(learnerId, input);
		return {
			duplicate: result.duplicate,
			pendingTomorrow: result.pendingTomorrow,
			pendingFor: result.pendingFor,
			item: { id: result.item.id, masteryState: result.item.masteryState }
		};
	},
	async promotePendingFirstEncounters(learnerId, input) {
		return getLearner().promotePendingFirstEncounters(learnerId, {
			localDay: input.localDay,
			maxCount: input.maxCount,
			...(input.now ? { now: input.now } : {})
		});
	}
};

/**
 * H-304: gateway de fichas de captura (app root de content-dev:
 * `src/lib/server/capture-cards.ts` → `getCaptureCardsGateway()`). Import
 * estático: el `import()` dinámico con ruta variable no lo resuelve Vite SSR
 * en el dev server (y la vista de captura quedaba en null). Sin ciclo:
 * `capture-cards.ts` no importa `auth/planning`.
 */
const captureCardsGateway: PlanningCaptureCardsGateway = {
	async getFirstEncounterCard(input) {
		// Sin fallback silencioso: si content no expone `captureCards`, el
		// gateway es null (modo H-207) y, si falla la ficha, el error se ve.
		const gateway = getCaptureCardsGateway();
		if (!gateway) return null;
		return gateway.getFirstEncounterCard(input);
	},
	async isReported(senseId) {
		const gateway = getCaptureCardsGateway();
		if (!gateway) return false;
		return gateway.isReported(senseId);
	},
	async report(learnerId, senseId) {
		const gateway = getCaptureCardsGateway();
		if (!gateway) return { status: 'not_found' as const, changed: false };
		return gateway.report(learnerId, senseId);
	}
};

/**
 * H-305: C-07 (content `getContent().c07`): catálogo + detección en el pasaje.
 * Se resuelve en runtime; sin `c07` en content la app sigue en modo H-202/H-207.
 */
const framesGateway: PlanningFramesGateway = {
	async catalog() {
		const { getContentFramesGateway } = await import('../content-frames');
		const gateway = getContentFramesGateway();
		if (!gateway) throw new Error('planning: content.c07 no está disponible');
		return gateway.catalog();
	},
	async detectInChapter(learnerId, chapterId) {
		const { getContentFramesGateway } = await import('../content-frames');
		const gateway = getContentFramesGateway();
		if (!gateway) throw new Error('planning: content.c07 no está disponible');
		return gateway.detectInChapter(learnerId, chapterId);
	}
};

/**
 * H-207: API de fichas C-08 de content. Se accede en runtime para que planning
 * siga funcionando (modo H-204: sin FirstEncounter) si content aún no la
 * expone; cuando `getContent().encounters` existe, se activa sola.
 */
interface ContentEncounterCard {
	senseId: string;
	cardId: string;
	rank: number | null;
	sense: number | null;
	band: number | null;
	form: string;
	ipa: string | null;
	definition: string;
	definitionList: string | null;
	usagePct: number | null;
	exampleContext: string | null;
	exampleOtherRegister: string | null;
	partners: string[];
	family: string[];
	metaphor: string | null;
	learnability?: 'directional' | 'aspectual' | 'idiomatic' | null;
	nowYou: { sentence: string; gap: 'full' | 'verb_only'; acceptedLemmas: string[] };
	image: { key: string | null; alt: string | null; status: 'pending' | 'generated' | 'reported' } | null;
	audioKey: string | null;
	/** H-210: URL reproducible del MP3 (`/media/phave/{id}.mp3`); null si no hay audio. */
	audioUrl?: string | null;
	status: 'unreviewed' | 'validated' | 'reported';
	source: 'author' | 'ai';
	contentVersion?: string;
}

interface ContentEncountersApi {
	listStatuses(): Promise<
		Array<{
			senseId: string;
			cardId: string;
			rank: number;
			sense: number;
			status: 'unreviewed' | 'validated' | 'reported';
		}>
	>;
	getBySenseId(senseId: string): Promise<ContentEncounterCard | null>;
	report(
		senseId: string,
		input?: { actorId?: string | null }
	): Promise<{ status: 'reported' | 'not_found' }>;
}

function encountersApi(): ContentEncountersApi | null {
	const content = getContent() as unknown as { encounters?: ContentEncountersApi };
	const api = content.encounters;
	if (!api || typeof api.listStatuses !== 'function' || typeof api.getBySenseId !== 'function') {
		return null;
	}
	if (typeof api.report !== 'function') return null;
	return api;
}

function toEncounterCard(card: ContentEncounterCard): PlanningEncounterCard {
	return {
		senseId: card.senseId,
		cardId: card.cardId,
		rank: card.rank ?? null,
		sense: card.sense ?? null,
		band: card.band ?? null,
		form: card.form,
		ipa: card.ipa ?? null,
		definition: card.definition,
		definitionList: card.definitionList ?? null,
		usagePct: card.usagePct ?? null,
		exampleContext: card.exampleContext ?? null,
		exampleOtherRegister: card.exampleOtherRegister ?? null,
		partners: Array.isArray(card.partners) ? [...card.partners] : [],
		family: Array.isArray(card.family) ? [...card.family] : [],
		metaphor: card.metaphor ?? null,
		learnability: card.learnability ?? null,
		nowYou: {
			sentence: card.nowYou.sentence,
			gap: card.nowYou.gap,
			acceptedLemmas: [...card.nowYou.acceptedLemmas]
		},
		image: card.image
			? { key: card.image.key ?? null, alt: card.image.alt ?? null, status: card.image.status }
			: null,
		audioKey: card.audioKey ?? null,
		audioUrl: card.audioUrl ?? null,
		status: card.status,
		source: card.source,
		contentVersion: card.contentVersion ?? ''
	};
}

/** H-202/H-204/H-207: catálogo PHaVE + estado de fichas C-08 (content). */
const phaveGateway: PlanningPhaveGateway = {
	async loadCatalog() {
		const list = await getContent().phave.list();
		const api = encountersApi();
		const statuses = api ? await api.listStatuses() : [];
		const bySense = new Map(statuses.map((entry) => [entry.senseId, entry]));
		return list.map((sense) => ({
			senseId: sense.senseId,
			lexicalItemId: sense.lexicalItemId,
			verb: sense.verb,
			displayVerb: sense.displayVerb,
			lemma: sense.lemma,
			rank: sense.rank,
			sense: sense.sense,
			band: sense.band,
			definition: sense.definition,
			encounterStatus: bySense.get(sense.senseId)?.status ?? null,
			cardId: bySense.get(sense.senseId)?.cardId ?? null,
			learnability: sense.learnability ?? null,
			// Sin ficha importada no se siembra ni se sirve FirstEncounter de esa acepción.
			hasEncounterCard: bySense.has(sense.senseId)
		}));
	},
	async encountersAvailable() {
		const api = encountersApi();
		if (!api) return false;
		// Sin fichas importadas (tabla 0008 vacía) la cola queda en modo H-204.
		const statuses = await api.listStatuses();
		return statuses.length > 0;
	},
	async getEncounterCard(senseId) {
		const api = encountersApi();
		if (!api) return null;
		const card = await api.getBySenseId(senseId);
		return card ? toEncounterCard(card) : null;
	},
	async reportEncounter(senseId, input) {
		const api = encountersApi();
		if (!api) return { status: 'not_found' };
		return api.report(senseId, { actorId: input.actorId });
	}
};

/**
 * H-207: audit `content.encounter_reported` sin PII. La fila va a
 * `public.audit_log` (identity); la escribe esta ruta de la app, no content.
 */
const auditGateway: PlanningAuditGateway = {
	async recordEncounterReported(input) {
		await getIdentity().recordEncounterReported({
			actorId: input.actorId,
			learnerId: input.learnerId,
			senseId: input.senseId,
			cardId: input.cardId
		});
	}
};

let service: PlanningService | null = null;

export function getPlanning(): PlanningService {
	if (!service) {
		service = createPlanningFor(drizzle(pool, { schema }), {
			assessment: assessmentGateway,
			learner: learnerGateway,
			phave: phaveGateway,
			frames: framesGateway,
			captureCards: captureCardsGateway,
			audit: auditGateway,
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
	AppliedPlanAdjustmentView,
	ApplyPlanAdjustmentInput,
	ClosePracticeResult,
	CompleteGuidedTaskInput,
	CompleteGuidedTaskResult,
	DailyQueueView,
	FirstEncounterView,
	ReportFirstEncounterInput,
	ReportFirstEncounterResult,
	PlacementResultEstimate,
	PlacementResultPlan,
	PlacementResultView,
	PlanAdjustmentValidationView,
	PlanSnapshotView,
	PlanStatusForApp,
	PlanWeightProposalView,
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

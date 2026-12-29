/**
 * H-205 PR3 · bundle de sesión offline (`GET /api/v1/sync/offline-session`).
 *
 * Composition root (app root) que reutiliza planning (cola/sesión/fichas),
 * activities (turno generado + descriptor determinista de corrección) y
 * learner (simulación de outcomes por nota) sin que el cliente reimplemente
 * cola/FSRS/actividades.
 *
 * - `turns`: repasos (una pasada por ítem, orden de la cola) y luego FE; si la
 *   sesión está en cierre/cerrada → `turns: []`, `encounters: []`.
 * - `outcomes[grade]`: estado local aproximado tras un intento determinista
 *   (reconocimiento/recuerdo: `again|hard|good`) calculado con
 *   `occurredAt = serverTime`; el servidor es autoritativo y el pull sustituye
 *   `learnerItems`/`attempts` (mismo día local; el fuzz de FSRS puede variar
 *   `scheduledDays`/`dueAt`).
 * - `production` (write_definition) → `pendingEvaluation:true`, `grading:null`,
 *   `outcomes:null`: el cliente encola `attempt.recorded` con `result:null`
 *   (sin LLM en offline); el servidor lo evalúa al sincronizar.
 * - FE: `itemAfter` = `noticed` + receptiva `good` (misma regla que H-207);
 *   `movedUp:false` (el FE no cuenta para "one chunk").
 * - `today`: null (las tareas guiadas H-108 de Today siguen siendo online en
 *   R1; el bundle cubre la sesión).
 */
import { getActivities } from './activities';
import { getContent } from './content';
import { getLearner } from './learner';
import { getPlanning } from './planning';
import { applyLearnabilityDifficulty, newFsrsCard, reviewFsrsCard } from '../shared/fsrs/scheduling';
import type { ActivitiesService } from './modules/activities/application/service';
import type {
	ActivityKind,
	ActivityView,
	OfflineGrading
} from './modules/activities/domain/activity';
import type { LearnerService } from './modules/learner/application/service';
import type {
	FirstEncounterView,
	OfflineSessionPlanView,
	OfflineSessionPlanView as OfflinePlan,
	PlanningService
} from './modules/planning/application/service';

/** Hechos canónicos que mapean a cada nota determinista (recognition/cued_recall). */
export interface OfflineAttemptFacts {
	correct: boolean;
	latencyMs: number;
	hintsUsed: number;
	secondAttempt: boolean;
	minorErrorAccepted: boolean;
}

export interface OfflineItemPatch {
	masteryState: string;
	receptiveFsrs: unknown;
	productiveFsrs: unknown;
	advanceDays: string[];
	consecutiveAgain: { receptive: number; productive: number };
	version: number;
}

export interface OfflineGradeOutcome {
	attemptResult: OfflineAttemptFacts;
	feedback: {
		correct: boolean;
		outcome: string;
		expected: string | null;
		explanation: string | null;
		state: string;
		movedUp: boolean;
	};
	item: OfflineItemPatch;
	movedUp: boolean;
}

export interface OfflineActivityTurn {
	kind: 'activity';
	turnId: string;
	learnerItemId: string;
	label: string;
	activityType: ActivityKind;
	family: string;
	track: 'receptive' | 'productive';
	examPart: string;
	subskillCodes: string[];
	attemptNumber: 1;
	/** true = producción abierta: sin LLM offline → pending (result:null). */
	pendingEvaluation: boolean;
	pending: boolean;
	alsoReviewReceptive: boolean;
	activity: ActivityView;
	grading: OfflineGrading | null;
	outcomes: Partial<Record<'again' | 'hard' | 'good', OfflineGradeOutcome>> | null;
}

export interface OfflineFirstEncounterTurn {
	kind: 'first_encounter';
	learnerItemId: string;
	senseId: string;
	label: string;
	pendingEvaluation: false;
	firstEncounter: FirstEncounterView;
	itemAfter: OfflineItemPatch & { movedUp: false };
	movedUp: false;
}

export type OfflineTurn = OfflineActivityTurn | OfflineFirstEncounterTurn;

export interface OfflineSessionView {
	localDay: string;
	serverTime: string;
	contentVersion: string | null;
	profile: OfflinePlan['profile'];
	session: OfflinePlan['session'];
	pendingEvaluation: number;
	turns: OfflineTurn[];
	encounters: FirstEncounterView[];
	counts: { reviews: number; firstEncounters: number };
	today: null;
}

export interface OfflineSessionDeps {
	planning: Pick<PlanningService, 'getOfflineSessionPlan'>;
	activities: Pick<ActivitiesService, 'getOfflinePracticeActivity'>;
	learner: Pick<LearnerService, 'previewAttemptOutcomes' | 'getLearnerItem'>;
	content: { getVersion(): Promise<string | null> };
	clock?: { now(): Date };
}

function canonicalFacts(grade: 'again' | 'hard' | 'good'): OfflineAttemptFacts {
	if (grade === 'again') {
		return {
			correct: false,
			latencyMs: 0,
			hintsUsed: 0,
			secondAttempt: false,
			minorErrorAccepted: false
		};
	}
	if (grade === 'hard') {
		return {
			correct: true,
			latencyMs: 0,
			hintsUsed: 0,
			secondAttempt: true,
			minorErrorAccepted: false
		};
	}
	return {
		correct: true,
		latencyMs: 0,
		hintsUsed: 0,
		secondAttempt: false,
		minorErrorAccepted: false
	};
}

export function createOfflineSessionFor(deps: OfflineSessionDeps) {
	return {
		/**
		 * Devuelve el bundle del día local del aprendiz o `null` si no hay plan
		 * (bloque 1 incompleto; la ruta responde 404). Crea la sesión del día
		 * (como abrir `/app/practice`) y siembra la cola si hace falta.
		 */
		async get(
			learnerId: string,
			options: { now?: Date } = {}
		): Promise<OfflineSessionView | null> {
			const now = options.now ?? deps.clock?.now() ?? new Date();
			const actor = {
				userId: learnerId,
				role: 'learner' as const,
				capabilities: [],
				email: '',
				displayName: ''
			};
			const plan: OfflineSessionPlanView | null = await deps.planning.getOfflineSessionPlan(
				actor,
				{ now }
			);
			if (!plan) return null;
			const turns: OfflineTurn[] = [];
			let pendingEvaluation = 0;
			let reviews = 0;
			let firstEncounters = 0;
			let previousKind: ActivityKind | null = null;
			for (const turn of plan.reviewTurns) {
				const outcome = await deps.activities.getOfflinePracticeActivity(learnerId, {
					learnerItemId: turn.learnerItemId,
					state: turn.masteryState,
					track: turn.track,
					attemptNumber: 1,
					...(previousKind ? { previous: { kind: previousKind } } : {})
				});
				if (outcome.status !== 'ok') continue;
				const activity = outcome.activity;
				const pending = activity.family === 'production';
				const track: 'receptive' | 'productive' =
					activity.family === 'recognition' ? 'receptive' : 'productive';
				let outcomes: OfflineActivityTurn['outcomes'] = null;
				if (!pending && (activity.family === 'recognition' || activity.family === 'cued_recall')) {
					const grades = ['again', 'hard', 'good'] as const;
					const previews = await deps.learner.previewAttemptOutcomes(learnerId, {
						learnerItemId: turn.learnerItemId,
						family: activity.family,
						grades: [...grades],
						occurredAt: now,
						alsoReviewReceptive: turn.alsoReviewReceptive
					});
					const mapped: Partial<Record<'again' | 'hard' | 'good', OfflineGradeOutcome>> = {};
					for (const preview of previews) {
						if (preview.grade !== 'again' && preview.grade !== 'hard' && preview.grade !== 'good') {
							continue;
						}
						mapped[preview.grade] = {
							attemptResult: canonicalFacts(preview.grade),
							feedback: {
								correct: preview.grade !== 'again',
								outcome: preview.grade,
								expected: outcome.feedback.expected,
								explanation: outcome.feedback.explanation,
								state: preview.stateAfter,
								movedUp: preview.movedUp
							},
							item: preview.item,
							movedUp: preview.movedUp
						};
					}
					outcomes = mapped;
				}
				if (pending) pendingEvaluation += 1;
				reviews += 1;
				turns.push({
					kind: 'activity',
					turnId: activity.id,
					learnerItemId: turn.learnerItemId,
					label: turn.label,
					activityType: activity.kind,
					family: activity.family,
					track,
					examPart: activity.examTarget.examPart,
					subskillCodes: [...activity.examTarget.subskills],
					attemptNumber: 1,
					pendingEvaluation: pending,
					pending,
					alsoReviewReceptive: turn.alsoReviewReceptive,
					activity,
					grading: pending ? null : outcome.grading,
					outcomes
				});
				previousKind = activity.kind;
			}
			for (const encounter of plan.encounters) {
				const item = await deps.learner.getLearnerItem(learnerId, encounter.learnerItemId);
				if (!item || item.masteryState !== 'captured') continue;
				const fresh = await newFsrsCard(now, {
					cardId: `${item.id}:receptive`,
					enableFuzz: false
				});
				const encounterLearnability =
					encounter.learnability === 'directional' ||
					encounter.learnability === 'aspectual' ||
					encounter.learnability === 'idiomatic'
						? encounter.learnability
						: null;
				const receptiveFsrs = applyLearnabilityDifficulty(
					await reviewFsrsCard(fresh, 'good', now, { enableFuzz: false }),
					encounterLearnability
				);
				firstEncounters += 1;
				turns.push({
					kind: 'first_encounter',
					learnerItemId: encounter.learnerItemId,
					senseId: encounter.senseId,
					label: encounter.form,
					pendingEvaluation: false,
					firstEncounter: encounter,
					itemAfter: {
						masteryState: 'noticed',
						receptiveFsrs,
						productiveFsrs: null,
						advanceDays: [],
						consecutiveAgain: { receptive: 0, productive: 0 },
						version: item.version + 1,
						movedUp: false
					},
					movedUp: false
				});
			}
			const contentVersion = await deps.content.getVersion();
			return {
				localDay: plan.localDay,
				serverTime: now.toISOString(),
				contentVersion,
				profile: plan.profile,
				session: plan.session,
				pendingEvaluation,
				turns,
				encounters: plan.encounters,
				counts: { reviews, firstEncounters },
				today: null
			};
		}
	};
}

let service: ReturnType<typeof createOfflineSessionFor> | null = null;

/** Bundle offline de la app (singleton perezoso). */
export function getOfflineSession(): ReturnType<typeof createOfflineSessionFor> {
	if (!service) {
		service = createOfflineSessionFor({
			planning: getPlanning(),
			activities: getActivities(),
			learner: getLearner(),
			content: {
				async getVersion() {
					const release = await getContent().releases.current();
					return release?.id ?? null;
				}
			}
		});
	}
	return service;
}

/** Solo tests: descarta la instancia cacheada. */
export function resetOfflineSession(): void {
	service = null;
}

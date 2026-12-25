/**
 * Composition root de sync para la app y tests (H-205).
 *
 * - `getSync()`: instancia única sobre el pool de la app con `getLearner()`,
 *   `getPlanning()` y `getContent()` (release actual).
 * - `createSyncFor(db, { learner, planning, content?, clock? })`: para tests de
 *   integración con BD (se inyectan learner/planning reales o dobles y el
 *   reloj). Construye el repositorio de `sync.processed_mutations` sobre `db`.
 * - La traducción de errores de regla de learner → `{status:'rejected', reason}`
 *   vive aquí (el módulo sync no importa el dominio/errores de learner).
 *
 * Rutas: `src/routes/api/v1/sync/push` y `/pull` usan `createSyncHttpHandlers`
 * (`src/lib/server/sync-http.ts`).
 */
import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pool } from './db/client';
import { getContent } from './content';
import { getLearner } from './learner';
import { getPlanning } from './planning';
import { LearnerRuleError } from './modules/learner/application/errors';
import type { LearnerService } from './modules/learner/application/service';
import type { PlanningService } from './modules/planning/application/service';
import { createSyncService, type SyncService } from './modules/sync/application/service';
import type { SyncDb } from './modules/sync/infrastructure/db';
import { createFakePendingEvaluator } from './modules/sync/infrastructure/fake-evaluator';
import { createDrizzleSyncRepository } from './modules/sync/infrastructure/repository';
import { getContentCaptureGateway } from './content-captures';
import type {
	PendingEvaluator,
	SyncApplyResult,
	SyncAttemptInput,
	SyncCaptureGateway,
	SyncClock,
	SyncContentGateway,
	SyncFirstEncounterInput
} from './ports/sync';

/** Fuentes mínimas que sync necesita de learner y planning (facilita dobles en tests). */
export type SyncLearnerSource = Pick<
	LearnerService,
	| 'applySyncAttempt'
	| 'applySyncFirstEncounter'
	| 'listChangedItemsSince'
	| 'listChangedAttemptsSince'
	| 'listChangedContextsSince'
	| 'listPendingEvaluationAttempts'
	| 'applyEvaluatedAttempt'
>;
export type SyncPlanningSource = Pick<
	PlanningService,
	'listChangedSnapshotsSince' | 'getEstimatesForSync' | 'completeOfflineSession'
>;

export interface CreateSyncForOptions {
	learner: SyncLearnerSource;
	planning: SyncPlanningSource;
	/** Versión de contenido; por defecto null (tests que no la necesiten). */
	content?: SyncContentGateway;
	/**
	 * H-205 PR3: evaluador de pending. Por defecto `null` (no evalúa; PR2
	 * intacto: pending se conserva). `getSync()` cablea el fake en R1.
	 */
	evaluator?: PendingEvaluator | null;
	/**
	 * H-302: capturas (`getContent().captures` en la app; dobles en tests).
	 * `null`/omitido = capacidad no cableada: `capture.*` → `unsupported_type`.
	 */
	captures?: SyncCaptureGateway | null;
	clock?: SyncClock;
}

/** Traduce una regla de learner a motivo estable de rechazo de sync. */
export function rejectionForLearnerRule(caught: LearnerRuleError): SyncApplyResult {
	switch (caught.code) {
		case 'item_not_found':
			return { status: 'rejected', reason: 'item_not_found' };
		case 'attempt_conflict':
			return { status: 'rejected', reason: 'attempt_conflict' };
		case 'invalid_state_transition':
		case 'item_not_practicable':
			return { status: 'rejected', reason: 'invalid_transition' };
		case 'invalid_attempt':
		case 'invalid_sense_id':
		case 'invalid_learner_id':
			return { status: 'rejected', reason: 'invalid_payload' };
		default:
			return { status: 'rejected', reason: 'invalid_transition' };
	}
}

async function applyLearner(
	action: () => Promise<{ duplicate: boolean }>
): Promise<SyncApplyResult> {
	try {
		const outcome = await action();
		return outcome.duplicate ? { status: 'duplicate' } : { status: 'accepted' };
	} catch (caught) {
		if (caught instanceof LearnerRuleError) return rejectionForLearnerRule(caught);
		throw caught;
	}
}

/**
 * Servicio de sync con repositorio real sobre `db` y learner/planning
 * inyectados (servicios reales en la app; con fuzz off en tests).
 */
export function createSyncFor(db: SyncDb, options: CreateSyncForOptions): SyncService {
	return createSyncService({
		repository: createDrizzleSyncRepository(db),
		clock: options.clock,
		evaluator: options.evaluator ?? null,
		captures: options.captures ?? null,
		content: options.content ?? { getVersion: async () => null },
		learner: {
			applyAttempt: (learnerId: string, input: SyncAttemptInput) =>
				applyLearner(() => options.learner.applySyncAttempt(learnerId, input)),
			applyFirstEncounter: (learnerId: string, input: SyncFirstEncounterInput) =>
				applyLearner(() => options.learner.applySyncFirstEncounter(learnerId, input)),
			listChangedItems: (learnerId, opts) =>
				options.learner.listChangedItemsSince(learnerId, opts),
			listChangedAttempts: (learnerId, opts) =>
				options.learner.listChangedAttemptsSince(learnerId, opts),
			// H-303: contextos propios (delta por cursor; `book` privado del dueño).
			listChangedContexts: (learnerId, opts) =>
				options.learner.listChangedContextsSince(learnerId, opts),
			listPendingAttempts: async (learnerId, opts) => {
				const attempts = await options.learner.listPendingEvaluationAttempts(learnerId, {
					limit: opts.limit
				});
				return {
					attempts: attempts.map((attempt) => ({
						attemptId: attempt.id,
						learnerItemId: attempt.learnerItemId,
						family:
							attempt.family === 'production' || attempt.family === 'free_production'
								? attempt.family
								: null,
						activityType: attempt.activityType,
						response: attempt.response,
						occurredAt: attempt.occurredAt
					}))
				};
			},
			applyEvaluatedAttempt: (learnerId, input) =>
				options.learner.applyEvaluatedAttempt(learnerId, {
					attemptId: input.attemptId,
					verdict: {
						category: input.verdict.category,
						...(input.verdict.detected !== undefined
							? { detected: input.verdict.detected }
							: {}),
						evaluator: input.verdict.evaluator,
						version: input.verdict.version
					}
				})
		},
		planning: {
			listChangedSnapshots: (learnerId, opts) =>
				options.planning.listChangedSnapshotsSince(learnerId, opts),
			getEstimates: (learnerId) => options.planning.getEstimatesForSync(learnerId),
			completeSession: (learnerId, input) =>
				options.planning.completeOfflineSession(learnerId, input)
		}
	});
}

let service: SyncService | null = null;

/** Servicio de sync de la app (singleton perezoso). */
export function getSync(): SyncService {
	if (!service) {
		// R1: evaluador fake si AI_MODE≠real; con AI_MODE=real no hay evaluador
		// todavía (R4) y los pending se conservan sin perder datos.
		const aiMode = (process.env.AI_MODE ?? 'fake').trim().toLowerCase();
		service = createSyncFor(drizzle(pool), {
			learner: getLearner(),
			planning: getPlanning(),
			evaluator: aiMode === 'real' ? null : createFakePendingEvaluator(),
			// H-302: capturas de content (o null si aún no expone `captures`).
			captures: getContentCaptureGateway(),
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
export function resetSync(): void {
	service = null;
}

export { createSyncService } from './modules/sync/application/service';
export type { SyncService } from './modules/sync/application/service';
export { SyncRuleError } from './modules/sync/application/errors';
export {
	createFakePendingEvaluator,
	FAKE_EVALUATOR,
	FAKE_EVALUATOR_VERSION
} from './modules/sync/infrastructure/fake-evaluator';
export type {
	PendingEvaluator,
	PendingEvaluationCategory,
	PendingEvaluationVerdict,
	SyncAttemptInput,
	SyncCaptureCreateInput,
	SyncCaptureFields,
	SyncCaptureGateway,
	SyncCaptureUpdateInput,
	SyncClock,
	SyncContentGateway,
	SyncFirstEncounterInput,
	SyncPullResult,
	SyncPushResult
} from './ports/sync';

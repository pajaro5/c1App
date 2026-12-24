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
import { createDrizzleSyncRepository } from './modules/sync/infrastructure/repository';
import type {
	SyncApplyResult,
	SyncAttemptInput,
	SyncClock,
	SyncContentGateway,
	SyncFirstEncounterInput
} from './ports/sync';

/** Fuentes mínimas que sync necesita de learner y planning (facilita dobles en tests). */
export type SyncLearnerSource = Pick<
	LearnerService,
	'applySyncAttempt' | 'applySyncFirstEncounter' | 'listChangedItemsSince' | 'listChangedAttemptsSince'
>;
export type SyncPlanningSource = Pick<
	PlanningService,
	'listChangedSnapshotsSince' | 'getEstimatesForSync'
>;

export interface CreateSyncForOptions {
	learner: SyncLearnerSource;
	planning: SyncPlanningSource;
	/** Versión de contenido; por defecto null (tests que no la necesiten). */
	content?: SyncContentGateway;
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
		content: options.content ?? { getVersion: async () => null },
		learner: {
			applyAttempt: (learnerId: string, input: SyncAttemptInput) =>
				applyLearner(() => options.learner.applySyncAttempt(learnerId, input)),
			applyFirstEncounter: (learnerId: string, input: SyncFirstEncounterInput) =>
				applyLearner(() => options.learner.applySyncFirstEncounter(learnerId, input)),
			listChangedItems: (learnerId, opts) =>
				options.learner.listChangedItemsSince(learnerId, opts),
			listChangedAttempts: (learnerId, opts) =>
				options.learner.listChangedAttemptsSince(learnerId, opts)
		},
		planning: {
			listChangedSnapshots: (learnerId, opts) =>
				options.planning.listChangedSnapshotsSince(learnerId, opts),
			getEstimates: (learnerId) => options.planning.getEstimatesForSync(learnerId)
		}
	});
}

let service: SyncService | null = null;

/** Servicio de sync de la app (singleton perezoso). */
export function getSync(): SyncService {
	if (!service) {
		service = createSyncFor(drizzle(pool), {
			learner: getLearner(),
			planning: getPlanning(),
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
export type {
	SyncAttemptInput,
	SyncClock,
	SyncContentGateway,
	SyncFirstEncounterInput,
	SyncPullResult,
	SyncPushResult
} from './ports/sync';

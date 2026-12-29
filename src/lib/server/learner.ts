/**
 * Composition root del módulo learner para la app (rutas y otros módulos:
 * placement/assessment y, más adelante, H-108).
 *
 * - `getLearner()`: instancia única sobre el pool de la app (`$lib/server/db`).
 * - `createLearnerFor(db, { enableFuzz })`: para tests y scripts.
 * - Los tests de integración no llaman a `getLearner()`: construyen su propia
 *   instancia con su pool (`TEST_DATABASE_URL`).
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { pool } from './db/client';
import * as schema from './modules/learner/infrastructure/schema';
import type { LearnerDb } from './modules/learner/infrastructure/db';
import type { LearnerService } from './modules/learner/application/service';
import { createLearnerFor } from './modules/learner/infrastructure/composition';

let database: LearnerDb | null = null;
let service: LearnerService | null = null;

export function getLearnerDb(): LearnerDb {
	if (!database) database = drizzle(pool, { schema });
	return database;
}

export function getLearner(): LearnerService {
	if (!service) {
		service = createLearnerFor(getLearnerDb(), {
			// H-614: la aprendibilidad se lee al sembrar tarjetas iniciales; import
			// diferido para no cerrar el ciclo learner↔content (content ya importa
			// learner de forma diferida para el triage de capturas).
			learnability: {
				forSense: async (senseId) => {
					const { getContent } = await import('./content');
					return getContent().learnability.forSense(senseId);
				}
			}
		});
	}
	return service;
}

/** Reinicia la instancia cacheada (tests que inyectan otra base no la usan). */
export function resetLearner(): void {
	database = null;
	service = null;
}

export { createLearnerFor } from './modules/learner/infrastructure/composition';
export type { CreateLearnerOptions } from './modules/learner/infrastructure/composition';
export { LearnerRuleError } from './modules/learner/application/errors';
export type { LearnerRuleErrorCode } from './modules/learner/application/errors';
export { readProfileForm } from './modules/learner/application/form';
export type {
	ParsedProfileForm,
	ProfileFormValues
} from './modules/learner/application/form';
export { LEARNER_INTERESTS } from './modules/learner/domain/profile';
export { MAPPING_VERSION, MAP_V1_THRESHOLDS, mapAttemptToGrade } from '../shared/fsrs/mapping';
export type { AttemptFacts, MappingFamily } from '../shared/fsrs/mapping';
export type {
	AttemptInputFamily,
	AttemptView,
	AttemptWithReview,
	FirstEncounterAttemptInput,
	FirstEncounterOutcome,
	ItemScheduleView,
	LastActivityView,
	LearnerItemView,
	LearnerProfileView,
	LearnerService,
	PlacementProfileStatus,
	RecordAttemptFacts,
	RecordAttemptInput,
	RecordAttemptOutcome,
	ReviewLogView,
	SaveProfileInput,
	SelfAssessmentView
} from './modules/learner/application/service';
export type { AttemptGrade, AttemptFamily } from './modules/learner/domain/attempts';

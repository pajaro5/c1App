/**
 * Composition root del módulo assessment para la app y para tests.
 *
 * - La app usa `getAssessment()` de `src/lib/server/auth/assessment.ts`.
 * - Tests/scripts construyen su propia instancia con `createAssessmentFor`.
 */
import type {
	Clock,
	IdGenerator,
	PlacementContentDirectory,
	PlacementContentGateway,
	PlacementLearnerGateway
} from '../../../ports/assessment';
import { createAssessmentService, type AssessmentService } from '../application/service';
import type { AssessmentDb } from './db';
import { uuidv7 } from './ids';
import { createDrizzlePlacementRepository } from './repository';

export interface CreateAssessmentOptions {
	db: AssessmentDb;
	/** Lectura de los YAML de content/placement (o doble de test). */
	content: PlacementContentGateway;
	/** Releases y resolución de acepciones PHaVE de content (o doble de test). */
	contentDirectory: PlacementContentDirectory;
	/** Completitud H-105 y siembra recognized de learner (o doble de test). */
	learner: PlacementLearnerGateway;
	clock?: Clock;
	ids?: IdGenerator;
	log?: (message: string) => void;
}

export function createAssessmentFor(options: CreateAssessmentOptions): AssessmentService {
	return createAssessmentService({
		repository: createDrizzlePlacementRepository(options.db),
		content: options.content,
		contentDirectory: options.contentDirectory,
		learner: options.learner,
		clock: options.clock ?? { now: () => new Date() },
		ids: options.ids ?? { next: () => uuidv7() },
		...(options.log ? { log: options.log } : {})
	});
}

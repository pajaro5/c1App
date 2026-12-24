import type {
	PlanningAssessmentGateway,
	PlanningClock,
	PlanningContentGateway,
	PlanningIdGenerator,
	PlanningLearnerGateway,
	PlanningPhaveGateway
} from '../../../ports/planning';
import type { PlanningService } from '../application/service';
import { createPlanningService } from '../application/service';
import { createPlanningContentSource } from './content-source';
import type { PlanningDb } from './db';
import { uuidv7 } from './ids';
import { createDrizzlePlanningRepository } from './repository';

export interface CreatePlanningOptions {
	assessment: PlanningAssessmentGateway;
	learner: PlanningLearnerGateway;
	/** H-202/H-204: catálogo PHaVE (content). Sin él, la cola no siembra nuevos. */
	phave?: PlanningPhaveGateway;
	content?: PlanningContentGateway;
	clock?: PlanningClock;
	ids?: PlanningIdGenerator;
	goal?: number;
}

/**
 * Composition root del módulo planning para la app, scripts y tests.
 * Sin argumentos de entorno: recibe la base y los gateways ya construidos.
 */
export function createPlanningFor(db: PlanningDb, options: CreatePlanningOptions): PlanningService {
	return createPlanningService({
		repository: createDrizzlePlanningRepository(db),
		content: options.content ?? createPlanningContentSource(),
		assessment: options.assessment,
		learner: options.learner,
		phave: options.phave,
		clock: options.clock ?? { now: () => new Date() },
		ids: options.ids ?? { next: () => uuidv7() },
		goal: options.goal
	});
}

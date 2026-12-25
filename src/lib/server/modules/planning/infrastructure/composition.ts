import type {
	PlanningAssessmentGateway,
	PlanningAuditGateway,
	PlanningCaptureCardsGateway,
	PlanningClock,
	PlanningContentGateway,
	PlanningFramesGateway,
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
	/** H-202/H-204/H-207: catálogo PHaVE + fichas C-08 (content). */
	phave?: PlanningPhaveGateway;
	/** H-207: auditoría del reporte de ficha (`content.encounter_reported`, sin PII). */
	audit?: PlanningAuditGateway;
	/** H-305: catálogo C-07 y detección de marcos en el pasaje (content). */
	frames?: PlanningFramesGateway;
	/** H-304: ficha de captura (generada/mínima) y report (app root content-dev). */
	captureCards?: PlanningCaptureCardsGateway;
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
		frames: options.frames,
		captureCards: options.captureCards,
		audit: options.audit,
		clock: options.clock ?? { now: () => new Date() },
		ids: options.ids ?? { next: () => uuidv7() },
		goal: options.goal
	});
}

import type { LearnerService } from '../application/service';
import type { LearnabilityLookup } from '../../../ports/learner';
import { createLearnerService } from '../application/service';
import type { LearnerDb } from './db';
import { uuidv7 } from './ids';
import { createDrizzleLearnerRepository } from './repository';
import { createSelfAssessmentSource } from './self-assessment-source';

export interface CreateLearnerOptions {
	/** Fuzz de FSRS: verdadero en la app, falso en tests (srs.md §4.1). */
	enableFuzz?: boolean;
	/** H-614: aprendibilidad vigente al sembrar tarjetas iniciales (app root); ausente → sin efecto. */
	learnability?: LearnabilityLookup;
}

/**
 * Composition root del módulo learner para la app, scripts y tests.
 * Sin argumentos de entorno: recibe la base ya construida.
 */
export function createLearnerFor(db: LearnerDb, options: CreateLearnerOptions = {}): LearnerService {
	return createLearnerService({
		repository: createDrizzleLearnerRepository(db),
		selfAssessmentSource: createSelfAssessmentSource(),
		clock: { now: () => new Date() },
		ids: { v7: (now?: Date) => uuidv7(now ?? new Date()) },
		fsrs: { enableFuzz: options.enableFuzz ?? true },
		...(options.learnability ? { learnability: options.learnability } : {})
	});
}

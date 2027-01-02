/**
 * Reset de progreso (#190) — composition root para la app y reexport del
 * núcleo script-safe (`src/lib/server/learner-reset.ts`).
 *
 * - El CLI (`pnpm learner:reset`) importa `createLearnerResetFor` e
 *   `isLearnerResetAllowed` del núcleo (`$lib/server/learner-reset` en la app;
 *   `../src/lib/server/learner-reset` desde scripts): no pasa por este archivo,
 *   que carga los composition roots de la app con alias `$lib`.
 * - Las rutas usan `getLearnerReset()`: orquestador sobre `getAssessment()`,
 *   `getLearner()`, `getPlanning()` y `getIdentity()` (los mismos singletons
 *   de la app). El flag se lee en cada llamada desde `process.env`.
 */
import {
	createLearnerResetService,
	isLearnerResetAllowed,
	type LearnerResetService
} from '../learner-reset';
import { eraseGeneratedExercisesForLearner } from '../generated-exercises-privacy';
import { pool as appPool } from '../db/client';

let servicePromise: Promise<LearnerResetService> | null = null;

async function buildAppService(): Promise<LearnerResetService> {
	const [assessmentModule, learnerModule, planningModule, identityModule, notificationsModule] =
		await Promise.all([
			import('./assessment'),
			import('../learner'),
			import('./planning'),
			import('./identity'),
			import('../notifications')
		]);
	const { getAssessment } = assessmentModule;
	const { getLearner } = learnerModule;
	const { getPlanning } = planningModule;
	const { getIdentity } = identityModule;
	const { getNotifications } = notificationsModule;
	return createLearnerResetService({
		assessment: {
			deleteLearnerData: (learnerId) => getAssessment().deleteLearnerData(learnerId)
		},
		learner: {
			deleteLearnerData: (learnerId) => getLearner().deleteLearnerData(learnerId)
		},
		planning: {
			deleteLearnerData: (learnerId) => getPlanning().deleteLearnerData(learnerId)
		},
		generated: {
			deleteForReset: (learnerId) => eraseGeneratedExercisesForLearner(appPool, learnerId)
		},
		notifications: {
			deleteAllForUser: (userId) => getNotifications().deleteAllForUser(userId)
		},
		identity: {
			findAccountByEmail: (rawEmail) => getIdentity().findAccountByEmail(rawEmail),
			recordLearnerProgressReset: (input) => getIdentity().recordLearnerProgressReset(input)
		},
		isAllowed: () => isLearnerResetAllowed()
	});
}

/** Orquestador del reset para las rutas de la app (singleton perezoso). */
export async function getLearnerReset(): Promise<LearnerResetService> {
	if (!servicePromise) servicePromise = buildAppService();
	return servicePromise;
}

/** Solo para tests: descarta la instancia cacheada. */
export function resetLearnerReset(): void {
	servicePromise = null;
}

export {
	createLearnerResetFor,
	createLearnerResetService,
	isLearnerResetAllowed,
	LearnerResetUnavailableError
} from '../learner-reset';
export type {
	CreateLearnerResetForOptions,
	LearnerResetByEmailOutcome,
	LearnerResetCountsByTable,
	LearnerResetIdentityGateway,
	LearnerResetOptions,
	LearnerResetResult,
	LearnerResetService,
	LearnerResetSource
} from '../learner-reset';

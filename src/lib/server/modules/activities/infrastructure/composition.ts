/**
 * Composición de activities para tests/scripts y para el composition root de
 * la app. `createActivitiesFor` recibe content/learner ya cableados (dobles en
 * tests; `getContent()`/`getLearner()` en `src/lib/server/auth/activities.ts`).
 */
import type { PracticeContentGateway, PracticeLearnerGateway } from '../../../ports/activities';
import {
	createActivitiesService,
	type ActivitiesClock,
	type ActivitiesService
} from '../application/service';

export interface CreateActivitiesOptions {
	content: PracticeContentGateway;
	learner: PracticeLearnerGateway;
	clock?: ActivitiesClock;
	log?: (message: string) => void;
}

export function createActivitiesFor(options: CreateActivitiesOptions): ActivitiesService {
	return createActivitiesService({
		content: options.content,
		learner: options.learner,
		...(options.clock ? { clock: options.clock } : {}),
		...(options.log ? { log: options.log } : {})
	});
}

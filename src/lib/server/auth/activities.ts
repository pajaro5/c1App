/**
 * Composition root de activities (H-203) para la app.
 *
 * H-204 (`/app/practice`, Today), la API y los tests de integración usan
 * `getActivities()` desde `$lib/server/activities`. Cablea:
 * - content: fichas PHaVE C-08 + `getContent().phave` (senseId → ficha).
 * - learner: H-201 (`getItemSchedule`, `listAttempts`, `recordAttempt`).
 *
 * Los tests usan `createActivitiesFor` con sus propios dobles.
 */
import { getContent } from '$lib/server/content';
import { getLearner } from '$lib/server/learner';
import { createPracticeContentGateway } from '$lib/server/modules/activities/infrastructure/practice-content';
import { createLearnerGateway } from '$lib/server/modules/activities/infrastructure/adapters';
import {
	createActivitiesService,
	type ActivitiesService
} from '$lib/server/modules/activities/application/service';
import {
	createActivitiesFor,
	type CreateActivitiesOptions
} from '$lib/server/modules/activities/infrastructure/composition';

let service: ActivitiesService | null = null;

export function getActivities(): ActivitiesService {
	if (!service) {
		service = createActivitiesService({
			content: createPracticeContentGateway({ content: getContent() }),
			learner: createLearnerGateway(getLearner()),
			clock: { now: () => new Date() }
		});
	}
	return service;
}

export function resetActivities(): void {
	service = null;
}

export { createActivitiesFor };
export type { CreateActivitiesOptions };

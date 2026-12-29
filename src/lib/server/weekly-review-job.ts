/**
 * H-611 · entrada tsx-safe del worker/CLI para la revisión semanal.
 *
 * No importa `src/lib/server/planning.ts` (que arrastra YAML con `?raw`): usa
 * `coaching-core.ts` + `coaching-planning.ts`, que construyen el mismo
 * `createPlanningService` con gateways SQL y content por `fs`.
 *
 * Uso:
 *   pnpm worker -- --weekly-reviews --once [--now ISO]   (un tick y sale)
 *   worker en primer plano: cola pg-boss `coaching.weekly-reviews`, cron 15 min
 */
import 'dotenv/config';
import { pool as appPool } from './db/client';
import { createNotificationsForPool } from './reminder-job';
import { createWeeklyPlanningForPool } from './coaching-planning';
import { runWeeklyReviewTick } from './coaching-core';
import type { WeeklyReviewTickSummary } from './coaching-core';

export {
	WEEKLY_REVIEW_QUEUE,
	WEEKLY_REVIEW_CRON,
	closeCoaching
} from './coaching-core';

/**
 * Job para el worker (pg-boss) o un tick manual con un pool concreto. El
 * adaptador de planning y notifications usan el mismo `pool`/BD; `getPlanning`
 * de la app no se importa.
 */
export function createWeeklyReviewJobFor(
	pool: typeof appPool = appPool,
	options: {
		notifications?: ReturnType<typeof createNotificationsForPool>;
		clock?: { now(): Date };
	} = {}
): { run: (now?: Date) => Promise<WeeklyReviewTickSummary> } {
	const planning = createWeeklyPlanningForPool(pool, { clock: options.clock });
	return {
		run: (now?: Date) =>
			runWeeklyReviewTick({
				now: now ?? new Date(),
				pool,
				notifications: options.notifications,
				planning
			})
	};
}

/**
 * `runWeeklyReviewsOnce`: tick con la BD de la app (CLI `--weekly-reviews --once`).
 * No cierra el pool; el CLI llama a `closeCoaching()` al terminar.
 */
export async function runWeeklyReviewsOnce(
	options: { now?: Date } = {}
): Promise<WeeklyReviewTickSummary> {
	const planning = createWeeklyPlanningForPool(appPool);
	return runWeeklyReviewTick({ now: options.now ?? new Date(), pool: appPool, planning });
}

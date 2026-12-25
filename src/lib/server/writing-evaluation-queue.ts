/**
 * H-411 · cola pg-boss `writing-evaluation` (job `{evaluationId}`, idempotente
 * por `evaluationId`). El productor es best-effort: si pg-boss no está
 * disponible, la evaluación queda `queued` y el worker (`--writing-evaluations
 * --once` o el bucle) la recoge igualmente.
 */
import { PgBoss } from 'pg-boss';

export const WRITING_EVALUATION_QUEUE = 'writing-evaluation';

export async function enqueueWritingEvaluation(evaluationId: string): Promise<'queued' | 'skipped'> {
	const databaseUrl = process.env.DATABASE_URL?.trim();
	if (!databaseUrl) return 'skipped';
	const boss = new PgBoss({ connectionString: databaseUrl, schema: 'pgboss' });
	boss.on('error', () => undefined);
	try {
		await boss.start();
		await boss.createQueue(WRITING_EVALUATION_QUEUE, {
			retryLimit: 0,
			expireInSeconds: 300
		});
		await boss.send(
			WRITING_EVALUATION_QUEUE,
			{ evaluationId },
			{ singletonKey: `writing-evaluation:${evaluationId}` }
		);
		return 'queued';
	} catch {
		return 'skipped';
	} finally {
		await boss.stop({ graceful: false, timeout: 1000 }).catch(() => undefined);
	}
}

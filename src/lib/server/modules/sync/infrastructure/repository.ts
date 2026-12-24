/**
 * Repositorio Drizzle de sync: solo `sync.processed_mutations` (H-205).
 * No consulta tablas de otros módulos (H-002).
 */
import { eq, lt } from 'drizzle-orm';
import type {
	SyncClock,
	SyncProcessedMutation,
	SyncRepository
} from '../../../ports/sync';
import type { SyncDb } from './db';
import { processedMutations } from './schema';

export function createDrizzleSyncRepository(db: SyncDb): SyncRepository {
	return {
		async findProcessed(mutationId) {
			const rows = await db
				.select()
				.from(processedMutations)
				.where(eq(processedMutations.mutationId, mutationId))
				.limit(1);
			const row = rows[0];
			if (!row) return null;
			return {
				mutationId: row.mutationId,
				learnerId: row.learnerId,
				processedAt: row.processedAt
			} satisfies SyncProcessedMutation;
		},

		async markProcessed(input) {
			const rows = await db
				.insert(processedMutations)
				.values({
					mutationId: input.mutationId,
					learnerId: input.learnerId,
					processedAt: input.processedAt
				})
				.onConflictDoNothing({ target: processedMutations.mutationId })
				.returning({ mutationId: processedMutations.mutationId });
			return rows.length > 0;
		},

		async pruneProcessed(before) {
			const rows = await db
				.delete(processedMutations)
				.where(lt(processedMutations.processedAt, before))
				.returning({ mutationId: processedMutations.mutationId });
			return rows.length;
		}
	};
}

/** Reloj del sistema por defecto (inyectable en tests). */
export const systemClock: SyncClock = { now: () => new Date() };

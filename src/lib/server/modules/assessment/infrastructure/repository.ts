/**
 * Repositorio Drizzle de assessment (`assessment.placement_sessions`).
 *
 * - `updateResult` hace compare-and-swap sobre `result`: si otra petición
 *   cambió la fila, devuelve null (la acción responderá `stale_item`).
 * - `createBlockIfAbsent` se apoya en el índice único (learner_id, block) y no
 *   usa atajos: si la fila ya existe, devuelve null.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import type {
	CreatePlacementSessionInput,
	PlacementSessionRecord,
	PlacementSessionRepository
} from '../../../ports/assessment';
import type { PlacementBlockNumber } from '../domain/placement';
import type { AssessmentDb } from './db';
import { placementSessions } from './schema';

type PlacementSessionRow = typeof placementSessions.$inferSelect;

function toRecord(row: PlacementSessionRow): PlacementSessionRecord {
	return {
		id: row.id,
		learnerId: row.learnerId,
		block: row.block as PlacementBlockNumber,
		status: row.status as PlacementSessionRecord['status'],
		stage2Route: (row.stage2Route as PlacementSessionRecord['stage2Route']) ?? null,
		contentReleaseId: row.contentReleaseId,
		startedAt: row.startedAt,
		completedAt: row.completedAt,
		result: row.result ?? null
	};
}

export function createDrizzlePlacementRepository(db: AssessmentDb): PlacementSessionRepository {
	return {
		async findBlock(learnerId, block) {
			const rows = await db
				.select()
				.from(placementSessions)
				.where(and(eq(placementSessions.learnerId, learnerId), eq(placementSessions.block, block)))
				.limit(1);
			return rows[0] ? toRecord(rows[0]) : null;
		},

		async listForLearner(learnerId) {
			const rows = await db
				.select()
				.from(placementSessions)
				.where(eq(placementSessions.learnerId, learnerId))
				.orderBy(asc(placementSessions.block));
			return rows.map(toRecord);
		},

		async createBlockIfAbsent(input: CreatePlacementSessionInput) {
			const rows = await db
				.insert(placementSessions)
				.values({
					id: input.id,
					learnerId: input.learnerId,
					block: input.block,
					status: 'in_progress',
					stage2Route: null,
					contentReleaseId: input.contentReleaseId,
					startedAt: input.startedAt,
					completedAt: null,
					result: input.result
				})
				.onConflictDoNothing()
				.returning();
			return rows[0] ? toRecord(rows[0]) : null;
		},

		async updateResult(input) {
			// Compare-and-swap: solo escribe si `result` sigue siendo el que se leyó
			// (null si la fila existía sin resultado).
			const expectedCondition =
				input.expected === null
					? sql`${placementSessions.result} is null`
					: sql`${placementSessions.result} is not distinct from ${JSON.stringify(input.expected)}::jsonb`;
			const rows = await db
				.update(placementSessions)
				.set({ result: input.next })
				.where(
					and(
						eq(placementSessions.learnerId, input.learnerId),
						eq(placementSessions.block, input.block),
						expectedCondition
					)
				)
				.returning();
			return rows[0] ? toRecord(rows[0]) : null;
		}
	};
}

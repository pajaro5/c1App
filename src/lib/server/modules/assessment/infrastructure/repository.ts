/**
 * Repositorio Drizzle de assessment:
 * - `placement_sessions` (bloque 1: resultado, ruta etapa 2).
 * - `estimates` y `score_observations` (H-108, `estimate-v1`).
 *
 * - `updateResult` hace compare-and-swap sobre `result`: si otra petición
 *   cambió la fila, devuelve null (la acción responderá `stale_item`).
 * - `createBlockIfAbsent` se apoya en el índice único (learner_id, block).
 * - `completeBlockWithEstimates` completa el bloque 1 y guarda observaciones y
 *   estimaciones en la MISMA transacción (todo o nada).
 */
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type {
	AssessmentLearnerDeletion,
	CreatePlacementSessionInput,
	EstimateRecord,
	NewEstimate,
	NewScoreObservation,
	PlacementSessionRecord,
	PlacementSessionRepository
} from '../../../ports/assessment';
import type { EstimateSkill } from '../domain/estimates';
import type { PlacementBlockNumber, StoredPlacementResult } from '../domain/placement';
import type { AssessmentDb } from './db';
import { estimates, placementSessions, scoreObservations } from './schema';

type PlacementSessionRow = typeof placementSessions.$inferSelect;
type EstimateRow = typeof estimates.$inferSelect;

function toRecord(row: PlacementSessionRow): PlacementSessionRecord {
	return {
		id: row.id,
		learnerId: row.learnerId,
		round: row.round as PlacementSessionRecord['round'],
		block: row.block as PlacementBlockNumber,
		status: row.status as PlacementSessionRecord['status'],
		stage2Route: (row.stage2Route as PlacementSessionRecord['stage2Route']) ?? null,
		contentReleaseId: row.contentReleaseId,
		startedAt: row.startedAt,
		completedAt: row.completedAt,
		result: row.result ?? null
	};
}

function toEstimateRecord(row: EstimateRow): EstimateRecord {
	return {
		id: row.id,
		learnerId: row.learnerId,
		skill: row.skill as EstimateSkill,
		mean: row.mean,
		lo: row.lo,
		hi: row.hi,
		sd: row.sd,
		provisional: row.provisional,
		source: row.source as NewEstimate['source'],
		modelVersion: row.modelVersion,
		evidenceCount: row.evidenceCount,
		computedAt: row.computedAt,
		conversionVersion: row.conversionVersion
	};
}

function expectedResultCondition(expected: StoredPlacementResult | null) {
	return expected === null
		? sql`${placementSessions.result} is null`
		: sql`${placementSessions.result} is not distinct from ${JSON.stringify(expected)}::jsonb`;
}

function observationValues(observation: NewScoreObservation) {
	return {
		id: observation.id,
		learnerId: observation.learnerId,
		skill: observation.skill,
		source: observation.source,
		refId: observation.refId,
		raw: observation.raw,
		rawMax: observation.rawMax,
		scaleScore: observation.scaleScore,
		belowScale: observation.belowScale,
		sd: observation.sd,
		conversionVersion: observation.conversionVersion,
		supersededBy: observation.supersededBy,
		occurredAt: observation.occurredAt,
		recordedAt: observation.recordedAt
	};
}

function estimateValues(estimate: NewEstimate) {
	return {
		id: estimate.id,
		learnerId: estimate.learnerId,
		skill: estimate.skill,
		mean: estimate.mean,
		lo: estimate.lo,
		hi: estimate.hi,
		sd: estimate.sd,
		provisional: estimate.provisional,
		source: estimate.source,
		modelVersion: estimate.modelVersion,
		evidenceCount: estimate.evidenceCount,
		computedAt: estimate.computedAt,
		conversionVersion: estimate.conversionVersion
	};
}

export function createDrizzlePlacementRepository(db: AssessmentDb): PlacementSessionRepository {
	return {
		async findBlock(learnerId, block) {
			const rows = await db
				.select()
				.from(placementSessions)
				.where(
					and(
						eq(placementSessions.learnerId, learnerId),
						eq(placementSessions.round, 'initial'),
						eq(placementSessions.block, block)
					)
				)
				.limit(1);
			return rows[0] ? toRecord(rows[0]) : null;
		},

		async listForLearner(learnerId) {
			const rows = await db
				.select()
				.from(placementSessions)
				.where(
					and(
						eq(placementSessions.learnerId, learnerId),
						eq(placementSessions.round, 'initial')
					)
				)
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
			const rows = await db
				.update(placementSessions)
				.set({ result: input.next })
				.where(
					and(
						eq(placementSessions.learnerId, input.learnerId),
						eq(placementSessions.round, 'initial'),
						eq(placementSessions.block, input.block),
						expectedResultCondition(input.expected)
					)
				)
				.returning();
			return rows[0] ? toRecord(rows[0]) : null;
		},

		async completeBlockWithEstimates(input) {
			return db.transaction(async (tx) => {
				const updated = await tx
					.update(placementSessions)
					.set({
						result: input.next,
						status: 'completed',
						stage2Route: input.stage2Route,
						completedAt: input.completedAt
					})
					.where(
						and(
							eq(placementSessions.learnerId, input.learnerId),
							eq(placementSessions.round, 'initial'),
							eq(placementSessions.block, input.block),
							expectedResultCondition(input.expected)
						)
					)
					.returning();

				if (!updated[0]) return null;

				if (input.observations.length > 0) {
					await tx.insert(scoreObservations).values(input.observations.map(observationValues));
				}
				if (input.estimates.length > 0) {
					await tx.insert(estimates).values(input.estimates.map(estimateValues));
				}
				return toRecord(updated[0]);
			});
		},

		async findLatestEstimates(learnerId) {
			const rows = await db
				.select()
				.from(estimates)
				.where(eq(estimates.learnerId, learnerId))
				.orderBy(desc(estimates.computedAt), desc(estimates.id));
			const latest = new Map<EstimateSkill, EstimateRecord>();
			for (const row of rows) {
				const record = toEstimateRecord(row);
				if (!latest.has(record.skill)) latest.set(record.skill, record);
			}
			return [...latest.values()];
		},

		/**
		 * #190: borra todo el progreso de assessment del aprendiz en una
		 * transacción. Hijas antes que padres: observaciones → estimaciones →
		 * sesiones de evaluación inicial. No toca otras tablas.
		 */
		async deleteAllForLearner(learnerId: string): Promise<AssessmentLearnerDeletion> {
			return db.transaction(async (tx) => {
				const observations = await tx
					.delete(scoreObservations)
					.where(eq(scoreObservations.learnerId, learnerId))
					.returning({ id: scoreObservations.id });
				const estimateRows = await tx
					.delete(estimates)
					.where(eq(estimates.learnerId, learnerId))
					.returning({ id: estimates.id });
				const sessions = await tx
					.delete(placementSessions)
					.where(eq(placementSessions.learnerId, learnerId))
					.returning({ id: placementSessions.id });
				return {
					placementSessions: sessions.length,
					estimates: estimateRows.length,
					scoreObservations: observations.length
				};
			});
		}
	};
}

/**
 * Repositorio Drizzle de planning (H-108): plan_snapshots, plan_adjustments
 * (solo lectura en R1) y slot_completions (Today mínimo).
 */
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, or } from 'drizzle-orm';
import type {
	PlanAdjustmentRecord,
	PlanSnapshotRecord,
	PlanningLearnerDeletion,
	PlanningRepository,
	PracticeSessionPatch,
	PracticeSessionRecord,
	SlotCompletionRecord,
	UpsertCompletionInput
} from '../../../ports/planning';
import {
	isoDateAddDays,
	type PlanInputsSnapshot,
	type PlanSlot,
	type GuardApplication,
	type Skill,
	type WritingGenre
} from '../domain/plan';
import type { PlanningDb } from './db';
import { planAdjustments, planSnapshots, practiceSessions, slotCompletions } from './schema';

type SnapshotRow = typeof planSnapshots.$inferSelect;
type AdjustmentRow = typeof planAdjustments.$inferSelect;
type CompletionRow = typeof slotCompletions.$inferSelect;
type PracticeSessionRow = typeof practiceSessions.$inferSelect;

function mapPracticeSession(row: PracticeSessionRow): PracticeSessionRecord {
	return {
		id: row.id,
		learnerId: row.learnerId,
		localDay: row.localDay,
		startedAt: row.startedAt.toISOString(),
		lastActiveAt: row.lastActiveAt.toISOString(),
		reviewFinishedAt: row.reviewFinishedAt ? row.reviewFinishedAt.toISOString() : null,
		closedAt: row.closedAt ? row.closedAt.toISOString() : null,
		oneChunkItemId: row.oneChunkItemId,
		createdAt: row.createdAt.toISOString()
	};
}

function mapSnapshot(row: SnapshotRow): PlanSnapshotRecord {
	return {
		id: row.id,
		learnerId: row.learnerId,
		weekStart: row.weekStart,
		version: row.version,
		status: row.status as PlanSnapshotRecord['status'],
		algorithmVersion: row.algorithmVersion as PlanSnapshotRecord['algorithmVersion'],
		inputs: row.inputs as PlanInputsSnapshot,
		allocation: row.allocation as Record<Skill, number>,
		slots: row.slots as PlanSlot[],
		writingGenre: row.writingGenre as WritingGenre,
		guardsApplied: row.guardsApplied as GuardApplication[],
		explanations: row.explanations as string[],
		createdAt: row.createdAt.toISOString(),
		serverSeq: row.serverSeq
	};
}

function mapAdjustment(row: AdjustmentRow): PlanAdjustmentRecord {
	return {
		id: row.id,
		learnerId: row.learnerId,
		authorKind: row.authorKind as PlanAdjustmentRecord['authorKind'],
		kind: row.kind,
		skill: row.skill as Skill | null,
		params: row.params as Record<string, unknown>,
		reason: row.reason,
		validFrom: row.validFrom,
		validTo: row.validTo,
		status: row.status as PlanAdjustmentRecord['status']
	};
}

function mapCompletion(row: CompletionRow): SlotCompletionRecord {
	return {
		id: row.id,
		learnerId: row.learnerId,
		planSnapshotId: row.planSnapshotId,
		slotKey: row.slotKey,
		skill: row.skill as Skill,
		kind: row.kind as SlotCompletionRecord['kind'],
		reflection: row.reflection,
		completedAt: row.completedAt.toISOString()
	};
}

export function createDrizzlePlanningRepository(db: PlanningDb): PlanningRepository {
	return {
		async findLatestSnapshot(learnerId, weekStart) {
			const rows = await db
				.select()
				.from(planSnapshots)
				.where(and(eq(planSnapshots.learnerId, learnerId), eq(planSnapshots.weekStart, weekStart)))
				.orderBy(desc(planSnapshots.version))
				.limit(1);
			return rows[0] ? mapSnapshot(rows[0]) : null;
		},

		async listSnapshotsForWeeks(learnerId, weekStarts) {
			if (weekStarts.length === 0) return [];
			const rows = await db
				.select()
				.from(planSnapshots)
				.where(
					and(eq(planSnapshots.learnerId, learnerId), inArray(planSnapshots.weekStart, weekStarts))
				)
				.orderBy(planSnapshots.weekStart, desc(planSnapshots.version));
			return rows.map(mapSnapshot);
		},

		/** H-205 pull: snapshots con `server_seq > cursor`, orden ascendente. */
		async listSnapshotsSince(learnerId, cursor, limit) {
			const rows = await db
				.select()
				.from(planSnapshots)
				.where(and(eq(planSnapshots.learnerId, learnerId), gt(planSnapshots.serverSeq, cursor)))
				.orderBy(asc(planSnapshots.serverSeq))
				.limit(Math.min(501, Math.max(1, limit)));
			return rows.map(mapSnapshot);
		},

		async insertSnapshotIfAbsent(record) {
			const inserted = await db
				.insert(planSnapshots)
				.values({
					id: record.id,
					learnerId: record.learnerId,
					weekStart: record.weekStart,
					version: record.version,
					status: record.status,
					algorithmVersion: record.algorithmVersion,
					inputs: record.inputs,
					allocation: record.allocation,
					slots: record.slots,
					writingGenre: record.writingGenre,
					guardsApplied: record.guardsApplied,
					explanations: record.explanations,
					createdAt: new Date(record.createdAt),
					// H-205: marcador; el trigger 0010 asigna nextval('sync.server_seq').
					serverSeq: 0
				})
				.onConflictDoNothing({
					target: [planSnapshots.learnerId, planSnapshots.weekStart, planSnapshots.version]
				})
				.returning({ id: planSnapshots.id });
			return inserted.length > 0;
		},

		async listActiveAdjustments(learnerId, onDate) {
			// H-701: ventana semanal (lunes..domingo); un ajuste que empieza o
			// vence a mitad de semana cuenta para esa semana (plan-v1 es semanal).
			const weekEnd = isoDateAddDays(onDate, 6);
			const rows = await db
				.select()
				.from(planAdjustments)
				.where(
					and(
						eq(planAdjustments.learnerId, learnerId),
						eq(planAdjustments.status, 'active'),
						lte(planAdjustments.validFrom, weekEnd),
						or(isNull(planAdjustments.validTo), gte(planAdjustments.validTo, onDate))
					)
				)
				.orderBy(planAdjustments.createdAt);
			return rows.map(mapAdjustment);
		},

		async listAdjustments(learnerId) {
			const rows = await db
				.select()
				.from(planAdjustments)
				.where(eq(planAdjustments.learnerId, learnerId))
				.orderBy(desc(planAdjustments.createdAt));
			return rows.map(mapAdjustment);
		},

		async expireAdjustments(learnerId, onDate) {
			// H-701/RN-32: solo los que ya vencieron (`validTo < onDate`); el día
			// de fin sigue vigente. Devuelve los recién marcados para recalcular.
			const rows = await db
				.update(planAdjustments)
				.set({ status: 'expired' })
				.where(
					and(
						eq(planAdjustments.learnerId, learnerId),
						eq(planAdjustments.status, 'active'),
						isNotNull(planAdjustments.validTo),
						lt(planAdjustments.validTo, onDate)
					)
				)
				.returning();
			return rows.map(mapAdjustment);
		},

		async replaceActiveAdjustment(input) {
			return db.transaction(async (tx) => {
				// Un ajuste por tipo y destreza (plan.md §5): el vigente pasa a
				// `superseded` antes de insertar el nuevo (índice único parcial).
				await tx
					.update(planAdjustments)
					.set({ status: 'superseded', supersededBy: input.id })
					.where(
						and(
							eq(planAdjustments.learnerId, input.learnerId),
							eq(planAdjustments.kind, input.kind),
							input.skill === null
								? isNull(planAdjustments.skill)
								: eq(planAdjustments.skill, input.skill),
							eq(planAdjustments.status, 'active')
						)
					);
				const rows = await tx
					.insert(planAdjustments)
					.values({
						id: input.id,
						learnerId: input.learnerId,
						authorKind: input.authorKind,
						kind: input.kind,
						skill: input.skill,
						params: input.params,
						reason: input.reason,
						validFrom: input.validFrom,
						validTo: input.validTo,
						status: 'active',
						supersededBy: null
					})
					.returning();
				return mapAdjustment(rows[0]);
			});
		},

		async revokeAdjustment(id) {
			await db
				.update(planAdjustments)
				.set({ status: 'revoked' })
				.where(and(eq(planAdjustments.id, id), eq(planAdjustments.status, 'active')));
		},

		async listCompletions(learnerId, planSnapshotId) {
			const rows = await db
				.select()
				.from(slotCompletions)
				.where(
					and(
						eq(slotCompletions.learnerId, learnerId),
						eq(slotCompletions.planSnapshotId, planSnapshotId)
					)
				);
			return rows.map(mapCompletion);
		},

		async upsertCompletion(input: UpsertCompletionInput) {
			const rows = await db
				.insert(slotCompletions)
				.values({
					id: input.id,
					learnerId: input.learnerId,
					planSnapshotId: input.planSnapshotId,
					slotKey: input.slotKey,
					skill: input.skill,
					kind: input.kind,
					reflection: input.reflection,
					completedAt: new Date(input.completedAt)
				})
				.onConflictDoUpdate({
					target: [slotCompletions.learnerId, slotCompletions.planSnapshotId, slotCompletions.slotKey],
					set: {
						reflection: input.reflection,
						completedAt: new Date(input.completedAt),
						skill: input.skill,
						kind: input.kind
					}
				})
				.returning();
			return mapCompletion(rows[0]);
		},

		/**
		 * #190: borra las completions, los ajustes y los snapshots del plan del
		 * aprendiz en una transacción (hijas antes que padres). Solo toca las
		 * tablas de planning.
		 */
		async deleteAllForLearner(learnerId: string): Promise<PlanningLearnerDeletion> {
			return db.transaction(async (tx) => {
				const sessions = await tx
					.delete(practiceSessions)
					.where(eq(practiceSessions.learnerId, learnerId))
					.returning({ id: practiceSessions.id });
				const completions = await tx
					.delete(slotCompletions)
					.where(eq(slotCompletions.learnerId, learnerId))
					.returning({ id: slotCompletions.id });
				const adjustments = await tx
					.delete(planAdjustments)
					.where(eq(planAdjustments.learnerId, learnerId))
					.returning({ id: planAdjustments.id });
				const snapshots = await tx
					.delete(planSnapshots)
					.where(eq(planSnapshots.learnerId, learnerId))
					.returning({ id: planSnapshots.id });
				return {
					planSnapshots: snapshots.length,
					planAdjustments: adjustments.length,
					slotCompletions: completions.length,
					practiceSessions: sessions.length
				};
			});
		},

		async findPracticeSession(learnerId: string, localDay: string) {
			const rows = await db
				.select()
				.from(practiceSessions)
				.where(
					and(eq(practiceSessions.learnerId, learnerId), eq(practiceSessions.localDay, localDay))
				)
				.limit(1);
			return rows[0] ? mapPracticeSession(rows[0]) : null;
		},

		async createPracticeSessionIfAbsent(input) {
			const inserted = await db
				.insert(practiceSessions)
				.values({
					id: input.id,
					learnerId: input.learnerId,
					localDay: input.localDay,
					startedAt: new Date(input.startedAt),
					lastActiveAt: new Date(input.startedAt),
					createdAt: new Date(input.createdAt)
				})
				.onConflictDoNothing({
					target: [practiceSessions.learnerId, practiceSessions.localDay]
				})
				.returning();
			if (inserted[0]) return mapPracticeSession(inserted[0]);
			const existing = await this.findPracticeSession(input.learnerId, input.localDay);
			if (!existing) throw new Error('planning: no se pudo crear la sesión de práctica');
			return existing;
		},

		async updatePracticeSession(learnerId: string, localDay: string, patch: PracticeSessionPatch) {
			const values: Partial<typeof practiceSessions.$inferInsert> = {};
			if (patch.reviewFinishedAt !== undefined) {
				values.reviewFinishedAt = patch.reviewFinishedAt ? new Date(patch.reviewFinishedAt) : null;
			}
			if (patch.closedAt !== undefined) {
				values.closedAt = patch.closedAt ? new Date(patch.closedAt) : null;
			}
			if (patch.oneChunkItemId !== undefined) {
				values.oneChunkItemId = patch.oneChunkItemId;
			}
			if (patch.lastActiveAt !== undefined) {
				values.lastActiveAt = new Date(patch.lastActiveAt);
			}
			if (Object.keys(values).length === 0) {
				return this.findPracticeSession(learnerId, localDay);
			}
			const rows = await db
				.update(practiceSessions)
				.set(values)
				.where(
					and(eq(practiceSessions.learnerId, learnerId), eq(practiceSessions.localDay, localDay))
				)
				.returning();
			return rows[0] ? mapPracticeSession(rows[0]) : null;
		}
	};
}

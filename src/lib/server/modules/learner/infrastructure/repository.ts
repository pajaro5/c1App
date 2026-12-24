/**
 * Implementación Drizzle del puerto `LearnerRepository` (H-102, H-105).
 * Solo toca `learner.profiles` y `learner.learner_items` (tablas propias).
 */
import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';
import type {
	AttemptListFilter,
	AttemptRecord,
	EvaluateAttemptReplayInput,
	InsertLearnerItemsResult,
	LearnerItemRecord,
	LearnerItemUpdate,
	LearnerLearningDeletion,
	LearnerProfileRecord,
	LearnerRepository,
	NewLearnerItemInput,
	RecordAttemptTransactionInput,
	RecordAttemptTransactionResult,
	ReplayAttemptTransactionInput,
	ReviewLogFilter,
	ReviewLogRecord
} from '../../../ports/learner';
import {
	MASTERY_STATES,
	isItemOrigin,
	isMasteryState,
	ZERO_CONSECUTIVE_AGAIN,
	type RepertoireCounts
} from '../domain/learner';
import { DEFAULT_SPEECH_LOCALE, isValidSpeechLocale } from '../domain/profile';
import type { LearnerDb } from './db';
import { attempts, learnerItems, profiles, reviewLogs } from './schema';
import type { AttemptRow, LearnerItemRow, LearnerProfileRow, ReviewLogRow } from './schema';

/** Error interno para revertir la transacción cuando el ítem cambió de versión. */
class StaleAttemptError extends Error {
	constructor() {
		super('learner: el ítem cambió de versión durante el intento');
		this.name = 'StaleAttemptError';
	}
}

function mapAttempt(row: AttemptRow): AttemptRecord {
	return {
		id: row.id,
		learnerId: row.learnerId,
		learnerItemId: row.learnerItemId,
		taskId: row.taskId,
		activityType: row.activityType,
		track: row.track as AttemptRecord['track'],
		examPart: row.examPart,
		subskillCodes: [...row.subskillCodes],
		verb: row.verb,
		response: row.response,
		result: row.result,
		occurredAt: row.occurredAt,
		receivedAt: row.receivedAt,
		examItemId: row.examItemId,
		family: row.family as AttemptRecord['family'],
		clockSkew: row.clockSkew,
		serverSeq: row.serverSeq
	};
}

function mapReviewLog(row: ReviewLogRow): ReviewLogRecord {
	return {
		id: row.id,
		attemptId: row.attemptId,
		learnerItemId: row.learnerItemId,
		track: row.track as ReviewLogRecord['track'],
		grade: row.grade as ReviewLogRecord['grade'],
		stateBefore: row.stateBefore as ReviewLogRecord['stateBefore'],
		stateAfter: row.stateAfter as ReviewLogRecord['stateAfter'],
		fsrsBefore: row.fsrsBefore,
		fsrsAfter: row.fsrsAfter,
		mappingVersion: row.mappingVersion,
		paramsVersion: row.paramsVersion,
		fsrsLibVersion: row.fsrsLibVersion,
		reviewedAt: row.reviewedAt
	};
}

function mapProfile(row: LearnerProfileRow): LearnerProfileRecord {
	return {
		learnerId: row.learnerId,
		timezone: row.timezone,
		sessionTargetMinutes: row.sessionTargetMinutes,
		newItemsPerDay: row.newItemsPerDay,
		corePacePerDay: row.corePacePerDay,
		speechLocale: isValidSpeechLocale(row.speechLocale) ? row.speechLocale : DEFAULT_SPEECH_LOCALE,
		sessionsPerWeek: row.sessionsPerWeek,
		sessionDays: row.sessionDays,
		examDate: row.examDate,
		horizonMonths: row.horizonMonths,
		interests: row.interests,
		selfAssessment: row.selfAssessment ?? null,
		updatedAt: row.updatedAt
	};
}

function mapItem(row: LearnerItemRow): LearnerItemRecord {
	if (!isMasteryState(row.masteryState)) throw new Error('learner.learner_items.mastery_state inválido');
	if (!isItemOrigin(row.origin)) throw new Error('learner.learner_items.origin inválido');
	const again = row.consecutiveAgain ?? ZERO_CONSECUTIVE_AGAIN;
	return {
		id: row.id,
		learnerId: row.learnerId,
		senseId: row.senseId,
		structureId: row.structureId,
		masteryState: row.masteryState,
		receptiveFsrs: row.receptiveFsrs ?? null,
		productiveFsrs: row.productiveFsrs ?? null,
		advanceDays: row.advanceDays ?? [],
		consecutiveAgain: {
			receptive: again.receptive ?? 0,
			productive: again.productive ?? 0
		},
		origin: row.origin,
		version: row.version,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		serverSeq: row.serverSeq
	};
}

export function createDrizzleLearnerRepository(db: LearnerDb): LearnerRepository {
	return {
		async findProfile(learnerId) {
			const rows = await db
				.select()
				.from(profiles)
				.where(eq(profiles.learnerId, learnerId))
				.limit(1);
			return rows[0] ? mapProfile(rows[0]) : null;
		},

		async upsertProfile(record) {
			const [row] = await db
				.insert(profiles)
				.values({
					learnerId: record.learnerId,
					timezone: record.timezone,
					sessionTargetMinutes: record.sessionTargetMinutes,
					newItemsPerDay: record.newItemsPerDay,
					corePacePerDay: record.corePacePerDay,
					speechLocale: record.speechLocale,
					sessionsPerWeek: record.sessionsPerWeek,
					sessionDays: record.sessionDays,
					examDate: record.examDate,
					horizonMonths: record.horizonMonths,
					interests: record.interests,
					selfAssessment: record.selfAssessment,
					updatedAt: record.updatedAt
				})
				.onConflictDoUpdate({
					target: profiles.learnerId,
					set: {
						timezone: record.timezone,
						sessionTargetMinutes: record.sessionTargetMinutes,
						newItemsPerDay: record.newItemsPerDay,
						corePacePerDay: record.corePacePerDay,
						speechLocale: record.speechLocale,
						sessionsPerWeek: record.sessionsPerWeek,
						sessionDays: record.sessionDays,
						examDate: record.examDate,
						horizonMonths: record.horizonMonths,
						interests: record.interests,
						selfAssessment: record.selfAssessment,
						updatedAt: record.updatedAt
					}
				})
				.returning();
			if (!row) throw new Error('No se pudo guardar learner.profiles');
			return mapProfile(row);
		},

		async findItemById(learnerId, id) {
			const rows = await db
				.select()
				.from(learnerItems)
				.where(and(eq(learnerItems.learnerId, learnerId), eq(learnerItems.id, id)))
				.limit(1);
			return rows[0] ? mapItem(rows[0]) : null;
		},

		async findItemBySense(learnerId, senseId) {
			const rows = await db
				.select()
				.from(learnerItems)
				.where(and(eq(learnerItems.learnerId, learnerId), eq(learnerItems.senseId, senseId)))
				.limit(1);
			return rows[0] ? mapItem(rows[0]) : null;
		},

		async findItemByStructure(learnerId, structureId) {
			const rows = await db
				.select()
				.from(learnerItems)
				.where(
					and(eq(learnerItems.learnerId, learnerId), eq(learnerItems.structureId, structureId))
				)
				.limit(1);
			return rows[0] ? mapItem(rows[0]) : null;
		},

		async listItems(learnerId) {
			const rows = await db
				.select()
				.from(learnerItems)
				.where(eq(learnerItems.learnerId, learnerId))
				.orderBy(asc(learnerItems.createdAt), asc(learnerItems.id));
			return rows.map(mapItem);
		},

		async countItemsByState(learnerId) {
			// H-206: un solo GROUP BY sobre la tabla propia; nunca datos de otro
			// aprendiz ni de otro esquema. Los seis estados salen siempre (0 si no).
			const rows = await db
				.select({ masteryState: learnerItems.masteryState, total: count() })
				.from(learnerItems)
				.where(eq(learnerItems.learnerId, learnerId))
				.groupBy(learnerItems.masteryState);
			const counts = Object.fromEntries(MASTERY_STATES.map((state) => [state, 0])) as RepertoireCounts;
			for (const row of rows) {
				if (isMasteryState(row.masteryState)) {
					counts[row.masteryState] = Number(row.total);
				}
			}
			return counts;
		},

		async insertItemsIfAbsent(inputs: readonly NewLearnerItemInput[]): Promise<InsertLearnerItemsResult> {
			if (inputs.length === 0) return { created: [], skipped: [] };
			return await db.transaction(async (tx) => {
				const created: LearnerItemRecord[] = [];
				const skipped: Array<{ senseId: string | null; structureId: string | null }> = [];
				for (const input of inputs) {
					const target = input.senseId
						? eq(learnerItems.senseId, input.senseId)
						: eq(learnerItems.structureId, input.structureId ?? '');
					const existing = await tx
						.select({ id: learnerItems.id })
						.from(learnerItems)
						.where(and(eq(learnerItems.learnerId, input.learnerId), target))
						.limit(1);
					if (existing[0]) {
						skipped.push({ senseId: input.senseId, structureId: input.structureId });
						continue;
					}
					const rows = await tx
						.insert(learnerItems)
						.values({
							id: input.id,
							learnerId: input.learnerId,
							senseId: input.senseId,
							structureId: input.structureId,
							masteryState: input.masteryState,
							receptiveFsrs: input.receptiveFsrs,
							productiveFsrs: input.productiveFsrs,
							advanceDays: input.advanceDays,
							consecutiveAgain: input.consecutiveAgain,
							origin: input.origin,
							version: input.version,
							createdAt: input.createdAt,
							updatedAt: input.updatedAt,
							// H-205: marcador; el trigger 0010 asigna nextval('sync.server_seq').
							serverSeq: 0
						})
						.onConflictDoNothing()
						.returning();
					if (rows[0]) created.push(mapItem(rows[0]));
					else skipped.push({ senseId: input.senseId, structureId: input.structureId });
				}
				return { created, skipped };
			});
		},

		async updateItem(learnerId, id, update: LearnerItemUpdate) {
			const rows = await db
				.update(learnerItems)
				.set({
					masteryState: update.masteryState,
					receptiveFsrs: update.receptiveFsrs,
					productiveFsrs: update.productiveFsrs,
					advanceDays: update.advanceDays,
					consecutiveAgain: update.consecutiveAgain,
					version: update.version,
					updatedAt: update.updatedAt
				})
				.where(and(eq(learnerItems.learnerId, learnerId), eq(learnerItems.id, id)))
				.returning();
			return rows[0] ? mapItem(rows[0]) : null;
		},

		/**
		 * #190: borra attempts, review_logs, ítems y perfil del aprendiz en una
		 * transacción (hijas antes que padres). Solo toca las tablas de learner.
		 */
		async deleteAllForLearner(learnerId: string): Promise<LearnerLearningDeletion> {
			return db.transaction(async (tx) => {
				const logs = await tx
					.delete(reviewLogs)
					.where(
						or(
							inArray(
								reviewLogs.attemptId,
								tx
									.select({ id: attempts.id })
									.from(attempts)
									.where(eq(attempts.learnerId, learnerId))
							),
							inArray(
								reviewLogs.learnerItemId,
								tx
									.select({ id: learnerItems.id })
									.from(learnerItems)
									.where(eq(learnerItems.learnerId, learnerId))
							)
						)
					)
					.returning({ id: reviewLogs.id });
				const attemptRows = await tx
					.delete(attempts)
					.where(eq(attempts.learnerId, learnerId))
					.returning({ id: attempts.id });
				const items = await tx
					.delete(learnerItems)
					.where(eq(learnerItems.learnerId, learnerId))
					.returning({ id: learnerItems.id });
				const profileRows = await tx
					.delete(profiles)
					.where(eq(profiles.learnerId, learnerId))
					.returning({ learnerId: profiles.learnerId });
				return {
					learnerItems: items.length,
					profiles: profileRows.length,
					attempts: attemptRows.length,
					reviewLogs: logs.length
				};
			});
		},

		/**
		 * H-201: intento + ReviewLog + actualización del ítem en UNA transacción.
		 * - `attempt.id` es PK: si ya existe (reintento) no reaplica nada → `duplicate`.
		 * - Si el ítem cambió de versión → se revierte todo (ni intento ni review).
		 * - Si el id existe con otro learner → `conflict` (no se filtra nada).
		 */
		async recordAttempt(input: RecordAttemptTransactionInput): Promise<RecordAttemptTransactionResult> {
			try {
				return await db.transaction(async (tx) => {
					const inserted = await tx
						.insert(attempts)
						.values({
							id: input.attempt.id,
							learnerId: input.attempt.learnerId,
							learnerItemId: input.attempt.learnerItemId,
							taskId: input.attempt.taskId,
							activityType: input.attempt.activityType,
							track: input.attempt.track,
							examPart: input.attempt.examPart,
							subskillCodes: input.attempt.subskillCodes,
							verb: input.attempt.verb,
							response: input.attempt.response,
							result: input.attempt.result,
							occurredAt: input.attempt.occurredAt,
							receivedAt: input.attempt.receivedAt,
							examItemId: input.attempt.examItemId,
							family: input.attempt.family,
							clockSkew: input.attempt.clockSkew
						})
						.onConflictDoNothing({ target: attempts.id })
						.returning();

					if (inserted.length === 0) {
						const existingRows = await tx
							.select()
							.from(attempts)
							.where(eq(attempts.id, input.attempt.id))
							.limit(1);
						const existing = existingRows[0];
						if (!existing || existing.learnerId !== input.attempt.learnerId) {
							return { status: 'conflict' };
						}
						const reviewRows = await tx
							.select()
							.from(reviewLogs)
							.where(eq(reviewLogs.attemptId, existing.id))
							.limit(1);
						let item: LearnerItemRecord | null = null;
						if (existing.learnerItemId) {
							const itemRows = await tx
								.select()
								.from(learnerItems)
								.where(
									and(
										eq(learnerItems.learnerId, existing.learnerId),
										eq(learnerItems.id, existing.learnerItemId)
									)
								)
								.limit(1);
							item = itemRows[0] ? mapItem(itemRows[0]) : null;
						}
						return {
							status: 'duplicate',
							attempt: mapAttempt(existing),
							reviewLog: reviewRows[0] ? mapReviewLog(reviewRows[0]) : null,
							item
						};
					}

					if (input.itemUpdate) {
						const updated = await tx
							.update(learnerItems)
							.set({
								masteryState: input.itemUpdate.update.masteryState,
								receptiveFsrs: input.itemUpdate.update.receptiveFsrs,
								productiveFsrs: input.itemUpdate.update.productiveFsrs,
								advanceDays: input.itemUpdate.update.advanceDays,
								consecutiveAgain: input.itemUpdate.update.consecutiveAgain,
								version: input.itemUpdate.update.version,
								updatedAt: input.itemUpdate.update.updatedAt
							})
							.where(
								and(
									eq(learnerItems.learnerId, input.itemUpdate.learnerId),
									eq(learnerItems.id, input.itemUpdate.itemId),
									eq(learnerItems.version, input.itemUpdate.expectedVersion)
								)
							)
							.returning();
						if (updated.length === 0) throw new StaleAttemptError();
					}

					let reviewLog: ReviewLogRecord | null = null;
					if (input.reviewLog) {
						const reviewRows = await tx
							.insert(reviewLogs)
							.values({
								id: input.reviewLog.id,
								attemptId: input.reviewLog.attemptId,
								learnerItemId: input.reviewLog.learnerItemId,
								track: input.reviewLog.track,
								grade: input.reviewLog.grade,
								stateBefore: input.reviewLog.stateBefore,
								stateAfter: input.reviewLog.stateAfter,
								fsrsBefore: input.reviewLog.fsrsBefore,
								fsrsAfter: input.reviewLog.fsrsAfter,
								mappingVersion: input.reviewLog.mappingVersion,
								paramsVersion: input.reviewLog.paramsVersion,
								fsrsLibVersion: input.reviewLog.fsrsLibVersion,
								reviewedAt: input.reviewLog.reviewedAt
							})
							.returning();
						reviewLog = reviewRows[0] ? mapReviewLog(reviewRows[0]) : null;
					}

					let item: LearnerItemRecord | null = null;
					if (input.attempt.learnerItemId) {
						const itemRows = await tx
							.select()
							.from(learnerItems)
							.where(
								and(
									eq(learnerItems.learnerId, input.attempt.learnerId),
									eq(learnerItems.id, input.attempt.learnerItemId)
								)
							)
							.limit(1);
						item = itemRows[0] ? mapItem(itemRows[0]) : null;
					}
					return {
						status: 'recorded',
						attempt: mapAttempt(inserted[0]),
						reviewLog,
						item
					};
				});
			} catch (error) {
				if (error instanceof StaleAttemptError) return { status: 'stale' };
				throw error;
			}
		},

		/**
		 * H-205 §4: intento + replay del ítem en una transacción. Inserta el
		 * intento (idempotente por id: si ya existe no toca el ítem ni los logs),
		 * actualiza el ítem con CAS por versión y sustituye todos sus
		 * `review_logs` por los recalculados desde la siembra.
		 */
		async recordAttemptWithReplay(
			input: ReplayAttemptTransactionInput
		): Promise<RecordAttemptTransactionResult> {
			try {
				return await db.transaction(async (tx) => {
					const inserted = await tx
						.insert(attempts)
						.values({
							id: input.attempt.id,
							learnerId: input.attempt.learnerId,
							learnerItemId: input.attempt.learnerItemId,
							taskId: input.attempt.taskId,
							activityType: input.attempt.activityType,
							track: input.attempt.track,
							examPart: input.attempt.examPart,
							subskillCodes: input.attempt.subskillCodes,
							verb: input.attempt.verb,
							response: input.attempt.response,
							result: input.attempt.result,
							occurredAt: input.attempt.occurredAt,
							receivedAt: input.attempt.receivedAt,
							examItemId: input.attempt.examItemId,
							family: input.attempt.family,
							clockSkew: input.attempt.clockSkew
						})
						.onConflictDoNothing({ target: attempts.id })
						.returning();
					if (inserted.length === 0) {
						const existingRows = await tx
							.select()
							.from(attempts)
							.where(eq(attempts.id, input.attempt.id))
							.limit(1);
						const existing = existingRows[0];
						if (!existing || existing.learnerId !== input.learnerId) {
							return { status: 'conflict' };
						}
						const itemRows = await tx
							.select()
							.from(learnerItems)
							.where(
								and(
									eq(learnerItems.learnerId, input.learnerId),
									eq(learnerItems.id, input.itemId)
								)
							)
							.limit(1);
						return {
							status: 'duplicate',
							attempt: mapAttempt(existing),
							reviewLog: null,
							item: itemRows[0] ? mapItem(itemRows[0]) : null
						};
					}
					const updated = await tx
						.update(learnerItems)
						.set({
							masteryState: input.update.masteryState,
							receptiveFsrs: input.update.receptiveFsrs,
							productiveFsrs: input.update.productiveFsrs,
							advanceDays: input.update.advanceDays,
							consecutiveAgain: input.update.consecutiveAgain,
							version: input.update.version,
							updatedAt: input.update.updatedAt
						})
						.where(
							and(
								eq(learnerItems.learnerId, input.learnerId),
								eq(learnerItems.id, input.itemId),
								eq(learnerItems.version, input.expectedVersion)
							)
						)
						.returning();
					if (updated.length === 0) throw new StaleAttemptError();
					await tx.delete(reviewLogs).where(eq(reviewLogs.learnerItemId, input.itemId));
					if (input.reviewLogs.length > 0) {
						await tx.insert(reviewLogs).values(
							input.reviewLogs.map((log) => ({
								id: log.id,
								attemptId: log.attemptId,
								learnerItemId: log.learnerItemId,
								track: log.track,
								grade: log.grade,
								stateBefore: log.stateBefore,
								stateAfter: log.stateAfter,
								fsrsBefore: log.fsrsBefore,
								fsrsAfter: log.fsrsAfter,
								mappingVersion: log.mappingVersion,
								paramsVersion: log.paramsVersion,
								fsrsLibVersion: log.fsrsLibVersion,
								reviewedAt: log.reviewedAt
							}))
						);
					}
					return {
						status: 'recorded',
						attempt: mapAttempt(inserted[0]),
						reviewLog: null,
						item: mapItem(updated[0])
					};
				});
			} catch (error) {
				if (error instanceof StaleAttemptError) return { status: 'stale' };
				throw error;
			}
		},

		/** H-205 PR3: intentos pending del aprendiz en orden (`occurred_at`, `id`). */
		async listPendingAttempts(learnerId, limit) {
			const rows = await db
				.select()
				.from(attempts)
				.where(
					and(
						eq(attempts.learnerId, learnerId),
						sql`${attempts.result}->>'pendingEvaluation' = 'true'`
					)
				)
				.orderBy(asc(attempts.occurredAt), asc(attempts.id))
				.limit(Math.min(500, Math.max(1, limit)));
			return rows.map(mapAttempt);
		},

		/**
		 * H-205 PR3: intento pending → evaluado + replay del ítem en una
		 * transacción. Solo actualiza si el intento sigue pending (idempotente);
		 * si el ítem cambió de versión o el intento ya no está pending → `stale`
		 * (rollback, no toca nada).
		 */
		async evaluateAttemptWithReplay(
			input: EvaluateAttemptReplayInput
		): Promise<RecordAttemptTransactionResult> {
			try {
				return await db.transaction(async (tx) => {
					const updatedAttempts = await tx
						.update(attempts)
						.set({ result: input.result })
						.where(
							and(
								eq(attempts.learnerId, input.learnerId),
								eq(attempts.id, input.attemptId),
								sql`${attempts.result}->>'pendingEvaluation' = 'true'`
							)
						)
						.returning();
					const updatedAttempt = updatedAttempts[0];
					if (!updatedAttempt) throw new StaleAttemptError();
					const updatedItems = await tx
						.update(learnerItems)
						.set({
							masteryState: input.update.masteryState,
							receptiveFsrs: input.update.receptiveFsrs,
							productiveFsrs: input.update.productiveFsrs,
							advanceDays: input.update.advanceDays,
							consecutiveAgain: input.update.consecutiveAgain,
							version: input.update.version,
							updatedAt: input.update.updatedAt
						})
						.where(
							and(
								eq(learnerItems.learnerId, input.learnerId),
								eq(learnerItems.id, input.itemId),
								eq(learnerItems.version, input.expectedVersion)
							)
						)
						.returning();
					const updatedItem = updatedItems[0];
					if (!updatedItem) throw new StaleAttemptError();
					await tx.delete(reviewLogs).where(eq(reviewLogs.learnerItemId, input.itemId));
					if (input.reviewLogs.length > 0) {
						await tx.insert(reviewLogs).values(
							input.reviewLogs.map((log) => ({
								id: log.id,
								attemptId: log.attemptId,
								learnerItemId: log.learnerItemId,
								track: log.track,
								grade: log.grade,
								stateBefore: log.stateBefore,
								stateAfter: log.stateAfter,
								fsrsBefore: log.fsrsBefore,
								fsrsAfter: log.fsrsAfter,
								mappingVersion: log.mappingVersion,
								paramsVersion: log.paramsVersion,
								fsrsLibVersion: log.fsrsLibVersion,
								reviewedAt: log.reviewedAt
							}))
						);
					}
					return {
						status: 'recorded',
						attempt: mapAttempt(updatedAttempt),
						reviewLog: null,
						item: mapItem(updatedItem)
					};
				});
			} catch (error) {
				if (error instanceof StaleAttemptError) return { status: 'stale' };
				throw error;
			}
		},

		async listItemsSince(learnerId, cursor, limit) {
			const rows = await db
				.select()
				.from(learnerItems)
				.where(and(eq(learnerItems.learnerId, learnerId), gt(learnerItems.serverSeq, cursor)))
				.orderBy(asc(learnerItems.serverSeq))
				.limit(Math.min(501, Math.max(1, limit)));
			return rows.map(mapItem);
		},

		async listAttemptsSince(learnerId, cursor, limit) {
			const rows = await db
				.select()
				.from(attempts)
				.where(and(eq(attempts.learnerId, learnerId), gt(attempts.serverSeq, cursor)))
				.orderBy(asc(attempts.serverSeq))
				.limit(Math.min(501, Math.max(1, limit)));
			return rows.map(mapAttempt);
		},

		async findAttemptById(learnerId, attemptId) {
			const attemptRows = await db
				.select()
				.from(attempts)
				.where(and(eq(attempts.learnerId, learnerId), eq(attempts.id, attemptId)))
				.limit(1);
			const row = attemptRows[0];
			if (!row) return null;
			const reviewRows = await db
				.select()
				.from(reviewLogs)
				.where(eq(reviewLogs.attemptId, row.id))
				.limit(1);
			return {
				attempt: mapAttempt(row),
				reviewLog: reviewRows[0] ? mapReviewLog(reviewRows[0]) : null
			};
		},

		async listAttempts(learnerId: string, filter: AttemptListFilter = {}) {
			const limit = Math.min(500, Math.max(1, Math.round(filter.limit ?? 100)));
			const conditions = [eq(attempts.learnerId, learnerId)];
			if (filter.itemIds && filter.itemIds.length > 0) {
				conditions.push(inArray(attempts.learnerItemId, filter.itemIds));
			}
			const rows = await db
				.select()
				.from(attempts)
				.where(and(...conditions))
				.orderBy(desc(attempts.occurredAt), desc(attempts.serverSeq))
				.limit(limit);
			return rows.map(mapAttempt);
		},

		async listReviewLogs(learnerId: string, filter: ReviewLogFilter = {}) {
			const conditions = [eq(learnerItems.learnerId, learnerId)];
			if (filter.itemId) conditions.push(eq(reviewLogs.learnerItemId, filter.itemId));
			if (filter.from) conditions.push(gte(reviewLogs.reviewedAt, filter.from));
			if (filter.to) conditions.push(lte(reviewLogs.reviewedAt, filter.to));
			const rows = await db
				.select({ log: reviewLogs })
				.from(reviewLogs)
				.innerJoin(learnerItems, eq(reviewLogs.learnerItemId, learnerItems.id))
				.where(and(...conditions))
				.orderBy(asc(reviewLogs.reviewedAt), asc(reviewLogs.id));
			return rows.map((row) => mapReviewLog(row.log));
		},

		async listPendingEvaluationItemIds(learnerId: string) {
			const rows = await db
				.selectDistinct({ learnerItemId: attempts.learnerItemId })
				.from(attempts)
				.where(
					and(
						eq(attempts.learnerId, learnerId),
						isNotNull(attempts.learnerItemId),
						sql`${attempts.result}->>'pendingEvaluation' = 'true'`
					)
				);
			return rows
				.map((row) => row.learnerItemId)
				.filter((id): id is string => typeof id === 'string');
		}
	};
}

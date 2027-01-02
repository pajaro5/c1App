/**
 * Implementación Drizzle del puerto `LearnerRepository` (H-102, H-105).
 * Solo toca `learner.profiles` y `learner.learner_items` (tablas propias).
 */
import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import type {
	ApplyCaptureReviewRepoInput,
	ApplyCaptureReviewRepoResult,
	ApplyCaptureTriageRepoInput,
	ChangeCaptureMeaningRepoInput,
	ChangeCaptureMeaningRepoResult,
	AttemptListFilter,
	AttemptRecord,
	CaptureTriageResult,
	ChapterFinishFrame,
	ChapterFinishRecord,
	EvaluateAttemptReplayInput,
	FinishChapterRepoInput,
	FinishChapterRepoResult,
	InsertLearnerItemsResult,
	LearnerContextRecord,
	LearnerItemRecord,
	LearnerItemUpdate,
	LearnerLearningDeletion,
	LearnerProfileRecord,
	LearnerRepository,
	NewLearnerItemInput,
	LearnabilityEvidenceRow,
	PendingFirstEncounterRecord,
	RecordAttemptTransactionInput,
	RecordAttemptTransactionResult,
	ReplayAttemptTransactionInput,
	ReviewLogFilter,
	ReviewLogRecord,
	SeedNoticedC07RepoInput
} from '../../../ports/learner';
import {
	MASTERY_STATES,
	isItemOrigin,
	isMasteryState,
	ZERO_CONSECUTIVE_AGAIN,
	type RepertoireCounts
} from '../domain/learner';
import { DEFAULT_SPEECH_LOCALE, isValidSpeechLocale } from '../domain/profile';
import { isContextKind } from '../domain/contexts';
import type { LearnerDb } from './db';
import {
	attempts,
	chapterFinishes,
	contexts,
	firstEncounterPending,
	learnerItems,
	profiles,
	reviewLogs
} from './schema';
import type {
	AttemptRow,
	ChapterFinishRow,
	FirstEncounterPendingRow,
	LearnerContextRow,
	LearnerItemRow,
	LearnerProfileRow,
	ReviewLogRow
} from './schema';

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
		captureId: row.captureId ?? null,
		retiredAt: row.retiredAt ?? null,
		version: row.version,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		serverSeq: row.serverSeq
	};
}

function mapChapterFinish(row: ChapterFinishRow): ChapterFinishRecord {
	return {
		id: row.id,
		learnerId: row.learnerId,
		chapterId: row.chapterId,
		finishedAt: row.finishedAt,
		frames: Array.isArray(row.frames) ? row.frames : []
	};
}

function mapContext(row: LearnerContextRow): LearnerContextRecord {
	if (!isContextKind(row.kind)) throw new Error('learner.contexts.kind inválido');
	return {
		id: row.id,
		learnerId: row.learnerId,
		learnerItemId: row.learnerItemId,
		kind: row.kind,
		text: row.text,
		source: row.source,
		createdAt: row.createdAt,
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
				.where(and(eq(learnerItems.learnerId, learnerId), isNull(learnerItems.retiredAt)))
				.orderBy(asc(learnerItems.createdAt), asc(learnerItems.id));
			return rows.map(mapItem);
		},

		async countItemsByState(learnerId) {
			// H-206: un solo GROUP BY sobre la tabla propia; nunca datos de otro
			// aprendiz ni de otro esquema. Los seis estados salen siempre (0 si no).
			const rows = await db
				.select({ masteryState: learnerItems.masteryState, total: count() })
				.from(learnerItems)
				.where(and(eq(learnerItems.learnerId, learnerId), isNull(learnerItems.retiredAt)))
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
							// H-303: solo lo fija `applyCaptureTriage`; el resto, null.
							captureId: input.captureId ?? null,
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
					updatedAt: update.updatedAt,
					...(update.promotedAt !== undefined ? { promotedAt: update.promotedAt } : {})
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
				// H-305: el fin de capítulo/Spot it se borra con el reset (#190).
				await tx.delete(chapterFinishes).where(eq(chapterFinishes.learnerId, learnerId));
				// H-304: pendientes RN-01 (FK cascade con items; se borran explícitamente).
				await tx
					.delete(firstEncounterPending)
					.where(eq(firstEncounterPending.learnerId, learnerId));
				// Nota DEV 44: los intentos de Speaking P1 también son progreso
				// del aprendiz; se borran con el reset #190 (sin tocar audio/transcript
				// de H-412).
				await tx.execute(
					sql`delete from learner.speaking_practice_attempts where learner_id = ${learnerId}`
				);
				// H-501: las preguntas del capítulo y sus respuestas también son
				// progreso del aprendiz. `comprehension_answers` cae por FK con el set
				// y con el Attempt; se borran los sets antes que los Attempts para no
				// dejar preguntas huérfanas en el reset.
				await tx.execute(
					sql`delete from learner.comprehension_sets where learner_id = ${learnerId}`
				);
				const attemptRows = await tx
					.delete(attempts)
					.where(eq(attempts.learnerId, learnerId))
					.returning({ id: attempts.id });
				const items = await tx
					.delete(learnerItems)
					.where(eq(learnerItems.learnerId, learnerId))
					.returning({ id: learnerItems.id });
				// Nota DEV 48: las propuestas/errores H-809 también son progreso del
				// aprendiz; se borran con el reset #190 (los ítems ya cayeron arriba).
				await tx.execute(
					sql`delete from learner.error_reviews where learner_id = ${learnerId}`
				);
				// H-802: intentos/targets de dictogloss también son progreso del
				// aprendiz; se borran con el reset #190 (targets caen por cascade).
				await tx.execute(
					sql`delete from learner.dictogloss_attempts where learner_id = ${learnerId}`
				);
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
				.where(and(eq(learnerItems.learnerId, learnerId), isNull(learnerItems.retiredAt), gt(learnerItems.serverSeq, cursor)))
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
			if (filter.activityTypes && filter.activityTypes.length > 0) {
				conditions.push(inArray(attempts.activityType, filter.activityTypes));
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
		},

		// ---------------------------------------------------------------------
		// H-303 · capturas: triage → LearnerItem `captured` + contexto `book`, y
		// retiro seguro en re-triage (idempotente; una transacción).
		// ---------------------------------------------------------------------

		async applyCaptureTriage(
			learnerId: string,
			input: ApplyCaptureTriageRepoInput
		): Promise<CaptureTriageResult> {
			return await db.transaction(async (tx) => {
				const readItem = async (id: string): Promise<LearnerItemRecord | null> => {
					const rows = await tx
						.select()
						.from(learnerItems)
						.where(and(eq(learnerItems.learnerId, learnerId), eq(learnerItems.id, id)))
						.limit(1);
					return rows[0] ? mapItem(rows[0]) : null;
				};
				// Contexto aportado por ESTA captura (source=captureId). A lo sumo
				// uno por captura (índice único parcial por ítem+source; el retiro
				// borra el del ítem objetivo).
				const sourceContextRows = await tx
					.select()
					.from(contexts)
					.where(
						and(eq(contexts.learnerId, learnerId), eq(contexts.source, input.captureId))
					)
					.limit(1);
				const sourceContext = sourceContextRows[0] ?? null;

				// --- Ensure: high_value + sense → ítem captured + contexto book ---
				if (input.triageFinal === 'high_value' && input.senseId !== null) {
					const targetRows = await tx
						.select()
						.from(learnerItems)
						.where(
							and(
								eq(learnerItems.learnerId, learnerId),
								eq(learnerItems.senseId, input.senseId)
							)
						)
						.limit(1);
					const target = targetRows[0] ? mapItem(targetRows[0]) : null;
					if (sourceContext) {
						// Ya hay contexto de esta captura en un ítem A (p. ej. high→high
						// con otro sense): no se mueve ni se duplica.
						const itemA = await readItem(sourceContext.learnerItemId);
						if (!itemA) {
							// Contexto huérfano (no debería): se ignora y se sigue el flujo normal.
						} else if (target && target.id !== itemA.id) {
							// El sense nuevo ya tiene ítem B: la captura se resuelve a B; el
							// contexto sigue en A (no se duplica).
							return {
								learnerItemId: target.id,
								senseId: target.senseId,
								created: false,
								contextAdded: false,
								removedItem: false,
								removedContext: false
							};
						} else {
							// Mismo ítem A o el sense nuevo no tiene ítem: no se crea un
							// segundo ítem; la captura sigue apuntando a A.
							return {
								learnerItemId: itemA.id,
								senseId: itemA.senseId,
								created: false,
								contextAdded: false,
								removedItem: false,
								removedContext: false
							};
						}
					}
					if (target) {
						let contextAdded = false;
						if (input.contextText !== null) {
							const existingCtx = await tx
								.select({ id: contexts.id })
								.from(contexts)
								.where(
									and(
										eq(contexts.learnerItemId, target.id),
										eq(contexts.source, input.captureId)
									)
								)
								.limit(1);
							if (!existingCtx[0]) {
								await tx.insert(contexts).values({
									id: input.newContextId,
									learnerId,
									learnerItemId: target.id,
									kind: 'book',
									text: input.contextText,
									source: input.captureId,
									createdAt: input.at,
									// El trigger 0015 asigna nextval('sync.server_seq').
									serverSeq: 0
								});
								contextAdded = true;
							}
						}
						return {
							learnerItemId: target.id,
							senseId: target.senseId,
							created: false,
							contextAdded,
							removedItem: false,
							removedContext: false
						};
					}
					// Ítem nuevo en `captured` (R-03; nunca noticed) con capture_id.
					const inserted = await tx
						.insert(learnerItems)
						.values({
							id: input.newItemId,
							learnerId,
							senseId: input.senseId,
							structureId: null,
							masteryState: 'captured',
							receptiveFsrs: null,
							productiveFsrs: null,
							advanceDays: [],
							consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
							origin: 'capture',
							captureId: input.captureId,
							version: 1,
							createdAt: input.at,
							updatedAt: input.at,
							serverSeq: 0
						})
						.onConflictDoNothing()
						.returning();
					let item = inserted[0] ? mapItem(inserted[0]) : null;
					let created = item !== null;
					if (!item) {
						// Carrera con otra creación del mismo sense: se reutiliza.
						const raced = await tx
							.select()
							.from(learnerItems)
							.where(
								and(
									eq(learnerItems.learnerId, learnerId),
									eq(learnerItems.senseId, input.senseId)
								)
							)
							.limit(1);
						if (!raced[0]) throw new Error('No se pudo crear el LearnerItem de la captura');
						item = mapItem(raced[0]);
						created = false;
					}
					let contextAdded = false;
					if (input.contextText !== null) {
						const existingCtx = await tx
							.select({ id: contexts.id })
							.from(contexts)
							.where(
								and(
									eq(contexts.learnerItemId, item.id),
									eq(contexts.source, input.captureId)
								)
							)
							.limit(1);
						if (!existingCtx[0]) {
							await tx.insert(contexts).values({
								id: input.newContextId,
								learnerId,
								learnerItemId: item.id,
								kind: 'book',
								text: input.contextText,
								source: input.captureId,
								createdAt: input.at,
								serverSeq: 0
							});
							contextAdded = true;
						}
					}
					return {
						learnerItemId: item.id,
						senseId: item.senseId,
						created,
						contextAdded,
						removedItem: false,
						removedContext: false
					};
				}

				// --- Retiro: book_only / low_frequency / high_value sin sense / null ---
				// Objetivo: ítem del contexto source=captureId; si no, el que tiene
				// capture_id=captureId; si no, la pista de `captures.learner_item_id`.
				let target: LearnerItemRecord | null = sourceContext
					? await readItem(sourceContext.learnerItemId)
					: null;
				if (!target) {
					const byCapture = await tx
						.select()
						.from(learnerItems)
						.where(
							and(
								eq(learnerItems.learnerId, learnerId),
								eq(learnerItems.captureId, input.captureId)
							)
						)
						.limit(1);
					target = byCapture[0] ? mapItem(byCapture[0]) : null;
				}
				if (!target && input.learnerItemIdHint) {
					const hint = await readItem(input.learnerItemIdHint);
					if (hint) target = hint;
				}
				if (!target) {
					return {
						learnerItemId: null,
						senseId: null,
						created: false,
						contextAdded: false,
						removedItem: false,
						removedContext: false
					};
				}
				// Si content nos dio una pista de OTRO ítem (edge high→high: su
				// `captures.learner_item_id` apunta a B y el contexto está en A), su
				// comprobación de "otra captura referencia el objetivo" se hizo sobre
				// B, no sobre A: conservador, no se borra A (solo se retira el contexto).
				const hintMismatch =
					input.learnerItemIdHint !== null && input.learnerItemIdHint !== target.id;
				// Punto 55 · retiro legacy con retired_at (sin borrar ítems ni contextos;
				// se conservan attempts/review_logs). Solo se retira lo propio y no compartido.
				const own = target.captureId !== null && !hintMismatch;
				const wasRetired = target.retiredAt !== null && target.retiredAt !== undefined;
				if (own && !input.itemReferencedByOtherCapture) {
					if (!wasRetired) {
						await tx
							.update(learnerItems)
							.set({
								retiredAt: input.at,
								updatedAt: input.at,
								version: sql`${learnerItems.version} + 1`
							})
							.where(and(eq(learnerItems.learnerId, learnerId), eq(learnerItems.id, target.id)));
					}
					await tx
						.delete(firstEncounterPending)
						.where(
							and(
								eq(firstEncounterPending.learnerId, learnerId),
								eq(firstEncounterPending.learnerItemId, target.id)
							)
						);
					return {
						learnerItemId: null,
						senseId: null,
						created: false,
						contextAdded: false,
						removedItem: !wasRetired,
						removedContext: false
					};
				}
				// Se conserva el ítem (preexistente, otra captura/contexto); no se borra el contexto.
				return {
					learnerItemId: target.id,
					senseId: target.senseId,
					created: false,
					contextAdded: false,
					removedItem: false,
					removedContext: false
				};
			});
		},

		async applyCaptureReview(
			learnerId: string,
			input: ApplyCaptureReviewRepoInput
		): Promise<ApplyCaptureReviewRepoResult> {
			return await db.transaction(async (tx) => {
				const at = input.at;
				const readItem = async (id: string): Promise<LearnerItemRecord | null> => {
					const rows = await tx
						.select()
						.from(learnerItems)
						.where(and(eq(learnerItems.learnerId, learnerId), eq(learnerItems.id, id)))
						.limit(1);
					return rows[0] ? mapItem(rows[0]) : null;
				};
				const sourceContextRows = await tx
					.select()
					.from(contexts)
					.where(and(eq(contexts.learnerId, learnerId), eq(contexts.source, input.captureId)))
					.limit(1);
				const sourceContext = sourceContextRows[0] ?? null;

				if (input.reviewChoice === 'skip') {
					let target: LearnerItemRecord | null = sourceContext
						? await readItem(sourceContext.learnerItemId)
						: null;
					if (!target) {
						const byCapture = await tx
							.select()
							.from(learnerItems)
							.where(
								and(
									eq(learnerItems.learnerId, learnerId),
									eq(learnerItems.captureId, input.captureId)
								)
							)
							.limit(1);
						target = byCapture[0] ? mapItem(byCapture[0]) : null;
					}
					if (!target && input.learnerItemIdHint) {
						target = await readItem(input.learnerItemIdHint);
					}
					if (!target) {
						return {
							learnerItemId: null,
							senseId: null,
							created: false,
							contextAdded: false,
							retiredItemId: null,
							shared: false,
							reset: false
						};
					}
					// Propio = ítem creado por una captura (no un ítem de lista/encuentro);
					// si ninguna otra captura lo referencia, se retira al dejar de compartirse.
					const own = target.captureId !== null;
					if (own && !input.itemReferencedByOtherCapture) {
						const wasRetired = target.retiredAt !== null && target.retiredAt !== undefined;
						if (!wasRetired) {
							await tx
								.update(learnerItems)
								.set({
									retiredAt: at,
									updatedAt: at,
									version: sql`${learnerItems.version} + 1`
								})
								.where(
									and(eq(learnerItems.learnerId, learnerId), eq(learnerItems.id, target.id))
								);
						}
						await tx
							.delete(firstEncounterPending)
							.where(
								and(
									eq(firstEncounterPending.learnerId, learnerId),
									eq(firstEncounterPending.learnerItemId, target.id)
								)
							);
						return {
							learnerItemId: null,
							senseId: null,
							created: false,
							contextAdded: false,
							retiredItemId: wasRetired ? null : target.id,
							shared: false,
							reset: false
						};
					}
					return {
						learnerItemId: target.id,
						senseId: target.senseId,
						created: false,
						contextAdded: false,
						retiredItemId: null,
						shared: true,
						reset: false
					};
				}

				// Review: crea o reutiliza el ítem del sentido; des-retira si estaba retirado.
				if (!input.senseId) {
					return {
						learnerItemId: null,
						senseId: null,
						created: false,
						contextAdded: false,
						retiredItemId: null,
						shared: false,
						reset: false
					};
				}
				const existingRows = await tx
					.select()
					.from(learnerItems)
					.where(
						and(
							eq(learnerItems.learnerId, learnerId),
							eq(learnerItems.senseId, input.senseId)
						)
					)
					.limit(1);
				let item = existingRows[0] ? mapItem(existingRows[0]) : null;
				let created = false;
				let shared = false;
				if (!item) {
					const inserted = await tx
						.insert(learnerItems)
						.values({
							id: input.newItemId,
							learnerId,
							senseId: input.senseId,
							structureId: null,
							masteryState: 'captured',
							receptiveFsrs: null,
							productiveFsrs: null,
							advanceDays: [],
							consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
							origin: 'capture',
							captureId: input.captureId,
							retiredAt: null,
							version: 1,
							createdAt: at,
							updatedAt: at,
							serverSeq: 0
						})
						.onConflictDoNothing()
						.returning();
					item = inserted[0] ? mapItem(inserted[0]) : null;
					created = item !== null;
					if (!item) {
						const raced = await tx
							.select()
							.from(learnerItems)
							.where(
								and(
									eq(learnerItems.learnerId, learnerId),
									eq(learnerItems.senseId, input.senseId)
								)
							)
							.limit(1);
						item = raced[0] ? mapItem(raced[0]) : null;
					}
					if (!item) throw new Error('learner · no se pudo crear el ítem de Review');
				} else {
					shared = item.captureId !== input.captureId;
					if (item.retiredAt) {
						await tx
							.update(learnerItems)
							.set({
								retiredAt: null,
								updatedAt: at,
								version: sql`${learnerItems.version} + 1`
							})
							.where(and(eq(learnerItems.learnerId, learnerId), eq(learnerItems.id, item.id)));
					}
				}
				let contextAdded = false;
				if (sourceContext) {
					if (sourceContext.learnerItemId !== item.id) {
						const targetCtx = await tx
							.select({ id: contexts.id })
							.from(contexts)
							.where(
								and(
									eq(contexts.learnerItemId, item.id),
									eq(contexts.source, input.captureId)
								)
							)
							.limit(1);
						if (targetCtx[0]) {
							await tx
								.delete(contexts)
								.where(and(eq(contexts.id, sourceContext.id), eq(contexts.learnerId, learnerId)));
						} else {
							await tx
								.update(contexts)
								.set({ learnerItemId: item.id })
								.where(and(eq(contexts.id, sourceContext.id), eq(contexts.learnerId, learnerId)));
							contextAdded = true;
						}
					}
				} else if (input.contextText) {
					const targetCtx = await tx
						.select({ id: contexts.id })
						.from(contexts)
						.where(
							and(eq(contexts.learnerItemId, item.id), eq(contexts.source, input.captureId))
						)
						.limit(1);
					if (!targetCtx[0]) {
						await tx.insert(contexts).values({
							id: input.newContextId,
							learnerId,
							learnerItemId: item.id,
							kind: 'book',
							text: input.contextText,
							source: input.captureId,
							createdAt: at,
							serverSeq: 0
						});
						contextAdded = true;
					}
				}
				return {
					learnerItemId: item.id,
					senseId: item.senseId,
					created,
					contextAdded,
					retiredItemId: null,
					shared,
					reset: false
				};
			});
		},

		async changeCaptureMeaning(
			learnerId: string,
			input: ChangeCaptureMeaningRepoInput
		): Promise<ChangeCaptureMeaningRepoResult> {
			return await db.transaction(async (tx) => {
				const at = input.at;
				const readItem = async (id: string): Promise<LearnerItemRecord | null> => {
					const rows = await tx
						.select()
						.from(learnerItems)
						.where(and(eq(learnerItems.learnerId, learnerId), eq(learnerItems.id, id)))
						.limit(1);
					return rows[0] ? mapItem(rows[0]) : null;
				};
				const sourceContextRows = await tx
					.select()
					.from(contexts)
					.where(and(eq(contexts.learnerId, learnerId), eq(contexts.source, input.captureId)))
					.limit(1);
				const sourceContext = sourceContextRows[0] ?? null;
				let oldItem = input.previousLearnerItemId
					? await readItem(input.previousLearnerItemId)
					: null;
				if (!oldItem && sourceContext) oldItem = await readItem(sourceContext.learnerItemId);
				if (!input.senseId) {
					return {
						learnerItemId: null,
						senseId: null,
						created: false,
						reset: false,
						retiredItemId: null,
						shared: false,
						contextMoved: false
					};
				}
				const existingRows = await tx
					.select()
					.from(learnerItems)
					.where(
						and(
							eq(learnerItems.learnerId, learnerId),
							eq(learnerItems.senseId, input.senseId)
						)
					)
					.limit(1);
				let target = existingRows[0] ? mapItem(existingRows[0]) : null;
				let created = false;
				let reset = false;
				let shared = false;
				if (!target) {
					const inserted = await tx
						.insert(learnerItems)
						.values({
							id: input.newItemId,
							learnerId,
							senseId: input.senseId,
							structureId: null,
							masteryState: 'captured',
							receptiveFsrs: null,
							productiveFsrs: null,
							advanceDays: [],
							consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
							origin: 'capture',
							captureId: input.captureId,
							retiredAt: null,
							version: 1,
							createdAt: at,
							updatedAt: at,
							serverSeq: 0
						})
						.onConflictDoNothing()
						.returning();
					target = inserted[0] ? mapItem(inserted[0]) : null;
					created = target !== null;
					if (!target) {
						const raced = await tx
							.select()
							.from(learnerItems)
							.where(
								and(
									eq(learnerItems.learnerId, learnerId),
									eq(learnerItems.senseId, input.senseId)
								)
							)
							.limit(1);
						target = raced[0] ? mapItem(raced[0]) : null;
					}
					if (!target) throw new Error('learner · no se pudo crear el ítem del nuevo sentido');
					reset = true;
				} else if (!oldItem || target.id !== oldItem.id) {
					shared = target.captureId !== input.captureId;
					// Reinicio de SRS del nuevo sentido: tarjetas vacías y captured; el
					// historial (attempts/review_logs) se conserva.
					await tx
						.update(learnerItems)
						.set({
							masteryState: 'captured',
							receptiveFsrs: null,
							productiveFsrs: null,
							advanceDays: [],
							consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
							retiredAt: null,
							updatedAt: at,
							version: sql`${learnerItems.version} + 1`
						})
						.where(and(eq(learnerItems.learnerId, learnerId), eq(learnerItems.id, target.id)));
					reset = true;
				}
				await tx
					.delete(firstEncounterPending)
					.where(
						and(
							eq(firstEncounterPending.learnerId, learnerId),
							eq(firstEncounterPending.learnerItemId, target.id)
						)
					);
				const targetCtx = await tx
					.select({ id: contexts.id })
					.from(contexts)
					.where(and(eq(contexts.learnerItemId, target.id), eq(contexts.source, input.captureId)))
					.limit(1);
				let contextMoved = false;
				if (sourceContext) {
					if (sourceContext.learnerItemId !== target.id) {
						if (targetCtx[0]) {
							await tx
								.delete(contexts)
								.where(and(eq(contexts.id, sourceContext.id), eq(contexts.learnerId, learnerId)));
						} else {
							await tx
								.update(contexts)
								.set({ learnerItemId: target.id })
								.where(and(eq(contexts.id, sourceContext.id), eq(contexts.learnerId, learnerId)));
							contextMoved = true;
						}
					}
				} else if (input.contextText && !targetCtx[0]) {
					await tx.insert(contexts).values({
						id: input.newContextId,
						learnerId,
						learnerItemId: target.id,
						kind: 'book',
						text: input.contextText,
						source: input.captureId,
						createdAt: at,
						serverSeq: 0
					});
					contextMoved = true;
				}
				let retiredItemId: string | null = null;
				if (
					oldItem &&
					oldItem.id !== target.id &&
					oldItem.captureId !== null &&
					!input.itemReferencedByOtherCapture &&
					(oldItem.retiredAt === null || oldItem.retiredAt === undefined)
				) {
					await tx
						.update(learnerItems)
						.set({
							retiredAt: at,
							updatedAt: at,
							version: sql`${learnerItems.version} + 1`
						})
						.where(and(eq(learnerItems.learnerId, learnerId), eq(learnerItems.id, oldItem.id)));
					await tx
						.delete(firstEncounterPending)
						.where(
							and(
								eq(firstEncounterPending.learnerId, learnerId),
								eq(firstEncounterPending.learnerItemId, oldItem.id)
							)
						);
					retiredItemId = oldItem.id;
				}
				return {
					learnerItemId: target.id,
					senseId: target.senseId,
					created,
					reset,
					retiredItemId,
					shared,
					contextMoved
				};
			});
		},

		async listContextsSince(
			learnerId: string,
			cursor: number,
			limit: number
		): Promise<LearnerContextRecord[]> {
			const rows = await db
				.select()
				.from(contexts)
				.where(and(eq(contexts.learnerId, learnerId), gt(contexts.serverSeq, cursor)))
				.orderBy(asc(contexts.serverSeq))
				.limit(Math.min(501, Math.max(1, limit)));
			return rows.map(mapContext);
		},

		// ---------------------------------------------------------------------
		// H-305 · fin de capítulo / noticing C-07 / fallback 7 días
		// ---------------------------------------------------------------------

		async findChapterFinish(learnerId: string, chapterId: string) {
			const rows = await db
				.select()
				.from(chapterFinishes)
				.where(
					and(eq(chapterFinishes.learnerId, learnerId), eq(chapterFinishes.chapterId, chapterId))
				)
				.limit(1);
			return rows[0] ? mapChapterFinish(rows[0]) : null;
		},

		async listChapterFinishes(learnerId: string) {
			const rows = await db
				.select()
				.from(chapterFinishes)
				.where(eq(chapterFinishes.learnerId, learnerId))
				.orderBy(asc(chapterFinishes.finishedAt), asc(chapterFinishes.chapterId));
			return rows.map(mapChapterFinish);
		},

		async finishChapterWithNoticing(
			learnerId: string,
			input: FinishChapterRepoInput
		): Promise<FinishChapterRepoResult> {
			return await db.transaction(async (tx) => {
				const existingRows = await tx
					.select()
					.from(chapterFinishes)
					.where(
						and(
							eq(chapterFinishes.learnerId, learnerId),
							eq(chapterFinishes.chapterId, input.chapterId)
						)
					)
					.limit(1);
				if (existingRows[0]) {
					return {
						alreadyFinished: true,
						finish: mapChapterFinish(existingRows[0]),
						noticedItemIds: []
					};
				}
				const snapshot: ChapterFinishFrame[] = [];
				const noticedItemIds: string[] = [];
				for (const frame of input.frames) {
					// Solo marcos sin ítem previo (carrera: si otra vía lo creó, no se noticia).
					const inserted = await tx
						.insert(learnerItems)
						.values({
							id: frame.itemId,
							learnerId,
							senseId: frame.senseId,
							structureId: null,
							masteryState: 'noticed',
							receptiveFsrs: frame.receptiveFsrs,
							productiveFsrs: null,
							advanceDays: [],
							consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
							origin: 'core',
							captureId: null,
							version: 1,
							createdAt: input.at,
							updatedAt: input.at,
							serverSeq: 0
						})
						.onConflictDoNothing()
						.returning({ id: learnerItems.id });
					if (!inserted[0]) continue;
					await tx
						.insert(contexts)
						.values({
							id: randomUUID(),
							learnerId,
							learnerItemId: frame.itemId,
							kind: 'book',
							text: frame.contextText,
							source: frame.contextSource,
							createdAt: input.at,
							serverSeq: 0
						})
						.onConflictDoNothing();
					noticedItemIds.push(frame.itemId);
					snapshot.push({
						frameId: frame.frameId,
						senseId: frame.senseId,
						functionId: frame.functionId,
						functionLabel: frame.functionLabel,
						phrase: frame.phrase,
						match: { ...frame.match },
						wave: frame.wave,
						noticedAt: input.at.toISOString()
					});
				}
				const finishRows = await tx
					.insert(chapterFinishes)
					.values({
						id: input.finishId,
						learnerId,
						chapterId: input.chapterId,
						finishedAt: input.at,
						frames: snapshot
					})
					.onConflictDoNothing()
					.returning();
				if (!finishRows[0]) {
					const raced = await tx
						.select()
						.from(chapterFinishes)
						.where(
							and(
								eq(chapterFinishes.learnerId, learnerId),
								eq(chapterFinishes.chapterId, input.chapterId)
							)
						)
						.limit(1);
					if (!raced[0]) throw new Error('No se pudo guardar el fin de capítulo');
					return { alreadyFinished: true, finish: mapChapterFinish(raced[0]), noticedItemIds: [] };
				}
				return {
					alreadyFinished: false,
					finish: mapChapterFinish(finishRows[0]),
					noticedItemIds
				};
			});
		},

		async seedNoticedC07(
			learnerId: string,
			inputs: readonly SeedNoticedC07RepoInput[]
		): Promise<{ createdItemIds: string[] }> {
			return await db.transaction(async (tx) => {
				const createdItemIds: string[] = [];
				for (const input of inputs) {
					const inserted = await tx
						.insert(learnerItems)
						.values({
							id: input.itemId,
							learnerId,
							senseId: input.senseId,
							structureId: input.structureId,
							masteryState: 'noticed',
							receptiveFsrs: input.receptiveFsrs,
							productiveFsrs: null,
							advanceDays: [],
							consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
							origin: 'core',
							captureId: null,
							version: 1,
							createdAt: input.at,
							updatedAt: input.at,
							serverSeq: 0
						})
						.onConflictDoNothing()
						.returning({ id: learnerItems.id });
					if (!inserted[0]) continue;
					await tx
						.insert(contexts)
						.values({
							id: randomUUID(),
							learnerId,
							learnerItemId: input.itemId,
							kind: 'authentic',
							text: input.contextText,
							source: input.contextSource,
							createdAt: input.at,
							serverSeq: 0
						})
						.onConflictDoNothing();
					createdItemIds.push(input.itemId);
				}
				return { createdItemIds };
			});
		},

		async listBookContextItemIds(learnerId: string): Promise<string[]> {
			const rows = await db
				.selectDistinct({ learnerItemId: contexts.learnerItemId })
				.from(contexts)
				.where(and(eq(contexts.learnerId, learnerId), eq(contexts.kind, 'book')));
			return rows.map((row) => row.learnerItemId);
		},

		async findPendingFirstEncounter(learnerId, learnerItemId) {
			const rows = await db
				.select()
				.from(firstEncounterPending)
				.where(
					and(
						eq(firstEncounterPending.learnerId, learnerId),
						eq(firstEncounterPending.learnerItemId, learnerItemId)
					)
				)
				.limit(1);
			return rows[0] ? mapPending(rows[0]) : null;
		},

		async listPendingFirstEncounters(learnerId) {
			const rows = await db
				.select()
				.from(firstEncounterPending)
				.where(eq(firstEncounterPending.learnerId, learnerId))
				.orderBy(asc(firstEncounterPending.pendingFor), asc(firstEncounterPending.createdAt));
			return rows.map(mapPending);
		},

		async insertPendingFirstEncounter(input) {
			await db
				.insert(firstEncounterPending)
				.values({
					learnerItemId: input.learnerItemId,
					learnerId: input.learnerId,
					attemptId: input.attemptId,
					pendingFor: input.pendingFor,
					createdAt: input.createdAt
				})
				.onConflictDoNothing();
			const existing = await db
				.select()
				.from(firstEncounterPending)
				.where(
					and(
						eq(firstEncounterPending.learnerId, input.learnerId),
						eq(firstEncounterPending.learnerItemId, input.learnerItemId)
					)
				)
				.limit(1);
			if (!existing[0]) throw new Error('No se pudo guardar first_encounter_pending');
			return mapPending(existing[0]);
		},

		/**
		 * H-614 · evidencia agregada de aprendibilidad por acepción (solo tablas
		 * de learner). `productive` = ReviewLogs productivos; first-try success =
		 * good/easy; repasos hasta With cue = repasos productivos hasta el primer
		 * `state_after='produced_cued'` (incluido), promediado entre ítems que
		 * llegaron. Solo cifras; sin textos ni PII.
		 */
		async learnabilityEvidence(): Promise<LearnabilityEvidenceRow[]> {
			const result = await db.execute(sql`
				WITH productive AS (
					SELECT li.sense_id AS sense_id,
						li.learner_id AS learner_id,
						rl.learner_item_id AS learner_item_id,
						rl.grade AS grade,
						rl.state_after AS state_after,
						row_number() OVER (
							PARTITION BY rl.learner_item_id ORDER BY rl.reviewed_at, rl.id
						) AS rn
					FROM learner.review_logs rl
					JOIN learner.learner_items li ON li.id = rl.learner_item_id
					WHERE rl.track = 'productive' AND li.sense_id IS NOT NULL
				),
				cue AS (
					SELECT learner_item_id, MIN(rn) AS cue_rn
					FROM productive WHERE state_after = 'produced_cued'
					GROUP BY learner_item_id
				),
				base AS (
					SELECT sense_id,
						COUNT(DISTINCT learner_id)::int AS students,
						COUNT(*)::int AS productive_attempts,
						COUNT(*) FILTER (WHERE grade IN ('good','easy'))::int AS first_try_successes
					FROM productive GROUP BY sense_id
				),
				cue_agg AS (
					SELECT p.sense_id AS sense_id,
						COUNT(*)::int AS items_reached_with_cue,
						COALESCE(SUM(c.cue_rn), 0)::int AS reviews_to_with_cue_total
					FROM cue c
					JOIN productive p ON p.learner_item_id = c.learner_item_id AND p.rn = c.cue_rn
					GROUP BY p.sense_id
				)
				SELECT b.sense_id, b.students, b.productive_attempts, b.first_try_successes,
					COALESCE(c.items_reached_with_cue, 0)::int AS items_reached_with_cue,
					COALESCE(c.reviews_to_with_cue_total, 0)::int AS reviews_to_with_cue_total
				FROM base b LEFT JOIN cue_agg c ON c.sense_id = b.sense_id
				ORDER BY b.sense_id
			`);
			const rows = (result as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? [];
			return rows.map((row) => ({
				senseId: String(row.sense_id),
				students: Number(row.students ?? 0),
				productiveAttempts: Number(row.productive_attempts ?? 0),
				firstTrySuccesses: Number(row.first_try_successes ?? 0),
				itemsReachedWithCue: Number(row.items_reached_with_cue ?? 0),
				reviewsToWithCueTotal: Number(row.reviews_to_with_cue_total ?? 0)
			}));
		},

		async deletePendingFirstEncounter(learnerId, learnerItemId) {
			await db
				.delete(firstEncounterPending)
				.where(
					and(
						eq(firstEncounterPending.learnerId, learnerId),
						eq(firstEncounterPending.learnerItemId, learnerItemId)
					)
				);
		}
	};
}

function mapPending(row: FirstEncounterPendingRow): PendingFirstEncounterRecord {
	return {
		learnerItemId: row.learnerItemId,
		learnerId: row.learnerId,
		attemptId: row.attemptId,
		pendingFor: row.pendingFor,
		createdAt: row.createdAt
	};
}

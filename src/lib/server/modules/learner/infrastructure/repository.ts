/**
 * Implementación Drizzle del puerto `LearnerRepository` (H-102, H-105).
 * Solo toca `learner.profiles` y `learner.learner_items` (tablas propias).
 */
import { and, asc, eq } from 'drizzle-orm';
import type {
	InsertLearnerItemsResult,
	LearnerItemRecord,
	LearnerItemUpdate,
	LearnerLearningDeletion,
	LearnerProfileRecord,
	LearnerRepository,
	NewLearnerItemInput
} from '../../../ports/learner';
import { isItemOrigin, isMasteryState, ZERO_CONSECUTIVE_AGAIN } from '../domain/learner';
import { DEFAULT_SPEECH_LOCALE, isValidSpeechLocale } from '../domain/profile';
import type { LearnerDb } from './db';
import { learnerItems, profiles } from './schema';
import type { LearnerItemRow, LearnerProfileRow } from './schema';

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
		updatedAt: row.updatedAt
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
							updatedAt: input.updatedAt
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
		 * #190: borra los ítems y el perfil del aprendiz en una transacción.
		 * Solo toca `learner.learner_items` y `learner.profiles`.
		 */
		async deleteAllForLearner(learnerId: string): Promise<LearnerLearningDeletion> {
			return db.transaction(async (tx) => {
				const items = await tx
					.delete(learnerItems)
					.where(eq(learnerItems.learnerId, learnerId))
					.returning({ id: learnerItems.id });
				const profileRows = await tx
					.delete(profiles)
					.where(eq(profiles.learnerId, learnerId))
					.returning({ learnerId: profiles.learnerId });
				return { learnerItems: items.length, profiles: profileRows.length };
			});
		}
	};
}

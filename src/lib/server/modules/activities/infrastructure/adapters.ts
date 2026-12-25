/**
 * Adaptadores de H-203 hacia las APIs de application de learner (H-201) y
 * content. H-002: activities no importa infrastructure/schema de otros módulos;
 * el composition root (`src/lib/server/auth/activities.ts`) les pasa
 * `getLearner()` y `getContent()`.
 */
import type { LearnerService } from '../../learner/application/service';
import type {
	PracticeAttemptSummary,
	PracticeLearnerGateway,
	RecordPracticeAttemptInput,
	RecordPracticeAttemptResult
} from '../../../ports/activities';

/** Adapta `getLearner()` a los puertos estrechos de activities. */
export function createLearnerGateway(learner: LearnerService): PracticeLearnerGateway {
	return {
		async getSchedule(learnerId, learnerItemId, options) {
			const schedule = await learner.getItemSchedule(learnerId, learnerItemId, options);
			if (!schedule) return null;
			return {
				learnerItemId: schedule.item.id,
				senseId: schedule.item.senseId,
				structureId: schedule.item.structureId,
				masteryState: schedule.item.masteryState,
				localDay: schedule.localDay,
				dueTracks: [...schedule.dueTracks],
				practiceTrack: schedule.practiceTrack
			};
		},

		async listAttempts(learnerId, input) {
			const rows = await learner.listAttempts(learnerId, {
				...(input?.itemIds ? { itemIds: [...input.itemIds] } : {}),
				...(input?.limit ? { limit: input.limit } : {})
			});
			const result: PracticeAttemptSummary[] = [];
			for (const row of rows) {
				if (!row.learnerItemId) continue;
				result.push({
					learnerItemId: row.learnerItemId,
					activityType: row.activityType,
					family: row.family,
					occurredAt: new Date(row.occurredAt)
				});
			}
			return result;
		},

		async recordAttempt(
			learnerId,
			input: RecordPracticeAttemptInput
		): Promise<RecordPracticeAttemptResult> {
			const outcome = await learner.recordAttempt(learnerId, {
				attemptId: input.attemptId,
				learnerItemId: input.learnerItemId,
				activityType: input.activityType,
				family: input.family,
				examPart: input.examPart,
				subskillCodes: [...input.subskillCodes],
				response: input.response,
				result: { ...input.result },
				...(input.alsoReviewReceptive ? { alsoReviewReceptive: true } : {}),
				occurredAt: input.occurredAt
			});
			return {
				duplicate: outcome.duplicate,
				pendingEvaluation: outcome.pendingEvaluation,
				grade: outcome.grade,
				stateBefore: outcome.stateBefore,
				stateAfter: outcome.stateAfter,
				stateChanged: outcome.stateChanged,
				item: outcome.item
			};
		}
	};
}

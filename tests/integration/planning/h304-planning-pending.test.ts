/**
 * H-304 · planning: RN-01 pending SOLO para FirstEncounter de captura; PHaVE
 * sigue H-207 (nunca pending) con RN-01 lleno (10 capturas entradas hoy);
 * al día siguiente, con cupo, la captura pending se promueve a `noticed` +
 * receptiva y se borra la fila pending. Learner/planning reales (c1_test) y
 * gateway C-07/capturas falsos.
 */
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	createSenseFixture,
	learner as learnerService,
	pool,
	resetLearnerTables
} from '../learner/helpers';
import type { LearnerService } from '../../../src/lib/server/modules/learner/application/service';
import { createPlanningFor } from '../../../src/lib/server/modules/planning/infrastructure/composition';
import * as planningSchema from '../../../src/lib/server/modules/planning/infrastructure/schema';
import type {
	PlanningAssessmentGateway,
	PlanningCaptureCard,
	PlanningCaptureCardsGateway,
	PlanningContentGateway,
	PlanningFramesGateway,
	PlanningLearnerGateway,
	PlanningPhaveGateway
} from '../../../src/lib/server/ports/planning';

const learner = learnerService as LearnerService;
const planningDb = drizzle(pool, { schema: planningSchema });
const NOW = new Date('2026-03-02T15:00:00.000Z');
const TOMORROW = '2026-03-03';
const NEXT = new Date('2026-03-03T15:00:00.000Z');
const TOMORROW_NOW = new Date('2026-03-03T15:00:00.000Z');

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await resetLearnerTables();
	await closeAll();
});
beforeEach(async () => {
	await resetLearnerTables();
});

function card(senseId: string): PlanningCaptureCard {
	return {
		senseId,
		form: 'run out of',
		ipa: null,
		definition: 'to use all of something',
		exampleOtherRegister: null,
		partners: [],
		family: [],
		metaphor: null,
		nowYou: { sentence: 'We ____ milk.', gap: 'full', acceptedLemmas: ['run out of'] },
		bookSentence: 'We ran out of milk this morning.',
		exampleContext: 'We ran out of milk this morning.',
		cardSource: 'minimal',
		cardId: null,
		cardStatus: null,
		generationState: 'minimal',
		minimalReason: 'not_ready',
		captureId: 'capture-1'
	};
}

function makeLearnerGateway(): PlanningLearnerGateway {
	return {
		async getProfile(learnerId) {
			const p = await learner.getProfileForLearner(learnerId);
			return {
				sessionTargetMinutes: p.sessionTargetMinutes,
				sessionsPerWeek: p.sessionsPerWeek,
				sessionDays: p.sessionDays,
				timezone: p.timezone,
				examDate: p.examDate,
				horizonMonths: p.horizonMonths,
				newItemsPerDay: p.newItemsPerDay,
				corePacePerDay: p.corePacePerDay
			};
		},
		async listLearnerItems(learnerId) {
			const items = await learner.listLearnerItems(learnerId);
			return items.map((item) => ({
				id: item.id,
				senseId: item.senseId,
				structureId: item.structureId,
				masteryState: item.masteryState,
				receptiveFsrs: item.receptiveFsrs
					? {
							dueAt: item.receptiveFsrs.dueAt,
							lastReviewAt: item.receptiveFsrs.lastReviewAt,
							state: item.receptiveFsrs.state,
							stability: item.receptiveFsrs.stability,
							difficulty: item.receptiveFsrs.difficulty,
							reps: item.receptiveFsrs.reps
						}
					: null,
				productiveFsrs: item.productiveFsrs
					? {
							dueAt: item.productiveFsrs.dueAt,
							lastReviewAt: item.productiveFsrs.lastReviewAt,
							state: item.productiveFsrs.state,
							stability: item.productiveFsrs.stability,
							difficulty: item.productiveFsrs.difficulty,
							reps: item.productiveFsrs.reps
						}
					: null,
				advanceDays: [...item.advanceDays],
				origin: item.origin,
				createdAt: item.createdAt
			}));
		},
		async listPendingEvaluationItemIds(learnerId) {
			return learner.listPendingEvaluationItemIds(learnerId);
		},
		async seedCapturedItem(learnerId, input) {
			const seeded = await learner.seedCapturedItem(learnerId, {
				senseId: input.senseId,
				origin: 'core',
				now: input.now
			});
			return { id: seeded.item.id, created: seeded.created };
		},
		async listReviewLogs(learnerId, filter) {
			const logs = await learner.listReviewLogs(learnerId, filter);
			return logs.map((log) => ({
				learnerItemId: log.learnerItemId,
				stateBefore: log.stateBefore,
				stateAfter: log.stateAfter,
				track: log.track,
				grade: log.grade,
				reviewedAt: log.reviewedAt
			}));
		},
		async listFirstEncounterItemIds() {
			return [];
		},
		async listQuickRoundItemIds() {
			return [];
		},
		async recordQuickRound(learnerId, input) {
			return learner.recordQuickRoundAttempt(learnerId, input);
		},
		async listChapterFinishes(learnerId) {
			return learner.listChapterFinishes(learnerId);
		},
		async finishChapter(learnerId, input) {
			return learner.finishChapter(learnerId, input);
		},
		async seedNoticedC07(learnerId, input) {
			return learner.seedNoticedC07(learnerId, [input], { now: input.now });
		},
		async listBookContextItemIds(learnerId) {
			return learner.listBookContextItemIds(learnerId);
		},
		async listPendingFirstEncounterItemIds(learnerId) {
			const rows = await learner.listPendingFirstEncounters(learnerId);
			return rows.map((row) => row.learnerItemId);
		},
		async recordFirstEncounter(learnerId, input) {
			const result = await learner.recordFirstEncounter(learnerId, input);
			return {
				duplicate: result.duplicate,
				pendingTomorrow: result.pendingTomorrow,
				pendingFor: result.pendingFor,
				item: { id: result.item.id, masteryState: result.item.masteryState }
			};
		},
		async promotePendingFirstEncounters(learnerId, input) {
			return learner.promotePendingFirstEncounters(learnerId, {
				localDay: input.localDay,
				maxCount: input.maxCount,
				...(input.now ? { now: input.now } : {})
			});
		}
	};
}

const assessment: PlanningAssessmentGateway = {
	async getEstimates() {
		return null;
	},
	async getPlacementInfo() {
		return { vocabulary: null, phaveBand: 1 };
	},
	async getBlockStatus() {
		return { blockOneComplete: true, nextStep: 'today' };
	}
};
const noPhave: PlanningPhaveGateway = {
	async loadCatalog() {
		return [];
	},
	async encountersAvailable() {
		return false;
	},
	async getEncounterCard() {
		return null;
	},
	async reportEncounter() {
		return { status: 'not_found' };
	}
};
const noFrames: PlanningFramesGateway = {
	async catalog() {
		return { frames: [], structures: [] };
	},
	async detectInChapter() {
		return [];
	}
};
const contentGateway: PlanningContentGateway = {
	async loadScoreBands() {
		return [];
	},
	async loadGuidedTasks() {
		return {};
	}
};

const captureGateway: PlanningCaptureCardsGateway = {
	async getFirstEncounterCard(input) {
		return card(input.senseId);
	},
	async isReported() {
		return false;
	},
	async report() {
		return { status: 'not_found', changed: false };
	}
};

const planning = createPlanningFor(planningDb, {
	assessment,
	learner: makeLearnerGateway(),
	phave: noPhave,
	frames: noFrames,
	captureCards: captureGateway,
	content: contentGateway,
	clock: { now: () => NOW }
});

async function captureItem(
	learnerId: string,
	sentence: string
): Promise<{ itemId: string; senseId: string }> {
	const senseId = await createSenseFixture();
	await learner.applyCaptureTriage(learnerId, {
		captureId: randomUUID(),
		senseId,
		triageFinal: 'high_value',
		sentence
	});
	const item = (await learner.listLearnerItems(learnerId)).find((row) => row.senseId === senseId);
	if (!item) throw new Error('capture item not found');
	return { itemId: item.id, senseId };
}

describe('H-304 · planning: pending RN-01 solo capturas; PHaVE H-207 intacto', () => {
	it('con RN-01 lleno (10 capturas entradas hoy): PHaVE completa normal; captura queda pending; mañana con cupo se promueve', async () => {
		const { learnerId, actor } = await createLearnerUser();
		// 10 capturas entradas hoy (FE completado → noticed + receptiva con lastReviewAt hoy).
		for (let index = 0; index < 10; index += 1) {
			const c = await captureItem(learnerId, `We ran out of milk in case ${index}.`);
			const outcome = await learner.recordFirstEncounter(learnerId, {
				attemptId: randomUUID(),
				learnerItemId: c.itemId,
				nowYou: 'ran out of',
				nowYouAttempts: 1,
				copied: false,
				now: NOW
			});
			expect(outcome.item.masteryState).toBe('noticed');
		}
		// PHaVE capturado (origin core): con RN-01 lleno sigue H-207 (sin pending).
		const phaveSense = await createSenseFixture();
		const phave = await learner.seedCapturedItem(learnerId, {
			senseId: phaveSense,
			origin: 'core',
			now: NOW
		});
		const phaveOutcome = await planning.completeFirstEncounter(actor, {
			attemptId: randomUUID(),
			learnerItemId: phave.item.id,
			nowYou: 'put off',
			nowYouAttempts: 1,
			copied: false,
			now: NOW
		});
		expect(phaveOutcome).toMatchObject({ pendingTomorrow: false, pendingFor: null });
		expect((await learner.getLearnerItem(learnerId, phave.item.id))?.masteryState).toBe('noticed');

		// Captura nueva: RN-01 lleno → pending mañana (sigue captured, Attempt FE).
		const pendingItem = await captureItem(learnerId, 'We ran out of milk again.');
		const pendingOutcome = await planning.completeFirstEncounter(actor, {
			attemptId: randomUUID(),
			learnerItemId: pendingItem.itemId,
			nowYou: 'ran out of',
			nowYouAttempts: 1,
			copied: false,
			now: NOW
		});
		expect(pendingOutcome).toMatchObject({
			pendingTomorrow: true,
			pendingFor: TOMORROW
		});
		expect((await learner.getLearnerItem(learnerId, pendingItem.itemId))?.masteryState).toBe(
			'captured'
		);
		expect(await learner.listPendingFirstEncounters(learnerId)).toHaveLength(1);

		// Mañana con cupo: getDailyQueue promueve el pending (noticed + receptiva) y
		// lo borra; no se repite como FE.
		await planning.getDailyQueue(learnerId, { now: TOMORROW_NOW });
		const promoted = await learner.getLearnerItem(learnerId, pendingItem.itemId);
		expect(promoted?.masteryState).toBe('noticed');
		expect(promoted?.receptiveFsrs?.reps).toBeGreaterThan(0);
		expect(await learner.listPendingFirstEncounters(learnerId)).toHaveLength(0);
		const queueNext = await planning.getDailyQueue(learnerId, { now: NEXT });
		expect(
			queueNext.firstEncounters.some((turn) => turn.learnerItemId === pendingItem.itemId)
		).toBe(false);
	});
});

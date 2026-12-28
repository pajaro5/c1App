/**
 * H-305 · C-07 (marcos/estructuras) con learner y planning REALES (BD c1_test;
 * migración 0017 `learner.chapter_finishes`) y un gateway C-07 falso:
 * - noticing al terminar capítulo: elegibles (desbloqueados y sin sembrar) →
 *   `noticed` (nunca produced_*), contexto `book` con `source=chapterId`,
 *   snapshot Spot it idempotente (repetir no re-detecta ni duplica);
 * - RN-93: ola 2 no se noticia hasta que los 2 marcos de ola 1 de la función
 *   están en produced_free/transferred (produced_cued no basta);
 * - idempotencia; A/B; 404 de capítulo ajeno/inexistente (detect null);
 * - fallback 7 días (máx 1/día): siguiente del orden (marcos seedOrder; luego
 *   estructuras grupo/seedOrder), contexto authentic del ejemplo; el noticing
 *   reinicia el reloj;
 * - cola: los C-07 `noticed` entran MAÑANA como `newItems` (itemType
 *   frame/structure, unserved) contados en RN-01 junto a PHaVE (sin FSFR de
 *   repaso ni FirstEncounter); todos los elegibles notician (sin tope de
 *   admisión); el exceso queda noticed para días siguientes; orden C-07:
 *   noticing antes que seed_order; marcos antes que estructuras.
 */
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	createSenseFixture,
	createStructureFixture,
	pool,
	resetLearnerTables
} from '../learner/helpers';
import type { LearnerService } from '../../../src/lib/server/modules/learner/application/service';
import { createPlanningFor } from '../../../src/lib/server/modules/planning/infrastructure/composition';
import { learner as realLearner } from '../learner/helpers';
import * as planningSchema from '../../../src/lib/server/modules/planning/infrastructure/schema';
import type {
	PlanningAssessmentGateway,
	PlanningC07Catalog,
	PlanningC07Frame,
	PlanningC07Structure,
	PlanningContentGateway,
	PlanningDetectedFrame,
	PlanningFramesGateway,
	PlanningLearnerGateway,
	PlanningPhaveGateway
} from '../../../src/lib/server/ports/planning';
import type { QueueC07NewItem } from '../../../src/lib/server/modules/planning/domain/queue';

const planningDb = drizzle(pool, { schema: planningSchema });
const DAY = 24 * 60 * 60 * 1000;
const DAY1 = new Date('2026-03-02T15:00:00.000Z'); // 10:00 America/Bogota
const DAY2 = new Date('2026-03-03T15:00:00.000Z');
const DAY9 = new Date('2026-03-10T15:00:00.000Z');

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	// H-305: `chapter_finishes` no cuelga de users/items; limpiar también al
	// terminar para no dejar huérfanas en c1_test.
	await resetLearnerTables();
	await closeAll();
});
beforeEach(async () => {
	await resetLearnerTables();
});

const learner = realLearner as LearnerService;

function card(value: {
	dueAt: string;
	lastReviewAt: string | null;
	state: number;
	stability: number;
	difficulty: number;
	reps: number;
} | null) {
	return value
		? {
				dueAt: value.dueAt,
				lastReviewAt: value.lastReviewAt,
				state: value.state,
				stability: value.stability,
				difficulty: value.difficulty,
				reps: value.reps
			}
		: null;
}

function makeLearnerGateway(): PlanningLearnerGateway {
	return {
		async getProfile(learnerId) {
			const profile = await learner.getProfileForLearner(learnerId);
			return {
				sessionTargetMinutes: profile.sessionTargetMinutes,
				sessionsPerWeek: profile.sessionsPerWeek,
				sessionDays: profile.sessionDays,
				timezone: profile.timezone,
				examDate: profile.examDate,
				horizonMonths: profile.horizonMonths,
				newItemsPerDay: profile.newItemsPerDay,
				corePacePerDay: profile.corePacePerDay
			};
		},
		async listLearnerItems(learnerId) {
			const items = await learner.listLearnerItems(learnerId);
			return items.map((item) => ({
				id: item.id,
				senseId: item.senseId,
				structureId: item.structureId,
				masteryState: item.masteryState,
				receptiveFsrs: card(item.receptiveFsrs),
				productiveFsrs: card(item.productiveFsrs),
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

const assessmentGateway: PlanningAssessmentGateway = {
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
const contentGateway: PlanningContentGateway = {
	async loadScoreBands() {
		return [];
	},
	async loadGuidedTasks() {
		return {};
	}
};

let detectCalls = 0;

function makeFramesGateway(
	catalog: PlanningC07Catalog,
	detect: (learnerId: string, chapterId: string) => PlanningDetectedFrame[] | null
): PlanningFramesGateway {
	return {
		async catalog() {
			return catalog;
		},
		async detectInChapter(learnerId, chapterId) {
			detectCalls += 1;
			return detect(learnerId, chapterId);
		}
	};
}

function makePlanning(frames: PlanningFramesGateway) {
	return createPlanningFor(planningDb, {
		assessment: assessmentGateway,
		learner: makeLearnerGateway(),
		phave: noPhave,
		frames,
		content: contentGateway,
		clock: { now: () => DAY1 }
	});
}

async function frameFixture(options: {
	functionId: string;
	functionLabel: string;
	wave: 1 | 2;
	seedOrder: number;
	functionOrder?: number;
	example?: string;
}) {
	const senseId = await createSenseFixture();
	const frame: PlanningC07Frame = {
		frameId: `fr-${options.functionId}-${options.wave}-${options.seedOrder}`,
		itemId: randomUUID(),
		senseId,
		functionId: options.functionId,
		functionLabel: options.functionLabel,
		functionOrder: options.functionOrder ?? 1,
		seedOrder: options.seedOrder,
		wave: options.wave,
		use: ['essay'],
		register: ['neutral'],
		example: options.example ?? 'This writer concedes a point before arguing.',
		detect: null,
		structureCode: null,
		label: `Frame ${options.seedOrder}`
	};
	return frame;
}

async function structureFixture(options: {
	group: 1 | 2 | 3 | 4;
	seedOrder: number;
	name?: string;
}): Promise<PlanningC07Structure> {
	const structureId = await createStructureFixture();
	return {
		structureId,
		code: `GS.TEST.${options.seedOrder}`,
		name: options.name ?? `Structure ${options.seedOrder}`,
		group: options.group,
		seedOrder: options.seedOrder,
		layer: null,
		checkMode: null,
		patternId: null,
		detect: null,
		frames: [],
		register: ['formal'],
		cefrLevel: 'C1',
		examples: [`An example of structure ${options.seedOrder}.`],
		alsoIn: [],
		commonError: ''
	};
}

function detected(
	frame: PlanningC07Frame,
	phrase: string,
	matchedText: string,
	start = 0
): PlanningDetectedFrame {
	return {
		frameId: frame.frameId,
		itemId: frame.itemId,
		senseId: frame.senseId,
		functionId: frame.functionId,
		functionLabel: frame.functionLabel,
		functionOrder: frame.functionOrder,
		seedOrder: frame.seedOrder,
		wave: frame.wave,
		phrase,
		match: { start, end: start + matchedText.length },
		matchedText
	};
}

async function rowsFor(learnerId: string) {
	const items = await pool.query<{
		id: string;
		sense_id: string | null;
		structure_id: string | null;
		mastery_state: string;
		origin: string;
		receptive_fsrs: { reps?: number; dueAt?: string } | null;
		productive_fsrs: unknown;
		capture_id: string | null;
	}>(
		`select id, sense_id, structure_id, mastery_state, origin, receptive_fsrs, productive_fsrs, capture_id
		   from learner.learner_items where learner_id = $1 order by created_at, id`,
		[learnerId]
	);
	const contexts = await pool.query<{
		learner_item_id: string;
		kind: string;
		text: string;
		source: string | null;
	}>(
		`select learner_item_id, kind, text, source from learner.contexts where learner_id = $1 order by server_seq`,
		[learnerId]
	);
	const finishes = await pool.query<{ chapter_id: string; frames: unknown }>(
		'select chapter_id, frames from learner.chapter_finishes where learner_id = $1',
		[learnerId]
	);
	return { items: items.rows, contexts: contexts.rows, finishes: finishes.rows };
}

async function setMastery(senseId: string, masteryState: string) {
	await pool.query(
		`update learner.learner_items
		    set mastery_state = $2,
		        productive_fsrs = case when $2 in ('produced_free','produced_cued') then
		          '{"dueAt":"2026-03-01T12:00:00.000Z","lastReviewAt":"2026-03-01T12:00:00.000Z","state":2,"stability":1,"difficulty":5,"reps":1}'::jsonb
		        else productive_fsrs end
		  where sense_id = $1`,
		[senseId, masteryState]
	);
}

describe('H-305 · noticing al terminar capítulo', () => {
	it('noticia todos los elegibles (wave 1), contexto book source=chapterId, snapshot idempotente, nunca produced_*', async () => {
		const { learnerId } = await createLearnerUser();
		const f1 = await frameFixture({ functionId: 'concession', functionLabel: 'this writer concedes a point before arguing', wave: 1, seedOrder: 1 });
		const f2 = await frameFixture({ functionId: 'contrast', functionLabel: 'this writer contrasts two situations', wave: 1, seedOrder: 2 });
		const catalog: PlanningC07Catalog = { frames: [f1, f2], structures: [] };
		const chapterId = randomUUID();
		const phrase1 = 'Whereas the north was dry, the south flooded.';
		const phrase2 = 'Granted, the plan is expensive; it is necessary.';
		const frames = makeFramesGateway(catalog, (_learner, chapter) =>
			chapter === chapterId ? [detected(f2, phrase2, 'Granted', 0), detected(f1, phrase1, 'Whereas', 0)] : null
		);
		const planning = makePlanning(frames);
		detectCalls = 0;

		const result = await planning.completeChapter(learnerId, chapterId, { now: DAY1 });
		expect(result.chapterFinished).toBe(true);
		expect(result.alreadyFinished).toBe(false);
		expect(result.noticedItemIds).toHaveLength(2);
		// Orden estable por seedOrder del catálogo (no por posición en el pasaje).
		expect(result.spotIt.map((frame) => frame.frameId)).toEqual([f1.frameId, f2.frameId]);
		expect(result.spotIt[0]).toMatchObject({
			frameId: f1.frameId,
			senseId: f1.senseId,
			functionId: 'concession',
			functionLabel: 'this writer concedes a point before arguing',
			phrase: phrase1,
			match: { start: 0, end: 7 },
			wave: 1,
			noticedAt: DAY1.toISOString()
		});
		expect(result.spotIt[1]).toMatchObject({ phrase: phrase2, match: { start: 0, end: 7 } });

		const { items, contexts, finishes } = await rowsFor(learnerId);
		expect(items).toHaveLength(2);
		for (const item of items) {
			expect(item).toMatchObject({
				mastery_state: 'noticed',
				origin: 'core',
				capture_id: null,
				productive_fsrs: null
			});
			expect(item.receptive_fsrs?.reps).toBe(0); // tarjeta nueva: no es repaso vencido
		}
		expect(contexts).toHaveLength(2);
		expect(contexts[0]).toMatchObject({ kind: 'book', source: chapterId, text: phrase1 });
		expect(contexts[1]).toMatchObject({ kind: 'book', source: chapterId, text: phrase2 });
		expect(finishes).toHaveLength(1);
		expect(finishes[0]!.chapter_id).toBe(chapterId);

		// Idempotente: repetir devuelve el snapshot guardado, no re-detecta ni crea nada.
		const before = detectCalls;
		const again = await planning.completeChapter(learnerId, chapterId, { now: DAY2 });
		expect(again.alreadyFinished).toBe(true);
		expect(again.spotIt).toEqual(result.spotIt);
		expect(again.noticedItemIds).toEqual([]);
		expect(detectCalls).toBe(before);
		expect((await rowsFor(learnerId)).items).toHaveLength(2);
	});

	it('RN-93: wave 2 no se noticia con wave 1 en produced_cued; sí cuando los 2 están produced_free', async () => {
		const { learnerId } = await createLearnerUser();
		const w1a = await frameFixture({ functionId: 'concession', functionLabel: 'concedes', wave: 1, seedOrder: 1 });
		const w1b = await frameFixture({ functionId: 'concession', functionLabel: 'concedes', wave: 1, seedOrder: 2 });
		const w2a = await frameFixture({ functionId: 'concession', functionLabel: 'concedes', wave: 2, seedOrder: 3 });
		const catalog: PlanningC07Catalog = { frames: [w1a, w1b, w2a], structures: [] };
		const ch1 = randomUUID();
		const ch2 = randomUUID();
		const ch3 = randomUUID();
		const frames = makeFramesGateway(catalog, (_learner, chapter) => {
			if (chapter === ch1) return [detected(w1a, 'Whereas A, B.', 'Whereas'), detected(w1b, 'Granted, A.', 'Granted')];
			if (chapter === ch2) return [detected(w2a, 'Much as A, B.', 'Much as')];
			if (chapter === ch3) return [detected(w2a, 'Much as A, B.', 'Much as')];
			return null;
		});
		const planning = makePlanning(frames);

		// Capítulo 1: solo wave 1 (wave 2 aún bloqueada).
		await planning.completeChapter(learnerId, ch1, { now: DAY1 });
		expect((await rowsFor(learnerId)).items).toHaveLength(2);

		// wave 1 en produced_cued: la ola 2 sigue bloqueada.
		await setMastery(w1a.senseId, 'produced_cued');
		await setMastery(w1b.senseId, 'produced_cued');
		const c2 = await planning.completeChapter(learnerId, ch2, { now: DAY2 });
		expect(c2.spotIt).toEqual([]);
		expect((await rowsFor(learnerId)).items).toHaveLength(2);

		// ambos produced_free: la ola 2 se desbloquea y se noticia.
		await setMastery(w1a.senseId, 'produced_free');
		await setMastery(w1b.senseId, 'produced_free');
		const c3 = await planning.completeChapter(learnerId, ch3, { now: new Date(DAY2.getTime() + DAY) });
		expect(c3.spotIt).toHaveLength(1);
		expect(c3.spotIt[0]).toMatchObject({ frameId: w2a.frameId, wave: 2 });
		const after = await rowsFor(learnerId);
		expect(after.items).toHaveLength(3);
		expect(after.items.find((item) => item.sense_id === w2a.senseId)).toMatchObject({
			mastery_state: 'noticed'
		});
	});

	it('A/B y capítulo inexistente/ajeno: B no ve nada; detect null → chapter_not_found (sin crear finish)', async () => {
		const { learnerId: learnerA } = await createLearnerUser();
		const { learnerId: learnerB } = await createLearnerUser();
		const f1 = await frameFixture({ functionId: 'concession', functionLabel: 'concedes', wave: 1, seedOrder: 1 });
		const catalog: PlanningC07Catalog = { frames: [f1], structures: [] };
		const chA = randomUUID();
		const frames = makeFramesGateway(catalog, (learnerId, chapter) =>
			learnerId === learnerA && chapter === chA ? [detected(f1, 'Whereas A, B.', 'Whereas')] : null
		);
		const planning = makePlanning(frames);
		await planning.completeChapter(learnerA, chA, { now: DAY1 });
		expect((await rowsFor(learnerA)).items).toHaveLength(1);
		expect((await rowsFor(learnerB)).items).toHaveLength(0);
		expect((await rowsFor(learnerB)).finishes).toHaveLength(0);
		await expect(planning.completeChapter(learnerB, chA, { now: DAY1 })).rejects.toMatchObject({
			code: 'chapter_not_found'
		});
		await expect(
			planning.completeChapter(learnerA, randomUUID(), { now: DAY1 })
		).rejects.toMatchObject({ code: 'chapter_not_found' });
		expect((await rowsFor(learnerA)).finishes).toHaveLength(1);
	});

	it('todos los elegibles notician sin tope de admisión; la cola de mañana aplica RN-01 (máx 10) y el exceso queda noticed', async () => {
		const { learnerId } = await createLearnerUser();
		const framesList: PlanningC07Frame[] = [];
		for (let i = 1; i <= 12; i += 1) {
			framesList.push(
				await frameFixture({
					functionId: `fn${i}`,
					functionLabel: `function ${i}`,
					wave: 1,
					seedOrder: i
				})
			);
		}
		const catalog: PlanningC07Catalog = { frames: framesList, structures: [] };
		const chapterId = randomUUID();
		const detectFrames = framesList.map((frame) =>
			detected(frame, `Phrase for ${frame.functionId}.`, 'Phrase', 0)
		);
		const planning = makePlanning(
			makeFramesGateway(catalog, (_learner, chapter) => (chapter === chapterId ? detectFrames : null))
		);
		const finished = await planning.completeChapter(learnerId, chapterId, { now: DAY1 });
		expect(finished.spotIt).toHaveLength(12);
		expect((await rowsFor(learnerId)).items).toHaveLength(12);

		// Hoy (mismo día) no entran en la cola: se crearon hoy.
		const today = await planning.getDailyQueue(learnerId, { now: DAY1 });
		expect(today.newItems.filter((entry) => 'itemType' in entry)).toHaveLength(0);

		// Mañana: RN-01 = 10; 10 nuevos C-07 (unserved) y los otros 2 quedan noticed.
		const tomorrow = await planning.getDailyQueue(learnerId, { now: DAY2 });
		const c07 = tomorrow.newItems.filter(
			(entry): entry is QueueC07NewItem => 'itemType' in entry
		);
		expect(c07).toHaveLength(10);
		expect(c07.every((entry) => entry.unserved && entry.origin === 'noticing')).toBe(true);
		expect(c07.map((entry) => entry.label)).toEqual(
			Array.from({ length: 10 }, (_, index) => `Frame ${index + 1}`)
		);
		expect(tomorrow.counts.new).toBe(10);
		expect(tomorrow.newItems.length).toBeLessThanOrEqual(10);
		// La cola no mete los C-07 en el repaso (no son vencidos FSRS).
		expect(tomorrow.review.some((turn) => framesList.some((f) => f.senseId === turn.senseId))).toBe(false);
	});
});

describe('H-305 · fallback de 7 días y orden', () => {
	it('sin ítems C-07: siembra el primer marco (contexto authentic de ejemplo) y entra mañana; no re-siembra a los <7 días; a los ≥7 días siembra el siguiente', async () => {
		const { learnerId } = await createLearnerUser();
		const f1 = await frameFixture({ functionId: 'concession', functionLabel: 'concedes', wave: 1, seedOrder: 1, example: 'Example for frame one.' });
		const f2 = await frameFixture({ functionId: 'contrast', functionLabel: 'contrasts', wave: 1, seedOrder: 2, example: 'Example for frame two.' });
		const catalog: PlanningC07Catalog = { frames: [f1, f2], structures: [] };
		const planning = makePlanning(makeFramesGateway(catalog, () => []));

		const day1 = await planning.getDailyQueue(learnerId, { now: DAY1 });
		// Sembrado hoy: no está en la cola de hoy.
		expect(day1.newItems.filter((entry) => 'itemType' in entry)).toHaveLength(0);
		let rows = await rowsFor(learnerId);
		expect(rows.items).toHaveLength(1);
		expect(rows.items[0]).toMatchObject({
			sense_id: f1.senseId,
			mastery_state: 'noticed',
			origin: 'core',
			productive_fsrs: null
		});
		expect(rows.contexts).toHaveLength(1);
		expect(rows.contexts[0]).toMatchObject({
			kind: 'authentic',
			text: 'Example for frame one.',
			source: `frame-example:${f1.senseId}`
		});

		// Mañana: el nuevo C-07 entra en newItems (seed_order, unserved).
		const day2 = await planning.getDailyQueue(learnerId, { now: DAY2 });
		const c07day2 = day2.newItems.filter((entry): entry is QueueC07NewItem => 'itemType' in entry);
		expect(c07day2).toHaveLength(1);
		expect(c07day2[0]).toMatchObject({
			itemType: 'frame',
			frameId: f1.frameId,
			senseId: f1.senseId,
			origin: 'seed_order',
			unserved: true,
			label: 'Frame 1'
		});
		// No re-siembra a los <7 días.
		expect((await rowsFor(learnerId)).items).toHaveLength(1);

		// ≥7 días: siembra el siguiente del orden (f2).
		await planning.getDailyQueue(learnerId, { now: DAY9 });
		rows = await rowsFor(learnerId);
		expect(rows.items).toHaveLength(2);
		expect(rows.items.some((item) => item.sense_id === f2.senseId)).toBe(true);
		expect(rows.contexts.find((ctx) => ctx.source === `frame-example:${f2.senseId}`)).toMatchObject({
			kind: 'authentic',
			text: 'Example for frame two.'
		});
	});

	it('marcos antes que estructuras y estructuras por grupo/seedOrder; el noticing reinicia el reloj de 7 días', async () => {
		const { learnerId } = await createLearnerUser();
		const f1 = await frameFixture({ functionId: 'concession', functionLabel: 'concedes', wave: 1, seedOrder: 1 });
		const s3 = await structureFixture({ group: 2, seedOrder: 10, name: 'Group two structure' });
		const s1 = await structureFixture({ group: 1, seedOrder: 5, name: 'Group one structure' });
		const catalog: PlanningC07Catalog = { frames: [f1], structures: [s3, s1] };
		const ch = randomUUID();
		const planning = makePlanning(
			makeFramesGateway(catalog, (_learner, chapter) =>
				chapter === ch ? [detected(f1, 'Whereas A, B.', 'Whereas')] : null
			)
		);
		// Noticing de f1 en DAY1: reinicia el reloj; a los 3 días no hay fallback.
		await planning.completeChapter(learnerId, ch, { now: DAY1 });
		await planning.getDailyQueue(learnerId, { now: new Date(DAY1.getTime() + 3 * DAY) });
		let rows = await rowsFor(learnerId);
		expect(rows.items).toHaveLength(1); // solo f1 (sin fallback)

		// A los 7 días del último C-07 (f1): fallback → estructura grupo 1 (s1), no marcos ya sembrados.
		await planning.getDailyQueue(learnerId, { now: DAY9 });
		rows = await rowsFor(learnerId);
		expect(rows.items).toHaveLength(2);
		expect(rows.items.some((item) => item.structure_id === s1.structureId)).toBe(true);
		expect(rows.items.some((item) => item.structure_id === s3.structureId)).toBe(false);
		expect(rows.contexts.find((ctx) => ctx.source === `structure-example:${s1.structureId}`)).toMatchObject({
			kind: 'authentic',
			text: 'An example of structure 5.'
		});
	});
});

/**
 * H-104 / H-106 · Servicio de aplicación de la evaluación inicial bloque 1.
 *
 * Tests con dobles (sin base de datos): estado de `/app`, fases words/phrases/
 * result, progreso persistido por respuesta, errores de la acción `?/answer`,
 * siembra `recognized` vía learner y resultado guardado para H-108.
 *
 * Datos SINTÉTICOS: no se copian ítems, opciones ni claves de content/placement
 * (Pablo es estudiante). Los e2e y la importación real usan los YAML/PHaVE.
 */
import { describe, expect, it } from 'vitest';
import {
	createAssessmentService,
	type AssessmentService
} from '../../../src/lib/server/modules/assessment/application/service';
import type {
	Clock,
	IdGenerator,
	NewEstimate,
	NewScoreObservation,
	PlacementContentDirectory,
	PlacementContentGateway,
	PlacementLearnerGateway,
	PlacementPhaveContent,
	PlacementSelfAssessment,
	PlacementSessionRecord,
	PlacementSessionRepository,
	PlacementStage1Content,
	PlacementStage1Item,
	PlacementVocabularyContent
} from '../../../src/lib/server/ports/assessment';
import type {
	PlacementBlockNumber,
	StoredPlacementResult
} from '../../../src/lib/server/modules/assessment/domain/placement';

const LEARNER = 'learner-1';

const BAND_SIZES = [2000, 1000, 1000, 1000, 2000, 3000];
const BANDS = BAND_SIZES.map((size, band) => ({
	id: `B${band + 1}`,
	size,
	words: Array.from({ length: 10 }, (_, i) => `real-${band + 1}-${i + 1}`)
}));
const PSEUDO = Array.from({ length: 20 }, (_, i) => `pseudo-${i + 1}`);
const ALL_WORDS = [...BANDS.flatMap((band) => band.words), ...PSEUDO];

const PHAVE_ITEMS: PlacementPhaveContent['items'] = [
	...Array.from({ length: 10 }, (_, i) => ({
		id: `PV-${String(i + 1).padStart(2, '0')}`,
		verb: `verb-${i + 1}`,
		// #192: un ítem sintético con forma de 3 palabras; el resto, verbo base.
		displayVerb: i === 1 ? `verb-${i + 1} extra` : `verb-${i + 1}`,
		sense: 1,
		rank: i + 1,
		band: 1,
		context: `synthetic context ${i + 1}`,
		options: ['option a', 'option b', 'option c', 'option d'],
		answer: i % 4
	})),
	...Array.from({ length: 10 }, (_, i) => ({
		id: `PV-${String(i + 11).padStart(2, '0')}`,
		verb: `verb-${i + 11}`,
		displayVerb: `verb-${i + 11}`,
		sense: 1,
		rank: 26 + i,
		band: 2,
		context: `synthetic context ${i + 11}`,
		options: ['option a', 'option b', 'option c', 'option d'],
		answer: (i + 2) % 4
	}))
];

function clone<T>(value: T): T {
	return structuredClone(value);
}

/** Repositorio en memoria con la misma semántica que el Drizzle (CAS + unique). */
class FakePlacementRepository implements PlacementSessionRepository {
	readonly store = new Map<string, PlacementSessionRecord>();
	readonly estimates: NewEstimate[] = [];
	readonly observations: NewScoreObservation[] = [];

	private key(learnerId: string, block: number): string {
		return `${learnerId}:${block}`;
	}

	async findBlock(learnerId: string, block: PlacementBlockNumber) {
		const row = this.store.get(this.key(learnerId, block));
		return row ? clone(row) : null;
	}

	async listForLearner(learnerId: string) {
		return [...this.store.values()]
			.filter((row) => row.learnerId === learnerId)
			.sort((a, b) => a.block - b.block)
			.map(clone);
	}

	async createBlockIfAbsent(input: {
		id: string;
		learnerId: string;
		block: PlacementBlockNumber;
		contentReleaseId: string;
		startedAt: Date;
		result: StoredPlacementResult;
	}) {
		const key = this.key(input.learnerId, input.block);
		if (this.store.has(key)) return null;
		const row: PlacementSessionRecord = {
			id: input.id,
			learnerId: input.learnerId,
			block: input.block,
			status: 'in_progress',
			stage2Route: null,
			contentReleaseId: input.contentReleaseId,
			startedAt: input.startedAt,
			completedAt: null,
			result: clone(input.result)
		};
		this.store.set(key, row);
		return clone(row);
	}

	async updateResult(input: {
		learnerId: string;
		block: PlacementBlockNumber;
		expected: StoredPlacementResult | null;
		next: StoredPlacementResult;
	}) {
		const row = this.store.get(this.key(input.learnerId, input.block));
		if (!row) return null;
		if (JSON.stringify(row.result) !== JSON.stringify(input.expected)) return null;
		row.result = clone(input.next);
		return clone(row);
	}

	async completeBlockWithEstimates(input: {
		learnerId: string;
		block: PlacementBlockNumber;
		expected: StoredPlacementResult | null;
		next: StoredPlacementResult;
		stage2Route: 'easy' | 'hard';
		completedAt: Date;
		observations: readonly NewScoreObservation[];
		estimates: readonly NewEstimate[];
	}) {
		const row = this.store.get(this.key(input.learnerId, input.block));
		if (!row) return null;
		if (JSON.stringify(row.result) !== JSON.stringify(input.expected)) return null;
		row.result = clone(input.next);
		row.status = 'completed';
		row.stage2Route = input.stage2Route;
		row.completedAt = input.completedAt;
		this.observations.push(...input.observations.map(clone));
		this.estimates.push(...input.estimates.map(clone));
		return clone(row);
	}

	async findLatestEstimates(learnerId: string) {
		const mine = this.estimates
			.filter((estimate) => estimate.learnerId === learnerId)
			.sort((a, b) => {
				const byTime = b.computedAt.getTime() - a.computedAt.getTime();
				return byTime !== 0 ? byTime : b.id.localeCompare(a.id);
			});
		const latest = new Map<string, NewEstimate>();
		for (const estimate of mine) {
			if (!latest.has(estimate.skill)) latest.set(estimate.skill, clone(estimate));
		}
		return [...latest.values()];
	}

	/** #190: borra en una transacción (aquí, en memoria) lo del aprendiz. */
	async deleteAllForLearner(learnerId: string) {
		let placementSessions = 0;
		for (const key of [...this.store.keys()]) {
			if (key.startsWith(`${learnerId}:`)) {
				this.store.delete(key);
				placementSessions += 1;
			}
		}
		const beforeObservations = this.observations.length;
		for (let i = this.observations.length - 1; i >= 0; i -= 1) {
			if (this.observations[i]?.learnerId === learnerId) this.observations.splice(i, 1);
		}
		const beforeEstimates = this.estimates.length;
		for (let i = this.estimates.length - 1; i >= 0; i -= 1) {
			if (this.estimates[i]?.learnerId === learnerId) this.estimates.splice(i, 1);
		}
		return {
			placementSessions,
			estimates: beforeEstimates - this.estimates.length,
			scoreObservations: beforeObservations - this.observations.length
		};
	}
}

class FakeLearner implements PlacementLearnerGateway {
	profileComplete = true;
	readonly unavailableSenseKeys = new Set<string>();
	readonly seeds: Array<{ learnerId: string; senseIds: string[]; now: Date }> = [];
	selfAssessment: PlacementSelfAssessment | null = {
		priors: {
			reading: { score: 172, sigma: 15 },
			use_of_english: { score: 172, sigma: 15 },
			writing: { score: 172, sigma: 15 },
			listening: { score: 172, sigma: 15 },
			speaking: { score: 172, sigma: 15 }
		},
		completedAt: new Date('2026-12-23T14:00:00Z')
	};

	async isProfileComplete(): Promise<boolean> {
		return this.profileComplete;
	}

	async seedRecognized(learnerId: string, senseIds: readonly string[], now: Date) {
		this.seeds.push({ learnerId, senseIds: [...senseIds], now });
		return { createdIds: [...senseIds], skippedSenseIds: [] };
	}

	async getSelfAssessment(): Promise<PlacementSelfAssessment | null> {
		return this.selfAssessment;
	}
}

class FakeContentDirectory implements PlacementContentDirectory {
	constructor(private readonly learnerState: FakeLearner) {}

	async currentReleaseId(): Promise<string> {
		return 'test-release';
	}

	async ensureReleaseId(): Promise<string> {
		return 'test-release';
	}

	async resolvePhaveSenseIds(refs: readonly { rank: number; sense: number }[]) {
		return refs.map((ref) => {
			const key = `${ref.rank}:${ref.sense}`;
			return this.learnerState.unavailableSenseKeys.has(key) ? null : `sense-${key}`;
		});
	}
}

/** Banco sintético H-107: 3+2+2+2+3 ítems; marcas C-03: P1=1, P2=1, P3=1, P4=2, P5=2. */
const STAGE1_ITEMS: PlacementStage1Item[] = [
	{ id: 'S1-01', part: 1, subskill: 'RUE1.TEST', examPart: 'RUE1', difficulty: 2, prompt: 'p1-a', scoreSection: 'reading', marks: 1, options: ['a', 'b', 'c', 'd'], answerIndex: 0 },
	{ id: 'S1-02', part: 1, subskill: 'RUE1.TEST', examPart: 'RUE1', difficulty: 2, prompt: 'p1-b', scoreSection: 'reading', marks: 1, options: ['a', 'b', 'c', 'd'], answerIndex: 1 },
	{ id: 'S1-03', part: 1, subskill: 'RUE1.TEST', examPart: 'RUE1', difficulty: 2, prompt: 'p1-c', scoreSection: 'reading', marks: 1, options: ['a', 'b', 'c', 'd'], answerIndex: 2 },
	{ id: 'S1-04', part: 2, subskill: 'RUE2.TEST', examPart: 'RUE2', difficulty: 1, prompt: 'p2-a', scoreSection: 'use_of_english', marks: 1, acceptedAnswers: ['had gone'] },
	{ id: 'S1-05', part: 2, subskill: 'RUE2.TEST', examPart: 'RUE2', difficulty: 2, prompt: 'p2-b', scoreSection: 'use_of_english', marks: 1, acceptedAnswers: ['would have'] },
	{ id: 'S1-06', part: 3, subskill: 'RUE3.TEST', examPart: 'RUE3', difficulty: 2, prompt: 'p3-a', scoreSection: 'use_of_english', marks: 1, acceptedAnswers: ['reluctance'] },
	{ id: 'S1-07', part: 3, subskill: 'RUE3.TEST', examPart: 'RUE3', difficulty: 2, prompt: 'p3-b', scoreSection: 'use_of_english', marks: 1, acceptedAnswers: ['unlikely'] },
	{ id: 'S1-08', part: 4, subskill: 'RUE4.TEST', examPart: 'RUE4', difficulty: 2, prompt: 'p4-a', scoreSection: 'use_of_english', marks: 2, acceptedAnswers: ['I had gone', "I'd gone"] },
	{ id: 'S1-09', part: 4, subskill: 'RUE4.TEST', examPart: 'RUE4', difficulty: 2, prompt: 'p4-b', scoreSection: 'use_of_english', marks: 2, acceptedAnswers: ['not only did she', 'not only she did'] },
	{ id: 'S1-10', part: 5, subskill: 'RUE5.TEST', examPart: 'RUE5', difficulty: 2, prompt: 'p5-a', scoreSection: 'reading', marks: 2, options: ['a', 'b', 'c', 'd'], answerIndex: 1, passageId: 'P1' },
	{ id: 'S1-11', part: 5, subskill: 'RUE5.TEST', examPart: 'RUE5', difficulty: 2, prompt: 'p5-b', scoreSection: 'reading', marks: 2, options: ['a', 'b', 'c', 'd'], answerIndex: 0, passageId: 'P1' },
	{ id: 'S1-12', part: 5, subskill: 'RUE5.TEST', examPart: 'RUE5', difficulty: 2, prompt: 'p5-c', scoreSection: 'reading', marks: 2, options: ['a', 'b', 'c', 'd'], answerIndex: 3, passageId: 'P1' }
];

const STAGE1_CONTENT: PlacementStage1Content = {
	version: 'test-v1',
	routingThreshold: 8,
	part4Instructions: 'synthetic part 4 instructions',
	items: STAGE1_ITEMS,
	passages: { P1: { id: 'P1', title: 'Synthetic passage', text: 'Synthetic passage text for Part 5.' } }
};

function stage1CorrectAnswers(): Record<string, string> {
	return {
		'S1-01': '0',
		'S1-02': '1',
		'S1-03': '2',
		'S1-04': 'had gone',
		'S1-05': 'would have',
		'S1-06': 'reluctance',
		'S1-07': 'unlikely',
		'S1-08': 'I had gone',
		'S1-09': 'not only did she',
		'S1-10': '1',
		'S1-11': '0',
		'S1-12': '3'
	};
}

const content: PlacementContentGateway = {
	async loadVocabulary(): Promise<PlacementVocabularyContent> {
		return {
			version: 'test-v1',
			test: { bands: BANDS, pseudowords: PSEUDO },
			allWords: ALL_WORDS
		};
	},
	async loadPhave(): Promise<PlacementPhaveContent> {
		return { version: 'test-v1', items: PHAVE_ITEMS };
	},
	async loadStage1(): Promise<PlacementStage1Content> {
		return STAGE1_CONTENT;
	}
};

interface Harness {
	service: AssessmentService;
	repo: FakePlacementRepository;
	learner: FakeLearner;
	seeds: FakeLearner['seeds'];
}

function harness(): Harness {
	const repo = new FakePlacementRepository();
	const learner = new FakeLearner();
	const clock: Clock = { now: () => new Date('2026-12-23T15:00:00Z') };
	let sequence = 0;
	const ids: IdGenerator = {
		next: () => `00000000-0000-7000-8000-${String(++sequence).padStart(12, '0')}`
	};
	const service = createAssessmentService({
		repository: repo,
		content,
		contentDirectory: new FakeContentDirectory(learner),
		learner,
		clock,
		ids
	});
	return { service, repo, learner, seeds: learner.seeds };
}

/** Responde las 80 palabras en el orden que sirve el load. Devuelve cuántas respondió. */
async function answerAllWords(service: AssessmentService, yesWords: readonly string[]): Promise<number> {
	const yes = new Set(yesWords);
	let answered = 0;
	for (;;) {
		const out = await service.getVocabView(LEARNER);
		expect(out.status).toBe('ok');
		if (out.status !== 'ok' || out.view.phase !== 'words') break;
		expect(out.view.progress.current).toBe(answered + 1);
		expect(out.view.progress.total).toBe(80);
		// Solo el ítem pendiente: sin pseudo ni clave.
		expect(Object.keys(out.view.item).sort()).toEqual(['id', 'kind', 'word']);
		expect(out.view.item.kind).toBe('word');
		expect(out.view.item.id).toBe(out.view.item.word);
		const result = await service.submitAnswer(LEARNER, {
			itemId: out.view.item.id,
			answer: yes.has(out.view.item.word) ? 'yes' : 'no'
		});
		expect(result).toEqual({ status: 'ok' });
		answered += 1;
		expect(answered).toBeLessThanOrEqual(80);
	}
	return answered;
}

/** Responde las 20 acepciones PHaVE; `correct` = aciertos por banda. */
async function answerAllPhrases(
	service: AssessmentService,
	correct: { band1: number; band2: number }
): Promise<void> {
	const seen = { 1: 0, 2: 0 };
	let answered = 0;
	for (;;) {
		const out = await service.getVocabView(LEARNER);
		expect(out.status).toBe('ok');
		if (out.status !== 'ok' || out.view.phase !== 'phrases') break;
		expect(out.view.progress.current).toBe(answered + 1);
		expect(out.view.progress.total).toBe(20);
		expect(Object.keys(out.view.item).sort()).toEqual([
			'context',
			'displayVerb',
			'id',
			'kind',
			'options',
			'verb'
		]);
		expect(out.view.item.kind).toBe('phrasal');
		expect(out.view.item.options).toHaveLength(4);
		expect(JSON.stringify(out.view)).not.toContain('"answer"');
		const currentItemId = out.view.item.id;
		const item = PHAVE_ITEMS.find((candidate) => candidate.id === currentItemId);
		expect(item).toBeTruthy();
		if (!item) throw new Error('item not found');
		// #192: la vista expone la forma completa; `verb` sigue siendo la base.
		expect(out.view.item.verb).toBe(item.verb);
		expect(out.view.item.displayVerb).toBe(item.displayVerb);
		const position = seen[item.band as 1 | 2];
		seen[item.band as 1 | 2] += 1;
		const limit = item.band === 1 ? correct.band1 : correct.band2;
		const chosen = position < limit ? item.answer : (item.answer + 1) % 4;
		const result = await service.submitAnswer(LEARNER, { itemId: item.id, answer: String(chosen) });
		expect(result).toEqual({ status: 'ok' });
		answered += 1;
	}
	expect(answered).toBe(20);
}

describe('H-104/H-106 · estado y flujo de la evaluación inicial', () => {
	it('perfil H-105 incompleto: primera entrada, nextStep profile y H-106 bloqueado', async () => {
		const h = harness();
		h.learner.profileComplete = false;

		const initial = await h.service.getPlacementState(LEARNER);
		expect(initial.status).toBe('not_started');
		expect(initial.nextStep).toBe('profile');
		expect(initial.currentBlock).toBe(1);
		expect(initial.completedBlocks).toBe(0);
		expect(initial.blocks[0]).toMatchObject({
			block: 1,
			status: 'not_started',
			durationMinutes: 20,
			startedAt: null,
			completedAt: null
		});
		expect(initial.steps).toEqual({
			profile: 'pending',
			vocabulary: 'pending',
			phave: 'pending',
			stage1: 'pending'
		});

		expect(await h.service.getVocabView(LEARNER)).toEqual({ status: 'profile_incomplete' });
		expect(await h.service.submitAnswer(LEARNER, { itemId: 'x', answer: 'yes' })).toEqual({
			status: 'profile_incomplete'
		});
		expect(h.repo.store.size).toBe(0);
		expect(h.seeds).toHaveLength(0);

		h.learner.profileComplete = true;
		const ready = await h.service.getPlacementState(LEARNER);
		expect(ready.status).toBe('in_progress');
		expect(ready.nextStep).toBe('vocab');
		expect(ready.completedBlocks).toBe(0);
		expect(ready.blocks[0].status).toBe('in_progress');
		expect(ready.steps).toEqual({
			profile: 'done',
			vocabulary: 'pending',
			phave: 'pending',
			stage1: 'pending'
		});
	});

	it('flujo completo: 80 palabras, 20 PHaVE (9/10 y 4/10), resultado en la misma pantalla y siembra de 13 recognized', async () => {
		const h = harness();
		const first = await h.service.getVocabView(LEARNER);
		expect(first.status).toBe('ok');
		if (first.status !== 'ok' || first.view.phase !== 'words') throw new Error('expected words');
		expect(first.view.progress).toEqual({ current: 1, total: 80 });
		// Orden determinista: dos loads seguidos devuelven el mismo ítem pendiente.
		expect(await h.service.getVocabView(LEARNER)).toEqual(first);

		// Errores de la acción: answer inválido y otro itemId → no avanza ni crea la fila.
		expect(
			await h.service.submitAnswer(LEARNER, { itemId: first.view.item.id, answer: 'maybe' })
		).toEqual({ status: 'error', error: 'invalid_answer' });
		expect(
			await h.service.submitAnswer(LEARNER, { itemId: 'not-current', answer: 'yes' })
		).toEqual({ status: 'error', error: 'stale_item' });
		expect(h.repo.store.size).toBe(0);

		const yesWords = [...BANDS.flatMap((band) => band.words.slice(0, 5)), ...PSEUDO.slice(0, 5)];
		const yesSet = new Set(yesWords);
		const firstWord = first.view.item.id;
		expect(
			await h.service.submitAnswer(LEARNER, {
				itemId: first.view.item.id,
				answer: yesSet.has(firstWord) ? 'yes' : 'no'
			})
		).toEqual({ status: 'ok' });
		// Repetir la misma palabra ya respondida → stale_item.
		expect(
			await h.service.submitAnswer(LEARNER, { itemId: first.view.item.id, answer: 'yes' })
		).toEqual({ status: 'error', error: 'stale_item' });

		// La fila del bloque 1 nace en la primera respuesta válida.
		const mid = await h.service.getPlacementState(LEARNER);
		expect(mid.status).toBe('in_progress');
		expect(mid.nextStep).toBe('vocab');
		expect(mid.completedBlocks).toBe(0);
		expect(mid.blocks[0].status).toBe('in_progress');
		expect(mid.blocks[0].startedAt).toBe('2026-12-23T15:00:00.000Z');
		expect(h.repo.store.get(`${LEARNER}:1`)?.contentReleaseId).toBe('test-release');

		// Completar las palabras restantes (la primera ya se respondió).
		let answered = 1;
		for (;;) {
			const out = await h.service.getVocabView(LEARNER);
			if (out.status !== 'ok' || out.view.phase !== 'words') break;
			const word = out.view.item.word;
			expect(
				await h.service.submitAnswer(LEARNER, {
					itemId: out.view.item.id,
					answer: yesSet.has(word) ? 'yes' : 'no'
				})
			).toEqual({ status: 'ok' });
			answered += 1;
		}
		expect(answered).toBe(80);

		// f = 5/20 = 0,25 (fiable), h = 0,5 por banda → p = (0,5 − 0,25)/(1 − 0,25) = 1/3.
		const afterWords = await h.service.getPlacementResult(LEARNER);
		expect(afterWords?.vocabulary).toBeTruthy();
		expect(afterWords?.vocabulary?.f).toBe(0.25);
		expect(afterWords?.vocabulary?.unreliable).toBe(false);
		expect(afterWords?.vocabulary?.estimatedSize).toBe(Math.round((1 / 3) * 10000));
		expect(afterWords?.vocabulary?.range).toEqual({
			lo: Math.round(Math.round((1 / 3) * 10000) * 0.85),
			hi: Math.round(Math.round((1 / 3) * 10000) * 1.15)
		});
		expect(afterWords?.phave).toBeUndefined();
		expect(h.seeds).toHaveLength(0);

		const phrases = await h.service.getVocabView(LEARNER);
		expect(phrases.status).toBe('ok');
		if (phrases.status !== 'ok' || phrases.view.phase !== 'phrases') throw new Error('expected phrases');
		expect(phrases.view.progress).toEqual({ current: 1, total: 20 });

		// Errores en fase PHaVE: opción fuera de rango y opción de otro ítem.
		expect(
			await h.service.submitAnswer(LEARNER, { itemId: phrases.view.item.id, answer: '4' })
		).toEqual({ status: 'error', error: 'invalid_answer' });
		expect(
			await h.service.submitAnswer(LEARNER, { itemId: 'PV-99', answer: '0' })
		).toEqual({ status: 'error', error: 'stale_item' });

		await answerAllPhrases(h.service, { band1: 9, band2: 4 });

		const resultView = await h.service.getVocabView(LEARNER);
		expect(resultView.status).toBe('ok');
		if (resultView.status !== 'ok' || resultView.view.phase !== 'result') throw new Error('expected result');
		expect(resultView.view.result).toEqual({
			range: {
				min: afterWords!.vocabulary!.range.lo,
				max: afterWords!.vocabulary!.range.hi
			},
			reliable: true,
			phaveBand: 2
		});
		expect(Object.keys(resultView.view.result.range).sort()).toEqual(['max', 'min']);

		const stored = await h.service.getPlacementResult(LEARNER);
		expect(stored?.phave?.initialBand).toBe(2);
		expect(stored?.phave?.recognizedCount).toBe(13);
		expect(stored?.phave?.bands).toEqual([
			{ band: 1, known: 9, total: 10 },
			{ band: 2, known: 4, total: 10 }
		]);
		expect(stored?.phave?.recognizedItemIds).toHaveLength(13);

		// Siembra: una llamada, 13 sentidos únicos, en el instante del último answer.
		expect(h.seeds).toHaveLength(1);
		expect(h.seeds[0]!.learnerId).toBe(LEARNER);
		expect(h.seeds[0]!.now.toISOString()).toBe('2026-12-23T15:00:00.000Z');
		expect(h.seeds[0]!.senseIds).toHaveLength(13);
		expect(new Set(h.seeds[0]!.senseIds).size).toBe(13);
		expect(h.seeds[0]!.senseIds.every((senseId) => senseId.startsWith('sense-'))).toBe(true);

		// Tras H-106 el bloque 1 sigue en curso: falta la etapa 1 (H-107).
		const finalState = await h.service.getPlacementState(LEARNER);
		expect(finalState.status).toBe('in_progress');
		expect(finalState.completedBlocks).toBe(0);
		expect(finalState.nextStep).toBe('stage1');
		expect(finalState.blocks[0].status).toBe('in_progress');
		expect(finalState.steps).toEqual({
			profile: 'done',
			vocabulary: 'done',
			phave: 'done',
			stage1: 'pending'
		});

		// Repetir una respuesta con el test completado: ok idempotente, sin nueva siembra.
		expect(await h.service.submitAnswer(LEARNER, { itemId: 'PV-01', answer: '0' })).toEqual({
			status: 'ok'
		});
		expect(h.seeds).toHaveLength(1);
		const again = await h.service.getVocabView(LEARNER);
		expect(again.status).toBe('ok');
	});

	it('6/20 pseudopalabras (f=0,30): estimación poco fiable, rango ±30 % y banda PHaVE 3 si ambas bandas pasan', async () => {
		const h = harness();
		const yesWords = [...BANDS.flatMap((band) => band.words.slice(0, 6)), ...PSEUDO.slice(0, 6)];
		expect(await answerAllWords(h.service, yesWords)).toBe(80);

		const afterWords = await h.service.getPlacementResult(LEARNER);
		const vocabulary = afterWords?.vocabulary;
		expect(vocabulary?.f).toBe(0.3);
		expect(vocabulary?.unreliable).toBe(true);
		expect(vocabulary?.estimatedSize).toBe(Math.round(((0.6 - 0.3) / 0.7) * 10000));
		expect(vocabulary?.range).toEqual({
			lo: Math.round(vocabulary!.estimatedSize * 0.7),
			hi: Math.min(10000, Math.round(vocabulary!.estimatedSize * 1.3))
		});

		await answerAllPhrases(h.service, { band1: 10, band2: 10 });
		const view = await h.service.getVocabView(LEARNER);
		expect(view.status).toBe('ok');
		if (view.status !== 'ok' || view.view.phase !== 'result') throw new Error('expected result');
		expect(view.view.result.reliable).toBe(false);
		expect(view.view.result.phaveBand).toBe(3);
		expect(h.seeds).toHaveLength(1);
		expect(h.seeds[0]!.senseIds).toHaveLength(20);
		expect(h.seeds[0]!.senseIds).toHaveLength(new Set(h.seeds[0]!.senseIds).size);
	});

	it('acepción PHaVE sin importar en content: error unknown sin persistir la última respuesta; reintento idempotente', async () => {
		const h = harness();
		expect(await answerAllWords(h.service, [])).toBe(80);
		h.learner.unavailableSenseKeys.add('1:1');

		// Responder las 20 correctamente: las 19 primeras persisten; la última falla al sembrar.
		for (let i = 0; i < 20; i += 1) {
			const out = await h.service.getVocabView(LEARNER);
			if (out.status !== 'ok' || out.view.phase !== 'phrases') throw new Error('expected phrases');
			const currentItemId = out.view.item.id;
			const item = PHAVE_ITEMS.find((candidate) => candidate.id === currentItemId);
			if (!item) throw new Error('item not found');
			const result = await h.service.submitAnswer(LEARNER, {
				itemId: item.id,
				answer: String(item.answer)
			});
			if (i === 19) {
				expect(result).toEqual({ status: 'error', error: 'unknown' });
			} else {
				expect(result).toEqual({ status: 'ok' });
			}
		}
		expect(h.seeds).toHaveLength(0);
		const stuck = await h.service.getVocabView(LEARNER);
		expect(stuck.status).toBe('ok');
		if (stuck.status !== 'ok') throw new Error('expected view');
		expect(stuck.view.phase).toBe('phrases');
		if (stuck.view.phase === 'phrases') expect(stuck.view.progress.current).toBe(20);
		const beforeRetry = await h.service.getPlacementState(LEARNER);
		expect(beforeRetry.steps.phave).toBe('pending');
		expect(beforeRetry.nextStep).toBe('vocab');

		// Con la acepción ya importada, el reintento completa y siembra los 20.
		h.learner.unavailableSenseKeys.clear();
		const retryView = await h.service.getVocabView(LEARNER);
		if (retryView.status !== 'ok' || retryView.view.phase !== 'phrases') throw new Error('expected phrases');
		const retryItemId = retryView.view.item.id;
		const lastItem = PHAVE_ITEMS.find((candidate) => candidate.id === retryItemId);
		if (!lastItem) throw new Error('item not found');
		expect(
			await h.service.submitAnswer(LEARNER, {
				itemId: lastItem.id,
				answer: String(lastItem.answer)
			})
		).toEqual({ status: 'ok' });
		expect(h.seeds).toHaveLength(1);
		expect(h.seeds[0]!.senseIds).toHaveLength(20);
		const done = await h.service.getVocabView(LEARNER);
		expect(done.status).toBe('ok');
		if (done.status === 'ok') expect(done.view.phase).toBe('result');
	});
});

/* ------------------------------------------------------------------------- */
/* H-107 / H-108 · etapa 1 y estimaciones                                     */
/* ------------------------------------------------------------------------- */

/** Completa H-106 (sin reconocer ninguna acepción) para poder entrar en la etapa 1. */
async function prepareForStage1(service: AssessmentService): Promise<void> {
	expect(await answerAllWords(service, [])).toBe(80);
	await answerAllPhrases(service, { band1: 0, band2: 0 });
}

/**
 * Responde la etapa 1 en el orden que sirve el load, hasta completarla o hasta
 * `max` respuestas. `answers` debe traer una respuesta para cada ítem.
 */
async function answerStage1All(
	service: AssessmentService,
	answers: Record<string, string>,
	options: { max?: number } = {}
): Promise<{ answered: number; completed: boolean }> {
	let answered = 0;
	for (;;) {
		if (options.max !== undefined && answered >= options.max) {
			return { answered, completed: false };
		}
		const out = await service.getStage1View(LEARNER);
		if (out.status === 'completed') return { answered, completed: true };
		if (out.status !== 'ok') throw new Error(`stage1 view status ${out.status}`);
		const itemId = out.view.item.id;
		const isLast = out.view.progress.current === out.view.progress.total;
		const outcome = await service.submitStage1Answer(LEARNER, {
			itemId,
			answer: answers[itemId] ?? ''
		});
		if (outcome.status !== 'ok') throw new Error(`stage1 answer failed: ${JSON.stringify(outcome)}`);
		expect(outcome.completed).toBe(isLast);
		answered += 1;
	}
}

describe('H-107/H-108 · etapa 1, siembra de estimaciones y estado', () => {
	it('acceso: sin perfil → profile_incomplete; sin H-106 → prerequisites_incomplete; con H-106 → ok', async () => {
		const h = harness();
		h.learner.profileComplete = false;
		expect(await h.service.getStage1View(LEARNER)).toEqual({ status: 'profile_incomplete' });
		expect(await h.service.submitStage1Answer(LEARNER, { itemId: 'S1-01', answer: '0' })).toEqual({
			status: 'profile_incomplete'
		});

		h.learner.profileComplete = true;
		expect(await h.service.getStage1View(LEARNER)).toEqual({ status: 'prerequisites_incomplete' });
		expect(await h.service.submitStage1Answer(LEARNER, { itemId: 'S1-01', answer: '0' })).toEqual({
			status: 'prerequisites_incomplete'
		});

		await prepareForStage1(h.service);
		const view = await h.service.getStage1View(LEARNER);
		expect(view.status).toBe('ok');
		if (view.status !== 'ok') throw new Error('expected view');
		expect(view.view.progress).toEqual({ current: 1, total: 12 });
		expect(view.view.item).toEqual({
			id: 'S1-01',
			part: 1,
			kind: 'choice',
			prompt: 'p1-a',
			passage: null,
			options: ['a', 'b', 'c', 'd'],
			instructions: null
		});
		// Sin claves en la vista.
		expect(JSON.stringify(view.view)).not.toMatch(/"(answer|answerIndex|answer_text|acceptedAnswers|explanation)"/);
	});

	it('retoma en la pregunta 7, respuestas abiertas normalizadas, errores y 8/12 → ruta difícil + estimaciones', async () => {
		const h = harness();
		await prepareForStage1(h.service);
		const correct = stage1CorrectAnswers();

		// Primeras 6 preguntas correctas (S1-01..S1-06).
		const firstSix = await answerStage1All(
			h.service,
			{ ...correct, 'S1-08': "I'D  GONE" },
			{ max: 6 }
		);
		expect(firstSix).toEqual({ answered: 6, completed: false });

		const view = await h.service.getStage1View(LEARNER);
		expect(view.status).toBe('ok');
		if (view.status !== 'ok') throw new Error('expected view');
		expect(view.view.progress).toEqual({ current: 7, total: 12 });
		expect(view.view.item.id).toBe('S1-07');
		expect(view.view.item.kind).toBe('open');
		expect(view.view.item.options).toBeNull();

		// Guardado por respuesta: las 6 anteriores están en la fila y el bloque sigue en curso.
		const sessionMid = h.repo.store.get(`${LEARNER}:1`)!;
		expect(Object.keys(sessionMid.result?.stage1?.answers ?? {})).toHaveLength(6);
		expect(sessionMid.status).toBe('in_progress');
		const midState = await h.service.getPlacementState(LEARNER);
		expect(midState.completedBlocks).toBe(0);
		expect(midState.nextStep).toBe('stage1');
		expect(midState.steps.stage1).toBe('pending');

		// Errores: otro ítem / repetir respondido → stale_item; abierta vacía → invalid_answer.
		expect(await h.service.submitStage1Answer(LEARNER, { itemId: 'S1-06', answer: 'reluctance' })).toEqual({
			status: 'error',
			error: 'stale_item'
		});
		expect(await h.service.submitStage1Answer(LEARNER, { itemId: 'S1-08', answer: 'I had gone' })).toEqual({
			status: 'error',
			error: 'stale_item'
		});
		expect(await h.service.submitStage1Answer(LEARNER, { itemId: 'S1-07', answer: '   ' })).toEqual({
			status: 'error',
			error: 'invalid_answer'
		});

		// S1-07 correcta; S1-08 correcta con contracción; S1-09 incorrecta (sin parcial).
		// Luego Part 5: S1-10, S1-11 y S1-12 incorrectas → 8/12 ítems correctos.
		const rest = await answerStage1All(h.service, {
			...correct,
			'S1-08': "I'D  GONE",
			'S1-09': 'not only she did go',
			'S1-10': '3',
			'S1-11': '2',
			'S1-12': '0'
		});
		expect(rest).toEqual({ answered: 6, completed: true });

		// Al llegar a Part 5 el load mostraba pasaje; Part 4 mostraba instrucciones.
		const result = await h.service.getPlacementResult(LEARNER);
		expect(result?.stage1).toMatchObject({
			correct: 8,
			total: 12,
			route: 'hard',
			sections: {
				reading: { correctItems: 3, totalItems: 6, marksEarned: 3, marksPossible: 9 },
				use_of_english: { correctItems: 5, totalItems: 6, marksEarned: 6, marksPossible: 8 }
			}
		});
		const stage1 = result?.stage1;
		if (!stage1 || !('route' in stage1)) throw new Error('expected completed stage1');
		expect(stage1.answers['S1-08']).toMatchObject({
			answer: "I'D  GONE",
			correct: true,
			examPart: 'RUE4',
			subskill: 'RUE4.TEST'
		});
		expect(stage1.answers['S1-09']).toMatchObject({ correct: false, examPart: 'RUE4' });
		expect(stage1.answers['S1-10']).toMatchObject({ answer: '3', correct: false, examPart: 'RUE5' });
		expect(stage1.completedAt).toBe('2026-12-23T15:00:00.000Z');

		// Fila del bloque: completada, ruta etapa 2 y fin; estimaciones/observaciones guardadas.
		const session = h.repo.store.get(`${LEARNER}:1`)!;
		expect(session.status).toBe('completed');
		expect(session.stage2Route).toBe('hard');
		expect(session.completedAt?.toISOString()).toBe('2026-12-23T15:00:00.000Z');
		expect(h.repo.observations).toHaveLength(7); // 5 autoevaluación + 2 etapa 1 (R/UoE)
		expect(h.repo.estimates).toHaveLength(5);
		expect(h.repo.estimates.every((estimate) => estimate.computedAt.toISOString() === '2026-12-23T15:00:00.000Z')).toBe(true);

		// Vista y acción tras completar.
		expect(await h.service.getStage1View(LEARNER)).toEqual({ status: 'completed' });
		expect(await h.service.submitStage1Answer(LEARNER, { itemId: 'S1-12', answer: '3' })).toEqual({
			status: 'already_completed'
		});

		// Estado: bloque 1 completo, CTA al resultado, evaluación global en curso.
		const state = await h.service.getPlacementState(LEARNER);
		expect(state.status).toBe('in_progress'); // bloques 2–3 pendientes
		expect(state.completedBlocks).toBe(1);
		expect(state.nextStep).toBe('result');
		expect(state.currentBlock).toBe(2);
		expect(state.blocks[0]).toMatchObject({
			block: 1,
			status: 'completed',
			stage2Route: 'hard',
			completedAt: '2026-12-23T15:00:00.000Z'
		});
		expect(state.blocks[1]?.status).toBe('not_started');
		expect(state.steps).toEqual({
			profile: 'done',
			vocabulary: 'done',
			phave: 'done',
			stage1: 'done'
		});

		// Estimaciones para planning/PlacementResult (H-108).
		const estimates = await h.service.getPlanningEstimates(LEARNER);
		expect(estimates).not.toBeNull();
		expect(estimates?.reading).toMatchObject({
			mean: 166.3,
			lo: 155,
			hi: 177.7,
			sd: 8.9,
			provisional: true,
			source: 'placement',
			modelVersion: 'estimate-v1',
			conversionVersion: 'conversion-v1',
			evidenceCount: 1,
			computedAt: '2026-12-23T15:00:00.000Z'
		});
		expect(estimates?.use_of_english).toMatchObject({
			mean: 177.2,
			lo: 165.8,
			hi: 188.6,
			provisional: true,
			source: 'placement',
			evidenceCount: 1
		});
		for (const skill of ['writing', 'listening', 'speaking'] as const) {
			expect(estimates?.[skill]).toMatchObject({
				mean: 172,
				lo: 152.8,
				hi: 191.2,
				sd: 15,
				provisional: true,
				source: 'self_assessment',
				evidenceCount: 0
			});
		}
		// Antes de completar la etapa 1 no hay estimaciones.
		expect(h.repo.observations.filter((o) => o.source === 'placement')).toHaveLength(2);
		expect(h.repo.observations.filter((o) => o.source === 'self_assessment')).toHaveLength(5);
		const placementReading = h.repo.observations.find(
			(observation) => observation.source === 'placement' && observation.skill === 'reading'
		);
		expect(placementReading).toMatchObject({
			raw: 3,
			rawMax: 9,
			scaleScore: 163.3,
			sd: 11,
			refId: session.id
		});
	});

	it('7/12 ítems correctos → ruta fácil; 6/12 no hay ruta hasta completar', async () => {
		const h = harness();
		await prepareForStage1(h.service);
		expect(await h.service.getPlanningEstimates(LEARNER)).toBeNull();

		const correct = stage1CorrectAnswers();
		// 7 correctos: fallan S1-05, S1-09, S1-10, S1-11 y S1-12.
		const outcome = await answerStage1All(h.service, {
			...correct,
			'S1-05': 'not the answer',
			'S1-09': 'not the answer',
			'S1-10': '3',
			'S1-11': '2',
			'S1-12': '0'
		});
		expect(outcome).toEqual({ answered: 12, completed: true });
		const result = await h.service.getPlacementResult(LEARNER);
		expect(result?.stage1).toMatchObject({ correct: 7, total: 12, route: 'easy' });
		const session = h.repo.store.get(`${LEARNER}:1`)!;
		expect(session.stage2Route).toBe('easy');
		const state = await h.service.getPlacementState(LEARNER);
		expect(state.nextStep).toBe('result');
		expect(state.completedBlocks).toBe(1);
		expect(await h.service.getPlanningEstimates(LEARNER)).not.toBeNull();
	});

	it('la vista muestra instrucciones en Part 4 y pasaje en Part 5, y nunca claves', async () => {
		const h = harness();
		await prepareForStage1(h.service);
		const correct = stage1CorrectAnswers();
		await answerStage1All(h.service, correct, { max: 7 });
		// El pending es S1-08 (Part 4): instrucciones del banco, sin opciones, sin claves.
		const part4 = await h.service.getStage1View(LEARNER);
		expect(part4.status).toBe('ok');
		if (part4.status !== 'ok') throw new Error('expected view');
		expect(part4.view.item).toMatchObject({
			id: 'S1-08',
			part: 4,
			kind: 'open',
			passage: null,
			options: null,
			instructions: 'synthetic part 4 instructions'
		});
		expect(await h.service.submitStage1Answer(LEARNER, { itemId: 'S1-08', answer: correct['S1-08']! })).toEqual({
			status: 'ok',
			completed: false
		});
		expect(await h.service.submitStage1Answer(LEARNER, { itemId: 'S1-09', answer: correct['S1-09']! })).toEqual({
			status: 'ok',
			completed: false
		});
		// El pending es S1-10 (Part 5): pasaje resuelto con título + texto.
		const part5 = await h.service.getStage1View(LEARNER);
		expect(part5.status).toBe('ok');
		if (part5.status !== 'ok') throw new Error('expected view');
		expect(part5.view.item).toMatchObject({
			id: 'S1-10',
			part: 5,
			kind: 'choice',
			passage: 'Synthetic passage\n\nSynthetic passage text for Part 5.',
			instructions: null
		});
		expect(part5.view.item.options).toEqual(['a', 'b', 'c', 'd']);
		expect(JSON.stringify(part5.view)).not.toMatch(
			/"(answer|answerIndex|answer_text|acceptedAnswers|explanation)"/i
		);
	});
});

/* ------------------------------------------------------------------------- */
/* #192 · forma a mostrar del verbo PHaVE y sesiones 1.0.0                   */
/* ------------------------------------------------------------------------- */

describe('#192 · PHaVE: displayVerb en la vista y resultados 1.0.0 sin recalcular', () => {
	it('la fase phrases expone verb base + displayVerb (forma completa) y nunca answer', async () => {
		const h = harness();
		await answerAllWords(h.service, []);
		const first = await h.service.getVocabView(LEARNER);
		expect(first.status).toBe('ok');
		if (first.status !== 'ok' || first.view.phase !== 'phrases') throw new Error('expected phrases');
		expect(first.view.item.id).toBe('PV-01');
		expect(first.view.item.verb).toBe('verb-1');
		expect(first.view.item.displayVerb).toBe('verb-1');

		// PV-02 es el ítem sintético con forma de 3 palabras: el encabezado usa la completa.
		expect(await h.service.submitAnswer(LEARNER, { itemId: 'PV-01', answer: '0' })).toEqual({
			status: 'ok'
		});
		const second = await h.service.getVocabView(LEARNER);
		expect(second.status).toBe('ok');
		if (second.status !== 'ok' || second.view.phase !== 'phrases') throw new Error('expected phrases');
		expect(second.view.item.id).toBe('PV-02');
		expect(second.view.item.verb).toBe('verb-2');
		expect(second.view.item.displayVerb).toBe('verb-2 extra');
		expect(JSON.stringify(second.view)).not.toMatch(
			/"(answer|answerIndex|acceptedAnswers|explanation)"/i
		);
	});

	it('sesión H-106 completada con banco 1.0.0: resultado y vista no se recalculan con el banco 1.1.0', async () => {
		const h = harness();
		await answerAllWords(h.service, []);
		await answerAllPhrases(h.service, { band1: 10, band2: 10 });

		const resultBefore = await h.service.getPlacementResult(LEARNER);
		const viewBefore = await h.service.getVocabView(LEARNER);
		const storedBefore = structuredClone(h.repo.store.get(`${LEARNER}:1`)!.result);
		expect(resultBefore?.phave?.initialBand).toBe(3);

		// Nuevo banco 1.1.0: cambia la forma a mostrar; no debe re-puntuar ni re-sembrar.
		const updatedPhave: PlacementPhaveContent = {
			version: 'test-v1.1.0',
			items: PHAVE_ITEMS.map((item) => ({
				...item,
				displayVerb: `${item.verb} extra`
			}))
		};
		let sequence = 500;
		const serviceWithNewBank = createAssessmentService({
			repository: h.repo,
			content: {
				loadVocabulary: () => content.loadVocabulary(),
				loadPhave: async () => updatedPhave,
				loadStage1: () => content.loadStage1()
			},
			contentDirectory: new FakeContentDirectory(h.learner),
			learner: h.learner,
			clock: { now: () => new Date('2026-12-23T16:00:00Z') },
			ids: {
				next: () => `00000000-0000-7000-8000-${String(++sequence).padStart(12, '0')}`
			}
		});

		const viewAfter = await serviceWithNewBank.getVocabView(LEARNER);
		const resultAfter = await serviceWithNewBank.getPlacementResult(LEARNER);
		expect(viewAfter).toEqual(viewBefore); // fase result: se lee lo guardado
		expect(resultAfter).toEqual(resultBefore);
		expect(h.repo.store.get(`${LEARNER}:1`)!.result).toEqual(storedBefore);
		expect(h.seeds).toHaveLength(1); // no se re-siembra
	});
});

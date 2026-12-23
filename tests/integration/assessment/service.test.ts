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
	PlacementContentDirectory,
	PlacementContentGateway,
	PlacementLearnerGateway,
	PlacementPhaveContent,
	PlacementSessionRecord,
	PlacementSessionRepository,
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
}

class FakeLearner implements PlacementLearnerGateway {
	profileComplete = true;
	readonly unavailableSenseKeys = new Set<string>();
	readonly seeds: Array<{ learnerId: string; senseIds: string[]; now: Date }> = [];

	async isProfileComplete(): Promise<boolean> {
		return this.profileComplete;
	}

	async seedRecognized(learnerId: string, senseIds: readonly string[], now: Date) {
		this.seeds.push({ learnerId, senseIds: [...senseIds], now });
		return { createdIds: [...senseIds], skippedSenseIds: [] };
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
		expect(Object.keys(out.view.item).sort()).toEqual(['context', 'id', 'kind', 'options', 'verb']);
		expect(out.view.item.kind).toBe('phrasal');
		expect(out.view.item.options).toHaveLength(4);
		expect(JSON.stringify(out.view)).not.toContain('"answer"');
		const currentItemId = out.view.item.id;
		const item = PHAVE_ITEMS.find((candidate) => candidate.id === currentItemId);
		expect(item).toBeTruthy();
		if (!item) throw new Error('item not found');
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
		expect(initial.steps).toEqual({ profile: 'pending', vocabulary: 'pending', phave: 'pending' });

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
		expect(ready.steps).toEqual({ profile: 'done', vocabulary: 'pending', phave: 'pending' });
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
		expect(finalState.steps).toEqual({ profile: 'done', vocabulary: 'done', phave: 'done' });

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

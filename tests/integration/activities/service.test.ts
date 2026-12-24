/**
 * H-203 · Servicio de actividades con dobles (sin BD):
 * - creación de turno (estado/pista, lastUsed, previous, activityId determinista);
 * - envío: hechos a H-201 (`recordAttempt`), feedback, errores;
 * - intercalado (`planTurns`).
 *
 * Datos SINTÉTICOS; no se copian fichas PHaVE ni claves de content. H-201 real
 * (map-v1/FSRS) se prueba en `tests/integration/learner/**` y QA.
 */
import { describe, expect, it } from 'vitest';
import { createActivitiesFor } from '../../../src/lib/server/modules/activities/infrastructure/composition';
import type {
	PracticeContentGateway,
	PracticeLearnerGateway,
	PracticeSchedule,
	PracticeAttemptSummary,
	RecordPracticeAttemptInput,
	RecordPracticeAttemptResult
} from '../../../src/lib/server/ports/activities';
import type {
	ActivityView,
	MasteryState,
	PracticeCard,
	PracticeTrack
} from '../../../src/lib/server/modules/activities/domain/activity';

function card(
	id: string,
	form: string,
	definition: string,
	overrides: Partial<PracticeCard> & {
		accepted?: string[];
		gap?: 'full' | 'verb_only';
		sentence?: string;
		answer?: string;
		acceptedVerbs?: string[];
	} = {}
): PracticeCard {
	const {
		accepted = [form],
		gap = 'full',
		sentence = `Practice sentence with ____ for ${form}.`,
		answer = accepted[0] ?? form,
		acceptedVerbs = [form],
		...rest
	} = overrides;
	return {
		cardId: id,
		form,
		sense: 1,
		rank: 1,
		band: 1,
		definition,
		exampleContext: `Example context with ${form}.`,
		exampleOtherRegister: `Other register with ${form}.`,
		practice: {
			sentence,
			answer,
			gap,
			lemmas: accepted,
			source: 'now_you'
		},
		acceptedVerbs,
		...rest
	};
}

const GO_ON = card('PHV-T-1', 'go on', 'continue doing something', {
	sentence: 'The meeting will ____ after lunch.'
});
const SET_OFF = card('PHV-T-2', 'set off', 'start a journey', {
	sentence: 'They will ____ at dawn.'
});
const COME_UP = card('PHV-T-3', 'come up', 'be mentioned or arise', {
	sentence: 'A problem will ____ at work.'
});
const SET_OFF_B = card('PHV-T-4', 'set off', 'begin a journey', {
	sentence: 'We should ____ early.'
});
const LIBRARY = [GO_ON, SET_OFF, COME_UP, SET_OFF_B];

interface ScheduleConfig {
	learnerItemId: string;
	senseId: string | null;
	state: MasteryState;
	dueTracks: PracticeTrack[];
}

class FakeContent implements PracticeContentGateway {
	constructor(
		private readonly cards: readonly PracticeCard[],
		private readonly bySense: Readonly<Record<string, string>>
	) {}

	async listCards() {
		return this.cards;
	}

	async findCardBySenseId(senseId: string) {
		const cardId = this.bySense[senseId];
		if (!cardId) return null;
		return this.cards.find((candidate) => candidate.cardId === cardId) ?? null;
	}

	async findCardById(cardId: string) {
		return this.cards.find((candidate) => candidate.cardId === cardId) ?? null;
	}
}

class FakeLearner implements PracticeLearnerGateway {
	readonly schedules = new Map<string, ScheduleConfig>();
	readonly attempts: PracticeAttemptSummary[] = [];
	readonly calls: RecordPracticeAttemptInput[] = [];
	nextGrade: 'again' | 'hard' | 'good' | 'easy' | null = null;
	nextStateBefore: MasteryState = 'recognized';
	nextStateAfter: MasteryState = 'recognized';
	duplicate = false;

	async getSchedule(learnerId: string, learnerItemId: string): Promise<PracticeSchedule | null> {
		void learnerId;
		const config = this.schedules.get(learnerItemId);
		if (!config) return null;
		let practiceTrack: PracticeTrack | null = null;
		if (config.dueTracks.length === 1) practiceTrack = config.dueTracks[0] ?? null;
		else if (config.dueTracks.length === 2) {
			practiceTrack = config.state === 'noticed' ? 'receptive' : 'productive';
		}
		return {
			learnerItemId: config.learnerItemId,
			senseId: config.senseId,
			masteryState: config.state,
			localDay: '2026-12-23',
			dueTracks: [...config.dueTracks],
			practiceTrack
		};
	}

	async listAttempts(learnerId: string, input?: { itemIds?: readonly string[] }): Promise<PracticeAttemptSummary[]> {
		void learnerId;
		const ids = input?.itemIds ? new Set(input.itemIds) : null;
		return this.attempts
			.filter((attempt) => !ids || ids.has(attempt.learnerItemId))
			.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
	}

	async recordAttempt(learnerId: string, input: RecordPracticeAttemptInput): Promise<RecordPracticeAttemptResult> {
		void learnerId;
		this.calls.push(input);
		let grade = this.nextGrade;
		if (!grade) {
			const facts = input.result;
			if (!facts.correct) grade = 'again';
			else if (facts.minorErrorAccepted || facts.secondAttempt) grade = 'hard';
			else if (input.family === 'production' && facts.latencyMs < 8000) grade = 'easy';
			else grade = 'good';
		}
		const stateBefore = this.nextStateBefore;
		const stateAfter = this.nextStateAfter;
		return {
			duplicate: this.duplicate,
			pendingEvaluation: false,
			grade,
			stateBefore,
			stateAfter,
			stateChanged: stateBefore !== stateAfter,
			item: { id: input.learnerItemId }
		};
	}
}

interface Harness {
	service: ReturnType<typeof createActivitiesFor>;
	content: FakeContent;
	learner: FakeLearner;
}

function harness(): Harness {
	const content = new FakeContent(LIBRARY, {
		'sense-go-on': GO_ON.cardId,
		'sense-set-off': SET_OFF.cardId,
		'sense-come-up': COME_UP.cardId,
		'sense-set-off-b': SET_OFF_B.cardId
	});
	const learner = new FakeLearner();
	learner.schedules.set('li-go', {
		learnerItemId: 'li-go',
		senseId: 'sense-go-on',
		state: 'recognized',
		dueTracks: ['receptive', 'productive']
	});
	learner.schedules.set('li-set', {
		learnerItemId: 'li-set',
		senseId: 'sense-set-off',
		state: 'noticed',
		dueTracks: ['receptive']
	});
	learner.schedules.set('li-come', {
		learnerItemId: 'li-come',
		senseId: 'sense-come-up',
		state: 'noticed',
		dueTracks: ['receptive']
	});
	learner.schedules.set('li-set-b', {
		learnerItemId: 'li-set-b',
		senseId: 'sense-set-off-b',
		state: 'noticed',
		dueTracks: ['receptive']
	});
	const service = createActivitiesFor({
		content,
		learner,
		clock: { now: () => new Date('2026-12-23T15:00:00Z') }
	});
	return { service, content, learner };
}

function expectNoKeys(view: ActivityView): void {
	const json = JSON.stringify(view);
	expect(json).not.toMatch(/"(answer|answerIndex|correctIndex|form|verb|accepted|acceptedLemmas|expected|explanation|chunksCorrect)"/);
}

describe('H-203 · getPracticeActivity', () => {
	it('recognized con productiva vencida (aunque también venza receptiva) → Fill in the Blanks con pista', async () => {
		const h = harness();
		const out = await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-go' });
		expect(out.status).toBe('ok');
		if (out.status !== 'ok') throw new Error('expected activity');
		expect(out.activity.kind).toBe('fill_blanks');
		expect(out.activity.family).toBe('cued_recall');
		expect(out.activity.examTarget).toEqual({ examPart: 'RUE2', subskills: ['RUE2.FIXED'] });
		expect(out.activity.examLabel).toBe('Use of English · Part 2');
		expect(out.activity.cardId).toBe(GO_ON.cardId);
		expect(out.activity.attemptNumber).toBe(1);
		expect(out.activity.context).toContain('[[gap]]');
		expect(out.activity.hint).toBe('g_ o_');
		expect(out.activity.options).toBeNull();
		expect(out.activity.chunks).toBeNull();
		expect(out.activity.definition).toBeNull();
		expectNoKeys(out.activity);
	});

	it('activityId determinista por ítem+actividad+estado+día local; attemptNumber se refleja en la vista', async () => {
		const h = harness();
		const first = await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-go' });
		const second = await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-go' });
		if (first.status !== 'ok' || second.status !== 'ok') throw new Error('expected activity');
		expect(first.activity.id).toBe(second.activity.id);
		expect(first.turnKey).toBe(second.turnKey);
		const retry = await h.service.getPracticeActivity('learner-1', {
			learnerItemId: 'li-go',
			attemptNumber: 2
		});
		if (retry.status !== 'ok') throw new Error('expected activity');
		expect(retry.activity.id).toBe(first.activity.id);
		expect(retry.activity.attemptNumber).toBe(2);
	});

	it('noticed: Drag/MC según la usada menos recientemente; MC con contexto y 4 definiciones sin índice', async () => {
		const h = harness();
		// MC usada antes (10:00) que Drag (11:00) → la menos reciente es MC.
		h.learner.attempts.push(
			{ learnerItemId: 'li-set', activityType: 'multiple_choice', family: 'recognition', occurredAt: new Date('2026-12-23T10:00:00Z') },
			{ learnerItemId: 'li-set', activityType: 'drag_words', family: 'recognition', occurredAt: new Date('2026-12-23T11:00:00Z') }
		);
		const out = await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-set' });
		if (out.status !== 'ok') throw new Error('expected activity');
		expect(out.activity.kind).toBe('multiple_choice');
		expect(out.activity.family).toBe('recognition');
		expect(out.activity.examLabel).toBe('Use of English · Part 1');
		expect(out.activity.options).toHaveLength(4);
		expect(new Set(out.activity.options).size).toBe(4);
		expect(out.activity.options).toContain(SET_OFF.definition);
		expect(out.activity.context).toContain('set off');
		expect(out.activity.gaps).toBeNull();
		expect(out.activity.hint).toBeNull();
		expectNoKeys(out.activity);
	});

	it('noticed sin historial: Drag the Words por defecto, con huecos y banco sin marcar', async () => {
		const h = harness();
		const out = await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-set' });
		if (out.status !== 'ok') throw new Error('expected activity');
		expect(out.activity.kind).toBe('drag_words');
		expect(out.activity.context?.match(/\[\[gap\]\]/g)).toHaveLength(2);
		expect(out.activity.gaps).toBe(2);
		expect(out.activity.chunks).toContain('set');
		expect(out.activity.chunks).toContain('off');
		expectNoKeys(out.activity);
	});

	it('produced_cued: alterna fill/write por lastUsed y evita la actividad del turno anterior si hay alternativa', async () => {
		const h = harness();
		h.learner.schedules.set('li-cued', {
			learnerItemId: 'li-cued',
			senseId: 'sense-go-on',
			state: 'produced_cued',
			dueTracks: ['productive']
		});
		// fill usada a las 10:00; write a las 11:00 → fill es la menos reciente.
		h.learner.attempts.push(
			{ learnerItemId: 'li-cued', activityType: 'fill_blanks', family: 'cued_recall', occurredAt: new Date('2026-12-23T10:00:00Z') },
			{ learnerItemId: 'li-cued', activityType: 'write_definition', family: 'production', occurredAt: new Date('2026-12-23T11:00:00Z') }
		);
		const first = await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-cued' });
		if (first.status !== 'ok') throw new Error('expected activity');
		expect(first.activity.kind).toBe('fill_blanks');
		// Si el turno anterior fue fill, se elige la alternativa write.
		const second = await h.service.getPracticeActivity('learner-1', {
			learnerItemId: 'li-cued',
			previous: { kind: 'fill_blanks' }
		});
		if (second.status !== 'ok') throw new Error('expected activity');
		expect(second.activity.kind).toBe('write_definition');
	});

	it('produced_free: Write it from the definition, sin pista ni primera letra', async () => {
		const h = harness();
		h.learner.schedules.set('li-free', {
			learnerItemId: 'li-free',
			senseId: 'sense-go-on',
			state: 'produced_free',
			dueTracks: ['productive']
		});
		const out = await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-free' });
		if (out.status !== 'ok') throw new Error('expected activity');
		expect(out.activity.kind).toBe('write_definition');
		expect(out.activity.family).toBe('production');
		expect(out.activity.examLabel).toBe('Use of English · Part 4');
		expect(out.activity.definition).toBe(GO_ON.definition);
		expect(out.activity.hint).toBeNull();
		expect(out.activity.context).toBeNull();
		expect(JSON.stringify(out.activity)).not.toContain('go on');
		expectNoKeys(out.activity);
	});

	it('captured no es practicable (H-207); sin pistas vencidas tampoco; ítem inexistente → item_not_found', async () => {
		const h = harness();
		h.learner.schedules.set('li-captured', {
			learnerItemId: 'li-captured',
			senseId: 'sense-go-on',
			state: 'captured',
			dueTracks: []
		});
		expect(await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-captured' })).toEqual({
			status: 'not_practicable'
		});
		h.learner.schedules.set('li-come', {
			learnerItemId: 'li-come',
			senseId: 'sense-come-up',
			state: 'noticed',
			dueTracks: []
		});
		expect(await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-come' })).toEqual({
			status: 'not_practicable'
		});
		expect(await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-missing' })).toEqual({
			status: 'item_not_found'
		});
	});

	it('familia pedida por H-204: recognized + productiva no admite production; sí cued_recall', async () => {
		const h = harness();
		expect(
			await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-go', family: 'production' })
		).toEqual({ status: 'not_practicable' });
		const fill = await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-go', family: 'cued_recall' });
		expect(fill.status).toBe('ok');
		if (fill.status === 'ok') expect(fill.activity.kind).toBe('fill_blanks');
	});

	it('dos ítems noticed seguidos: con el previous de la sesión, el segundo es MC (no dos Drag)', async () => {
		const h = harness();
		const first = await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-set' });
		if (first.status !== 'ok') throw new Error('expected activity');
		expect(first.activity.kind).toBe('drag_words');
		const second = await h.service.getPracticeActivity('learner-1', {
			learnerItemId: 'li-come',
			previous: { kind: first.activity.kind }
		});
		if (second.status !== 'ok') throw new Error('expected activity');
		expect(second.activity.kind).toBe('multiple_choice');
		// Sin previous, cada ítem elige por su propio historial (drag por defecto).
		const withoutPrevious = await h.service.getPracticeActivity('learner-1', {
			learnerItemId: 'li-come'
		});
		if (withoutPrevious.status !== 'ok') throw new Error('expected activity');
		expect(withoutPrevious.activity.kind).toBe('drag_words');
		// H-204 también puede pasar lastUsed del ítem/sesión; se fusiona con H-201.
		const withLastUsed = await h.service.getPracticeActivity('learner-1', {
			learnerItemId: 'li-come',
			lastUsed: { drag_words: '2026-12-23T14:00:00Z' }
		});
		if (withLastUsed.status !== 'ok') throw new Error('expected activity');
		expect(withLastUsed.activity.kind).toBe('multiple_choice');
	});

	it('alias createTurn produce la misma actividad', async () => {
		const h = harness();
		const a = await h.service.getPracticeActivity('learner-1', { learnerItemId: 'li-go' });
		const b = await h.service.createTurn('learner-1', { learnerItemId: 'li-go' });
		expect(b).toEqual(a);
	});
});

describe('H-203 · submitPracticeAnswer (calificación + hechos a H-201 + feedback)', () => {
	async function turn(h: Harness, learnerItemId = 'li-go'): Promise<ActivityView> {
		const out = await h.service.getPracticeActivity('learner-1', { learnerItemId });
		if (out.status !== 'ok') throw new Error(`expected activity, got ${out.status}`);
		return out.activity;
	}

	it('Fill correcto: hechos correctos a H-201 y feedback good con expected/explanation', async () => {
		const h = harness();
		const view = await turn(h);
		const h201Before = h.learner.nextGrade;
		expect(h201Before).toBeNull();
		const out = await h.service.submitPracticeAnswer('learner-1', {
			activityId: view.id,
			attemptId: '00000000-0000-4000-8000-000000000001',
			response: '  GO   on ',
			latencyMs: 5000
		});
		expect(out.status).toBe('ok');
		if (out.status !== 'ok') throw new Error('expected ok');
		expect(out.activityId).toBe(view.id);
		expect(out.attemptId).toBe('00000000-0000-4000-8000-000000000001');
		expect(out.feedback).toMatchObject({
			correct: true,
			outcome: 'good',
			expected: 'go on',
			explanation: GO_ON.definition,
			state: 'recognized',
			movedUp: false,
			duplicate: false
		});
		expect(h.learner.calls).toHaveLength(1);
		expect(h.learner.calls[0]).toMatchObject({
			attemptId: '00000000-0000-4000-8000-000000000001',
			learnerItemId: 'li-go',
			activityType: 'fill_blanks',
			family: 'cued_recall',
			examPart: 'RUE2',
			subskillCodes: ['RUE2.FIXED'],
			response: '  GO   on ',
			result: {
				correct: true,
				latencyMs: 5000,
				hintsUsed: 0,
				secondAttempt: false,
				minorErrorAccepted: false
			}
		});
		expect(h.learner.calls[0]?.occurredAt.toISOString()).toBe('2026-12-23T15:00:00.000Z');
		// Ambas pistas vencidas y estado recognized → toca productiva; la receptiva
		// se revisa con la misma nota en H-201 (§3.3).
		expect(h.learner.calls[0]?.alsoReviewReceptive).toBe(true);
	});

	it('alsoReviewReceptive: solo cuando ambas pistas vencen y toca la productiva', async () => {
		const h = harness();
		const fillView = await turn(h); // li-go: recognized, receptive+productive vencidas
		const fillOut = await h.service.submitPracticeAnswer('learner-1', {
			activityId: fillView.id,
			attemptId: 'att-both-tracks',
			response: 'go on',
			latencyMs: 5000
		});
		if (fillOut.status !== 'ok') throw new Error('expected ok');
		expect(h.learner.calls[0]?.alsoReviewReceptive).toBe(true);

		// li-set: noticed, solo receptiva vencida → Drag; no se revisa productiva.
		const dragView = await turn(h, 'li-set');
		expect(dragView.kind).toBe('drag_words');
		const targetWords = SET_OFF.practice.answer.split(/\s+/);
		const used = new Set<number>();
		const indices = targetWords.map((word) => {
			const index = (dragView.chunks ?? []).findIndex((chunk, i) => chunk === word && !used.has(i));
			used.add(index);
			return index;
		});
		const dragOut = await h.service.submitPracticeAnswer('learner-1', {
			activityId: dragView.id,
			attemptId: 'att-one-track',
			response: JSON.stringify(indices),
			latencyMs: 5000
		});
		if (dragOut.status !== 'ok') throw new Error('expected ok');
		expect(dragOut.feedback.correct).toBe(true);
		expect(h.learner.calls[1]?.alsoReviewReceptive).toBeUndefined();
	});

	it('error formal menor (1 letra): minorErrorAccepted=true → hard, sigue siendo acierto', async () => {
		const h = harness();
		const view = await turn(h);
		const out = await h.service.submitPracticeAnswer('learner-1', {
			activityId: view.id,
			attemptId: 'att-minor',
			response: 'go onn',
			latencyMs: 5000
		});
		if (out.status !== 'ok') throw new Error('expected ok');
		expect(h.learner.calls[0]?.result).toMatchObject({
			correct: true,
			minorErrorAccepted: true
		});
		expect(out.feedback).toMatchObject({ correct: true, outcome: 'hard', expected: 'go on' });
	});

	it('incorrecto: correct=false → again y expected solo tras enviar', async () => {
		const h = harness();
		const view = await turn(h);
		expect(JSON.stringify(view)).not.toContain('go on');
		const out = await h.service.submitPracticeAnswer('learner-1', {
			activityId: view.id,
			attemptId: 'att-wrong',
			response: 'go off',
			latencyMs: 5000
		});
		if (out.status !== 'ok') throw new Error('expected ok');
		expect(h.learner.calls[0]?.result.correct).toBe(false);
		expect(out.feedback).toMatchObject({
			correct: false,
			outcome: 'again',
			expected: 'go on',
			explanation: GO_ON.definition
		});
	});

	it('Write from definition: primer intento rápido → H-201 recibe producción y devuelve easy; sin pista', async () => {
		const h = harness();
		h.learner.schedules.set('li-free', {
			learnerItemId: 'li-free',
			senseId: 'sense-set-off',
			state: 'produced_free',
			dueTracks: ['productive']
		});
		const view = await turn(h, 'li-free');
		expect(view.kind).toBe('write_definition');
		expect(view.definition).toBe(SET_OFF.definition);
		expect(view.hint).toBeNull();
		const out = await h.service.submitPracticeAnswer('learner-1', {
			activityId: view.id,
			attemptId: 'att-easy',
			response: 'Set  off',
			latencyMs: 4000,
			attemptNumber: 1
		});
		if (out.status !== 'ok') throw new Error('expected ok');
		expect(h.learner.calls[0]).toMatchObject({
			activityType: 'write_definition',
			family: 'production',
			examPart: 'RUE4',
			subskillCodes: ['RUE4.PHRV'],
			result: { correct: true, latencyMs: 4000, secondAttempt: false, minorErrorAccepted: false }
		});
		expect(out.feedback).toMatchObject({
			correct: true,
			outcome: 'easy',
			expected: 'set off',
			explanation: null
		});
	});

	it('segundo intento: secondAttempt=true → hard', async () => {
		const h = harness();
		const view = await turn(h);
		const out = await h.service.submitPracticeAnswer('learner-1', {
			activityId: view.id,
			attemptId: 'att-second',
			response: 'go on',
			latencyMs: 5000,
			attemptNumber: 2
		});
		if (out.status !== 'ok') throw new Error('expected ok');
		expect(h.learner.calls[0]?.result).toMatchObject({ correct: true, secondAttempt: true });
		expect(out.feedback.outcome).toBe('hard');
	});

	it('idempotencia/duplicado: se propaga duplicate y movedUp solo si sube de nivel', async () => {
		const h = harness();
		const view = await turn(h);
		h.learner.duplicate = true;
		h.learner.nextStateBefore = 'recognized';
		h.learner.nextStateAfter = 'produced_cued';
		const out = await h.service.submitPracticeAnswer('learner-1', {
			activityId: view.id,
			attemptId: 'att-dup',
			response: 'go on',
			latencyMs: 5000
		});
		if (out.status !== 'ok') throw new Error('expected ok');
		expect(out.feedback.duplicate).toBe(true);
		expect(out.feedback.movedUp).toBe(true);
		expect(out.feedback.state).toBe('produced_cued');
	});

	it('errores: activityId inválido, attemptId vacío, latency negativa, captured, ítem inexistente y tarjeta incoherente', async () => {
		const h = harness();
		const view = await turn(h);
		expect(
			await h.service.submitPracticeAnswer('learner-1', {
				activityId: 'no-es-un-token',
				attemptId: 'a',
				response: 'go on',
				latencyMs: 1000
			})
		).toEqual({ status: 'error', error: 'invalid_activity' });
		expect(
			await h.service.submitPracticeAnswer('learner-1', {
				activityId: view.id,
				attemptId: '   ',
				response: 'go on',
				latencyMs: 1000
			})
		).toEqual({ status: 'error', error: 'invalid_attempt' });
		expect(
			await h.service.submitPracticeAnswer('learner-1', {
				activityId: view.id,
				attemptId: 'att-lat',
				response: 'go on',
				latencyMs: -1
			})
		).toEqual({ status: 'error', error: 'invalid_answer' });

		// Tarjeta del ítem cambia entre el load y el submit → token incoherente.
		h.learner.schedules.set('li-go', {
			learnerItemId: 'li-go',
			senseId: 'sense-come-up',
			state: 'recognized',
			dueTracks: ['receptive', 'productive']
		});
		expect(
			await h.service.submitPracticeAnswer('learner-1', {
				activityId: view.id,
				attemptId: 'att-card',
				response: 'go on',
				latencyMs: 1000
			})
		).toEqual({ status: 'error', error: 'invalid_activity' });

		h.learner.schedules.set('li-go', {
			learnerItemId: 'li-go',
			senseId: 'sense-go-on',
			state: 'captured',
			dueTracks: []
		});
		expect(
			await h.service.submitPracticeAnswer('learner-1', {
				activityId: view.id,
				attemptId: 'att-cap',
				response: 'go on',
				latencyMs: 1000
			})
		).toEqual({ status: 'error', error: 'not_practicable' });

		h.learner.schedules.delete('li-go');
		expect(
			await h.service.submitPracticeAnswer('learner-1', {
				activityId: view.id,
				attemptId: 'att-missing',
				response: 'go on',
				latencyMs: 1000
			})
		).toEqual({ status: 'error', error: 'item_not_found' });
	});

	it('alias submitAnswer se comporta igual', async () => {
		const h = harness();
		const view = await turn(h);
		const out = await h.service.submitAnswer('learner-1', {
			activityId: view.id,
			attemptId: 'att-alias',
			response: 'go on',
			latencyMs: 5000
		});
		expect(out.status).toBe('ok');
	});
});

describe('H-203 · planTurns (intercalado)', () => {
	it('alterna actividad entre fill, drag y MC en una cola de 3 ítems', async () => {
		const h = harness();
		const views = await h.service.planTurns('learner-1', {
			items: [{ learnerItemId: 'li-go' }, { learnerItemId: 'li-set' }, { learnerItemId: 'li-come' }]
		});
		expect(views).toHaveLength(3);
		// fill (li-go) → drag (li-set, la anterior era fill) → MC (li-come, la anterior era drag)
		expect(views.map((view) => view.kind)).toEqual(['fill_blanks', 'drag_words', 'multiple_choice']);
		expect(views.map((view) => view.cardId)).toEqual([GO_ON.cardId, SET_OFF.cardId, COME_UP.cardId]);
		for (let i = 1; i < views.length; i += 1) {
			expect(views[i]?.kind).not.toBe(views[i - 1]?.kind);
		}
	});

	it('mismo verbo en dos turnos: si no hay alternativa, ambos salen (mejor orden posible)', async () => {
		const h = harness();
		const views = await h.service.planTurns('learner-1', {
			items: [{ learnerItemId: 'li-set' }, { learnerItemId: 'li-set-b' }]
		});
		expect(views).toHaveLength(2);
		expect(new Set(views.map((view) => view.cardId))).toEqual(
			new Set([SET_OFF.cardId, SET_OFF_B.cardId])
		);
		expect(new Set(views.map((view) => view.kind)).size).toBe(2);
	});

	it('coloca primero una actividad distinta si el turno anterior lo pide y hay alternativa', async () => {
		const h = harness();
		const views = await h.service.planTurns('learner-1', {
			items: [{ learnerItemId: 'li-come' }, { learnerItemId: 'li-set' }],
			previous: { kind: 'multiple_choice' }
		});
		expect(views).toHaveLength(2);
		// li-come: anterior MC → drag (evita MC); li-set: anterior drag → MC;
		// el primer turno no repite la actividad anterior si hay alternativa.
		expect(views[0]?.kind).not.toBe('multiple_choice');
		expect(views.map((view) => view.kind)).toEqual(['drag_words', 'multiple_choice']);
	});
});

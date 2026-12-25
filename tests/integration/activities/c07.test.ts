/**
 * H-305 · activities C-07 (`frame_recognition` / `structure_recognition`):
 * MC de reconocimiento (familia recognition) con `recognitionItem` de content.
 * - Vista antes de responder: SOLO `prompt`, `options[4]`, `instruction`
 *   kind-specific, `c07Id`, `itemType`, `kind`, `cardId:null`, `examLabel`/
 *   `examTarget`; nunca correctIndex/example/note/commonError/use/register/
 *   name/pattern/frame/explanation ni `correct`/`expected`.
 * - `?/answer` califica índice 0..3, registra Attempt (H-201) con
 *   activityType C-07/familia recognition y devuelve feedback con correcta +
 *   example + explanation + note/commonError + use/register + name/pattern.
 * - `null` de content → `not_practicable`; offline C-07 → `not_practicable`;
 *   `recognized` con receptiva vencida sirve reconocimiento (no sube estado);
 *   pista productiva → `not_practicable` (sin producción C-07 en H-305).
 */
import { describe, expect, it } from 'vitest';
import {
	createActivitiesService,
	type ActivitiesService
} from '../../../src/lib/server/modules/activities/application/service';
import type {
	PracticeC07Item,
	PracticeContentGateway,
	PracticeLearnerGateway,
	PracticeSchedule,
	RecordPracticeAttemptInput,
	RecordPracticeAttemptResult
} from '../../../src/lib/server/ports/activities';

const NOW = new Date('2026-03-02T15:00:00.000Z');

const FRAME_ITEM: PracticeC07Item = {
	itemType: 'frame',
	kind: 'frame_recognition',
	c07Id: 'fr-concession-1',
	cardId: null,
	senseId: '11111111-1111-4111-8111-111111111111',
	structureId: null,
	itemId: '22222222-2222-4222-8222-222222222222',
	prompt: 'Concede a point before arguing',
	options: ['Although it rained, we went out.', 'Granted, the plan is costly; it is still needed.', 'The plan is costly and it is needed.', 'Because it rained, we stayed in.'],
	correctIndex: 1,
	correctOption: 'Granted, the plan is costly; it is still needed.',
	example: 'Granted, the plan is expensive; it is necessary.',
	explanation: 'Use Granted to concede a point before arguing against it.',
	frame: 'Granted, …',
	name: null,
	pattern: null,
	functionId: 'concession',
	functionLabel: 'Concede a point before arguing',
	note: 'Concede first, then argue.',
	commonError: null,
	use: ['essay', 'speaking'],
	register: ['neutral'],
	examTarget: { part: 'RUE1', subskills: ['RUE1.PHRV'] }
};

const STRUCTURE_ITEM: PracticeC07Item = {
	itemType: 'structure',
	kind: 'structure_recognition',
	c07Id: 'GS.COH.REF',
	cardId: null,
	senseId: null,
	structureId: '33333333-3333-4333-8333-333333333333',
	itemId: null,
	prompt: 'Reference: summary nouns and the former / the latter: this/these + summary noun · the former / the latter',
	options: [
		'This approach has reduced traffic.',
		'The approach reduced traffic.',
		'Approach reduced traffic.',
		'Reduced traffic approach.'
	],
	correctIndex: 0,
	correctOption: 'This approach has reduced traffic.',
	example: 'This approach has reduced traffic.',
	explanation: 'Use a summary noun with this/these to refer back.',
	frame: null,
	name: 'Reference: summary nouns and the former / the latter',
	pattern: 'this/these + summary noun · the former / the latter · such + noun',
	functionId: null,
	functionLabel: null,
	note: null,
	commonError: 'Do not use a bare noun without a determiner.',
	use: [],
	register: ['formal'],
	examTarget: { part: 'RUE1', subskills: ['RUE1.PHRV'] }
};

interface Harness {
	service: ActivitiesService;
	schedule: PracticeSchedule;
	attempts: RecordPracticeAttemptInput[];
	setSchedule(patch: Partial<PracticeSchedule>): void;
}

function harness(initial: Partial<PracticeSchedule> = {}): Harness {
	const state: { schedule: PracticeSchedule } = {
		schedule: {
			learnerItemId: '44444444-4444-4444-8444-444444444444',
			senseId: FRAME_ITEM.senseId,
			structureId: null,
			masteryState: 'noticed',
			localDay: '2026-03-02',
			dueTracks: ['receptive'],
			practiceTrack: 'receptive',
			...initial
		}
	};
	const attempts: RecordPracticeAttemptInput[] = [];
	const learner: PracticeLearnerGateway = {
		async getSchedule() {
			return state.schedule;
		},
		async listAttempts() {
			return [];
		},
		async recordAttempt(_learnerId, input): Promise<RecordPracticeAttemptResult> {
			attempts.push(input);
			const correct = input.result.correct;
			return {
				duplicate: false,
				pendingEvaluation: false,
				grade: correct ? 'good' : 'again',
				stateBefore: state.schedule.masteryState,
				stateAfter: correct && state.schedule.masteryState === 'noticed' ? 'recognized' : state.schedule.masteryState,
				stateChanged: correct && state.schedule.masteryState === 'noticed',
				item: { id: state.schedule.learnerItemId }
			};
		}
	};
	const content: PracticeContentGateway = {
		async listCards() {
			return [];
		},
		async findCardBySenseId() {
			return null;
		},
		async findCardById() {
			return null;
		},
		async recognitionItem(input) {
			if (input.itemType === 'structure' && input.structureId === STRUCTURE_ITEM.structureId) {
				return STRUCTURE_ITEM;
			}
			if (input.itemType === 'frame' && input.senseId === FRAME_ITEM.senseId) {
				return FRAME_ITEM;
			}
			return null;
		}
	};
	const service = createActivitiesService({ content, learner, clock: { now: () => NOW } });
	return {
		service,
		attempts,
		get schedule() {
			return state.schedule;
		},
		setSchedule(patch) {
			state.schedule = { ...state.schedule, ...patch };
		}
	};
}

const LEARNER = '55555555-5555-4555-8555-555555555555';

describe('H-305 · activities C-07: frame_recognition', () => {
	it('vista antes de responder: solo prompt/options[4]/instruction/c07Id/itemType/kind/cardId:null/exam*; sin claves ni feedback', async () => {
		const h = harness();
		const outcome = await h.service.getPracticeActivity(LEARNER, {
			learnerItemId: h.schedule.learnerItemId,
			itemType: 'frame',
			senseId: FRAME_ITEM.senseId
		});
		expect(outcome.status).toBe('ok');
		if (outcome.status !== 'ok') return;
		const activity = outcome.activity;
		expect(activity).toMatchObject({
			learnerItemId: h.schedule.learnerItemId,
			kind: 'frame_recognition',
			family: 'recognition',
			state: 'noticed',
			cardId: null,
			itemType: 'frame',
			c07Id: FRAME_ITEM.c07Id,
			instruction: 'Choose the frame that fits.',
			prompt: FRAME_ITEM.prompt,
			options: FRAME_ITEM.options,
			context: null,
			definition: null,
			hint: null,
			chunks: null,
			gaps: null,
			examTarget: { examPart: 'RUE1', subskills: ['RUE1.PHRV'] }
		});
		// La respuesta correcta y el feedback NO viajan antes de responder: no
		// deben existir como claves (ni `correct`/`expected`/`explanation`...).
		const keys = Object.keys(activity);
		for (const forbidden of [
			'correctIndex',
			'correctOption',
			'expected',
			'explanation',
			'example',
			'note',
			'commonError',
			'use',
			'register',
			'name',
			'pattern',
			'frame',
			'correct'
		]) {
			expect(keys, forbidden).not.toContain(forbidden);
		}
		// La opción correcta es una de las 4, sin marca.
		expect(activity.options).toContain(FRAME_ITEM.correctOption);
		expect(activity.options).toHaveLength(4);
	});

	it('?/answer correcto: feedback con correcta + example/explanation/note/use/register; intento C-07 recognition', async () => {
		const h = harness();
		const outcome = await h.service.getPracticeActivity(LEARNER, {
			learnerItemId: h.schedule.learnerItemId
		});
		if (outcome.status !== 'ok') throw new Error('expected activity');
		const answer = await h.service.submitPracticeAnswer(LEARNER, {
			activityId: outcome.activity.id,
			attemptId: '66666666-6666-4666-8666-666666666666',
			response: String(FRAME_ITEM.correctIndex),
			latencyMs: 1200,
			attemptNumber: 1
		});
		expect(answer.status).toBe('ok');
		if (answer.status !== 'ok') return;
		expect(answer.feedback).toMatchObject({
			correct: true,
			outcome: 'good',
			expected: FRAME_ITEM.correctOption,
			explanation: FRAME_ITEM.explanation,
			example: FRAME_ITEM.example,
			note: FRAME_ITEM.note,
			commonError: null,
			use: FRAME_ITEM.use,
			register: FRAME_ITEM.register,
			frame: FRAME_ITEM.frame,
			itemType: 'frame',
			state: 'recognized',
			movedUp: true,
			duplicate: false
		});
		expect(h.attempts).toHaveLength(1);
		expect(h.attempts[0]).toMatchObject({
			learnerItemId: h.schedule.learnerItemId,
			activityType: 'frame_recognition',
			family: 'recognition',
			examPart: 'RUE1',
			subskillCodes: ['RUE1.PHRV'],
			response: String(FRAME_ITEM.correctIndex),
			result: { correct: true, secondAttempt: false, minorErrorAccepted: false }
		});
	});

	it('?/answer incorrecto: correct=false, outcome again, expected correcta; respuesta inválida → invalid_answer sin intento', async () => {
		const h = harness();
		const outcome = await h.service.getPracticeActivity(LEARNER, {
			learnerItemId: h.schedule.learnerItemId
		});
		if (outcome.status !== 'ok') throw new Error('expected activity');
		const wrong = await h.service.submitPracticeAnswer(LEARNER, {
			activityId: outcome.activity.id,
			attemptId: '77777777-7777-4777-8777-777777777777',
			response: '0',
			latencyMs: 900
		});
		expect(wrong.status).toBe('ok');
		if (wrong.status === 'ok') {
			expect(wrong.feedback).toMatchObject({
				correct: false,
				outcome: 'again',
				expected: FRAME_ITEM.correctOption,
				state: 'noticed',
				movedUp: false
			});
		}
		const invalid = await h.service.submitPracticeAnswer(LEARNER, {
			activityId: outcome.activity.id,
			attemptId: '88888888-8888-4888-8888-888888888888',
			response: '4',
			latencyMs: 900
		});
		expect(invalid).toEqual({ status: 'error', error: 'invalid_answer' });
		expect(h.attempts).toHaveLength(1);
	});
});

describe('H-305 · activities C-07: structure_recognition y límites', () => {
	it('estructura: instruction "Choose the sentence that uses it."; feedback con name/pattern/commonError y correcta', async () => {
		const h = harness({
			senseId: null,
			structureId: STRUCTURE_ITEM.structureId,
			dueTracks: ['receptive'],
			practiceTrack: 'receptive'
		});
		const outcome = await h.service.getPracticeActivity(LEARNER, {
			learnerItemId: h.schedule.learnerItemId
		});
		expect(outcome.status).toBe('ok');
		if (outcome.status !== 'ok') return;
		expect(outcome.activity).toMatchObject({
			kind: 'structure_recognition',
			family: 'recognition',
			itemType: 'structure',
			cardId: null,
			c07Id: 'GS.COH.REF',
			instruction: 'Choose the sentence that uses it.',
			prompt: STRUCTURE_ITEM.prompt,
			options: STRUCTURE_ITEM.options
		});
		const answer = await h.service.submitPracticeAnswer(LEARNER, {
			activityId: outcome.activity.id,
			attemptId: '99999999-9999-4999-8999-999999999999',
			response: String(STRUCTURE_ITEM.correctIndex),
			latencyMs: 800
		});
		expect(answer.status).toBe('ok');
		if (answer.status !== 'ok') return;
		expect(answer.feedback).toMatchObject({
			correct: true,
			expected: STRUCTURE_ITEM.correctOption,
			explanation: STRUCTURE_ITEM.explanation,
			example: STRUCTURE_ITEM.example,
			commonError: STRUCTURE_ITEM.commonError,
			name: STRUCTURE_ITEM.name,
			pattern: STRUCTURE_ITEM.pattern,
			use: [],
			register: ['formal'],
			itemType: 'structure'
		});
		expect(h.attempts[0]).toMatchObject({
			activityType: 'structure_recognition',
			family: 'recognition'
		});
	});

	it('productiva C-07 → not_practicable; contenido null → not_practicable; offline C-07 → not_practicable; recognized con receptiva vencida sirve reconocimiento sin subir estado', async () => {
		// Productiva pedida: C-07 no tiene producción en H-305.
		const prod = harness({ dueTracks: ['productive'], practiceTrack: 'productive' });
		expect(
			(
				await prod.service.getPracticeActivity(LEARNER, {
					learnerItemId: prod.schedule.learnerItemId,
					track: 'productive',
					family: 'production'
				})
			).status
		).toBe('not_practicable');
		expect(
			(
				await prod.service.getPracticeActivity(LEARNER, {
					learnerItemId: prod.schedule.learnerItemId,
					track: 'receptive'
				})
			).status
		).toBe('not_practicable');

		// recognized con receptiva vencida: se sirve frame_recognition; no sube estado.
		const reviewed = harness({
			masteryState: 'recognized',
			dueTracks: ['receptive'],
			practiceTrack: 'receptive'
		});
		const outcome = await reviewed.service.getPracticeActivity(LEARNER, {
			learnerItemId: reviewed.schedule.learnerItemId
		});
		expect(outcome.status).toBe('ok');
		if (outcome.status !== 'ok') return;
		expect(outcome.activity).toMatchObject({
			kind: 'frame_recognition',
			state: 'recognized'
		});
		const answer = await reviewed.service.submitPracticeAnswer(LEARNER, {
			activityId: outcome.activity.id,
			attemptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
			response: String(FRAME_ITEM.correctIndex),
			latencyMs: 700
		});
		expect(answer.status).toBe('ok');
		if (answer.status === 'ok') {
			expect(answer.feedback).toMatchObject({ correct: true, state: 'recognized', movedUp: false });
		}

		// Content no reconoce el sense → not_practicable.
		const unknown = harness({ senseId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
		expect(
			(
				await unknown.service.getPracticeActivity(LEARNER, {
					learnerItemId: unknown.schedule.learnerItemId
				})
			).status
		).toBe('not_practicable');

		// Offline C-07: not_practicable (H-305 online).
		const offline = await reviewed.service.getOfflinePracticeActivity(LEARNER, {
			learnerItemId: reviewed.schedule.learnerItemId
		});
		expect(offline).toEqual({ status: 'not_practicable' });
	});
});

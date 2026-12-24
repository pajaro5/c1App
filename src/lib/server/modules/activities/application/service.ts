/**
 * H-203 · Servicio de aplicación de actividades de práctica.
 *
 * - `getPracticeActivity`: elige la actividad según estado/pista vencida,
 *   "usada menos recientemente" e intercalado; devuelve la vista sin claves.
 * - `submitPracticeAnswer`: califica la respuesta, llama a H-201
 *   (`recordAttempt`) con hechos y devuelve feedback (nota/estado/expected).
 * - `planTurns`: arma una secuencia de turnos con intercalado (misma actividad
 *   o mismo verbo no seguidos si hay alternativa).
 *
 * H-201 aplica `map-v1` + FSRS + transición; activities no duplica umbrales.
 */
import type {
	GetPracticeActivityInput,
	PracticeContentGateway,
	PracticeLearnerGateway,
	PracticeSchedule,
	RecordPracticeAttemptInput,
	RecordPracticeAttemptResult,
	SubmitPracticeAnswerInput
} from '../../../ports/activities';
import {
	ACTIVITY_KINDS,
	ACTIVITY_META,
	buildActivity,
	buildOfflineGrading,
	expectedAnswerFor,
	gradeActivity,
	orderTurns,
	selectActivityKind,
	stateMovedUp,
	validKindsFor,
	type ActivityFamily,
	type ActivityKind,
	type ActivityView,
	type MasteryState,
	type OfflineGrading,
	type PracticeCard,
	type PracticeItemState,
	type PracticeTrack
} from '../domain/activity';

export type { GetPracticeActivityInput, SubmitPracticeAnswerInput };

export interface ActivitiesClock {
	now(): Date;
}

export interface ActivitiesServiceDeps {
	content: PracticeContentGateway;
	learner: PracticeLearnerGateway;
	clock?: ActivitiesClock;
	log?: (message: string) => void;
}

export type GetPracticeActivityOutcome =
	| { status: 'ok'; activity: ActivityView; turnKey: string }
	| { status: 'item_not_found' }
	| { status: 'not_practicable' };

/** H-205 PR3: actividad + descriptor determinista de corrección + feedback offline. */
export type OfflinePracticeActivityOutcome =
	| {
			status: 'ok';
			activity: ActivityView;
			grading: OfflineGrading;
			/** Respuesta esperada y explicación para el feedback offline (mismas reglas que online). */
			feedback: { expected: string | null; explanation: string | null };
	  }
	| { status: 'item_not_found' }
	| { status: 'not_practicable' };

export type SubmitPracticeError =
	| 'invalid_activity'
	| 'invalid_attempt'
	| 'invalid_answer'
	| 'item_not_found'
	| 'not_practicable'
	| 'stale_activity'
	| 'unknown';

export interface PracticeFeedback {
	correct: boolean;
	outcome: 'again' | 'hard' | 'good' | 'easy';
	/** Respuesta correcta; solo tras enviar. */
	expected: string | null;
	/** Significado/definición; solo tras enviar. */
	explanation: string | null;
	state: MasteryState;
	movedUp: boolean;
	duplicate: boolean;
}

export type SubmitPracticeOutcome =
	| {
			status: 'ok';
			activityId: string;
			attemptId: string;
			feedback: PracticeFeedback;
			item?: unknown;
	  }
	| { status: 'error'; error: SubmitPracticeError };

export interface PlanTurnsInput {
	items: readonly {
		learnerItemId: string;
		family?: ActivityFamily;
		track?: PracticeTrack;
	}[];
	previous?: { kind?: ActivityKind | null; verb?: string | null };
	now?: Date;
}

export interface ActivitiesService {
	/** Canonical (H-204): actividad del turno para un learner item. */
	getPracticeActivity(
		learnerId: string,
		input: GetPracticeActivityInput
	): Promise<GetPracticeActivityOutcome>;
	/** Alias de `getPracticeActivity` (contrato inicial UI/QA). */
	createTurn(learnerId: string, input: GetPracticeActivityInput): Promise<GetPracticeActivityOutcome>;
	/**
	 * H-205 PR3: como `getPracticeActivity` pero devuelve además el descriptor
	 * determinista de corrección para el bundle offline (sin claves en la vista;
	 * el descriptor va aparte y solo lo usa el cliente para calificar sin red).
	 */
	getOfflinePracticeActivity(
		learnerId: string,
		input: GetPracticeActivityInput
	): Promise<OfflinePracticeActivityOutcome>;
	/** Canonical (H-204): califica y registra el intento vía H-201. */
	submitPracticeAnswer(
		learnerId: string,
		input: SubmitPracticeAnswerInput
	): Promise<SubmitPracticeOutcome>;
	/** Alias de `submitPracticeAnswer`. */
	submitAnswer(
		learnerId: string,
		input: SubmitPracticeAnswerInput
	): Promise<SubmitPracticeOutcome>;
	/** Intercalado de una secuencia (H-204): devuelve solo turnos practicables. */
	planTurns(learnerId: string, input: PlanTurnsInput): Promise<ActivityView[]>;
}

const MASTERY_STATES: readonly MasteryState[] = [
	'captured',
	'noticed',
	'recognized',
	'produced_cued',
	'produced_free',
	'transferred'
];

/** `activityId` opaco/determinista: ítem + ficha + actividad + estado + día local. */
interface ActivityToken {
	v: 1;
	li: string;
	cid: string;
	k: ActivityKind;
	f: ActivityFamily;
	st: MasteryState;
	day: string;
}

function encodeToken(token: ActivityToken): string {
	return Buffer.from(JSON.stringify(token), 'utf8').toString('base64url');
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decodeToken(raw: string): ActivityToken | null {
	try {
		const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
		if (!isRecord(parsed) || parsed.v !== 1) return null;
		const { li, cid, k, f, st, day } = parsed;
		if (typeof li !== 'string' || li.length === 0) return null;
		if (typeof cid !== 'string' || cid.length === 0) return null;
		if (typeof day !== 'string' || day.length === 0) return null;
		if (typeof k !== 'string' || !ACTIVITY_KINDS.includes(k as ActivityKind)) return null;
		const kind = k as ActivityKind;
		if (typeof f !== 'string' || f !== ACTIVITY_META[kind].family) return null;
		if (typeof st !== 'string' || !MASTERY_STATES.includes(st as MasteryState)) return null;
		return { v: 1, li, cid, k: kind, f: f, st: st as MasteryState, day };
	} catch {
		return null;
	}
}

function learnerErrorCode(error: unknown): string | null {
	if (!isRecord(error)) return null;
	return typeof error.code === 'string' ? error.code : null;
}

function mapLearnerError(error: unknown): SubmitPracticeError {
	const code = learnerErrorCode(error);
	switch (code) {
		case 'item_not_found':
			return 'item_not_found';
		case 'item_not_practicable':
			return 'not_practicable';
		case 'invalid_state_transition':
			return 'stale_activity';
		case 'invalid_attempt':
		case 'attempt_conflict':
			return 'invalid_attempt';
		default:
			return 'unknown';
	}
}

function isoDayOf(value: Date): string {
	return value.toISOString().slice(0, 10);
}

function formatLocalDayFallback(now: Date): string {
	return isoDayOf(now);
}

function lastUsedByKind(
	attempts: readonly { activityType: string; occurredAt: Date }[]
): Partial<Record<ActivityKind, Date>> {
	const result: Partial<Record<ActivityKind, Date>> = {};
	for (const attempt of attempts) {
		if (!ACTIVITY_KINDS.includes(attempt.activityType as ActivityKind)) continue;
		const kind = attempt.activityType as ActivityKind;
		const previous = result[kind];
		if (!previous || attempt.occurredAt.getTime() > previous.getTime()) {
			result[kind] = attempt.occurredAt;
		}
	}
	return result;
}

/** Fusiona el historial de H-201 con `lastUsed` opcional de H-204 (gana el más reciente). */
function mergeLastUsed(
	base: Partial<Record<ActivityKind, Date>>,
	extra: Partial<Record<ActivityKind, string | Date | null>>
): Partial<Record<ActivityKind, Date>> {
	const result: Partial<Record<ActivityKind, Date>> = { ...base };
	for (const kind of ACTIVITY_KINDS) {
		const value = extra[kind];
		if (value === null || value === undefined) continue;
		const at = value instanceof Date ? value : new Date(value);
		if (Number.isNaN(at.getTime())) continue;
		const current = result[kind];
		if (!current || at.getTime() > current.getTime()) result[kind] = at;
	}
	return result;
}

interface ResolvedTurnState {
	schedule: PracticeSchedule;
	receptiveDue: boolean;
	productiveDue: boolean;
	allowedFamilies?: readonly ActivityFamily[];
}

/**
 * Calcula las pistas efectivas del turno: si vencen las dos y el estado es
 * `recognized` o superior, solo la productiva (srs.md §3.3); aplica la
 * familia/pista pedida por H-204.
 */
function resolveTurnState(
	schedule: PracticeSchedule,
	input: Pick<GetPracticeActivityInput, 'family' | 'track'>
): ResolvedTurnState | null {
	let receptiveDue = schedule.dueTracks.includes('receptive');
	let productiveDue = schedule.dueTracks.includes('productive');
	const state = schedule.masteryState;
	if (state === 'captured') return null;
	if (state === 'noticed') productiveDue = false;
	if (receptiveDue && productiveDue && state !== 'noticed') receptiveDue = false;

	const requestedFamily = input.family;
	let allowedFamilies: readonly ActivityFamily[] | undefined;
	if (requestedFamily) {
		allowedFamilies = [requestedFamily];
		if (requestedFamily === 'recognition') productiveDue = false;
		else receptiveDue = false;
	} else if (input.track === 'receptive') {
		allowedFamilies = ['recognition'];
		productiveDue = false;
	} else if (input.track === 'productive') {
		allowedFamilies = ['cued_recall', 'production'];
		receptiveDue = false;
	}
	return { schedule, receptiveDue, productiveDue, allowedFamilies };
}

function itemStateOf(
	resolved: Pick<ResolvedTurnState, 'schedule' | 'receptiveDue' | 'productiveDue'>,
	card: PracticeCard
): PracticeItemState {
	return {
		learnerItemId: resolved.schedule.learnerItemId,
		cardId: card.cardId,
		state: resolved.schedule.masteryState,
		receptiveDue: resolved.receptiveDue,
		productiveDue: resolved.productiveDue
	};
}

export function createActivitiesService(deps: ActivitiesServiceDeps): ActivitiesService {
	const { content, learner } = deps;
	const clock = deps.clock ?? { now: () => new Date() };
	const log = deps.log ?? (() => {});

	async function getScheduleWithLog(
		learnerId: string,
		learnerItemId: string,
		now: Date
	): Promise<PracticeSchedule | null> {
		return learner.getSchedule(learnerId, learnerItemId, { now });
	}

	async function loadLibrary(): Promise<readonly PracticeCard[]> {
		return content.listCards();
	}

	async function lastUsedFor(
		learnerId: string,
		learnerItemId: string
	): Promise<Partial<Record<ActivityKind, Date>>> {
		try {
			const attempts = await learner.listAttempts(learnerId, {
				itemIds: [learnerItemId],
				limit: 50
			});
			return lastUsedByKind(attempts);
		} catch {
			// Sin historial legible se comporta como "nunca usada"; no bloquea el turno.
			return {};
		}
	}

	async function getPracticeActivity(
		learnerId: string,
		input: GetPracticeActivityInput
	): Promise<GetPracticeActivityOutcome> {
		const now = input.now ?? clock.now();
		if (typeof learnerId !== 'string' || typeof input.learnerItemId !== 'string') {
			return { status: 'item_not_found' };
		}
		const schedule = await getScheduleWithLog(learnerId, input.learnerItemId, now);
		if (!schedule) return { status: 'item_not_found' };
		const resolved = resolveTurnState(schedule, input);
		if (!resolved) return { status: 'not_practicable' };
		if (!resolved.receptiveDue && !resolved.productiveDue) return { status: 'not_practicable' };

		const card = schedule.senseId
			? await content.findCardBySenseId(schedule.senseId)
			: null;
		if (!card) return { status: 'not_practicable' };
		const library = await loadLibrary();
		const storedLastUsed = await lastUsedFor(learnerId, schedule.learnerItemId);
		const lastUsed = input.lastUsed ? mergeLastUsed(storedLastUsed, input.lastUsed) : storedLastUsed;
		const itemState = itemStateOf(resolved, card);
		const kind = selectActivityKind(itemState, {
			lastUsed,
			previousKind: input.previous?.kind ?? null,
			allowedFamilies: resolved.allowedFamilies
		});
		if (!kind) return { status: 'not_practicable' };

		const day = schedule.localDay || formatLocalDayFallback(now);
		const token: ActivityToken = {
			v: 1,
			li: schedule.learnerItemId,
			cid: card.cardId,
			k: kind,
			f: ACTIVITY_META[kind].family,
			st: schedule.masteryState,
			day
		};
		const turnId = encodeToken(token);
		const activity = buildActivity({
			item: itemState,
			card,
			library,
			kind,
			turnId,
			attemptNumber: input.attemptNumber === 2 ? 2 : 1
		});
		return { status: 'ok', activity, turnKey: turnId };
	}

	/**
	 * H-205 PR3: actividad + descriptor de corrección determinista para offline.
	 * No cambia la vista pública (`activity` sigue sin claves); el descriptor se
	 * calcula con la ficha y el banco ya resueltos aquí.
	 */
	async function getOfflinePracticeActivity(
		learnerId: string,
		input: GetPracticeActivityInput
	): Promise<OfflinePracticeActivityOutcome> {
		const outcome = await getPracticeActivity(learnerId, input);
		if (outcome.status !== 'ok') return outcome;
		const card = await content.findCardById(outcome.activity.cardId);
		if (!card) return { status: 'item_not_found' };
		return {
			status: 'ok',
			activity: outcome.activity,
			grading: buildOfflineGrading({ card, activity: outcome.activity }),
			feedback: {
				expected: expectedAnswerFor(card, outcome.activity.kind),
				explanation:
					outcome.activity.kind === 'write_definition' ||
					outcome.activity.kind === 'multiple_choice'
						? null
						: card.definition
			}
		};
	}

	async function submitPracticeAnswer(
		learnerId: string,
		input: SubmitPracticeAnswerInput
	): Promise<SubmitPracticeOutcome> {
		try {
			const activityId = typeof input.activityId === 'string' ? input.activityId : '';
			const token = decodeToken(activityId);
			if (!token) return { status: 'error', error: 'invalid_activity' };
			if (typeof input.attemptId !== 'string' || input.attemptId.trim().length === 0) {
				return { status: 'error', error: 'invalid_attempt' };
			}
			if (typeof input.response !== 'string') {
				return { status: 'error', error: 'invalid_answer' };
			}
			const latencyMs = input.latencyMs;
			if (typeof latencyMs !== 'number' || !Number.isFinite(latencyMs) || latencyMs < 0) {
				return { status: 'error', error: 'invalid_answer' };
			}
			const attemptNumber = input.attemptNumber === 2 ? 2 : 1;
			const hintsUsed = Number.isInteger(input.hintsUsed) && (input.hintsUsed ?? 0) >= 0 ? (input.hintsUsed ?? 0) : 0;
			const now = clock.now();
			const occurredAt = input.occurredAt ? new Date(input.occurredAt) : now;
			if (Number.isNaN(occurredAt.getTime())) {
				return { status: 'error', error: 'invalid_attempt' };
			}

			const schedule = await getScheduleWithLog(learnerId, token.li, now);
			if (!schedule) return { status: 'error', error: 'item_not_found' };
			if (schedule.masteryState === 'captured') {
				return { status: 'error', error: 'not_practicable' };
			}
			const card = schedule.senseId
				? await content.findCardBySenseId(schedule.senseId)
				: null;
			if (!card || card.cardId !== token.cid) {
				return { status: 'error', error: 'invalid_activity' };
			}

			const library = await loadLibrary();
			const itemState: PracticeItemState = {
				learnerItemId: schedule.learnerItemId,
				cardId: card.cardId,
				state: schedule.masteryState,
				receptiveDue: true,
				productiveDue: true
			};
			// Se reconstruye la misma actividad (mismos chunks/options que vio el
			// aprendiz) para calificar sin confiar en datos del cliente.
			const view = buildActivity({
				item: itemState,
				card,
				library,
				kind: token.k,
				turnId: activityId,
				attemptNumber
			});
			const grade = gradeActivity({
				card,
				kind: token.k,
				response: input.response,
				chunks: view.chunks,
				options: view.options
			});
			const meta = ACTIVITY_META[token.k];
			const attemptInput: RecordPracticeAttemptInput = {
				attemptId: input.attemptId,
				learnerItemId: schedule.learnerItemId,
				activityType: token.k,
				family: meta.family,
				examPart: meta.examTarget.examPart,
				subskillCodes: [...meta.examTarget.subskills],
				response: input.response,
				result: {
					correct: grade.correct,
					latencyMs,
					hintsUsed,
					secondAttempt: attemptNumber === 2,
					minorErrorAccepted: grade.errorKind === 'minor'
				},
				// srs.md §3.3: con ambas pistas vencidas y estado ≥ recognized, la
				// productiva es la frontera; la receptiva se revisa con la misma nota
				// (tope good) para que no quede vencida para mañana.
				...(schedule.practiceTrack === 'productive' && schedule.dueTracks.includes('receptive')
					? { alsoReviewReceptive: true }
					: {}),
				occurredAt
			};

			let recorded: RecordPracticeAttemptResult;
			try {
				recorded = await learner.recordAttempt(learnerId, attemptInput);
			} catch (error) {
				const mapped = mapLearnerError(error);
				if (mapped === 'unknown') log('[activities] no se pudo registrar el intento de práctica');
				return { status: 'error', error: mapped };
			}

			const correct = recorded.grade ? recorded.grade !== 'again' : grade.correct;
			const outcome = recorded.grade ?? (grade.correct ? 'good' : 'again');
			const expected = expectedAnswerFor(card, token.k);
			return {
				status: 'ok',
				activityId,
				attemptId: input.attemptId,
				feedback: {
					correct,
					outcome,
					expected,
					explanation: token.k === 'write_definition' || token.k === 'multiple_choice' ? null : card.definition,
					state: recorded.stateAfter,
					movedUp: stateMovedUp(recorded.stateBefore, recorded.stateAfter),
					duplicate: recorded.duplicate
				},
				item: recorded.item
			};
		} catch {
			log('[activities] error inesperado al enviar la respuesta de práctica');
			return { status: 'error', error: 'unknown' };
		}
	}

	async function planTurns(learnerId: string, input: PlanTurnsInput): Promise<ActivityView[]> {
		const now = input.now ?? clock.now();
		const views: Array<{ view: ActivityView; verb: string }> = [];
		let previousKind: ActivityKind | null = input.previous?.kind ?? null;
		for (const item of input.items) {
			const outcome = await getPracticeActivity(learnerId, {
				learnerItemId: item.learnerItemId,
				...(item.family ? { family: item.family } : {}),
				...(item.track ? { track: item.track } : {}),
				...(previousKind ? { previous: { kind: previousKind } } : {}),
				now
			});
			if (outcome.status !== 'ok') continue;
			const card = await content.findCardById(outcome.activity.cardId);
			const verb = card?.form ?? outcome.activity.cardId;
			views.push({ view: outcome.activity, verb });
			previousKind = outcome.activity.kind;
		}
		const ordered = orderTurns(
			views.map((entry) => ({ kind: entry.view.kind, verb: entry.verb, view: entry.view })),
			input.previous ?? {}
		);
		return ordered.map((entry) => entry.view);
	}

	return {
		getPracticeActivity,
		createTurn: getPracticeActivity,
		getOfflinePracticeActivity,
		submitPracticeAnswer,
		submitAnswer: submitPracticeAnswer,
		planTurns
	};
}

/** Reproducción de la vista de una actividad ya emitida (tests/diagnóstico). */
export function activityKindIsValidForState(
	state: MasteryState,
	kind: ActivityKind,
	item: Pick<PracticeItemState, 'receptiveDue' | 'productiveDue'>
): boolean {
	return validKindsFor({ learnerItemId: 'x', cardId: 'x', state, ...item }).includes(kind);
}

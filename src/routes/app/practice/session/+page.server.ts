/**
 * H-204 · Sesión diaria de práctica (`/app/practice/session`), servidor.
 *
 * La sesión la orquesta planning (`getPracticeState`/`finishPractice`/
 * `closePractice`: `planning.practice_sessions`, reloj `started_at`,
 * `capSeconds = 1,2 × T`, cierre y "one chunk"); las actividades y la
 * calificación vienen de `getActivities()` (H-203) y los intentos los guarda
 * H-201 (`recordAttempt`).
 *
 * GET (load):
 * - `phase: 'activity'` → `{ activity, progress:{current,total}, minutesLeft,
 *   cap:{targetMinutes,capMinutes,offerFinish,capReached} }`. `activity` es la
 *   vista de activities + `attemptNumber: 1`; sin claves.
 * - `phase: 'close'` → `{ close:{ minutes, movedUp, chunkChoices,
 *   chosenChunkId, tomorrow:null, capReached, pendingEvaluation }, cap,
 *   progress, minutesLeft }`.
 * - Sin plan (bloque 1 incompleto) → 303 `/app`; sesión ya cerrada → 303
 *   `/app/today`; si el turno ya no es practicable → 303 `/app/today`.
 * POST:
 * - `?/answer`: `activityId`, `attemptId` (UUID cliente), `response`,
 *   `latencyMs`, `attemptNumber` (1|2) → datos `{ feedback }` (sin redirect);
 *   fallo 400 `{ error: 'invalid_answer' | 'stale_item' | 'unknown' }`.
 * - `?/next`: 303 a `/app/practice/session`.
 * - `?/finish`: 303 a `/app/practice/session` (pasa al cierre; RN-03; lo pendiente
 *   queda para mañana).
 * - `?/close`: `chunkId` (id del learner item elegido; obligatorio si hubo
 *   ítems que subieron hoy) → 303 `/app/today`; fallo 400
 *   `{ closeError: 'chunk_required' | 'invalid_chunk' | 'unknown',
 *   values: { chunkId } }`.
 */
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { ACTIVITY_KINDS, getActivities, type ActivityKind } from '$lib/server/activities';
import { getActor } from '$lib/server/auth/actor';
import { auditDenial } from '$lib/server/auth/guards';
import { AuthorizationError, type Actor, type DenialDecision } from '$lib/server/auth/identity';
import { getLearner, LearnerRuleError } from '$lib/server/learner';
import {
	getPlanning,
	PlanningRuleError,
	type PlanningService
} from '$lib/server/planning';
import {
	SentenceFeedbackError,
	evaluateSentenceFeedback,
	getExistingSentenceFeedback,
	reportSentenceFeedback,
	retrySentenceFeedback
} from '$lib/server/sentence-feedback';
import { getNextErrorTurn } from '$lib/server/error-review';

function denyPage(decision: DenialDecision): never {
	throw error(
		decision.status === 404 ? 404 : decision.status === 401 ? 401 : 403,
		decision.status === 404 ? 'Not Found' : decision.status === 401 ? 'Unauthorized' : 'Forbidden'
	);
}

async function requireLearner(event: Pick<Parameters<PageServerLoad>[0], 'locals'>): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function formString(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

function formNumber(form: FormData, name: string, fallback: number): number {
	const raw = formString(form, name).trim();
	if (!raw) return fallback;
	const value = Number(raw);
	return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function activityErrorCode(code: string): 'invalid_answer' | 'stale_item' | 'unknown' {
	switch (code) {
		case 'invalid_answer':
		case 'invalid_activity':
		case 'invalid_attempt':
			return 'invalid_answer';
		case 'stale_activity':
			return 'stale_item';
		default:
			return 'unknown';
	}
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	let state: Awaited<ReturnType<PlanningService['getPracticeState']>>;
	try {
		state = await getPlanning().getPracticeState(actor);
	} catch (caught) {
		if (caught instanceof AuthorizationError) {
			await auditDenial(actor, 'learner.data.read', caught.decision);
			denyPage(caught.decision);
		}
		if (caught instanceof PlanningRuleError) throw redirect(303, '/app');
		throw caught;
	}
	if (!state) throw redirect(303, '/app');
	if (state.sessionClosed) throw redirect(303, '/app/today');
	// Nota DEV 48 · errores H-809 en la cola de la sesión (antes de las
	// actividades de catálogo/H-304/H-207); se sirven como turnos propios
	// `error_review` y respetan tope/cierre. No mezclan ítems de catálogo.
	if (!state.cap.capReached) {
		const errorNext = await getNextErrorTurn(actor.userId, new Date());
		if (errorNext) {
			return {
				phase: 'error_review' as const,
				errorTurn: errorNext.turn,
				progress: {
					current: state.progress.current + errorNext.attemptsToday,
					total: state.progress.total + errorNext.attemptsToday + errorNext.remaining
				},
				minutesLeft: state.minutesLeft,
				cap: state.cap,
				activity: null,
				firstEncounter: null,
				close: null
			};
		}
	}
	if (state.phase === 'first_encounter') {
		const firstEncounter = state.firstEncounter;
		if (!firstEncounter) throw redirect(303, '/app/today');
		return {
			phase: 'first_encounter' as const,
			firstEncounter,
			progress: state.progress,
			minutesLeft: state.minutesLeft,
			cap: state.cap,
			activity: null,
			close: null
		};
	}
	if (state.phase === 'close') {
		return {
			phase: 'close' as const,
			close: state.close,
			progress: state.progress,
			minutesLeft: state.minutesLeft,
			cap: state.cap,
			activity: null,
			firstEncounter: null
		};
	}
	const turn = state.turn;
	if (!turn) throw redirect(303, '/app/today');
	// H-203/H-204: `previous` = tipo de actividad del último intento (último turno
	// servido de la sesión). Así dos ítems `noticed` seguidos alternan Drag/MC y
	// no se repite actividad si hay alternativa válida (qa session.e2e).
	let previous: { kind: ActivityKind } | undefined;
	try {
		const lastAttempt = (await getLearner().listAttempts(actor.userId, { limit: 1 }))[0];
		if (
			lastAttempt &&
			(ACTIVITY_KINDS as readonly string[]).includes(lastAttempt.activityType)
		) {
			previous = { kind: lastAttempt.activityType as ActivityKind };
		}
	} catch {
		previous = undefined;
	}
	let outcome: Awaited<ReturnType<ReturnType<typeof getActivities>['getPracticeActivity']>>;
	try {
		outcome = await getActivities().getPracticeActivity(actor.userId, {
			learnerItemId: turn.learnerItemId,
			state: turn.masteryState,
			track: turn.track,
			attemptNumber: 1,
			...(turn.itemType ? { itemType: turn.itemType } : {}),
			...(turn.senseId !== null ? { senseId: turn.senseId } : {}),
			...(turn.structureId ? { structureId: turn.structureId } : {}),
			...(previous ? { previous } : {})
		});
	} catch (caught) {
		if (caught instanceof AuthorizationError) {
			await auditDenial(actor, 'learner.data.read', caught.decision);
			denyPage(caught.decision);
		}
		throw caught;
	}
	if (outcome.status !== 'ok') {
		// Turno obsoleto (ítem borrado/pending/captured): se recalcula al volver a Today.
		throw redirect(303, '/app/today');
	}
	return {
		phase: 'activity' as const,
		activity: { ...outcome.activity, attemptNumber: outcome.activity.attemptNumber ?? 1 },
		progress: state.progress,
		minutesLeft: state.minutesLeft,
		cap: state.cap,
		close: null,
		firstEncounter: null
	};
};

function firstEncounterErrorCode(
	code: string
): 'invalid_attempt' | 'invalid_state' | 'not_practicable' | 'unknown' {
	switch (code) {
		case 'invalid_attempt':
			return 'invalid_attempt';
		case 'invalid_state_transition':
			return 'invalid_state';
		case 'item_not_found':
		case 'item_not_practicable':
			return 'not_practicable';
		default:
			return 'unknown';
	}
}

/**
 * H-207 `?/first-encounter` (alias `?/encounter`): completa el primer
 * encuentro (`captured → noticed` + tarjeta receptiva + 1 Attempt
 * `first_encounter`, sin ReviewLog). Éxito → 303 `/app/practice/session`.
 */
async function completeFirstEncounterAction(event: RequestEvent) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const learnerItemId = formString(form, 'learnerItemId').trim();
	const attemptId = formString(form, 'attemptId').trim();
	const nowYou = formString(form, 'nowYou');
	const attemptsRaw = formString(form, 'nowYouAttempts').trim();
	const copiedRaw = formString(form, 'copied').trim();
	const personalSentenceRaw = formString(form, 'personalSentence');
	const personalSentence = personalSentenceRaw.trim();
	const latencyMs = Math.round(formNumber(form, 'latencyMs', 0));
	const nowYouAttempts = attemptsRaw === '1' ? 1 : attemptsRaw === '2' ? 2 : attemptsRaw === '3' ? 3 : null;
	const copied = copiedRaw === '1' || copiedRaw === 'true';
	if (!learnerItemId || !attemptId || nowYouAttempts === null) {
		return fail(400, { error: 'invalid_attempt' as const });
	}
	// H-307: máximo 300 caracteres (validación de servidor; UI además maxlength).
	if (personalSentence.length > 300) return fail(400, { error: 'too_long' as const });
	// H-307: la frase se corrige con el chunk/definición de la ficha actual.
	let feedbackContext = { chunk: '', sense: '', definition: '' };
	if (personalSentence.length > 0) {
		try {
			const state = await getPlanning().getPracticeState(actor);
			const encounter = state?.firstEncounter;
			if (encounter) {
				feedbackContext = {
					chunk: encounter.form ?? '',
					sense: encounter.senseId ?? '',
					definition: encounter.definition ?? ''
				};
			}
		} catch {
			// Sin ficha recuperable: la llamada fallará y se devolverá fallback.
		}
	}
	try {
		// H-307 · idempotencia del reenvío: mismo `attemptId` con fila de
		// feedback (result/fallback/consent) → misma data, 0 llamada, sin pasar
		// por planning (el ítem ya está `noticed`; un id NUEVO sí da invalid_state).
		if (personalSentence.length > 0) {
			const existing = await getExistingSentenceFeedback(actor.userId, attemptId, personalSentence);
			if (existing) return { sentenceFeedback: existing };
		}
		// H-304: planning decide el cupo RN-01; si está lleno devuelve pending
		// (ítem sigue captured) y la ruta responde sin redirect.
		const outcome = await getPlanning().completeFirstEncounter(actor, {
			attemptId,
			learnerItemId,
			nowYou,
			nowYouAttempts,
			copied,
			personalSentence: personalSentence.length > 0 ? personalSentence : null,
			latencyMs
		});
		if (outcome.pendingTomorrow) {
			// H-307: RN-01 lleno → H-304, sin LLM ni feedback (frase ya guardada).
			return {
				pendingTomorrow: true as const,
				pendingFor: outcome.pendingFor
			};
		}
		if (personalSentence.length === 0) {
			throw redirect(303, '/app/practice/session');
		}
		// H-307 · síncrono: el FirstEncounter ya quedó guardado (Attempt/noticed/
		// FSRS intactos); ahora se corrige la frase (15 s, un reintento) y se
		// devuelve data sin redirect para que la UI pinte `sentence_feedback`.
		const feedback = await evaluateSentenceFeedback({
			learnerId: actor.userId,
			attemptId,
			learnerItemId,
			senseId: feedbackContext.sense.length > 0 ? feedbackContext.sense : null,
			sentence: personalSentence,
			chunk: feedbackContext.chunk,
			sense: feedbackContext.sense,
			definition: feedbackContext.definition
		});
		return { sentenceFeedback: feedback };
	} catch (caught) {
		// Carrera de doble envío: si otra petición ya guardó el feedback de este
		// attemptId, devolver la misma data en vez de invalid_state.
		if (personalSentence.length > 0) {
			const existing = await getExistingSentenceFeedback(
				actor.userId,
				attemptId,
				personalSentence
			).catch(() => null);
			if (existing) return { sentenceFeedback: existing };
		}
		if (caught instanceof SentenceFeedbackError) {
			if (caught.code === 'too_long' || caught.code === 'sentence_required') {
				return fail(400, { error: caught.code });
			}
			throw caught;
		}
		if (caught instanceof PlanningRuleError || caught instanceof LearnerRuleError) {
			return fail(400, { error: firstEncounterErrorCode(caught.code) });
		}
		if (caught instanceof AuthorizationError) {
			await auditDenial(actor, 'learner.data.write', caught.decision);
			return fail(caught.decision.status === 401 ? 401 : 403, { error: 'unknown' as const });
		}
		throw caught;
	}
	throw redirect(303, '/app/practice/session');
}

/**
 * H-207 `?/report`: marca la ficha `reported` (content) y audita
 * `content.encounter_reported` sin PII (identity) en el primer reporte.
 * Idempotente: siempre 303 `/app/practice/session` (aunque ya estuviera reportada o no
 * exista); 400 solo `{ error: 'unknown' }`.
 */
async function reportFirstEncounterAction(event: RequestEvent) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const learnerItemId = formString(form, 'learnerItemId').trim();
	const senseIdRaw = formString(form, 'senseId').trim();
	if (learnerItemId.length > 0 || senseIdRaw.length > 0) {
		try {
			await getPlanning().reportFirstEncounter(actor, {
				learnerItemId: learnerItemId.length > 0 ? learnerItemId : null,
				senseId: senseIdRaw.length > 0 ? senseIdRaw : null
			});
		} catch (caught) {
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				return fail(caught.decision.status === 401 ? 401 : 403, { error: 'unknown' as const });
			}
			return fail(400, { error: 'unknown' as const });
		}
	}
	throw redirect(303, '/app/practice/session');
}

/**
 * H-309 `?/retry-sentence-feedback`: reintento de la frase propia (máx. 2).
 * `attemptId` es el id cliente del NUEVO Attempt; `parentAttemptId` es el
 * feedback mostrado. Crea Attempt `first_encounter_retry` + corrección nueva
 * (sin FSRS/dominio/bandas/plan). Devuelve data plana `{ sentenceFeedback }`;
 * errores: 400 `invalid_attempt`/`too_long`/`sentence_required`, 409
 * `not_retryable`/`no_more_retries`.
 */
async function retrySentenceFeedbackAction(event: RequestEvent) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const attemptId = formString(form, 'attemptId').trim();
	const parentAttemptId = formString(form, 'parentAttemptId').trim();
	const sentence = formString(form, 'sentence');
	if (attemptId.length === 0 || parentAttemptId.length === 0) {
		return fail(400, { error: 'invalid_attempt' as const });
	}
	try {
		const feedback = await retrySentenceFeedback({
			learnerId: actor.userId,
			attemptId,
			parentAttemptId,
			sentence
		});
		return { sentenceFeedback: feedback };
	} catch (caught) {
		if (caught instanceof SentenceFeedbackError) {
			if (caught.code === 'too_long' || caught.code === 'sentence_required' || caught.code === 'invalid_attempt') {
				return fail(400, { error: caught.code });
			}
			if (caught.code === 'no_more_retries' || caught.code === 'not_retryable') {
				return fail(409, { error: caught.code });
			}
			if (caught.code === 'not_found') return fail(404, { error: 'not_found' as const });
		}
		if (caught instanceof AuthorizationError) {
			await auditDenial(actor, 'learner.data.write', caught.decision);
			return fail(caught.decision.status === 401 ? 401 : 403, { error: 'unknown' as const });
		}
		throw caught;
	}
}

/**
 * H-307 `?/report-sentence-feedback`: marca la corrección como reportada para
 * admin (solo dueño, idempotente, solo `done`; fallback/consent → 409).
 * Devuelve data plana; la auditoría `sentence_feedback.reported` (solo ids) se
 * escribe una vez en `reportSentenceFeedback`.
 */
async function reportSentenceFeedbackAction(event: RequestEvent) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const attemptId = formString(form, 'attemptId').trim();
	if (attemptId.length === 0) return fail(400, { error: 'invalid_attempt' as const });
	try {
		await reportSentenceFeedback(actor.userId, actor.userId, attemptId);
		return { ok: true as const, reported: true as const };
	} catch (caught) {
		if (caught instanceof SentenceFeedbackError) {
			if (caught.code === 'not_reportable') {
				return fail(409, { error: 'not_reportable' as const });
			}
			if (caught.code === 'not_found') return fail(404, { error: 'not_found' as const });
		}
		throw caught;
	}
}

export const actions: Actions = {
	/** H-207: `?/first-encounter` (alias `?/encounter`): completa el primer encuentro. */
	'first-encounter': completeFirstEncounterAction,
	encounter: completeFirstEncounterAction,
	/** H-309: reintento de la frase propia (máx. 2; Attempt append-only). */
	'retry-sentence-feedback': retrySentenceFeedbackAction,
	/** H-307: reporta la corrección de la frase (admin; solo `done`). */
	'report-sentence-feedback': reportSentenceFeedbackAction,
	/** H-207: `?/report`: Report a problem de la ficha (reported + audit). */
	report: reportFirstEncounterAction,

	/** `?/answer`: califica (H-203/`map-v1`), registra el intento (H-201) y devuelve `feedback`. */
	answer: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const activityId = formString(form, 'activityId').trim();
		const attemptId = formString(form, 'attemptId').trim();
		const response = formString(form, 'response');
		const latencyMs = Math.round(formNumber(form, 'latencyMs', 0));
		const attemptNumberRaw = formNumber(form, 'attemptNumber', 1);
		const attemptNumber: 1 | 2 = attemptNumberRaw >= 2 ? 2 : 1;
		const hintsUsed = Math.round(formNumber(form, 'hintsUsed', 0));
		if (!activityId || !attemptId || response.length === 0) {
			return fail(400, { error: 'invalid_answer' as const });
		}
		let outcome: Awaited<ReturnType<ReturnType<typeof getActivities>['submitPracticeAnswer']>>;
		try {
			outcome = await getActivities().submitPracticeAnswer(actor.userId, {
				activityId,
				attemptId,
				response,
				latencyMs,
				attemptNumber,
				hintsUsed
			});
		} catch (caught) {
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				return fail(caught.decision.status, { error: 'unknown' as const });
			}
			throw caught;
		}
		if (outcome.status !== 'ok') {
			return fail(400, { error: activityErrorCode(outcome.error) });
		}
		return {
			feedback: {
				correct: outcome.feedback.correct,
				outcome: outcome.feedback.outcome,
				expected: outcome.feedback.expected,
				explanation: outcome.feedback.explanation,
				state: outcome.feedback.state,
				movedUp: outcome.feedback.movedUp,
				// H-305 C-07: feedback propio (solo tras responder; PHaVE no los manda).
				...(outcome.feedback.example !== undefined ? { example: outcome.feedback.example } : {}),
				...(outcome.feedback.note !== undefined ? { note: outcome.feedback.note } : {}),
				...(outcome.feedback.commonError !== undefined
					? { commonError: outcome.feedback.commonError }
					: {}),
				...(outcome.feedback.use !== undefined ? { use: outcome.feedback.use } : {}),
				...(outcome.feedback.register !== undefined
					? { register: outcome.feedback.register }
					: {}),
				...(outcome.feedback.name !== undefined ? { name: outcome.feedback.name } : {}),
				...(outcome.feedback.pattern !== undefined
					? { pattern: outcome.feedback.pattern }
					: {}),
				...(outcome.feedback.frame !== undefined ? { frame: outcome.feedback.frame } : {}),
				...(outcome.feedback.itemType !== undefined
					? { itemType: outcome.feedback.itemType }
					: {})
			}
		};
	},

	/** `?/next`: siguiente turno (la cola se recalcula en el load). */
	next: async (event) => {
		await requireLearner(event);
		throw redirect(303, '/app/practice/session');
	},

	/** `?/finish`: pasa al cierre (a partir de T; lo pendiente queda para mañana). */
	finish: async (event) => {
		const actor = await requireLearner(event);
		try {
			await getPlanning().finishPractice(actor);
		} catch (caught) {
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				if (caught.decision.status === 401) return fail(401, { error: 'unknown' as const });
				return fail(403, { error: 'unknown' as const });
			}
			if (caught instanceof PlanningRuleError) throw redirect(303, '/app');
			throw caught;
		}
		throw redirect(303, '/app/practice/session');
	},

	/**
	 * H-311 `?/quick-round`: responde un ítem de la ronda rápida del cierre;
	 * guarda un Attempt sin FSRS y devuelve si acertó (sin redirect).
	 */
	'quick-round': async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const attemptId = formString(form, 'attemptId').trim();
		const learnerItemId = formString(form, 'learnerItemId').trim();
		const answer = formString(form, 'answer');
		if (!attemptId || !learnerItemId || answer.trim().length === 0) {
			return fail(400, { error: 'invalid_answer' as const });
		}
		try {
			const result = await getPlanning().submitQuickRound(actor, {
				attemptId,
				learnerItemId,
				answer
			});
			return {
				quickResult: {
					learnerItemId,
					correct: result.correct,
					expected: result.expected
				}
			};
		} catch (caught) {
			if (caught instanceof PlanningRuleError) {
				return fail(400, { error: caught.code });
			}
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				return fail(caught.decision.status === 401 ? 401 : 403, { error: 'unknown' as const });
			}
			throw caught;
		}
	},

	/** `?/close`: cierre con "one chunk for tomorrow" (obligatorio si hubo subidas hoy). */
	close: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const chunkId = formString(form, 'chunkId').trim();
		try {
			await getPlanning().closePractice(actor, { chunkId: chunkId.length > 0 ? chunkId : null });
		} catch (caught) {
			if (caught instanceof PlanningRuleError) {
				if (caught.code === 'chunk_required' || caught.code === 'invalid_chunk') {
					return fail(400, {
						closeError: caught.code,
						values: { chunkId: chunkId.length > 0 ? chunkId : null }
					});
				}
				throw redirect(303, '/app');
			}
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				return fail(caught.decision.status, {
					closeError: 'unknown' as const,
					values: { chunkId: chunkId.length > 0 ? chunkId : null }
				});
			}
			throw caught;
		}
		throw redirect(303, '/app/today');
	}
};

/**
 * H-321 · `/app/listening/[taskId]` (práctica de Listening de una tarea guiada).
 *
 * `taskId` es el id de la tarea de contenido (`listen-01`/`listen-02`), que
 * `content/listening-practice/listening-practice.yaml` mapea a la tarea guiada
 * de la semana (`guided_task`). La tarea se busca en el Today real del alumno:
 * si no está en su plan o no es de Listening → 404; `listen-03` (sin extracto
 * en el YAML) sigue siendo una tarea externa de Today.
 *
 * Load: contexto + audio (data URL, patrón H-401/H-313) + enunciados y
 * opciones; **nunca** `script`, `answer` ni `explanation`. La transcripción
 * solo llega en el load si la tarea guiada ya está Done (H-108); si no, la
 * entrega `?/finish` cuando las dos preguntas tienen respuesta.
 * Acciones: `?/check` (corrige una pregunta y revela su clave solo entonces),
 * `?/finish` (exige las dos respuestas y devuelve la transcripción) y `?/done`
 * (reflexión H-108 en la propia pantalla → 303 a `/app/today?saved=1`).
 * Sin migración; sin Attempts de evaluación; sin tocar `placement/listening.yaml`.
 */
import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { auditDenial } from '$lib/server/auth/guards';
import { AuthorizationError, type Actor, type DenialDecision } from '$lib/server/auth/identity';
import { getPlanning, PlanningRuleError, type TodayView } from '$lib/server/planning';
import {
	checkListeningPracticeAnswer,
	finishListeningPractice,
	getListeningPracticeTranscript,
	getListeningPracticeView,
	type ListeningPracticeTurn
} from '$lib/server/listening-practice';
import {
	evaluateListeningReflection,
	hasListeningReflectionConsent
} from '$lib/server/listening-reflection';

const TODAY = '/app/today';

function denyPage(decision: DenialDecision): never {
	throw error(
		decision.status === 404 ? 404 : decision.status === 401 ? 401 : 403,
		decision.status === 404 ? 'Not Found' : decision.status === 401 ? 'Unauthorized' : 'Forbidden'
	);
}

async function requireLearner(event: { locals: App.Locals }): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

function reflectionErrorCode(code: string): string {
	switch (code) {
		case 'reflection_required':
		case 'reflection_too_long':
		case 'invalid_task':
		case 'forbidden':
			return code;
		default:
			return 'unknown';
	}
}

function singleLine(raw: string): string {
	return raw.replace(/[\r\n]+/g, ' ').trim();
}

/** Texto plano de la transcripción (solo para el prompt; no sale al cliente). */
function transcriptText(turns: readonly ListeningPracticeTurn[]): string {
	return turns.map((turn) => `${turn.name ?? turn.speaker}: ${turn.text}`).join('\n');
}



/** Today real del alumno (para resolver la tarea guiada y su slotKey). */
async function loadTodayView(actor: Actor, forPage: boolean): Promise<TodayView | null> {
	let view: TodayView | null;
	try {
		view = await getPlanning().getTodayView(actor);
	} catch (caught) {
		if (caught instanceof AuthorizationError) {
			await auditDenial(actor, 'learner.data.read', caught.decision);
			if (forPage) denyPage(caught.decision);
			return null;
		}
		if (caught instanceof PlanningRuleError) return null;
		throw caught;
	}
	return view;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const view = await loadTodayView(actor, true);
	if (!view) throw redirect(303, '/app');
	const taskId = event.params.taskId;
	const task = view.tasks.find(
		(candidate) => candidate.skill === 'listening' && candidate.guidedTaskId === taskId
	);
	if (!task) throw error(404, "This page isn't available.");
	const practice = getListeningPracticeView(taskId, { transcriptUnlocked: task.done });
	if (!practice) throw error(404, "This page isn't available.");
	// Nota DEV 42: sin `llm_transfer` la UI muestra el aviso de consentimiento
	// (0 llamada/0 ledger); Done sigue disponible.
	let reflectionAiAvailable: boolean;
	try {
		reflectionAiAvailable = await hasListeningReflectionConsent(actor.userId);
	} catch {
		reflectionAiAvailable = false;
	}
	return {
		reflectionAiAvailable,
		task: {
			id: task.id,
			guidedTaskId: taskId,
			title: task.title,
			reflectionPrompt: task.reflectionPrompt,
			minutes: task.minutes,
			done: task.done,
			reflection: task.reflection
		},
		extract: practice.extract,
		questions: practice.questions,
		transcript: practice.transcript
	};
};

export const actions: Actions = {
	/**
	 * Corrige un ítem; la clave solo se devuelve tras responder. Acepta `itemId`
	 * + `option` (Part 1/3) o `answer` (Part 2; texto del hueco). Se conserva
	 * `questionId` como alias del `itemId` anterior.
	 */
	check: async (event) => {
		await requireLearner(event);
		const form = await event.request.formData();
		const itemId = formText(form, 'itemId') || formText(form, 'questionId');
		const outcome = checkListeningPracticeAnswer(event.params.taskId, itemId, {
			...(form.has('option') ? { option: formText(form, 'option') } : {}),
			...(form.has('answer') ? { answer: formText(form, 'answer') } : {})
		});
		if (!outcome.ok) return fail(400, { error: outcome.error });
		const base = {
			ok: true as const,
			itemId: outcome.questionId,
			questionId: outcome.questionId,
			kind: outcome.kind,
			correct: outcome.correct,
			explanation: outcome.explanation
		};
		if (outcome.kind === 'choice') {
			return {
				...base,
				correctIndex: outcome.correctIndex,
				correctLetter: outcome.correctLetter
			};
		}
		return { ...base, correctAnswer: outcome.correctAnswer };
	},

	/** Cierra la práctica: exige respuesta válida en cada ítem y devuelve la transcripción. */
	finish: async (event) => {
		await requireLearner(event);
		const form = await event.request.formData();
		const raw = formText(form, 'answers');
		let answers: unknown;
		try {
			answers = JSON.parse(raw);
		} catch {
			return fail(400, { error: 'invalid_answers' });
		}
		const outcome = finishListeningPractice(event.params.taskId, answers);
		if (!outcome.ok) return fail(400, { error: outcome.error });
		return { ok: true as const, transcript: outcome.transcript };
	},

	/**
	 * Nota DEV 42 · feedback con IA de la reflexión (H-321/CU-61).
	 *
	 * Resuelve la tarea real del Today (nunca confía en un id del formulario);
	 * la transcripción solo se usa si la tarea ya estaba Done o si las dos
	 * respuestas se validan aquí con `finishListeningPractice`. Sin
	 * `llm_transfer` devuelve `consent` (0 llamada/0 ledger). El feedback no se
	 * persiste: vive en la pantalla; Done (`?/done`) sigue guardando la
	 * reflexión H-108. Round 2 exige la primera respuesta.
	 */
	'reflection-feedback': async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const taskId = event.params.taskId;
		const view = await loadTodayView(actor, false);
		const task = view?.tasks.find(
			(candidate) => candidate.skill === 'listening' && candidate.guidedTaskId === taskId
		);
		if (!task || !task.reflectionPrompt.trim()) return fail(400, { error: 'invalid_task' });

		const roundRaw = formText(form, 'round');
		const round = roundRaw === '2' ? 2 : roundRaw === '1' ? 1 : null;
		if (round === null) return fail(400, { error: 'invalid_round' });

		const reflection = singleLine(formText(form, 'reflection'));
		if (reflection.length === 0) return fail(400, { error: 'reflection_required' });
		if (reflection.length > 280) return fail(400, { error: 'reflection_too_long' });

		let previousReflection = '';
		if (round === 2) {
			previousReflection = singleLine(formText(form, 'previous_reflection'));
			if (previousReflection.length === 0) return fail(400, { error: 'previous_required' });
			if (previousReflection.length > 280) return fail(400, { error: 'previous_too_long' });
		}

		// La transcripción no se acepta del cliente: o la tarea ya estaba Done
		// (se lee del contenido) o se exigen las dos respuestas correctas.
		let transcript: ListeningPracticeTurn[] | null;
		if (task.done) {
			transcript = getListeningPracticeTranscript(taskId);
		} else {
			const rawAnswers = formText(form, 'answers');
			let answers: unknown;
			try {
				answers = JSON.parse(rawAnswers);
			} catch {
				return fail(400, { error: 'invalid_answers' });
			}
			const outcome = finishListeningPractice(taskId, answers);
			if (!outcome.ok) return fail(400, { error: 'invalid_answers' });
			transcript = outcome.transcript;
		}
		if (!transcript || transcript.length === 0) return fail(400, { error: 'invalid_task' });

		try {
			const result = await evaluateListeningReflection(actor, {
				question: task.reflectionPrompt,
				transcript: transcriptText(transcript),
				reflection,
				round,
				previousReflection: round === 2 ? previousReflection : null
			});
			return { ok: true as const, ...result };
		} catch {
			return {
				ok: true as const,
				state: 'failed' as const,
				round,
				failureCode: 'provider_error' as const
			};
		}
	},

	/**
	 * H-108 · registra la tarea guiada (Done + reflexión) desde la práctica.
	 * El `taskId` de H-108 es el slotKey de la semana; la tarea se resuelve por
	 * la ruta, nunca se confía en un id del formulario.
	 */
	done: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const taskId = event.params.taskId;
		const view = await loadTodayView(actor, false);
		const task = view?.tasks.find(
			(candidate) => candidate.skill === 'listening' && candidate.guidedTaskId === taskId
		);
		if (!task) return fail(400, { error: 'invalid_task' });
		const reflection = formText(form, 'reflection');
		try {
			await getPlanning().completeGuidedTask(actor, { taskId: task.id, reflection });
		} catch (caught) {
			if (caught instanceof PlanningRuleError) {
				return fail(400, { error: reflectionErrorCode(caught.code) });
			}
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				return fail(caught.decision.status, { error: 'forbidden' });
			}
			throw caught;
		}
		throw redirect(303, `${TODAY}?saved=1`);
	}
};

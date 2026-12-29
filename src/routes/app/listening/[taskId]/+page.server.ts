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
	getListeningPracticeView
} from '$lib/server/listening-practice';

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
	return {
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
	/** Corrige una pregunta; la clave solo se devuelve tras responder. */
	check: async (event) => {
		await requireLearner(event);
		const form = await event.request.formData();
		const outcome = checkListeningPracticeAnswer(
			event.params.taskId,
			formText(form, 'questionId'),
			formText(form, 'option')
		);
		if (!outcome.ok) return fail(400, { error: outcome.error });
		return {
			ok: true as const,
			questionId: outcome.questionId,
			correct: outcome.correct,
			correctIndex: outcome.correctIndex,
			correctLetter: String.fromCharCode(65 + outcome.correctIndex),
			explanation: outcome.explanation
		};
	},

	/** Cierra la práctica: exige las dos respuestas y devuelve la transcripción. */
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

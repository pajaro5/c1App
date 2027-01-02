/**
 * H-108 · Today mínimo (tareas guiadas `self_reported` + tarea semanal de
 * Writing) para que el Gherkin de tareas guiadas fuera de la app sea real.
 *
 * GET: load con las tareas guiadas de la semana actual del plan provisional
 *   (`tasks`: id, skill, title, instructions, reflectionPrompt, minutes,
 *   examLabel, done, reflection) y `saved` (`?saved=1`). H-204 añade
 *   `blocksPending: ['block2','block3']` y `session`
 *   (`state: ready|in_progress|done`, `targetMinutes`, `capMinutes`,
 *   `estimatedMinutes`, `reviewCount`, `blockLabel`, `startedAt`,
 *   `elapsedSeconds`, `offerEnd`, `capReached`) desde `getTodayView`; el
 *   botón de la tarjeta lleva a `/app/practice/session` (inicio/retoma). Si no hay
 *   plan (bloque 1 incompleto) → 303 a `/app`.
 * POST `?/done`: campos `taskId` (slotKey) y `reflection` (una línea,
 *   obligatoria, 1–280 caracteres tras normalizar espacios). Éxito → 303 a
 *   `/app/today?saved=1`; fallo → 400 `{ error, values }` con `error` =
 *   `reflection_required` | `reflection_too_long` | `invalid_task` |
 *   `forbidden` | `unknown`. Se puede reenviar (actualiza la reflexión).
 *   NO toca estimaciones: el slot cuenta minutos pero no cambia la estimación.
 * H-204 sustituirá este Today por la sesión diaria completa.
 */
import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getAssessment } from '$lib/server/auth/assessment';
import { getPlacement2HubStateOrNull } from '$lib/server/placement2';
import { getPlacementSpeakingHubState } from '$lib/server/placement-speaking';
import { auditDenial } from '$lib/server/auth/guards';
import { AuthorizationError, type Actor, type DenialDecision } from '$lib/server/auth/identity';
import {
	getPlanning,
	PlanningRuleError,
	type TodayView
} from '$lib/server/planning';
import { getNotifications, NotificationsRuleError } from '$lib/server/notifications';
import { getTodayWritingView } from '$lib/server/writing-today';
import { listListeningPracticeTaskIds } from '$lib/server/listening-practice';
import { SPEAKING_PRACTICE_TASK_ID } from '$lib/server/speaking-practice';
import { listReadingP8TaskIds } from '$lib/server/reading-p8';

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

function formErrorCode(code: PlanningRuleError['code']): string {
	switch (code) {
		case 'reflection_required':
		case 'reflection_too_long':
		case 'invalid_task':
			return code;
		default:
			return 'unknown';
	}
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	let view: TodayView | null;
	try {
		view = await getPlanning().getTodayView(actor);
	} catch (caught) {
		if (caught instanceof AuthorizationError) {
			await auditDenial(actor, 'learner.data.read', caught.decision);
			denyPage(caught.decision);
		}
		if (caught instanceof PlanningRuleError) throw redirect(303, '/app');
		throw caught;
	}
	if (!view) throw redirect(303, '/app');
	// H-208: aviso in-app N-L1 no leído de hoy (null si la sesión del día está
	// terminada/cerrada o no hay aviso). No marca leído; lo hace `?/reminderRead`.
	let reminderNotice: Awaited<ReturnType<ReturnType<typeof getNotifications>['getTodayReminder']>>;
	try {
		reminderNotice = await getNotifications().getTodayReminder(actor);
	} catch {
		reminderNotice = null;
	}
	// Encargo tanda 3 · H-503/H-317: una sola tarjeta `Weekly writing` (Write /
	// Open writing; Done si `drafts.submitted_at`). Si Writing falla, Today
	// sigue funcionando sin la tarjeta.
	let writing: Awaited<ReturnType<typeof getTodayWritingView>> = null;
	try {
		writing = await getTodayWritingView(actor);
	} catch {
		// La tarjeta es aditiva: si Writing falla, Today sigue disponible.
	}
	// H-320: los bloques pendientes se derivan del mismo avance que `/app`
	// (placement + hub de bloque 2 + speaking). Antes se devolvía siempre
	// ['block2','block3'] y `/app/today` podía decir "Blocks 2 and 3 are still
	// to come" cuando `/app` ya mostraba el 2 hecho. Así ambas pantallas dicen
	// lo mismo sobre lo que falta.
	const placement = await getAssessment().getPlacementState(actor.userId);
	const hub =
		placement.completedBlocks >= 1 ? await getPlacement2HubStateOrNull(actor.userId) : null;
	const speakingHub =
		placement.completedBlocks >= 1
			? await getPlacementSpeakingHubState(actor.userId).catch(() => null)
			: null;
	const completedBlocks = speakingHub?.completed
		? 3
		: hub
			? hub.completedBlocks
			: placement.completedBlocks;
	const block2Done = hub?.state === 'review' || completedBlocks >= 2;
	const block3Done = completedBlocks >= 3;
	const blocksPending: Array<'block2' | 'block3'> = [];
	if (!block2Done) blocksPending.push('block2');
	if (!block3Done) blocksPending.push('block3');
	// H-204: `session` viene de planning (getTodayView) y se expone
	// explícitamente. Encargo tanda 3: Writing no se pinta como tarea guiada
	// con reflexión/Done (semanal ni bloques de Writing); su única tarjeta es
	// `writing` (H-503). El slot `weekly_writing` sigue en el plan (35 min/G5).
	const guidedTasks = view.tasks.filter((task) => task.skill !== 'writing');
	return {
		...view,
		tasks: guidedTasks,
		blocksPending,
		session: view.session,
		reminderNotice,
		writing,
		// H-321: tareas guiadas de Listening que Today puede abrir en la app.
		listeningPracticeTaskIds: listListeningPracticeTaskIds(),
		// Nota DEV 44: Speaking P1 en la app (H-807); el resto sigue externa.
		speakingPracticeTaskIds: [SPEAKING_PRACTICE_TASK_ID],
		readingP8TaskIds: listReadingP8TaskIds(),
		saved: event.url.searchParams.get('saved') === '1'
	};
};

export const actions: Actions = {
	/** `?/done`: marca "Done" y guarda la reflexión de una línea de una tarea guiada. */
	done: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const rawTaskId = form.get('taskId');
		const rawReflection = form.get('reflection');
		const taskId = typeof rawTaskId === 'string' ? rawTaskId : '';
		const reflection = typeof rawReflection === 'string' ? rawReflection : '';
		try {
			await getPlanning().completeGuidedTask(actor, { taskId, reflection });
		} catch (caught) {
			if (caught instanceof PlanningRuleError) {
				return fail(400, {
					error: formErrorCode(caught.code),
					values: { taskId, reflection }
				});
			}
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				return fail(caught.decision.status, {
					error: 'forbidden',
					values: { taskId, reflection }
				});
			}
			throw caught;
		}
		throw redirect(303, '/app/today?saved=1');
	},

	/**
	 * H-208 `?/reminderRead`: marca leído el aviso in-app N-L1 (`noticeId`).
	 * Idempotente y solo dueño: siempre 303 `/app/today` (también si ya estaba
	 * leído o no existe); no learner → 400 `{ reminderError: 'forbidden' }`.
	 */
	reminderRead: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		if (actor.role !== 'learner') {
			return fail(400, { reminderError: 'forbidden' as const });
		}
		const form = await event.request.formData();
		const raw = form.get('noticeId');
		const noticeId = typeof raw === 'string' ? raw.trim() : '';
		if (noticeId.length > 0) {
			try {
				await getNotifications().markRead(actor, { ids: [noticeId] });
			} catch (caught) {
				if (caught instanceof NotificationsRuleError) {
					return fail(400, { reminderError: 'unknown' as const });
				}
				if (caught instanceof AuthorizationError) {
					await auditDenial(actor, 'learner.data.write', caught.decision);
					return fail(400, { reminderError: 'forbidden' as const });
				}
				throw caught;
			}
		}
		throw redirect(303, '/app/today');
	}
};

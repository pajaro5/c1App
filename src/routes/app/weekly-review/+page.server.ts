/**
 * H-612 · `/app/weekly-review` (`WeeklyReview`, CU-56/CU-60/CU-53; tutor-ia.md
 * §3, mockup `WeeklyReview`).
 *
 * Load: abre la última revisión semanal del alumno (`openLatestWeeklyReview`:
 * marca `opened_at` si está `ready`/`done`; `skipped` no se reabre). Incluye la
 * `initial_assessment` de H-404 si es la última; solo datos del propio alumno.
 *
 * Acción `?/respond` con `intent='save'|'done'`:
 * - `save` (meta/nota): guarda sin cerrar; `ready` sigue `ready`, `done` sigue
 *   `done` y conserva `completed_at`.
 * - `done`: guarda meta/nota y pasa `ready` → `done` con `completed_at`
 *   (idempotente; si ya estaba `done`, actualiza meta/nota y conserva el
 *   `completed_at` original).
 * Guarda de "última revisión": no actualiza una revisión de otra semana
 * (`review_stale` 409); `skipped` es de solo lectura (`review_closed` 409).
 * `skipped` lo marca H-611 al generar la siguiente semana (RN-83): no hay
 * acción manual de skip ni se inventa una.
 * Sin migración de datos; la columna `student_goal` la añade 0038.
 */
import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import {
	WeeklyReviewActionError,
	completeWeeklyReview,
	openLatestWeeklyReview,
	saveWeeklyReviewResponse
} from '$lib/server/coaching';

async function requireLearner(event: { locals: App.Locals }) {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	try {
		const review = await openLatestWeeklyReview(actor.userId);
		return { review, loadError: false };
	} catch {
		// Estado honesto: el componente muestra error + recargar; no se inventa
		// una revisión vacía ni se filtra el error de BD.
		return { review: null, loadError: true };
	}
};

export const actions: Actions = {
	respond: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const intent = formText(form, 'intent') === 'save' ? 'save' : 'done';
		const input = {
			reviewId: formText(form, 'reviewId'),
			studentGoal: formText(form, 'studentGoal') || null,
			studentNote: formText(form, 'studentNote') || null
		};
		try {
			const review =
				intent === 'save'
					? await saveWeeklyReviewResponse(actor.userId, input)
					: await completeWeeklyReview(actor.userId, input);
			return { ok: true as const, intent, review };
		} catch (caught) {
			if (caught instanceof WeeklyReviewActionError) {
				return fail(caught.status, {
					error: caught.code,
					intent,
					values: {
						studentGoal: input.studentGoal,
						studentNote: input.studentNote
					}
				});
			}
			throw caught;
		}
	}
};

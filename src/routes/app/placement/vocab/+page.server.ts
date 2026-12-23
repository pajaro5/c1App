import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getAssessment } from '$lib/server/auth/assessment';

/**
 * H-106 · Prueba de vocabulario (80 palabras: 60 reales + 20 pseudopalabras) y
 * reconocimiento PHaVE (20 acepciones en contexto).
 *
 * Contrato con la UI (ui-dev):
 * - `load` devuelve directamente la vista por fases: `words` (ítem actual,
 *   progress 1-based/80), `phrases` (progress 1-based/20) o `result`
 *   (`{ range:{min,max}, reliable, phaveBand }`). El resultado se muestra en
 *   esta misma pantalla; no hay ruta de resultado separada.
 * - Una respuesta por petición: acción `?/answer` con `itemId` + `answer`
 *   (`yes|no` en palabras; `0..3` en PHaVE). Éxito → 303 a esta misma ruta; el
 *   siguiente load devuelve el ítem pendiente o la fase `result`.
 * - Fallo → `fail(400, { error: 'invalid_answer' | 'stale_item' | 'unknown' })`.
 * - Perfil H-105 incompleto → 303 a `/app/placement/profile` (load y acción).
 * - Sin feedback de acierto ni claves; el progreso se guarda en servidor
 *   (`assessment.placement_sessions.result`), así que recargar no pierde respuestas.
 */
export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');

	const outcome = await getAssessment().getVocabView(actor.userId);
	if (outcome.status === 'profile_incomplete') throw redirect(303, '/app/placement/profile');
	return outcome.view;
};

export const actions: Actions = {
	answer: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		if (actor.role !== 'learner') throw error(403, 'Forbidden');

		const form = await event.request.formData();
		const rawItemId = form.get('itemId');
		const rawAnswer = form.get('answer');
		const itemId = typeof rawItemId === 'string' ? rawItemId : '';
		const answer = typeof rawAnswer === 'string' ? rawAnswer : '';

		const outcome = await getAssessment().submitAnswer(actor.userId, { itemId, answer });
		if (outcome.status === 'profile_incomplete') throw redirect(303, '/app/placement/profile');
		if (outcome.status === 'error') return fail(400, { error: outcome.error });
		throw redirect(303, '/app/placement/vocab');
	}
};

/**
 * H-405 · `/app/reassessment/result`: punto de partida actualizado tras la
 * reevaluación. Reutiliza la vista y el componente de H-404; los datos se
 * calculan en `getReassessmentResult` (estimaciones no provisionales si hay
 * evidencia suficiente, plan recalculado). La evaluación inicial no se toca.
 */
import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getReassessmentHubState, getReassessmentResult } from '$lib/server/reassessment';

export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	const hub = await getReassessmentHubState(actor.userId);
	if (hub.status !== 'completed') throw redirect(303, '/app/reassessment');
	const result = await getReassessmentResult(actor);
	if (!result) throw redirect(303, '/app/reassessment');
	return result;
};

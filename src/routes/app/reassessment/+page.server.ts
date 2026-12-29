/**
 * H-405 · hub `/app/reassessment`: estado de la reevaluación de la semana 3.
 * La elegibilidad (21 días desde el fin de la evaluación inicial) y el
 * siguiente paso se calculan en `src/lib/server/reassessment.ts`. No muestra
 * ítems, claves ni contenido de la evaluación.
 */
import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getReassessmentHubState } from '$lib/server/reassessment';

export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	const hub = await getReassessmentHubState(actor.userId);
	return { hub, displayName: actor.displayName ?? null };
};

import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getAssessment } from '$lib/server/auth/assessment';

/**
 * H-104 · Hub `/app` (pantalla PlacementStart/hub): load de solo lectura.
 *
 * No redirige: muestra la bienvenida y el estado de la evaluación. El CTA lo
 * decide la UI con `nextStep`:
 * - 'profile' → `/app/placement/profile` (H-105, auth-dev)
 * - 'vocab' → `/app/placement/vocab` (H-106)
 * - 'stage1' → etapa 1 (H-107, fuera de R1): sin enlace, "coming next"
 * - null → algún día, con el bloque 1 completado (no ocurre en R1)
 *
 * Tras H-106 el bloque 1 sigue `in_progress` (`completedBlocks: 0`): falta la
 * etapa 1 de Use of English y Reading. El hook ya exige sesión + rol learner;
 * aquí se comprueba el actor para obtener el nombre y no exponer datos ajenos.
 */
export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');

	const placement = await getAssessment().getPlacementState(actor.userId);
	return {
		displayName: actor.displayName || null,
		completedBlocks: placement.completedBlocks,
		nextStep: placement.nextStep
	};
};

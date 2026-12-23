import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getAssessment } from '$lib/server/auth/assessment';
import { getPlanning } from '$lib/server/planning';

/**
 * H-104/H-107/H-108 · Hub `/app`: load de solo lectura.
 *
 * No redirige: muestra la bienvenida y el estado de la evaluación. El CTA lo
 * decide la UI con `nextStep`:
 * - 'profile' → `/app/placement/profile` (H-105)
 * - 'vocab' → `/app/placement/vocab` (H-106)
 * - 'stage1' → `/app/placement/stage1` (H-107)
 * - 'result' → `/app/placement/result` (PlacementResult provisional, H-108)
 * - null → no aplica en R1
 *
 * Tras H-106: `completedBlocks: 0`, `nextStep: 'stage1'`.
 * Tras H-107 (etapa 1 hecha): `completedBlocks: 1`, `nextStep: 'result'`, y se
 * asegura el plan provisional de H-108 (`ensureProvisionalPlan`, idempotente)
 * para que PlacementResult sea pintable; su load también lo asegura.
 * El hook ya exige sesión + rol learner; aquí se comprueba el actor para obtener
 * el nombre y no exponer datos ajenos.
 */
export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');

	const placement = await getAssessment().getPlacementState(actor.userId);
	if (placement.completedBlocks >= 1) {
		try {
			await getPlanning().ensureProvisionalPlan(actor.userId);
		} catch {
			// El load de /app/placement/result vuelve a asegurar el plan (idempotente).
		}
	}

	return {
		displayName: actor.displayName || null,
		completedBlocks: placement.completedBlocks,
		nextStep: placement.nextStep
	};
};

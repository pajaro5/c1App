import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getAssessment } from '$lib/server/auth/assessment';
import { getPlanning } from '$lib/server/planning';
import { getPlacement2HubStateOrNull } from '$lib/server/placement2';
import { getPlacementSpeakingHubState } from '$lib/server/placement-speaking';
import { getReassessmentHubState } from '$lib/server/reassessment';

/**
 * H-104/H-107/H-108 · Hub `/app`: load + acciones de lectura (H-301).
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
 *
 * Encargo tanda 3 §13: la lectura (H-301/H-305/H-308) y sus acciones se
 * movieron a `/app/read`; `/app` deja de pintar «Reading now» y sigue siendo
 * el hub de la evaluación inicial/plan. No expone libros ni pasajes.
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

	// H-401: hub de bloques; tras bloque 1, CTA de bloque 2 (stage2/listening/
	// review) y bloque 3 → writing. `completedBlocks=2` solo tras review.
	const hub = placement.completedBlocks >= 1 ? await getPlacement2HubStateOrNull(actor.userId) : null;
	// H-403: bloque 3 completed (submit o no-mic) → completedBlocks=3 y nextStep='result'.
	const speakingHub =
		placement.completedBlocks >= 1
			? await getPlacementSpeakingHubState(actor.userId).catch(() => null)
			: null;
	// H-405: estado de la reevaluación de la semana 3 (sin ítems ni claves).
	const reassessment = await getReassessmentHubState(actor.userId).catch(() => null);
	return {
		displayName: actor.displayName || null,
		completedBlocks: speakingHub?.completed
			? 3
			: hub
				? hub.completedBlocks
				: placement.completedBlocks,
		nextStep: speakingHub?.completed ? 'result' : hub ? hub.nextStep : placement.nextStep,
		placementBlock2: hub
			? { state: hub.state, nextStep: hub.nextStep, href: hub.href }
			: null,
		reassessment: reassessment
			? {
					status: reassessment.status,
					nextStep: reassessment.nextStep,
					availableAt: reassessment.availableAt,
					completedAt: reassessment.completedAt
				}
			: null
	};
};

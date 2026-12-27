/**
 * H-108 · PlacementResult provisional ("Your starting point"; CU-59).
 *
 * GET: load de solo lectura.
 * - Si el bloque 1 no está completo (perfil + vocabulario/PHaVE + etapa 1) o
 *   aún no hay plan/estimaciones → 303 a `/app` (allí está el CTA correcto).
 * - Datos: rango por destreza (sin media única), banda inicial PHaVE, rango de
 *   vocabulario, plan de 2 semanas (`plan-v1`, `provisional`), reparto,
 *   explicaciones, primer género, límite de ítems nuevos y CTA a Today/account.
 * - Sin "pass"/"fail"/"aprobado"/"reprobado" en textos (RN-45); las etiquetas
 *   "Provisional" y los rangos los pinta la UI a partir de `provisional`,
 *   `basis`, `lo` y `hi`.
 * Solo learner: `/app` ya está guardado por los hooks; el servicio exige
 * dueño de los datos (`authorize`) y redirige a `/app` si no hay plan.
 */
import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { auditDenial } from '$lib/server/auth/guards';
import { AuthorizationError, type Actor, type DenialDecision } from '$lib/server/auth/identity';
import {
	getPlanning,
	PlanningRuleError,
	type PlacementResultView
} from '$lib/server/planning';
import { getInitialPlacementResult } from '$lib/server/placement-result';

function denyPage(decision: DenialDecision): never {
	throw error(
		decision.status === 404 ? 404 : decision.status === 401 ? 401 : 403,
		decision.status === 404 ? 'Not Found' : decision.status === 401 ? 'Unauthorized' : 'Forbidden'
	);
}

async function requireLearner(event: Parameters<PageServerLoad>[0]): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	// H-404: misma ruta; bloque 3 completed → punto de partida inicial. Si solo
	// bloque 1, se mantiene la vista H-108 (`mode='block1'`) sin cambios.
	const initial = await getInitialPlacementResult(actor);
	if (initial) return initial;
	let view: PlacementResultView | null;
	try {
		view = await getPlanning().getPlacementResultView(actor);
	} catch (caught) {
		if (caught instanceof AuthorizationError) {
			await auditDenial(actor, 'learner.data.read', caught.decision);
			denyPage(caught.decision);
		}
		if (caught instanceof PlanningRuleError) {
			// Falta una entrada que debería existir con el bloque 1 completo
			// (p. ej. estimaciones aún no persistidas): /app muestra el estado real.
			throw redirect(303, '/app');
		}
		throw caught;
	}
	if (!view) throw redirect(303, '/app');
	return { ...view, mode: 'block1' as const };
};

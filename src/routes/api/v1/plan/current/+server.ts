import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { missingSessionProblem, problem, problemForDecision } from '$lib/server/auth/problem';
import { AuthorizationError } from '$lib/server/auth/identity';
import { getPlanning, PlanningRuleError } from '$lib/server/planning';

/**
 * `GET /api/v1/plan/current` (H-108; api-eventos.md): plan provisional vigente
 * de la semana actual del aprendiz (o `null` si el bloque 1 no está completo).
 *
 * Solo learner: admin/tutor → 403 `forbidden_role` (problem+json); sin sesión
 * → 401 (lo exige el hook). El snapshot incluye `allocation`, `slots` (con
 * `kind`, `examPart`, `focus`, `guidedTask`), `writingGenre`, `guardsApplied`,
 * `explanations`, `phaveBand`, `newItemsPerDay`/`newItemsLimit` e `inputs`
 * reproducibles; nunca ítems ni claves del banco.
 */
export const GET: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return missingSessionProblem('session_expired');
	try {
		const plan = await getPlanning().getCurrentPlan(actor);
		return json({ plan }, { headers: { 'cache-control': 'no-store' } });
	} catch (caught) {
		if (caught instanceof AuthorizationError) return problemForDecision(caught.decision);
		if (caught instanceof PlanningRuleError) {
			return problem(503, 'plan_unavailable', 'Plan unavailable', {
				detail: 'The plan is not available yet.'
			});
		}
		throw caught;
	}
};

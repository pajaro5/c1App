import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getAssessment } from '$lib/server/auth/assessment';
import { auditDenial } from '$lib/server/auth/guards';
import { authorize } from '$lib/server/auth/identity';
import { missingSessionProblem, problemForDecision } from '$lib/server/auth/problem';

/**
 * GET /api/v1/placement/session (api-eventos.md §2, H-104).
 *
 * Devuelve `{ placement: PlacementState }`: estado de la evaluación inicial
 * (bloque actual, bloques, pasos de R1 y siguiente paso). Sin ítems, respuestas
 * ni claves. El hook ya exige sesión; el handler exige rol aprendiz (403
 * problem+json si no) y responde `cache-control: no-store`.
 */
export const GET: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return missingSessionProblem('session_expired');

	const decision = authorize(actor, 'learner.api.access');
	if (!decision.allowed) {
		await auditDenial(actor, 'learner.api.access', decision);
		return problemForDecision(decision);
	}

	const placement = await getAssessment().getPlacementState(actor.userId);
	return json({ placement }, { headers: { 'cache-control': 'no-store' } });
};

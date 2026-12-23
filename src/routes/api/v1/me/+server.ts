import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor, landingForRole } from '$lib/server/auth/actor';
import { missingSessionProblem } from '$lib/server/auth/problem';

/**
 * `GET /api/v1/me` (api-eventos.md §2, H-004): usuario, rol, capacidades y
 * entrada de su rol. El hook ya exige sesión; si falta, 401 problem+json.
 */
export const GET: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return missingSessionProblem('session_expired');
	return json(
		{
			user: {
				id: actor.userId,
				email: actor.email,
				displayName: actor.displayName,
				role: actor.role,
				capabilities: actor.capabilities
			},
			role: actor.role,
			capabilities: actor.capabilities,
			landing: landingForRole(actor.role)
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};

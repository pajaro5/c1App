import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor, landingForRole } from '$lib/server/auth/actor';
import { getIdentity } from '$lib/server/auth/identity';
import { missingSessionProblem } from '$lib/server/auth/problem';
import { readSessionToken } from '$lib/server/auth/session-cookie';

/**
 * `GET /api/auth/session`: sesión actual en JSON, sin datos de más.
 * Sin sesión responde 401 `application/problem+json` con `session_expired` o
 * `session_revoked` (pwa-seguridad §3), para que la PWA sepa si debe borrar su
 * base local al volver la red.
 */
export const GET: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) {
		let code: 'session_expired' | 'session_revoked' = 'session_expired';
		try {
			code = await getIdentity().describeMissingSession(readSessionToken(event));
		} catch {
			// Sin base de datos no se puede distinguir; se responde lo conservador.
		}
		return missingSessionProblem(code);
	}
	return json(
		{
			user: {
				id: actor.userId,
				email: actor.email,
				displayName: actor.displayName,
				role: actor.role,
				capabilities: actor.capabilities
			},
			landing: landingForRole(actor.role)
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};

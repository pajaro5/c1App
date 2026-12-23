/**
 * Actor de autorización a partir de la sesión del servidor (RN-58, H-005).
 * El rol y las capacidades salen de la base de datos a través del callback
 * `session` de Auth.js; nunca de datos enviados por el cliente.
 */
import type { RequestEvent } from '@sveltejs/kit';
import {
	isAdminCapability,
	isRole,
	landingForRole
} from '../modules/identity/domain/identity';
import type { Actor } from '../modules/identity/application/authorization';

export { landingForRole };

interface SessionUserLike {
	id?: unknown;
	email?: unknown;
	name?: unknown;
	displayName?: unknown;
	role?: unknown;
	capabilities?: unknown;
}

/** Valida y normaliza la sesión de Auth.js. Devuelve null si no hay sesión válida. */
export function actorFromSession(session: unknown): Actor | null {
	if (!session || typeof session !== 'object') return null;
	const user = (session as { user?: SessionUserLike | null }).user;
	if (!user || typeof user !== 'object') return null;
	const userId = typeof user.id === 'string' && user.id.length > 0 ? user.id : null;
	const email = typeof user.email === 'string' && user.email.length > 0 ? user.email : null;
	if (!userId || !email || !isRole(user.role)) return null;
	const capabilities = Array.isArray(user.capabilities)
		? user.capabilities.filter(isAdminCapability)
		: [];
	const displayName =
		typeof user.displayName === 'string' && user.displayName.length > 0
			? user.displayName
			: typeof user.name === 'string' && user.name.length > 0
				? user.name
				: email;
	return {
		userId,
		role: user.role,
		capabilities: user.role === 'admin' ? capabilities : [],
		email,
		displayName
	};
}

/** Actor de la petición actual; null si no hay sesión válida (RN-58). */
export async function getActor(event: Pick<RequestEvent, 'locals'>): Promise<Actor | null> {
	if (typeof event.locals?.auth !== 'function') return null;
	const session = await event.locals.auth();
	return actorFromSession(session);
}

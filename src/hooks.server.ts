// Carga `.env` antes de que auth lea `process.env` (también con `pnpm dev`).
import 'dotenv/config';
import { sequence } from '@sveltejs/kit/hooks';
import { redirect, type Handle } from '@sveltejs/kit';
import { authHandle } from '$lib/server/auth/auth';
import { authorizationHandle } from '$lib/server/auth/guards';
import { isDirectAuthSignInPath } from '$lib/server/auth/route-access';

/**
 * RN-57/RN-60: `/auth/signin/*` de Auth.js no se usa como atajo; el flujo
 * (límite de 5 solicitudes/hora, auditoría con hash y respuesta neutral) pasa
 * por las acciones de `/sign-in`. Cualquier intento directo vuelve a SignIn.
 */
const blockDirectAuthSignIn: Handle = async ({ event, resolve }) => {
	if (isDirectAuthSignInPath(event.url.pathname)) {
		throw redirect(303, '/sign-in');
	}
	return resolve(event);
};

/**
 * Orden: 1) bloqueo de atajos de Auth.js, 2) Auth.js (deja `event.locals.auth()`
 * y atiende `/auth/*`), 3) capa de autorización (grupos de rutas, 401/403/404
 * y auditoría).
 */
export const handle: Handle = sequence(blockDirectAuthSignIn, authHandle, authorizationHandle);

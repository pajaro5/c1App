// Carga `.env` antes de que auth lea `process.env` (también con `pnpm dev`).
import 'dotenv/config';
import { sequence } from '@sveltejs/kit/hooks';
import { isRedirect, redirect, type Handle } from '@sveltejs/kit';
import { authHandle } from '$lib/server/auth/auth';
import { authorizationHandle } from '$lib/server/auth/guards';
import { isDirectAuthSignInPath } from '$lib/server/auth/route-access';
import { assertAiConfig } from '$lib/server/ai-config';

// H-410: con AI_MODE=real y una variable del proveedor ausente la app no
// arranca (llm.md §6). En fake (defecto) no exige ninguna variable.
assertAiConfig();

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
 * H-205 · `Cache-Control: no-store` en toda respuesta con datos de usuario
 * (HTML/API/redirecciones/errores): raíz, sign-in, app, account, admin, tutor,
 * API y auth. Los assets públicos (`/offline-shell`, `/_app/**`, iconos,
 * manifest, `/content/**`) no pasan por aquí o quedan fuera de la lista y
 * pueden cachearse. Ver docs/specs/pwa-seguridad.md §2 y docs/runbooks/pwa.md.
 */
// H-306: `/consent` (aviso y prompt de transferencia) también es dato de
// usuario autenticado: no-store. `/legal` es público y puede cachearse.
const NO_STORE_PREFIXES = [
	'/sign-in',
	'/app',
	'/account',
	'/my-data',
	'/admin',
	'/tutor',
	'/api',
	'/auth',
	'/consent'
];
const NO_STORE_EXACT = new Set(['/']);

const noStoreResponse: Handle = async ({ event, resolve }) => {
	const pathname = event.url.pathname;
	const matches =
		NO_STORE_EXACT.has(pathname) ||
		NO_STORE_PREFIXES.some(
			(prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
		);
	if (!matches) return resolve(event);
	try {
		const response = await resolve(event);
		// Clonamos las cabeceras: algunas respuestas (p. ej. las de Auth.js en
		// `/auth/*`) las traen inmutables y `headers.set` lanzaría un 500. Así se
		// conservan `Set-Cookie` y el resto de cabeceras.
		const headers = new Headers(response.headers);
		headers.set('Cache-Control', 'no-store');
		const body = response.status === 204 || response.status === 304 ? null : response.body;
		return new Response(body, {
			status: response.status,
			statusText: response.statusText,
			headers
		});
	} catch (error) {
		// Los `redirect()`/`error()` lanzados por auth/guards (p. ej. `/app/today`
		// sin sesión → `/sign-in`, o un 403/404 de autorización) no pasan por
		// `resolve()`. Añadimos no-store al redirect si no hay cookies que
		// preservar; en `/auth/**` y cuando se fijan cookies (acciones de
		// `/sign-in`, callbacks de Auth.js) se relanza tal cual para no perder
		// Set-Cookie. En producción Caddy además fija no-store por ruta.
		if (isRedirect(error) && event.cookies.getAll().length === 0) {
			return new Response(null, {
				status: error.status,
				headers: { location: error.location, 'cache-control': 'no-store' }
			});
		}
		throw error;
	}
};

/**
 * Orden: 1) `no-store` en respuestas con datos (H-205; va primero para poder
 * añadirlo también a los `redirect()`/`error()` que lanzan los guards), 2)
 * bloqueo de atajos de Auth.js, 3) Auth.js (deja `event.locals.auth()` y
 * atiende `/auth/*`), 4) capa de autorización (grupos de rutas, 401/403/404 y
 * auditoría).
 */
export const handle: Handle = sequence(
	noStoreResponse,
	blockDirectAuthSignIn,
	authHandle,
	authorizationHandle
);

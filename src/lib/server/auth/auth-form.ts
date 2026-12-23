import type { RequestEvent } from '@sveltejs/kit';
import { readAuthCsrfToken } from './csrf';

/**
 * Construye un `RequestEvent` sintético cuyo formulario lleva los campos que
 * espera la acción `signIn` de @auth/sveltekit (`providerId`, opciones) y el
 * token CSRF de Auth.js. Se usa desde nuestras propias form actions para
 * conservar el flujo real de Auth.js (hash del token, envío del correo,
 * callback de OAuth) sin exponer `/auth/signin/*` como atajo.
 */
export function createAuthFormEvent(
	event: RequestEvent,
	fields: Record<string, string>
): RequestEvent {
	const form = new FormData();
	for (const [key, value] of Object.entries(fields)) form.set(key, value);
	const csrfToken = readAuthCsrfToken(event);
	if (csrfToken) form.set('csrfToken', csrfToken);
	const headers = new Headers(event.request.headers);
	headers.delete('content-type');
	headers.delete('content-length');
	const request = new Request(event.url, { method: 'POST', headers, body: form });
	return { ...event, request };
}

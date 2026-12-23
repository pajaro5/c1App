import type { RequestEvent } from '@sveltejs/kit';

/** Nombres de cookie de sesión de Auth.js (dev/http y prod/https con `__Secure-`). */
const SESSION_COOKIE_NAMES = ['__Secure-authjs.session-token', 'authjs.session-token'] as const;

/**
 * Lee el token de sesión de la cabecera `Cookie` sin pasar por Auth.js.
 * Solo se usa para distinguir `session_revoked` de `session_expired` cuando
 * Auth.js ya no encuentra la sesión (pwa-seguridad §3); nunca se registra.
 */
export function readSessionToken(event: Pick<RequestEvent, 'request'>): string | null {
	const header = event.request.headers.get('cookie');
	if (!header) return null;
	for (const part of header.split(';')) {
		const index = part.indexOf('=');
		if (index < 0) continue;
		const name = part.slice(0, index).trim();
		if (!(SESSION_COOKIE_NAMES as readonly string[]).includes(name)) continue;
		const rawValue = part.slice(index + 1).trim();
		if (!rawValue) continue;
		try {
			return decodeURIComponent(rawValue);
		} catch {
			return rawValue;
		}
	}
	return null;
}

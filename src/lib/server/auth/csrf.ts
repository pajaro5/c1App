import type { RequestEvent } from '@sveltejs/kit';

/**
 * Token CSRF de Auth.js a partir de su cookie (`token|hash`). @auth/sveltekit
 * se apoya en la protección de origen de SvelteKit y, al reenviar el POST a
 * Auth.js, exige este token en el cuerpo; lo leemos de la cookie que deja la
 * carga de la página (la sesión GET de Auth.js la crea si falta).
 */
const CSRF_COOKIE_NAMES = ['__Host-authjs.csrf-token', 'authjs.csrf-token'] as const;

export function readAuthCsrfToken(event: Pick<RequestEvent, 'cookies'>): string | null {
	for (const name of CSRF_COOKIE_NAMES) {
		const raw = event.cookies.get(name);
		if (!raw) continue;
		const token = raw.split('|')[0];
		if (token) return token;
	}
	return null;
}

import { redirect, type RequestEvent } from '@sveltejs/kit';
import { isSecureRequest } from './cookies';
import { getIdentity } from './identity';
import { readSessionToken } from './session-cookie';

const SESSION_COOKIE_NAMES = ['__Secure-authjs.session-token', 'authjs.session-token'] as const;

function clearSessionCookies(event: RequestEvent): void {
	const secure = isSecureRequest(event);
	for (const name of SESSION_COOKIE_NAMES) {
		event.cookies.delete(name, { path: '/', httpOnly: true, sameSite: 'lax', secure });
	}
}

/**
 * Cierre de sesión (CU-01 *a, RN-58): borra la sesión en el servidor y la
 * audita como revocada (401 `session_revoked` si alguien reutiliza la cookie),
 * borra la cookie de sesión y vuelve a SignIn. No depende de un endpoint de
 * logout de Auth.js: así el cierre funciona igual con o sin su CSRF.
 */
export async function performSignOut(event: RequestEvent): Promise<never> {
	try {
		await getIdentity().signOutCurrentSession(readSessionToken(event));
	} catch {
		console.error('[auth] no se pudo revocar la sesión');
	}
	clearSessionCookies(event);
	throw redirect(303, '/sign-in');
}

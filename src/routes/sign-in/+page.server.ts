import { fail, isRedirect, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { authSignInAction } from '$lib/server/auth/auth';
import { createAuthFormEvent } from '$lib/server/auth/auth-form';
import {
	readAndClearGoogleMarker,
	setGoogleMarkerCookie,
	setPendingEmailCookie
} from '$lib/server/auth/cookies';
import { isGoogleConfigured, readAuthEnv } from '$lib/server/auth/env';
import { getIdentity, isValidEmail, normalizeEmail } from '$lib/server/auth/identity';

/** Códigos estables que entiende la UI (ui-dev pone el copy en `src/lib/i18n/en.json`). */
const CANONICAL_ERRORS = new Set([
	'expired',
	'rate_limited',
	'google_no_invite',
	'invalid_email',
	'unknown'
]);

/** Traduce los errores de Auth.js a nuestros códigos estables. */
function mapAuthJsError(raw: string, viaGoogle: boolean): string {
	if (CANONICAL_ERRORS.has(raw)) return raw;
	switch (raw) {
		case 'Verification':
			// Enlace usado, vencido o inexistente (RN-57; CU-01 4a).
			return 'expired';
		case 'AccessDenied':
			// Google verificado sin invitación ni cuenta (CU-01 1a); en email,
			// una cuenta desactivada o invitación revocada entre medias.
			return viaGoogle ? 'google_no_invite' : 'expired';
		case 'OAuthAccountNotLinked':
			return viaGoogle ? 'google_no_invite' : 'unknown';
		default:
			return 'unknown';
	}
}

export const load: PageServerLoad = async (event) => {
	// La sesión GET de Auth.js deja la cookie CSRF que necesitan las acciones.
	await event.locals.auth();
	const rawError = event.url.searchParams.get('error');
	const viaGoogle = rawError ? readAndClearGoogleMarker(event) : false;
	if (rawError) {
		const mapped = mapAuthJsError(rawError, viaGoogle);
		// Canonicaliza la URL (p. ej. `?error=Verification` → `?error=expired`)
		// para que recargar no pierda el motivo.
		if (mapped !== rawError) throw redirect(303, `/sign-in?error=${mapped}`);
		return {
			googleEnabled: isGoogleConfigured(readAuthEnv()),
			error: mapped,
			deletionScheduled: deletionScheduledNotice(event)
		};
	}
	return {
		googleEnabled: isGoogleConfigured(readAuthEnv()),
		error: null,
		deletionScheduled: deletionScheduledNotice(event)
	};
};

/**
 * H-608 · Aviso tras confirmar el borrado (la cuenta queda desactivada y sin
 * sesiones): solo copy neutro, sin correo ni datos.
 */
function deletionScheduledNotice(event: { url: URL }): boolean {
	return event.url.searchParams.get('deletion') === 'scheduled';
}

async function dispatchToAuth(
	event: RequestEvent,
	fields: Record<string, string>
): Promise<void> {
	await authSignInAction(createAuthFormEvent(event, fields));
}

/** Pide a Auth.js el envío del enlace/código (el correo sale por SMTP: Mailpit en local). */
async function requestSignInEmail(event: RequestEvent, email: string): Promise<void> {
	try {
		await dispatchToAuth(event, {
			providerId: 'email',
			email,
			redirectTo: '/auth/complete'
		});
	} catch (caught) {
		if (!isRedirect(caught)) {
			// Sin datos personales en logs; la respuesta sigue siendo neutral (RN-59).
			console.error('[auth] no se pudo iniciar el enlace mágico');
		}
	}
}

export const actions: Actions = {
	/**
	 * `?/email` (campo `email`). Respuesta neutral siempre (RN-59):
	 * - email mal formado → 400 con `invalid_email` (no revela nada de cuentas);
	 * - invitación vigente o cuenta activa → envía enlace + código y va a check-email;
	 * - sin invitación ni cuenta → no envía nada y va a la MISMA pantalla;
	 * - más de 5 solicitudes/hora → check-email con `error=rate_limited` (también neutral).
	 */
	email: async (event) => {
		const form = await event.request.formData();
		const rawEmail = form.get('email');
		const typed = typeof rawEmail === 'string' ? rawEmail : '';
		const email = normalizeEmail(typed);
		if (!isValidEmail(email)) {
			return fail(400, { error: 'invalid_email', email: typed });
		}
		// cookie firmada con el correo tecleado: se pone siempre, haya o no invitación.
		setPendingEmailCookie(event, email);
		// La sesión GET deja/renueva la cookie CSRF si el cliente no la traía.
		await event.locals.auth();

		const outcome = await getIdentity().prepareSignInLink(email);
		if (outcome === 'rate_limited') {
			throw redirect(303, '/sign-in/check-email?error=rate_limited');
		}
		if (outcome === 'send') {
			await requestSignInEmail(event, email);
		}
		throw redirect(303, '/sign-in/check-email');
	},

	/**
	 * `?/google` (sin campos). Solo si Google está configurado (ADR-037); si no,
	 * la acción no hace nada. El registro cerrado lo aplica el callback `signIn`
	 * de Auth.js: Google sin invitación → `/sign-in?error=google_no_invite`.
	 */
	google: async (event) => {
		if (!isGoogleConfigured(readAuthEnv())) throw redirect(303, '/sign-in');
		await event.locals.auth();
		setGoogleMarkerCookie(event);
		try {
			await dispatchToAuth(event, { providerId: 'google', redirectTo: '/auth/complete' });
		} catch (caught) {
			if (isRedirect(caught)) throw caught;
			console.error('[auth] no se pudo iniciar el flujo de Google');
			throw redirect(303, '/sign-in?error=unknown');
		}
		// `signIn` de OAuth siempre lanza un redirect; si no, algo raro pasó.
		throw redirect(303, '/sign-in?error=unknown');
	}
};

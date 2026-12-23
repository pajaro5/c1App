import { fail, isRedirect, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { authSignInAction } from '$lib/server/auth/auth';
import { createAuthFormEvent } from '$lib/server/auth/auth-form';
import { readPendingEmail, setPendingEmailCookie } from '$lib/server/auth/cookies';
import { getIdentity, isValidEmail, normalizeEmail } from '$lib/server/auth/identity';

const CHECK_ERRORS = new Set(['rate_limited', 'expired', 'invalid_code', 'unknown']);

export const load: PageServerLoad = async (event) => {
	// Renueva/deja la cookie CSRF de Auth.js para `?/resend`.
	await event.locals.auth();
	const email = readPendingEmail(event);
	const rawError = event.url.searchParams.get('error');
	const error = rawError ? (CHECK_ERRORS.has(rawError) ? rawError : 'unknown') : null;
	let attemptsLeft: number | null = null;
	if (error === 'invalid_code') {
		const parsed = Number.parseInt(event.url.searchParams.get('attemptsLeft') ?? '', 10);
		if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 4) attemptsLeft = parsed;
	}
	// Confirmación neutral tras "Send a new link"; si hay error, manda el error.
	const resent = !error && event.url.searchParams.get('resent') === '1';
	return { email, error, attemptsLeft, resent };
};

async function requestSignInEmail(event: RequestEvent, email: string): Promise<void> {
	try {
		await authSignInAction(
			createAuthFormEvent(event, {
				providerId: 'email',
				email,
				redirectTo: '/auth/complete'
			})
		);
	} catch (caught) {
		if (!isRedirect(caught)) {
			console.error('[auth] no se pudo reenviar el enlace mágico');
		}
	}
}

export const actions: Actions = {
	/**
	 * `?/code` (campo `code`). El correo lo lee el servidor de la cookie firmada
	 * `c1_pending_email`; nunca viaja en el formulario.
	 * - Acierto dentro de los 15 min → callback de Auth.js (consume el token una
	 *   vez, crea la sesión y acepta la invitación si es el primer ingreso).
	 * - Fallo → 400 con `invalid_code` y los intentos restantes (1..4).
	 * - 5.º fallo o código vencido/usado → 400 con `expired` (puede pedir otro).
	 */
	code: async (event) => {
		const form = await event.request.formData();
		const rawCode = form.get('code');
		const code = typeof rawCode === 'string' ? rawCode.trim() : '';
		const email = readPendingEmail(event);
		if (!email) throw redirect(303, '/sign-in');

		const result = await getIdentity().verifyCode(email, code);
		if (result.status === 'ok') {
			const params = new URLSearchParams({
				callbackUrl: '/auth/complete',
				token: code,
				email
			});
			throw redirect(303, `/auth/callback/email?${params.toString()}`);
		}
		if (result.status === 'invalid_code') {
			return fail(400, { error: 'invalid_code', attemptsLeft: result.attemptsLeft });
		}
		return fail(400, { error: 'expired' });
	},

	/**
	 * `?/resend` (sin campos; `email` opcional si la cookie faltó). Misma
	 * respuesta neutral que `?/email`; éxito → `?resent=1` para el Alert de
	 * estado; rate limit → `?error=rate_limited`; sin correo → `/sign-in`.
	 */
	resend: async (event) => {
		let form: FormData;
		try {
			form = await event.request.formData();
		} catch {
			form = new FormData();
		}
		const fromForm = form.get('email');
		const email = normalizeEmail(
			readPendingEmail(event) ?? (typeof fromForm === 'string' ? fromForm : '')
		);
		if (!isValidEmail(email)) throw redirect(303, '/sign-in');
		setPendingEmailCookie(event, email);
		await event.locals.auth();

		const outcome = await getIdentity().prepareSignInLink(email);
		if (outcome === 'rate_limited') {
			throw redirect(303, '/sign-in/check-email?error=rate_limited');
		}
		if (outcome === 'send') {
			await requestSignInEmail(event, email);
		}
		throw redirect(303, '/sign-in/check-email?resent=1');
	}
};

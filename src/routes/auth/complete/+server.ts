import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor, landingForRole } from '$lib/server/auth/actor';
import { clearGoogleMarkerCookie, clearPendingEmailCookie } from '$lib/server/auth/cookies';

/**
 * Destino común tras verificar enlace, código o Google (callbackUrl de Auth.js).
 * Limpia las cookies del flujo, exige una sesión de servidor válida y lleva a
 * la entrada del rol: admin → `/admin`; learner/tutor → `/account` (R0).
 */
export const GET: RequestHandler = async (event) => {
	clearPendingEmailCookie(event);
	clearGoogleMarkerCookie(event);
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	throw redirect(303, landingForRole(actor.role));
};

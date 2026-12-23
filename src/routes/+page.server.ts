import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor, landingForRole } from '$lib/server/auth/actor';

/**
 * `/` (R1): sin sesión → `/sign-in`; con sesión → destino del rol:
 * admin `/admin`, learner `/app` (evaluación inicial / Today), tutor `/account`.
 */
export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	throw redirect(303, landingForRole(actor.role));
};

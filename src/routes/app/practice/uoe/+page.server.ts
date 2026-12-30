/**
 * H-702 · Índice de práctica de Use of English Parts 2–4.
 *
 * Rutas: `/app/practice/uoe` (este índice) y `/app/practice/uoe/[part]`.
 * Part 1 no está en C-05 y no se ofrece. No toca la sesión H-204 (`/app/practice/session`).
 */
import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getUoePractice } from '$lib/server/uoe-practice';

export const load: PageServerLoad = async ({ locals }) => {
	const actor = await getActor({ locals });
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	const parts = await getUoePractice().parts();
	return { parts };
};

/**
 * H-702 · Índice de práctica de Use of English Parts 1–4.
 *
 * Rutas: `/app/practice/uoe` (este índice) y `/app/practice/uoe/[part]`.
 * Part 1 (RUE1, multiple-choice cloze) se ofrece desde part1.yaml; Parts 2–4
 * siguen igual. No toca la sesión H-204 (`/app/practice/session`).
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

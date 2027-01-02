/** H-809/CU-64 · Practice → Errors to review (48). Solo learner dueño. */
import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getErrorsSummary, getErrorTurn } from '$lib/server/error-review';

export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	const summary = await getErrorsSummary(actor.userId);
	const reviewId = event.url.searchParams.get('review');
	const turn = reviewId ? await getErrorTurn(actor.userId, reviewId) : null;
	return {
		items: summary.items,
		due: summary.due,
		pending: summary.pending,
		turn
	};
};

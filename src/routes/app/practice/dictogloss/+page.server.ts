import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getDictoglossIndex, DictoglossError } from '$lib/server/dictogloss';

export const load: PageServerLoad = async ({ locals }) => {
	const actor = await getActor({ locals });
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	try {
		return { index: await getDictoglossIndex(actor) };
	} catch (caught) {
		if (caught instanceof DictoglossError) throw error(caught.status === 401 ? 401 : caught.status === 403 ? 403 : 404, 'Not Found');
		throw caught;
	}
};

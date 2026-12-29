/**
 * H-405 · `/app/reassessment/stage1` (CU-02a, C-10 routing-stage1).
 * Reutiliza el contrato de vista de H-107 (`PlacementStage1`): load devuelve
 * `Stage1View`; `?/answer` guarda la respuesta pendiente. No repite
 * vocabulario/PHaVE (ver `src/lib/server/reassessment.ts`).
 */
import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import {
	ReassessmentError,
	getReassessmentHubState,
	getReassessmentStage1View,
	submitReassessmentStage1Answer
} from '$lib/server/reassessment';

const HUB = '/app/reassessment';
const STAGE1 = '/app/reassessment/stage1';
const STAGE2 = '/app/reassessment/stage2';

export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');

	const hub = await getReassessmentHubState(actor.userId);
	if (hub.status === 'initial_incomplete' || hub.status === 'too_early') throw redirect(303, HUB);
	if (hub.status === 'completed') throw redirect(303, '/app/reassessment/result');
	if (hub.nextStep !== 'stage1') throw redirect(303, `/app/reassessment/${hub.nextStep ?? ''}`);

	try {
		const view = await getReassessmentStage1View(actor.userId);
		if (!view) throw redirect(303, STAGE2);
		return view;
	} catch (caught) {
		if (caught instanceof ReassessmentError) {
			if (caught.code === 'too_early' || caught.code === 'initial_incomplete') throw redirect(303, HUB);
			if (caught.code === 'already_completed') throw redirect(303, STAGE2);
		}
		throw caught;
	}
};

export const actions: Actions = {
	answer: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		if (actor.role !== 'learner') throw error(403, 'Forbidden');
		const form = await event.request.formData();
		const rawItemId = form.get('itemId');
		const rawAnswer = form.get('answer');
		try {
			const outcome = await submitReassessmentStage1Answer(actor.userId, {
				itemId: typeof rawItemId === 'string' ? rawItemId : '',
				answer: typeof rawAnswer === 'string' ? rawAnswer : ''
			});
			throw redirect(303, outcome.completed ? STAGE2 : STAGE1);
		} catch (caught) {
			if (caught instanceof ReassessmentError) {
				if (caught.code === 'too_early' || caught.code === 'initial_incomplete') throw redirect(303, HUB);
				if (caught.code === 'already_completed') throw redirect(303, STAGE2);
				if (caught.code === 'stale_item') return fail(409, { error: 'stale_item' as const });
				if (caught.code === 'invalid_answer') return fail(400, { error: 'invalid_answer' as const });
				return fail(400, { error: 'unknown' as const });
			}
			throw caught;
		}
	}
};

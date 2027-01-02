/**
 * H-503 · `/app/writing/creative` (`Creative`; lectura-escritura.md §4.2.1):
 * load (capítulo más reciente, género RN-18, chunks plan+due, task, draft,
 * evaluation, chunkFeedback), `?/generate` síncrono, `?/save` 200, `?/submit`
 * (Attempt W1/W2 + evaluación H-411 WEEKLY + uso de chunks), `?/retry-evaluation`
 * y `?/retry-chunks`. Solo learner dueño; admin 403; sin LLM real en tests.
 */
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import type { Actor } from '$lib/server/auth/identity';
import {
	CreativeError,
	generateCreativeTask,
	getCreativeView,
	retryCreativeChunks,
	retryCreativeEvaluation,
	saveCreativeDraft,
	submitCreative
} from '$lib/server/creative';

const CREATIVE = '/app/writing/creative';

async function requireLearner(event: Pick<RequestEvent, 'locals'>): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

function failFrom(caught: unknown) {
	if (caught instanceof CreativeError) {
		return fail(caught.status, { error: caught.code });
	}
	throw caught;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const view = await getCreativeView(actor);
	// 56 · con tarea y sin plan ni salto, el paso 3 no se puede abrir: paso 2.
	if (view.task && !view.plan && !view.planSkipped && !view.planGenreMismatch) {
		throw redirect(303, '/app/writing/plan');
	}
	return view;
};

export const actions: Actions = {
	generate: async (event) => {
		const actor = await requireLearner(event);
		try {
			await generateCreativeTask(actor);
			throw redirect(303, '/app/writing/plan');
		} catch (caught) {
			return failFrom(caught);
		}
	},
	save: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			return await saveCreativeDraft(actor, formText(form, 'text'));
		} catch (caught) {
			return failFrom(caught);
		}
	},
	submit: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const attemptId = formText(form, 'attemptId').trim();
		const text = formText(form, 'text');
		try {
			await submitCreative(actor, { attemptId, text });
			throw redirect(303, CREATIVE);
		} catch (caught) {
			return failFrom(caught);
		}
	},
	'retry-evaluation': async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const evaluationId = formText(form, 'evaluationId');
		try {
			await retryCreativeEvaluation(actor, evaluationId);
			throw redirect(303, CREATIVE);
		} catch (caught) {
			return failFrom(caught);
		}
	},
	'retry-chunks': async (event) => {
		const actor = await requireLearner(event);
		try {
			await retryCreativeChunks(actor);
			throw redirect(303, CREATIVE);
		} catch (caught) {
			return failFrom(caught);
		}
	}
};

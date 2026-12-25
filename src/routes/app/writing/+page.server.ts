/**
 * H-411 · `/app/writing` (CU-16): entrega PW-1 (ensayo 150–180 palabras, sin
 * timer). `?/submit` registra el Attempt Writing, crea la evaluación `queued`
 * (o `not_authorized` sin consentimiento; 0 LLM/0 job) y redirige a
 * `/app/result/[evaluationId]`. Aquí nunca se llama al LLM.
 */
import { fail, redirect, error, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import {
	EvaluationActionError,
	getWritingPageView,
	submitWriting
} from '$lib/server/evaluations';
import type { Actor } from '$lib/server/auth/identity';

async function requireLearner(event: Pick<Parameters<PageServerLoad>[0], 'locals'>): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function formString(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	return getWritingPageView(actor);
};

async function submitAction(event: RequestEvent) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const attemptId = formString(form, 'attemptId').trim();
	const text = formString(form, 'text');
	try {
		const result = await submitWriting(actor, { attemptId, text });
		throw redirect(303, `/app/result/${result.evaluationId}`);
	} catch (caught) {
		if (caught instanceof EvaluationActionError) {
			return fail(400, { error: caught.code });
		}
		throw caught;
	}
}

export const actions: Actions = {
	submit: submitAction
};

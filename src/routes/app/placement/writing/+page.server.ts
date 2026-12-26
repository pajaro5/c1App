/**
 * H-402 · `/app/placement/writing` (CU-02f; `placement.md` §7): escribir y ver
 * el resultado en la misma ruta. Timer de servidor 25:00 sin autoenvío;
 * `?/save` (borrador+restante, objeto plano), `?/pause` (guarda+detiene y 303
 * `/app`), `?/submit` (≥150; idempotente por attemptId; Attempt Writing +
 * evaluation motor H-411; sin autoevaluación), `?/retry-evaluation`.
 * Guardas: sin bloque 1 → stage1; sin Stage 2 → stage2; sin Listening → listening.
 */
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { EvaluationActionError } from '$lib/server/evaluations';
import type { Actor } from '$lib/server/auth/identity';
import {
	PlacementWritingError,
	getPlacementWritingView,
	guardRedirectTarget,
	pausePlacementWriting,
	retryPlacementEvaluation,
	savePlacementDraft,
	submitPlacementWriting
} from '$lib/server/placement-writing';

const WRITING = '/app/placement/writing';

async function requireLearner(event: Pick<RequestEvent, 'locals'>): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function formString(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

/** Guardas → redirect; resto → fail limpio (nunca 500 por datos del alumno). */
function failFrom(caught: unknown, event: RequestEvent) {
	if (caught instanceof PlacementWritingError) {
		const target = guardRedirectTarget(caught);
		if (target) throw redirect(303, target);
		if (caught.code === 'invalid_attempt') return fail(400, { error: caught.code });
		if (caught.code === 'too_short') return fail(400, { error: caught.code });
		if (caught.code === 'invalid_state') return fail(409, { error: caught.code });
		return fail(400, { error: 'unknown' });
	}
	if (caught instanceof EvaluationActionError) {
		if (caught.code === 'consent_required') return fail(400, { error: caught.code });
		if (caught.code === 'evaluation_not_found') return fail(404, { error: caught.code });
		if (caught.code === 'invalid_attempt') return fail(400, { error: 'invalid_attempt' });
		if (caught.code === 'invalid_text') return fail(400, { error: 'too_short' });
		return fail(400, { error: 'unknown' });
	}
	void event;
	throw caught;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	try {
		return await getPlacementWritingView(actor);
	} catch (caught) {
		if (caught instanceof PlacementWritingError) {
			const target = guardRedirectTarget(caught);
			if (target) throw redirect(303, target);
			throw error(500, 'Internal Error');
		}
		throw caught;
	}
};

export const actions: Actions = {
	save: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			const result = await savePlacementDraft(actor.userId, formString(form, 'draft'));
			return {
				ok: true as const,
				saved: true as const,
				remainingMs: result.timer.remainingMs,
				timer: result.timer
			};
		} catch (caught) {
			return failFrom(caught, event);
		}
	},
	pause: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			await pausePlacementWriting(actor.userId, formString(form, 'draft'));
			throw redirect(303, '/app');
		} catch (caught) {
			return failFrom(caught, event);
		}
	},
	submit: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const text = formString(form, 'text') || formString(form, 'draft');
		try {
			await submitPlacementWriting(actor, {
				attemptId: formString(form, 'attemptId'),
				text
			});
			throw redirect(303, WRITING);
		} catch (caught) {
			return failFrom(caught, event);
		}
	},
	'retry-evaluation': async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			await retryPlacementEvaluation(actor, formString(form, 'evaluationId'));
			throw redirect(303, WRITING);
		} catch (caught) {
			return failFrom(caught, event);
		}
	}
};

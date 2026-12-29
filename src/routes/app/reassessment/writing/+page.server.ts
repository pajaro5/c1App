/**
 * H-405 · `/app/reassessment/writing` (C-10, PW-2). Mismo contrato que
 * H-402/`placement/writing`; la ronda es `reassessment` (consigna y
 * evaluación PW-2; el Attempt/evaluation quedan enlazados al bloque 3 de la
 * reevaluación).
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

const HUB = '/app/reassessment';
const WRITING = '/app/reassessment/writing';
const ROUND = 'reassessment' as const;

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

function failFrom(caught: unknown, event: RequestEvent) {
	if (caught instanceof PlacementWritingError) {
		const target = guardRedirectTarget(caught, ROUND);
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
		return await getPlacementWritingView(actor, ROUND);
	} catch (caught) {
		if (caught instanceof PlacementWritingError) {
			const target = guardRedirectTarget(caught, ROUND);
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
			const result = await savePlacementDraft(actor.userId, formString(form, 'draft'), ROUND);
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
			await pausePlacementWriting(actor.userId, formString(form, 'draft'), ROUND);
			throw redirect(303, HUB);
		} catch (caught) {
			return failFrom(caught, event);
		}
	},
	submit: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const text = formString(form, 'text') || formString(form, 'draft');
		try {
			await submitPlacementWriting(
				actor,
				{ attemptId: formString(form, 'attemptId'), text },
				ROUND
			);
			throw redirect(303, WRITING);
		} catch (caught) {
			return failFrom(caught, event);
		}
	},
	'retry-evaluation': async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			await retryPlacementEvaluation(actor, formString(form, 'evaluationId'), ROUND);
			throw redirect(303, WRITING);
		} catch (caught) {
			return failFrom(caught, event);
		}
	}
};

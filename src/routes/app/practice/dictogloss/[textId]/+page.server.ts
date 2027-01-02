import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import {
	compareDictogloss,
	confirmDictoglossNew,
	declineDictoglossNew,
	DictoglossError,
	getDictoglossPractice
} from '$lib/server/dictogloss';

async function requireLearner(event: RequestEvent): Promise<NonNullable<Awaited<ReturnType<typeof getActor>>>> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function formString(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

function errorStatus(caught: DictoglossError): number {
	return [400, 401, 403, 404, 409, 502].includes(caught.status) ? caught.status : 500;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	try {
		return { practice: await getDictoglossPractice(actor, event.params.textId) };
	} catch (caught) {
		if (caught instanceof DictoglossError) throw error(caught.status === 401 ? 401 : caught.status === 403 ? 403 : 404, 'Not Found');
		throw caught;
	}
};

export const actions: Actions = {
	compare: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const attemptId = formString(form, 'attemptId').trim();
		const reconstruction = formString(form, 'reconstruction');
		const notes = formString(form, 'notes');
		const listens = Number(formString(form, 'listens')) || 1;
		try {
			const result = await compareDictogloss(actor, {
				attemptId,
				textId: event.params.textId,
				reconstruction,
				notes: notes.trim() ? notes : null,
				listens
			});
			if (result.error === 'compare_failed') {
				return fail(502, { error: 'compare_failed' as const, attempt: result.attempt });
			}
			return { attempt: result.attempt };
		} catch (caught) {
			if (caught instanceof DictoglossError) {
				return fail(errorStatus(caught), { error: caught.code });
			}
			throw caught;
		}
	},
	'confirm-new': async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const attemptId = formString(form, 'attemptId').trim();
		const targetId = formString(form, 'targetId').trim();
		try {
			const result = await confirmDictoglossNew(actor, { attemptId, targetId });
			return { attempt: result.attempt, pendingCap: result.pendingCap, confirmedTarget: targetId };
		} catch (caught) {
			if (caught instanceof DictoglossError) {
				return fail(errorStatus(caught), { error: caught.code, targetId });
			}
			throw caught;
		}
	},
	'decline-new': async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const attemptId = formString(form, 'attemptId').trim();
		const targetId = formString(form, 'targetId').trim();
		try {
			return { attempt: await declineDictoglossNew(actor, { attemptId, targetId }), declinedTarget: targetId };
		} catch (caught) {
			if (caught instanceof DictoglossError) {
				return fail(errorStatus(caught), { error: caught.code, targetId });
			}
			throw caught;
		}
	}
};
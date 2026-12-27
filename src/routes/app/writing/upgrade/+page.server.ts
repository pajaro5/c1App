/**
 * H-504 · `/app/writing/upgrade` (`Upgrade`; lectura-escritura.md §4.4/§4.4.1):
 * pasada de mejora sobre la última producción H-503 enviada y su evaluación
 * H-411. Load dueño; sin draft → 303 Creative; acciones `?/generate` síncrono,
 * `?/hint` (máx 2), `?/dismiss`, `?/save` 200, `?/submit-v2` (Attempt + H-411 v2
 * `WEEKLY`), `?/retry-evaluation`. Sin reescribir la frase del alumno.
 */
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import type { Actor } from '$lib/server/auth/identity';
import {
	UpgradeError,
	dismissUpgrade,
	generateUpgrade,
	getUpgradeView,
	hintUpgrade,
	retryUpgradeEvaluation,
	saveUpgradeV2,
	submitUpgradeV2
} from '$lib/server/upgrade';

const UPGRADE = '/app/writing/upgrade';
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
	if (caught instanceof UpgradeError) {
		if (caught.code === 'no_draft') throw redirect(303, CREATIVE);
		return fail(caught.status, { error: caught.code });
	}
	throw caught;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const view = await getUpgradeView(actor);
	if (!view) throw redirect(303, CREATIVE);
	return view;
};

export const actions: Actions = {
	generate: async (event) => {
		const actor = await requireLearner(event);
		try {
			await generateUpgrade(actor);
			throw redirect(303, UPGRADE);
		} catch (caught) {
			return failFrom(caught);
		}
	},
	hint: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			await hintUpgrade(actor, formText(form, 'suggestionId').trim());
			throw redirect(303, UPGRADE);
		} catch (caught) {
			return failFrom(caught);
		}
	},
	dismiss: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			await dismissUpgrade(actor, formText(form, 'suggestionId').trim());
			throw redirect(303, UPGRADE);
		} catch (caught) {
			return failFrom(caught);
		}
	},
	save: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			return await saveUpgradeV2(actor, formText(form, 'text'));
		} catch (caught) {
			return failFrom(caught);
		}
	},
	'submit-v2': async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			await submitUpgradeV2(actor, {
				attemptId: formText(form, 'attemptId').trim(),
				text: formText(form, 'text')
			});
			throw redirect(303, UPGRADE);
		} catch (caught) {
			return failFrom(caught);
		}
	},
	'retry-evaluation': async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			await retryUpgradeEvaluation(actor, formText(form, 'evaluationId'));
			throw redirect(303, UPGRADE);
		} catch (caught) {
			return failFrom(caught);
		}
	}
};

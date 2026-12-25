/**
 * H-401 · `/app/placement/stage2` (CU-02d): una parte a la vez (C-02 partes
 * 1–5; UoE 1–4 + Reading 5; sin Reading 7). `?/save` guarda la parte (vacía
 * permitida) y avanza; última → 303 `/app/placement/listening`. `?/pause`
 * guarda y vuelve a `/app`. Sin claves/explicaciones/score; reanudable.
 */
import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import {
	Placement2Error,
	getStage2View,
	pauseStage2,
	saveStage2Part
} from '$lib/server/placement2';

const STAGE2 = '/app/placement/stage2';
const LISTENING = '/app/placement/listening';
const STAGE1 = '/app/placement/stage1';

async function requireLearner(event: Pick<RequestEvent, 'locals'>) {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') {
		const { error } = await import('@sveltejs/kit');
		throw error(403, 'Forbidden');
	}
	return actor;
}

function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const outcome = await getStage2View(actor.userId);
	if (outcome.status === 'block1_incomplete') throw redirect(303, STAGE1);
	if (outcome.status === 'stage2_completed' || outcome.status === 'listening_started') {
		throw redirect(303, LISTENING);
	}
	return outcome.view;
};

async function save(event: Parameters<NonNullable<Actions['save']>>[0], pause: boolean) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const part = Number(formText(form, 'part'));
	const answers = formText(form, 'answers');
	try {
		if (pause) {
			await pauseStage2(actor.userId, { part, answers });
			throw redirect(303, '/app');
		}
		const result = await saveStage2Part(actor.userId, { part, answers });
		throw redirect(303, result.completed ? LISTENING : STAGE2);
	} catch (caught) {
		if (caught instanceof Placement2Error) {
			if (caught.code === 'block1_incomplete') throw redirect(303, STAGE1);
			if (caught.code === 'stage2_completed') throw redirect(303, LISTENING);
			return fail(caught.status, { error: caught.code });
		}
		throw caught;
	}
}

export const actions: Actions = {
	save: (event) => save(event, false),
	pause: (event) => save(event, true)
};

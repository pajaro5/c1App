/**
 * H-502 · `/app/writing/plan` (`WritingPlan`; lectura-escritura.md §4.1.1):
 * load del plan de escritura (género/plantillas/chunks C-07/C1 por registro),
 * `?/save` a `learner.drafts.plan` y `?/skip` con racha (3 → señal para H-612).
 * Solo learner dueño; requiere plan vigente; sin LLM; H-411/H-402 intactos.
 */
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import type { Actor } from '$lib/server/auth/identity';
import {
	WritingPlanError,
	getWritingPlanView,
	saveWritingPlan,
	skipWritingPlan
} from '$lib/server/writing-plan';
import { getWritingScaffolding } from '$lib/server/writing-guides';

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
	if (caught instanceof WritingPlanError) {
		return fail(caught.status, { error: caught.code });
	}
	throw caught;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const view = await getWritingPlanView(actor);
	// 56 · sin tarea no hay paso 2; tras saltar, H-502 sigue siendo editable
	// (su lógica/racha no cambia) y el flujo normal ya lleva a escribir.
	if (!view) throw redirect(303, '/app/writing/creative');
	// H-315: guía + inicios de párrafo solo en práctica (nunca evaluación inicial).
	const scaffolding = await getWritingScaffolding(actor.userId, view.genre);
	return { ...view, scaffolding };
};

export const actions: Actions = {
	save: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const structureId = formText(form, 'structureId').trim();
		const rawChunks = form.getAll('chunkIds');
		const chunkIds = rawChunks
			.flatMap((value) => (typeof value === 'string' ? value.split(',') : []))
			.map((value) => value.trim())
			.filter(Boolean);
		const c1Raw = formText(form, 'c1Code').trim();
		const c1Code = c1Raw.length > 0 ? c1Raw : null;
		try {
			await saveWritingPlan(actor, { structureId, chunkIds, c1Code });
			throw redirect(303, '/app/writing/plan');
		} catch (caught) {
			return failFrom(caught);
		}
	},
	skip: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		if (formText(form, 'confirmed') !== 'true') {
			return fail(400, { error: 'confirmation_required' as const });
		}
		try {
			await skipWritingPlan(actor);
			throw redirect(303, '/app/writing/creative');
		} catch (caught) {
			return failFrom(caught);
		}
	}
};

/**
 * H-401 · `/app/placement/listening` (CU-02e): LX1→LX3; 2 reproducciones por
 * extracto controladas en servidor (`?/play` atómico; 3.ª → 409
 * `no_plays_left`); `?/answer` autosave (`extractId,itemId,option`);
 * `?/submit` por extracto; tras LX3 → review en la misma ruta (transcript,
 * audio con velocidad, respuestas read-only; `?/answer`/`?/submit` → 409
 * `invalid_state`); `?/continue` → 303 `/app/placement/writing` (H-402).
 */
import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import {
	Placement2Error,
	continueToBlock3,
	getListeningView,
	playListening,
	saveListeningAnswer,
	saveListeningWord,
	submitListeningExtract,
	updateListeningWord
} from '$lib/server/placement2';

const LISTENING = '/app/placement/listening';
const STAGE2 = '/app/placement/stage2';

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

function failFrom(caught: unknown) {
	if (caught instanceof Placement2Error) {
		// Guards limpias: bloque 1 → stage1; bloque 2 sin Stage 2 → stage2.
		if (caught.code === 'block1_incomplete') throw redirect(303, '/app/placement/stage1');
		if (caught.code === 'stage2_incomplete') throw redirect(303, STAGE2);
		return fail(caught.status, {
			error: caught.code,
			...(caught.code === 'missing_answers' && caught.missingItemIds
				? { missingItemIds: caught.missingItemIds }
				: {}),
			...(caught.code === 'no_plays_left' ? { playsUsed: 2, playsLeft: 0 } : {})
		});
	}
	return fail(400, { error: 'unknown' as const });
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const outcome = await getListeningView(actor.userId);
	if (outcome.status === 'block1_incomplete') throw redirect(303, '/app/placement/stage1');
	if (outcome.status === 'stage2_incomplete') throw redirect(303, STAGE2);
	return outcome.view;
};

export const actions: Actions = {
	play: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			const result = await playListening(actor.userId, formText(form, 'extractId'));
			// Form action: objeto plano (no Response/json; SvelteKit lo exige).
			return { ok: true, ...result };
		} catch (caught) {
			return failFrom(caught);
		}
	},
	answer: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const option = formText(form, 'option') || formText(form, 'answer');
		try {
			const result = await saveListeningAnswer(actor.userId, {
				extractId: formText(form, 'extractId'),
				itemId: formText(form, 'itemId'),
				answer: option
			});
			// Form action: objeto plano (no Response/json; SvelteKit lo exige).
			return { ok: true, ...result };
		} catch (caught) {
			return failFrom(caught);
		}
	},
	submit: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			await submitListeningExtract(actor.userId, formText(form, 'extractId'));
			throw redirect(303, LISTENING);
		} catch (caught) {
			if (caught instanceof Placement2Error) return failFrom(caught);
			throw caught;
		}
	},
	continue: async (event) => {
		const actor = await requireLearner(event);
		try {
			await continueToBlock3(actor.userId);
			throw redirect(303, '/app/placement/writing');
		} catch (caught) {
			if (caught instanceof Placement2Error) return failFrom(caught);
			throw caught;
		}
	},
	// H-314 · solo review: guardar una palabra/chunk de la transcripción.
	'save-word': async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			const result = await saveListeningWord(actor.userId, {
				extractId: formText(form, 'extractId'),
				turnIndex: Number(formText(form, 'turnIndex')),
				start: Number(formText(form, 'start')),
				end: Number(formText(form, 'end'))
			});
			return { ok: true as const, ...result };
		} catch (caught) {
			return failFrom(caught);
		}
	},
	// H-314 · solo review: triage/acepción/chunk de una captura listening (H-303).
	triage: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const triageRaw = formText(form, 'triageFinal');
		const hasSense = form.has('senseId');
		const senseRaw = formText(form, 'senseId');
		const hasChunk = form.has('chunkAccepted');
		const chunkRaw = formText(form, 'chunkAccepted');
		try {
			await updateListeningWord(actor.userId, {
				captureId: formText(form, 'captureId'),
				...(triageRaw
					? {
							triageFinal: triageRaw as 'high_value' | 'low_frequency' | 'book_only'
						}
					: {}),
				...(hasSense ? { senseId: senseRaw.trim() ? senseRaw : null } : {}),
				...(hasChunk ? { chunkAccepted: chunkRaw === 'true' } : {})
			});
			return { ok: true as const };
		} catch (caught) {
			return failFrom(caught);
		}
	}
};

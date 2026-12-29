/**
 * H-405 · `/app/reassessment/listening` (C-10, LX5 y LX7). Mismo contrato que
 * H-401/`placement/listening`; la ronda es `reassessment` y la review continúa
 * a `/app/reassessment/writing`.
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

const LISTENING = '/app/reassessment/listening';
const STAGE2 = '/app/reassessment/stage2';
const ROUND = 'reassessment' as const;

async function requireLearner(event: Pick<RequestEvent, 'locals'>) {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw redirect(303, '/app');
	return actor;
}

function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

function failFrom(caught: unknown) {
	if (caught instanceof Placement2Error) {
		if (caught.code === 'block1_incomplete') throw redirect(303, '/app/reassessment/stage1');
		if (caught.code === 'stage2_incomplete') throw redirect(303, STAGE2);
		return fail(caught.status, {
			error: caught.code,
			...(caught.code === 'no_plays_left' ? { playsUsed: 2, playsLeft: 0 } : {})
		});
	}
	return fail(400, { error: 'unknown' as const });
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const outcome = await getListeningView(actor.userId, ROUND);
	if (outcome.status === 'block1_incomplete') throw redirect(303, '/app/reassessment/stage1');
	if (outcome.status === 'stage2_incomplete') throw redirect(303, STAGE2);
	return outcome.view;
};

export const actions: Actions = {
	play: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			return { ok: true, ...(await playListening(actor.userId, formText(form, 'extractId'), ROUND)) };
		} catch (caught) {
			return failFrom(caught);
		}
	},
	answer: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const option = formText(form, 'option') || formText(form, 'answer');
		try {
			return {
				ok: true,
				...(await saveListeningAnswer(
					actor.userId,
					{
						extractId: formText(form, 'extractId'),
						itemId: formText(form, 'itemId'),
						answer: option
					},
					ROUND
				))
			};
		} catch (caught) {
			return failFrom(caught);
		}
	},
	submit: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			await submitListeningExtract(actor.userId, formText(form, 'extractId'), ROUND);
			throw redirect(303, LISTENING);
		} catch (caught) {
			if (caught instanceof Placement2Error) return failFrom(caught);
			throw caught;
		}
	},
	continue: async (event) => {
		const actor = await requireLearner(event);
		try {
			await continueToBlock3(actor.userId, ROUND);
			throw redirect(303, '/app/reassessment/writing');
		} catch (caught) {
			if (caught instanceof Placement2Error) return failFrom(caught);
			throw caught;
		}
	},
	'save-word': async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			return {
				ok: true as const,
				...(await saveListeningWord(
					actor.userId,
					{
						extractId: formText(form, 'extractId'),
						turnIndex: Number(formText(form, 'turnIndex')),
						start: Number(formText(form, 'start')),
						end: Number(formText(form, 'end'))
					},
					ROUND
				))
			};
		} catch (caught) {
			return failFrom(caught);
		}
	},
	triage: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const triageRaw = formText(form, 'triageFinal');
		const hasSense = form.has('senseId');
		const senseRaw = formText(form, 'senseId');
		const hasChunk = form.has('chunkAccepted');
		const chunkRaw = formText(form, 'chunkAccepted');
		try {
			await updateListeningWord(
				actor.userId,
				{
					captureId: formText(form, 'captureId'),
					...(triageRaw
						? { triageFinal: triageRaw as 'high_value' | 'low_frequency' | 'book_only' }
						: {}),
					...(hasSense ? { senseId: senseRaw.trim() ? senseRaw : null } : {}),
					...(hasChunk ? { chunkAccepted: chunkRaw === 'true' } : {})
				},
				ROUND
			);
			return { ok: true as const };
		} catch (caught) {
			return failFrom(caught);
		}
	}
};

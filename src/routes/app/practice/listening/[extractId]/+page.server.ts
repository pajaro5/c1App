/**
 * H-801 · `/app/practice/listening/[extractId]` (Listening auténtico, C-12).
 *
 * Load: contexto + audio + preguntas/opciones; nunca `answer`, `explanation`,
 * `script` ni `answers`. Acciones:
 * - `?/finish`: valida todas las respuestas, registra el Attempt
 *   `listening_practice` (idempotente por `attemptId`), devuelve corrección,
 *   explicación donde exista (Part 4 no la trae), transcripción y palabras
 *   guardadas + siguiente extracto sin hacer.
 * - `?/save-word` y `?/triage`: reutilizan H-314/H-303 (`transcript-capture`)
 *   solo después de entregar; el servidor comprueba el Attempt.
 */
import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import type { Actor } from '$lib/server/auth/identity';
import {
	finishListeningBank,
	getListeningBankView,
	ListeningBankError,
	saveListeningBankWord,
	updateListeningBankWord
} from '$lib/server/listening-bank';

async function requireLearner(event: { locals: App.Locals }): Promise<Actor> {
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
	if (caught instanceof ListeningBankError) {
		return fail(caught.status, { error: caught.code });
	}
	throw caught;
}

export const load: PageServerLoad = async (event) => {
	await requireLearner(event);
	const extract = await getListeningBankView(event.params.extractId);
	if (!extract) throw error(404, "This page isn't available.");
	return { extract };
};

export const actions: Actions = {
	finish: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const raw = formText(form, 'answers');
		let answers: unknown;
		try {
			answers = JSON.parse(raw);
		} catch {
			return fail(400, { error: 'invalid_answers' });
		}
		const outcome = await finishListeningBank(actor.userId, event.params.extractId, {
			attemptId: formText(form, 'attemptId'),
			answers
		});
		if (outcome.status === 'not_found') return fail(404, { error: 'not_found' });
		if (outcome.status === 'invalid') {
			return fail(outcome.code === 'attempt_conflict' ? 409 : 400, { error: outcome.code });
		}
		return { ok: true as const, ...outcome.view, duplicate: outcome.duplicate };
	},

	saveWord: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		try {
			const result = await saveListeningBankWord(actor.userId, {
				extractId: event.params.extractId,
				turnIndex: Number(formText(form, 'turnIndex')),
				start: Number(formText(form, 'start')),
				end: Number(formText(form, 'end'))
			});
			return { ok: true as const, capture: result.capture, created: result.created };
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
			const capture = await updateListeningBankWord(actor.userId, {
				captureId: formText(form, 'captureId'),
				...(triageRaw
					? {
							triageFinal: triageRaw as 'high_value' | 'low_frequency' | 'book_only'
						}
					: {}),
				...(hasSense ? { senseId: senseRaw.trim() ? senseRaw : null } : {}),
				...(hasChunk ? { chunkAccepted: chunkRaw === 'true' } : {})
			});
			return { ok: true as const, capture };
		} catch (caught) {
			return failFrom(caught);
		}
	}
};

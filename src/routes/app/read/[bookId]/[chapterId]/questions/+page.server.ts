/**
 * H-501 · `/app/read/[bookId]/[chapterId]/questions` (`Comprehension`;
 * lectura-escritura.md §3; CU-32/CU-42).
 *
 * Load: capítulo propio y terminado; sin `llm_transfer` → `needs_consent`
 * (ofrece activar AI feedback y el banco; 0 LLM); si no hay set vigente →
 * `needs_generation` (la UI
 * pide `?/generate`); si hay set → `ready`/`failed`. Las preguntas de la
 * vista nunca llevan clave, evidencia ni explicación antes de responder.
 * Acciones: `?/generate` y `?/answer`; ambos devuelven `{ok:true}` o `fail`.
 * Solo learner dueño; admin 403; capítulo ajeno/inexistente 404.
 */
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import type { Actor } from '$lib/server/auth/identity';
import {
	ComprehensionError,
	answerComprehension,
	generateComprehension,
	getComprehensionPage
} from '$lib/server/comprehension';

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
	if (caught instanceof ComprehensionError) {
		return fail(caught.status, { error: caught.code });
	}
	throw caught;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const outcome = await getComprehensionPage(actor.userId, event.params.bookId, event.params.chapterId);
	if (outcome.kind === 'not_found') throw error(404, 'Not found');
	if (outcome.kind === 'not_finished') {
		throw redirect(303, `/app/read/${outcome.bookId}/${outcome.chapterId}`);
	}
	return outcome.data;
};

export const actions: Actions = {
	generate: async (event) => {
		const actor = await requireLearner(event);
		try {
			await generateComprehension(actor.userId, event.params.bookId, event.params.chapterId);
			return { ok: true as const };
		} catch (caught) {
			return failFrom(caught);
		}
	},
	answer: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const questionIndex = Number.parseInt(formText(form, 'questionIndex'), 10);
		if (!Number.isInteger(questionIndex) || questionIndex < 0) {
			return fail(400, { error: 'invalid_question' });
		}
		try {
			await answerComprehension(actor.userId, event.params.bookId, event.params.chapterId, {
				questionIndex,
				answer: formText(form, 'answer')
			});
			return { ok: true as const };
		} catch (caught) {
			return failFrom(caught);
		}
	}
};

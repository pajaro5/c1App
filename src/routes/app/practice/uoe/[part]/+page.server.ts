/**
 * H-702 · Práctica de una tarea completa de UoE Parts 2–4.
 *
 * Load: selecciona tarea (no vista 60 días → subdestreza más débil → más
 * antigua) y devuelve SOLO la vista sin respuestas/explicaciones; la estrategia
 * C-06 viaja aparte. POST `?/submit`: corrige en servidor, registra Attempt
 * `uoe_practice` (append-only, sin FSRS/ReviewLog) y devuelve feedback por
 * pregunta (respuesta aceptada, explicación, subdestreza). Sin claves antes de
 * responder; sin LLM; sin migración.
 */
import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { AuthorizationError, type Actor } from '$lib/server/auth/identity';
import { getUoePractice, isUoePart, type UoeMode } from '$lib/server/uoe-practice';

function requireLearner(actor: Actor | null): Actor {
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function parsePart(raw: string | undefined): 2 | 3 | 4 {
	const value = Number(raw);
	if (!isUoePart(value)) throw error(404, 'Not Found');
	return value;
}

function parseMode(raw: string | null | undefined): UoeMode {
	return raw === 'timed' ? 'timed' : 'untimed';
}

function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

export const load: PageServerLoad = async ({ params, url, locals }) => {
	const actor = requireLearner(await getActor({ locals }));
	const part = parsePart(params.part);
	const mode = parseMode(url.searchParams.get('mode'));
	let loaded;
	try {
		loaded = await getUoePractice().load(actor.userId, part, mode);
	} catch (caught) {
		if (caught instanceof AuthorizationError) {
			throw error(caught.decision.status === 404 ? 404 : caught.decision.status === 401 ? 401 : 403, 'Forbidden');
		}
		throw caught;
	}
	if (!loaded) throw error(404, 'Not Found');
	return loaded;
};

export const actions: Actions = {
	submit: async ({ params, request, locals }) => {
		const actor = requireLearner(await getActor({ locals }));
		const part = parsePart(params.part);
		const form = await request.formData();
		const taskId = formText(form, 'taskId');
		const attemptId = formText(form, 'attemptId');
		const mode = parseMode(formText(form, 'mode'));
		const answers: Record<string, string> = {};
		for (const [key, value] of form.entries()) {
			if (key.startsWith('answer_') && typeof value === 'string') {
				answers[key.slice('answer_'.length)] = value;
			}
		}
		let result;
		try {
			result = await getUoePractice().submit(actor.userId, {
				attemptId,
				taskId,
				part,
				mode,
				answers
			});
		} catch (caught) {
			if (caught instanceof AuthorizationError) {
				return fail(caught.decision.status === 404 ? 404 : 403, { error: 'unknown' as const });
			}
			throw caught;
		}
		if (result.status === 'not_found') throw error(404, 'Not Found');
		if (result.status === 'invalid') {
			return fail(400, { error: result.code });
		}
		return { feedback: result.feedback };
	}
};

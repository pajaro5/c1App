/**
 * H-702 · Práctica de una tarea completa de UoE Parts 1–4.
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
import { getUoePractice, isUoePart, type UoeMode, type UoePart } from '$lib/server/uoe-practice';
import { getSubskillName } from '$lib/server/subskills';
import { listErrorReviews, proposeUoeErrors } from '$lib/server/error-review';

function requireLearner(actor: Actor | null): Actor {
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function parsePart(raw: string | undefined): UoePart {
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
	// Nota DEV 48 · las propuestas UoE persisten para sobrevivir a la recarga:
	// el panel reutiliza `data.errorReview` (proposed del aprendiz) tras el
	// submit; el detalle del intento/feedback no se reconstruye aquí.
	// H-702/59 · 48 guarda `source_ref.part`; las propuestas se filtran por la
	// parte actual: Part 1 no muestra propuestas de 2–4; 2–4 solo las suyas.
	// (Si una fila antigua no tuviera `part`, no se muestra en ninguna parte.)
	const proposedAll = await listErrorReviews(actor.userId, {
		source: 'uoe_practice',
		statuses: ['proposed']
	});
	const proposed = proposedAll.filter((row) => {
		const rowPart = (row.sourceRef as { part?: unknown } | null)?.part;
		return typeof rowPart === 'number' ? rowPart === part : false;
	});
	return { ...loaded, errorReview: proposed };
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
		// H-702 · la corrección muestra el nombre de C-03 (el mismo del mapa);
		// el código sigue en `subskill` para datos/`data-subskill`. Si un código
		// no está en C-03 se conserva el código en vez de inventar un nombre.
		const feedback = {
			...result.feedback,
			items: result.feedback.items.map((item) => ({
				...item,
				subskillName: getSubskillName(item.subskill) ?? item.subskill
			}))
		};
		// 48 (H-809) cubre UoE Parts 2–4; Part 1 (RUE1/multiple choice) no genera
		// propuestas de error de 48 (no se toca 48 en esta entrega).
		const errorReview =
			part === 1
				? []
				: await proposeUoeErrors(actor.userId, {
						attemptId,
						part,
						items: result.feedback.items
					});
		return { feedback, errorReview };
	}
};

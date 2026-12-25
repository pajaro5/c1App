/**
 * H-305 · `POST /api/v1/reading/chapters/[chapterId]/finish`: termina el
 * capítulo del dueño y devuelve su “Spot it” (marcos C-07 desbloqueados y sin
 * sembrar detectados en el pasaje). Body vacío; idempotente (repetir devuelve
 * el snapshot guardado, sin re-detectar ni duplicar ítems/contextos).
 *
 * Respuesta 200: `{ chapterFinished:true, alreadyFinished:boolean,
 * spotIt:[{frameId, senseId, functionId, functionLabel, phrase,
 * match:{start,end}, wave, noticedAt}] }` — `phrase` (frase del pasaje) y
 * `match` son privados del dueño; nunca en URL/logs/auditoría/LLM.
 * 401 anónimo; 403 otro rol; 404 capítulo inexistente o ajeno (sin revelar);
 * 503 si content C-07 no está disponible; 4xx/5xx JSON.
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getPlanning, PlanningRuleError } from '$lib/server/planning';

function fail(status: number, code: string): Response {
	return json({ error: code }, { status, headers: { 'cache-control': 'no-store' } });
}

export const POST: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return fail(401, 'unauthorized');
	if (actor.role !== 'learner') return fail(403, 'forbidden_role');
	try {
		const result = await getPlanning().completeChapter(
			actor.userId,
			event.params.chapterId
		);
		return json(
			{
				chapterFinished: true,
				alreadyFinished: result.alreadyFinished,
				spotIt: result.spotIt
			},
			{ headers: { 'cache-control': 'no-store' } }
		);
	} catch (caught) {
		if (caught instanceof PlanningRuleError) {
			if (caught.code === 'chapter_not_found') return fail(404, 'not_found');
			if (caught.code === 'c07_unavailable') return fail(503, 'c07_unavailable');
			return fail(400, 'invalid_request');
		}
		throw caught;
	}
};

/**
 * Punto 51/55 · `POST /api/v1/reading/meanings`: candidatos de la misma POS,
 * aviso/etiquetas si la POS no es clara, oferta de frase completa y decisión
 * por defecto de Review/Don't review. Sin IA, sin persistencia, sin datos de
 * otro aprendiz. Ver `work/review-d2/meaning-api-contract.md`.
 */
import type { RequestHandler } from './$types';
import { getContent } from '$lib/server/content';
import { fail, okJson, readJson, requireLearner, str } from '../reading-api';

export const POST: RequestHandler = async (event) => {
	const auth = await requireLearner(event);
	if (!auth.ok) return auth.response;
	const body = await readJson(event);
	if (!body) return fail(400, 'invalid_payload');
	const selection = str(body.selection);
	if (!selection) return fail(400, 'invalid_payload');
	const sentence = body.sentence === undefined || body.sentence === null ? null : str(body.sentence);
	if (body.sentence !== undefined && body.sentence !== null && sentence === null) {
		return fail(400, 'invalid_payload');
	}
	const chapterId =
		body.chapterId === undefined || body.chapterId === null ? null : str(body.chapterId);
	if (body.chapterId !== undefined && body.chapterId !== null && chapterId === null) {
		return fail(400, 'invalid_payload');
	}
	const result = await getContent().captures.meanings(auth.actor.userId, {
		selection,
		sentence,
		chapterId
	});
	if (!result.ok) {
		if (result.error.code === 'chapter_not_found') return fail(404, 'not_found');
		return fail(400, 'invalid_payload');
	}
	return okJson(result.value);
};

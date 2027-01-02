/**
 * Punto 51 · `POST /api/v1/reading/captures/{captureId}/meaning`: cambia el
 * significado de una captura guardada; si es distinto, reinicia el SRS del
 * nuevo sentido (tarjetas vacías/captured) y retira el anterior si no se
 * comparte. No llama a IA; el estado `verified` es atestación del cliente.
 */
import type { RequestHandler } from './$types';
import { getContent } from '$lib/server/content';
import {
	fail,
	mapMutationError,
	okJson,
	optionalStr,
	parseDate,
	readJson,
	requireLearner,
	str
} from '../../../reading-api';

export const POST: RequestHandler = async (event) => {
	const auth = await requireLearner(event);
	if (!auth.ok) return auth.response;
	const body = await readJson(event);
	if (!body) return fail(400, 'invalid_payload');
	const gloss = str(body.gloss);
	if (!gloss || gloss.trim().length === 0) return fail(400, 'invalid_payload');
	const meaningStatus = body.meaningStatus;
	if (meaningStatus !== 'verified' && meaningStatus !== 'unverified') {
		return fail(400, 'invalid_payload');
	}
	const meaningCheckedAt = parseDate(body.meaningCheckedAt);
	if (body.meaningCheckedAt !== undefined && meaningCheckedAt === undefined) {
		return fail(400, 'invalid_payload');
	}
	const senseId = optionalStr(body.senseId);
	if (body.senseId !== undefined && body.senseId !== null && senseId === undefined) {
		return fail(400, 'invalid_payload');
	}
	const pos = optionalStr(body.pos);
	if (body.pos !== undefined && body.pos !== null && pos === undefined) {
		return fail(400, 'invalid_payload');
	}
	const result = await getContent().captures.changeCaptureMeaning(
		auth.actor.userId,
		event.params.captureId,
		{
			gloss,
			senseId: senseId ?? null,
			pos: pos ?? null,
			meaningStatus,
			meaningCheckedAt: meaningCheckedAt ?? null
		}
	);
	if (!result.ok) return mapMutationError(result.error.code);
	return okJson({
		ok: true,
		capture: result.capture,
		meaning: result.meaning,
		review: result.review,
		srs: result.srs
	});
};

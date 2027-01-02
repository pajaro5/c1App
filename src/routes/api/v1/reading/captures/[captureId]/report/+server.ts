/**
 * Punto 51/55 · `POST /api/v1/reading/captures/{captureId}/report`: marca
 * `meaning_status='reported'` + `reported_at`; no toca SRS ni borra la captura;
 * el motivo opcional (≤300) no se persiste ni se registra en logs.
 */
import type { RequestHandler } from './$types';
import { getContent } from '$lib/server/content';
import { fail, mapMutationError, okJson, readJson, requireLearner } from '../../../reading-api';

export const POST: RequestHandler = async (event) => {
	const auth = await requireLearner(event);
	if (!auth.ok) return auth.response;
	const body = await readJson(event);
	if (!body) return fail(400, 'invalid_payload');
	const reason = body.reason;
	if (reason !== undefined && reason !== null) {
		if (typeof reason !== 'string' || reason.length > 300) {
			return fail(400, 'invalid_payload');
		}
	}
	const result = await getContent().captures.reportCapture(
		auth.actor.userId,
		event.params.captureId,
		{ reason: typeof reason === 'string' ? reason : null }
	);
	if (!result.ok) return mapMutationError(result.error.code);
	return okJson({
		ok: true,
		capture: result.capture,
		review: result.review,
		srs: result.srs,
		reportedAt: result.reportedAt
	});
};

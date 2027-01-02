/**
 * Punto 55 · `POST /api/v1/reading/captures/{captureId}/review-choice`:
 * `Review` crea/reutiliza el ítem del significado actual; `Don't review` no
 * crea y retira solo lo propio (retired_at) si no se comparte. Historial intacto.
 */
import type { RequestHandler } from './$types';
import { getContent } from '$lib/server/content';
import { fail, mapMutationError, okJson, readJson, requireLearner } from '../../../reading-api';

export const POST: RequestHandler = async (event) => {
	const auth = await requireLearner(event);
	if (!auth.ok) return auth.response;
	const body = await readJson(event);
	if (!body) return fail(400, 'invalid_payload');
	const reviewChoice = body.reviewChoice;
	if (reviewChoice !== 'review' && reviewChoice !== 'skip') {
		return fail(400, 'invalid_choice');
	}
	const result = await getContent().captures.setCaptureReviewChoice(
		auth.actor.userId,
		event.params.captureId,
		reviewChoice
	);
	if (!result.ok) return mapMutationError(result.error.code);
	return okJson({
		ok: true,
		capture: result.capture,
		review: result.review,
		srs: result.srs
	});
};

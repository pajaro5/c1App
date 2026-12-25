/** H-412 · `POST /api/v1/voice/assessments/{id}/retry` (dueño; pending/unavailable→pending). */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { SpeechApiError, retrySpeechAssessment } from '$lib/server/speech';

export const POST: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return json({ error: 'unauthorized' }, { status: 401 });
	if (actor.role !== 'learner') return json({ error: 'forbidden' }, { status: 403 });
	try {
		const view = await retrySpeechAssessment(event.params.id, actor.userId);
		return json(view, { status: 202, headers: { 'Cache-Control': 'no-store' } });
	} catch (caught) {
		if (caught instanceof SpeechApiError) {
			return json({ error: caught.code }, { status: caught.status });
		}
		return json({ error: 'unknown' }, { status: 500 });
	}
};

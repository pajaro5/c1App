/** H-412 · `GET /api/v1/voice/assessments/{id}` (solo dueño; ajeno 404). */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getSpeechAssessment } from '$lib/server/speech';

export const GET: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return json({ error: 'unauthorized' }, { status: 401 });
	if (actor.role !== 'learner') return json({ error: 'forbidden' }, { status: 403 });
	const view = await getSpeechAssessment(actor.userId, event.params.id);
	if (!view) return json({ error: 'not_found' }, { status: 404 });
	return json(view, { headers: { 'Cache-Control': 'no-store' } });
};

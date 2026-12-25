/** H-412 · `GET /api/v1/voice/status` (dueño): acento, consentimiento, tope y capacidades. */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getSpeechCapabilities } from '$lib/server/speech';

export const GET: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return json({ error: 'unauthorized' }, { status: 401 });
	if (actor.role !== 'learner') return json({ error: 'forbidden' }, { status: 403 });
	const caps = await getSpeechCapabilities(actor.userId);
	return json(caps, { headers: { 'Cache-Control': 'no-store' } });
};

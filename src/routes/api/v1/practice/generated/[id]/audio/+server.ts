/** H-810 · audio TTS privado del ejercicio (solo dueño; validado; no-store). */
import { getActor } from '$lib/server/auth/actor';
import { getGeneratedAudio } from '$lib/server/generated-exercises';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return new Response('unauthorized', { status: 401 });
	if (actor.role !== 'learner') return new Response('forbidden', { status: 403 });
	const row = await getGeneratedAudio(actor.userId, event.params.id);
	if (!row) return new Response('not_found', { status: 404 });
	return new Response(new Uint8Array(row.bytes), { headers: { 'content-type': row.mime, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
};

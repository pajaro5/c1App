/**
 * H-412 · `POST /api/v1/voice/tts` `{text,format?}` (≤300 chars) → `{available,audioUrl,
 * cached,voice,locale,provider}` o `{available:false,reason}`; sin 409 (TTS
 * dinámico se pausa con available:false al 100 % del tope). Audio en data URL;
 * nunca se guarda texto ni audio de alumno en logs/URL.
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { synthesizeTts } from '$lib/server/speech';

export const POST: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return json({ error: 'unauthorized' }, { status: 401 });
	if (actor.role !== 'learner') return json({ error: 'forbidden' }, { status: 403 });
	let body: { text?: unknown; format?: unknown };
	try {
		body = (await event.request.json()) as { text?: unknown; format?: unknown };
	} catch {
		return json({ error: 'invalid_request' }, { status: 400 });
	}
	const text = typeof body.text === 'string' ? body.text.trim() : '';
	if (text.length === 0 || text.length > 300) {
		return json({ error: 'invalid_text', maxChars: 300 }, { status: 400 });
	}
	const result = await synthesizeTts({
		learnerId: actor.userId,
		text,
		format: typeof body.format === 'string' ? body.format : undefined
	});
	return json(result, { headers: { 'Cache-Control': 'no-store' } });
};

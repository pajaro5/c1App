/**
 * H-302 · `POST /api/v1/reading/gloss`: glosa C-11 sin LLM para el Reader.
 *
 * Body JSON `{ selection }` (palabra o expresión; 1..200 chars). Devuelve
 * `{ lemma, zipf, gloss, source, meanings }` (`source`: `wordnet` | `phave` |
 * `none`). `meanings` (encargo tanda 2): 2–3 candidatos; primero las acepciones
 * PHaVE de la expresión (con `senseId`) y después WordNet por POS;
 * `gloss`/`source` son el primer candidato. La UI hace elegir si hay varios.
 * `STH`/`SB` se expanden en la respuesta (presentación), no en los datos.
 * No recibe ni devuelve `sentence`; no guarda nada; sin datos del learner.
 * Solo learner autenticado (401 anónimo; 403 otro rol). La atribución
 * (wordfreq 3.1.1 CC BY-SA 4.0; Open English WordNet 2026 CC BY 4.0) se pinta
 * en la UI desde `content/reference/README.md`.
 */
import { json, type RequestEvent } from '@sveltejs/kit';
import { getActor } from '$lib/server/auth/actor';
import { getContent } from '$lib/server/content';

const SELECTION_MAX = 200;

function fail(status: number, code: string): Response {
	return json({ error: code }, { status, headers: { 'cache-control': 'no-store' } });
}

export const POST = async (event: RequestEvent): Promise<Response> => {
	const actor = await getActor(event);
	if (!actor) return fail(401, 'unauthorized');
	if (actor.role !== 'learner') return fail(403, 'forbidden_role');
	let body: unknown;
	try {
		body = await event.request.json();
	} catch {
		return fail(400, 'invalid_payload');
	}
	const selection =
		typeof body === 'object' && body !== null && typeof (body as { selection?: unknown }).selection === 'string'
			? (body as { selection: string }).selection.replace(/\s+/g, ' ').trim()
			: '';
	if (!selection || selection.length > SELECTION_MAX) return fail(400, 'invalid_payload');
	const gloss = await getContent().captures.gloss(selection);
	return json(gloss, { headers: { 'cache-control': 'no-store' } });
};

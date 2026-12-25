/**
 * H-302 · Reader de un capítulo privado (`/app/read/[bookId]/[chapterId]`).
 *
 * Load: `{ chapter, passage, chunks }` **solo del dueño** (capítulo/libro
 * ajeno o inexistente → 404; sin sesión → sign-in; el hook/gate de privacidad
 * ya aplica). El pasaje se sirve aquí (es privado; nunca en listados ni en
 * terceros) y **no** incluye captures ni `sentence`: la lista de capturas vive
 * en Dexie y se sincroniza por outbox/pull; la frase se calcula en el cliente
 * (≤40 palabras).
 *
 * `chunks` se calculan en el servidor sin LLM (PHaVE + marcos C-07; rangos
 * exactos, ordenados, sin solapamientos; el texto no sale de la cuenta). La
 * glosa C-11 (lematizada) va por `POST /api/v1/reading/gloss`.
 */
import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getContent } from '$lib/server/content';
import { getPlanning } from '$lib/server/planning';

export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	const { bookId, chapterId } = event.params;
	const [view, frames] = await Promise.all([
		getContent().captures.readerChapter(actor.userId, bookId, chapterId),
		getPlanning().getReaderChapterFrames(actor.userId, chapterId)
	]);
	if (!view) throw error(404, "This page isn't available.");
	// H-305: `chapterFinished`/`spotIt` solo del dueño; `phrase` (no `sentence`)
	// con `match` relativo a la frase; si no terminó: vacío.
	return {
		...view,
		chapterFinished: frames.chapterFinished,
		spotIt: frames.spotIt
	};
};

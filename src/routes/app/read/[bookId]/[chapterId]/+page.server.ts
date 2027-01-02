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
 * Nota DEV 50 · el load añade `parts` (todas las partes del libro, sin pasaje
 * ajeno), `position` de esta parte, `lastReadChapterId`, `nextPartId` y
 * `previousPartId` (ver `work/review-d2/reader-load-contract.md`). `?/position`
 * guarda la posición/escala en `learner.reading_positions` (0039;
 * `position-api-contract.md`), con ownership por URL y sin logs del body.
 */
import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getContent } from '$lib/server/content';
import { getPlanning } from '$lib/server/planning';
import {
	findLastReadPosition,
	getReadingPosition,
	saveReadingPosition
} from '$lib/server/reading-positions';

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
	// Nota DEV 50 · partes del libro (Word counts sin pasaje ajeno) y marcas de
	// terminado; una sola consulta de capítulos con pasaje (sin N+1).
	const [partRows, finishedIds] = await Promise.all([
		getContent().reading.getBookParts(actor.userId, bookId),
		getPlanning().listFinishedChapterIds(actor.userId)
	]);
	if (!partRows) throw error(404, "This page isn't available.");
	const finished = new Set(finishedIds);
	const parts = partRows.map((part) => ({ ...part, finished: finished.has(part.id) }));
	const [lastRead, position] = await Promise.all([
		findLastReadPosition(
			actor.userId,
			parts.map((part) => part.id)
		),
		getReadingPosition(actor.userId, chapterId)
	]);
	const lastReadChapterId = lastRead?.chapterId ?? null;
	const currentIndex = parts.findIndex((part) => part.id === chapterId);
	return {
		...view,
		chapterFinished: frames.chapterFinished,
		spotIt: frames.spotIt,
		parts: parts.map((part) => ({
			...part,
			isLastRead: part.id === lastReadChapterId
		})),
		position,
		lastReadChapterId,
		nextPartId: currentIndex >= 0 ? (parts[currentIndex + 1]?.id ?? null) : null,
		previousPartId: currentIndex >= 0 ? (parts[currentIndex - 1]?.id ?? null) : null
	};
};

export const actions: Actions = {
	/**
	 * Nota DEV 50 · `?/position`: upsert de página/anchor/escala de ESTA parte.
	 * Solo el dueño; el capítulo debe ser del libro de la URL. No guarda texto
	 * ni escribe Attempts; sin sync H-205. Respuesta `{ok:true, position}`.
	 */
	position: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		if (actor.role !== 'learner') throw error(403, 'Forbidden');
		const { bookId, chapterId } = event.params;
		const form = await event.request.formData();
		const chapter = await getContent().reading.getChapter(actor.userId, chapterId);
		if (!chapter || chapter.bookId !== bookId) {
			return fail(404, { ok: false as const, error: 'not_found' as const });
		}
		try {
			const result = await saveReadingPosition(
				actor.userId,
				chapterId,
				{
					pageIndex: form.get('pageIndex'),
					anchorOffset: form.get('anchorOffset'),
					fontScale: form.get('fontScale')
				},
				{ passageLength: chapter.passage.length }
			);
			if (!result.ok) return fail(400, { ok: false as const, error: result.error });
			return { ok: true as const, position: result.position };
		} catch {
			return fail(500, { ok: false as const, error: 'save_failed' as const });
		}
	}
};

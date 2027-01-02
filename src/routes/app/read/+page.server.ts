/**
 * Encargo tanda 3 §13 · Read (`/app/read`), índice de lectura del aprendiz.
 *
 * Movido desde `/app` (H-301/H-305/H-308) sin cambiar el contrato de datos:
 * - Load: si el bloque 1 está completo, `reading: { books }` con los libros del
 *   aprendiz autenticado y sus capítulos (id/number/title/finished…), **sin
 *   `passage`** (el texto solo lo devuelve `getContent().reading.getChapter` al
 *   dueño). Con el bloque 1 incompleto no se expone la biblioteca (`books: []`,
 *   `locked: true`); la pantalla muestra el estado honesto.
 * - `?/addBook` y `?/addChapter`: mismas validaciones, códigos y resultados que
 *   en `/app` (H-301), sin el pasaje en `values`, URL ni logs. El éxito no
 *   redirige; el load se re-ejecuta con los libros actualizados.
 * - `?/import-pdf` no es una acción de servidor: H-308 lee el PDF en el
 *   navegador y reutiliza `?/addBook`/`?/addChapter`; se conserva igual.
 */
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getAssessment } from '$lib/server/auth/assessment';
import { getContent } from '$lib/server/content';
import { getPlanning } from '$lib/server/planning';
import { parseChapterNumber } from '$lib/shared/reading';

async function requireLearner(
	event: Pick<RequestEvent, 'locals'>
): Promise<{ userId: string }> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const placement = await getAssessment().getPlacementState(actor.userId);
	if (placement.completedBlocks < 1) {
		// H-301: la lectura se abre con el bloque 1 completo; antes, estado
		// honesto con vuelta al inicio, sin listar ni exponer nada.
		return { reading: null, locked: true };
	}
	try {
		await getPlanning().ensureProvisionalPlan(actor.userId);
	} catch {
		// El plan se asegura también en otros loads (idempotente).
	}
	// H-301/H-305: listado sin pasaje; cada capítulo lleva `finished` (solo el
	// dueño), que llega de planning y decide «Reading now» y Questions.
	const [books, finishedIds] = await Promise.all([
		getContent().reading.listBooks(actor.userId),
		getPlanning().listFinishedChapterIds(actor.userId)
	]);
	const finished = new Set(finishedIds);
	return {
		reading: {
			books: books.map((book) => ({
				...book,
				chapters: book.chapters.map((chapter) => ({
					...chapter,
					finished: finished.has(chapter.id)
				}))
			}))
		},
		locked: false
	};
};

export const actions: Actions = {
	/**
	 * H-301 · `?/addBook`: `title` obligatorio y `author` opcional.
	 * Éxito `{ success:true, added:'book', bookId }`; fallo 400 con
	 * `errorCode` y `values:{ title, author }`.
	 */
	addBook: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const title = formText(form, 'title');
		const author = formText(form, 'author');
		const values = { title, author };
		try {
			const result = await getContent().reading.createBook(actor.userId, { title, author });
			if (!result.ok) {
				return fail(400, {
					success: false as const,
					errorCode: result.error.code,
					values
				});
			}
			return { success: true as const, added: 'book' as const, bookId: result.book.id };
		} catch {
			return fail(400, { success: false as const, errorCode: 'unknown', values });
		}
	},

	/**
	 * H-301 · `?/addChapter`: `bookId`, `number` (entero ≥1), `title` opcional y
	 * `passage` (150–3000 palabras). Éxito `{ success:true, added:'chapter',
	 * bookId, chapterId, chapterNumber }`; fallo 400 con `errorCode`, `values`
	 * (sin `passage`) y `words` en los errores de longitud.
	 */
	addChapter: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const bookId = formText(form, 'bookId').trim();
		const numberRaw = formText(form, 'number');
		const title = formText(form, 'title');
		const passage = formText(form, 'passage');
		const values = { bookId, number: numberRaw, title };
		if (!bookId) {
			return fail(400, {
				success: false as const,
				errorCode: 'chapter_book_required',
				values
			});
		}
		const number = parseChapterNumber(numberRaw);
		if (number === null) {
			return fail(400, {
				success: false as const,
				errorCode: 'chapter_number_invalid',
				values
			});
		}
		try {
			const result = await getContent().reading.createChapter(actor.userId, {
				bookId,
				number,
				title,
				passage
			});
			if (!result.ok) {
				const failure: {
					success: false;
					errorCode: string;
					values: { bookId: string; number: string; title: string };
					words?: number;
				} = { success: false, errorCode: result.error.code, values };
				if (result.error.words !== undefined) failure.words = result.error.words;
				return fail(400, failure);
			}
			return {
				success: true as const,
				added: 'chapter' as const,
				bookId,
				chapterId: result.chapter.id,
				chapterNumber: result.chapter.number
			};
		} catch {
			return fail(400, { success: false as const, errorCode: 'unknown', values });
		}
	},

	/**
	 * Nota DEV 50 · `?/save-parts`: guarda el libro entero leído del PDF local y
	 * TODAS sus partes (capítulos) en una transacción. El body solo lleva los
	 * pasajes ya extraídos/limpiados en el navegador; el PDF no se sube.
	 * Idempotencia por fingerprint canónico (mismo libro → created:false; mismo
	 * título con otro contenido → libro nuevo), con advisory lock en la
	 * transacción. No devuelve pasajes; éxito `{success, bookId,
	 * firstChapterId, chapterCount, created}`.
	 */
	'save-parts': async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const title = formText(form, 'title');
		const author = formText(form, 'author');
		const partsRaw = formText(form, 'parts');
		let parsed: unknown;
		try {
			parsed = JSON.parse(partsRaw);
		} catch {
			return fail(400, { success: false as const, errorCode: 'invalid_parts' });
		}
		if (!Array.isArray(parsed) || parsed.length === 0) {
			return fail(400, { success: false as const, errorCode: 'invalid_parts' });
		}
		const parts: Array<{ title?: string | null; passage: string }> = [];
		for (const raw of parsed) {
			if (!raw || typeof raw !== 'object') {
				return fail(400, { success: false as const, errorCode: 'invalid_parts' });
			}
			const entry = raw as { title?: unknown; passage?: unknown };
			parts.push({
				title: typeof entry.title === 'string' ? entry.title : null,
				passage: typeof entry.passage === 'string' ? entry.passage : ''
			});
		}
		try {
			const result = await getContent().reading.createBookWithParts(actor.userId, {
				title,
				author,
				parts
			});
			if (!result.ok) {
				const failure: {
					success: false;
					errorCode: string;
					words?: number;
					min?: number;
					max?: number;
				} = { success: false, errorCode: result.error.code };
				if (result.error.words !== undefined) failure.words = result.error.words;
				if (result.error.min !== undefined) failure.min = result.error.min;
				if (result.error.max !== undefined) failure.max = result.error.max;
				return fail(400, failure);
			}
			const first = result.book.chapters[0] ?? null;
			return {
				success: true as const,
				bookId: result.book.id,
				firstChapterId: first?.id ?? null,
				chapterCount: result.book.chapters.length,
				created: result.created
			};
		} catch {
			// Fallo de BD/transacción: 500 reintentable (no se guardó nada; la
			// transacción es atómica). El cliente ofrece reintentar.
			return fail(500, { success: false as const, errorCode: 'save_failed' });
		}
	}
};

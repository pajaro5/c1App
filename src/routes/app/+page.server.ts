import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getAssessment } from '$lib/server/auth/assessment';
import { getContent } from '$lib/server/content';
import { getPlanning } from '$lib/server/planning';
import { parseChapterNumber } from '$lib/shared/reading';
import { getPlacement2HubStateOrNull } from '$lib/server/placement2';
import { getPlacementSpeakingHubState } from '$lib/server/placement-speaking';
import { getReassessmentHubState } from '$lib/server/reassessment';

/**
 * H-104/H-107/H-108 · Hub `/app`: load + acciones de lectura (H-301).
 *
 * No redirige: muestra la bienvenida y el estado de la evaluación. El CTA lo
 * decide la UI con `nextStep`:
 * - 'profile' → `/app/placement/profile` (H-105)
 * - 'vocab' → `/app/placement/vocab` (H-106)
 * - 'stage1' → `/app/placement/stage1` (H-107)
 * - 'result' → `/app/placement/result` (PlacementResult provisional, H-108)
 * - null → no aplica en R1
 *
 * Tras H-106: `completedBlocks: 0`, `nextStep: 'stage1'`.
 * Tras H-107 (etapa 1 hecha): `completedBlocks: 1`, `nextStep: 'result'`, y se
 * asegura el plan provisional de H-108 (`ensureProvisionalPlan`, idempotente)
 * para que PlacementResult sea pintable; su load también lo asegura.
 * El hook ya exige sesión + rol learner; aquí se comprueba el actor para obtener
 * el nombre y no exponer datos ajenos.
 *
 * H-301 (lectura privada, ADR-010): el load añade `reading: { books } | null`
 * **solo con bloque 1 completo** (`completedBlocks >= 1`); `books` son los del
 * learner autenticado, con sus capítulos (id/number/title/createdAt/serverSeq)
 * y **sin `passage`** (el texto solo lo devuelve `getContent().reading.getChapter`
 * al dueño). Acciones `?/addBook` y `?/addChapter`: validan en servidor y
 * devuelven `fail(400, { success:false, errorCode, values?, words? })` sin el
 * pasaje (ni en `values`, ni en URL, ni en logs); el éxito no redirige y el
 * load se re-ejecuta con los libros actualizados. Sin `/api/v1/reading`.
 */
export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');

	const placement = await getAssessment().getPlacementState(actor.userId);
	if (placement.completedBlocks >= 1) {
		try {
			await getPlanning().ensureProvisionalPlan(actor.userId);
		} catch {
			// El load de /app/placement/result vuelve a asegurar el plan (idempotente).
		}
	}

	// H-301: "Reading now" solo con el bloque 1 completo; listado sin pasaje.
	// H-305: cada capítulo lleva `finished` (sin frase/marcos; solo el dueño).
	let reading: {
		books: Array<{
			chapters: Array<{ id: string; finished: boolean; [key: string]: unknown }>;
			[key: string]: unknown;
		}>;
	} | null = null;
	if (placement.completedBlocks >= 1) {
		const [books, finishedIds] = await Promise.all([
			getContent().reading.listBooks(actor.userId),
			getPlanning().listFinishedChapterIds(actor.userId)
		]);
		const finished = new Set(finishedIds);
		reading = {
			books: books.map((book) => ({
				...book,
				chapters: book.chapters.map((chapter) => ({
					...chapter,
					finished: finished.has(chapter.id)
				}))
			}))
		};
	}

	// H-401: hub de bloques; tras bloque 1, CTA de bloque 2 (stage2/listening/
	// review) y bloque 3 → writing. `completedBlocks=2` solo tras review.
	const hub = placement.completedBlocks >= 1 ? await getPlacement2HubStateOrNull(actor.userId) : null;
	// H-403: bloque 3 completed (submit o no-mic) → completedBlocks=3 y nextStep='result'.
	const speakingHub =
		placement.completedBlocks >= 1
			? await getPlacementSpeakingHubState(actor.userId).catch(() => null)
			: null;
	// H-405: estado de la reevaluación de la semana 3 (sin ítems ni claves).
	const reassessment = await getReassessmentHubState(actor.userId).catch(() => null);
	return {
		displayName: actor.displayName || null,
		completedBlocks: speakingHub?.completed
			? 3
			: hub
				? hub.completedBlocks
				: placement.completedBlocks,
		nextStep: speakingHub?.completed ? 'result' : hub ? hub.nextStep : placement.nextStep,
		placementBlock2: hub
			? { state: hub.state, nextStep: hub.nextStep, href: hub.href }
			: null,
		reassessment: reassessment
			? {
					status: reassessment.status,
					nextStep: reassessment.nextStep,
					availableAt: reassessment.availableAt,
					completedAt: reassessment.completedAt
				}
			: null,
		reading
	};
};

async function requireLearner(event: Pick<RequestEvent, 'locals'>): Promise<{ userId: string }> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

export const actions: Actions = {
	/**
	 * H-301 · `?/addBook`: `title` obligatorio y `author` opcional.
	 * Éxito `{ success:true, added:'book', bookId }`; fallo 400 con
	 * `errorCode` (`book_title_required` | `book_title_too_long` |
	 * `book_author_too_long` | `unknown`) y `values:{ title, author }`.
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
			// Nunca se registra ni se devuelve el contenido; error genérico.
			return fail(400, { success: false as const, errorCode: 'unknown', values });
		}
	},

	/**
	 * H-301 · `?/addChapter`: `bookId`, `number` (entero ≥1), `title` opcional y
	 * `passage` (150–3000 palabras). Éxito `{ success:true, added:'chapter',
	 * bookId, chapterId, chapterNumber }`; fallo 400 con `errorCode`
	 * (`chapter_book_required` | `book_not_found` | `chapter_number_invalid` |
	 * `chapter_number_duplicate` | `chapter_title_too_long` |
	 * `passage_too_short` | `passage_too_long` | `unknown`), `values` (sin
	 * `passage`) y `words` en los errores de longitud del pasaje.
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
	}
};

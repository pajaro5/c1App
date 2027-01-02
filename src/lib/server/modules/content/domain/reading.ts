/**
 * H-301 · Libros, capítulos y pasaje privado (CU-36/CU-05;
 * `docs/specs/lectura-escritura.md` §2; RN-87; ADR-010). Dominio puro: no
 * importa nada externo (tampoco `shared`, por H-002). Los límites y el conteo
 * de palabras se replican en `src/lib/shared/reading.ts` para la UI; un test
 * de integración comprueba que ambas copias coinciden.
 *
 * Reglas (validadas antes de tocar la BD; los errores NUNCA llevan el texto):
 * - Libro: `title` obligatorio (trim, 1–200); `author` opcional (trim, ≤120,
 *   vacío → null).
 * - Capítulo: `number` entero 1..2147483647 (`chapter_number_invalid`),
 *   `title` opcional (trim, ≤200, vacío → null), `passage` 150–3000 palabras
 *   (`passage_too_short`/`passage_too_long` con `words`, `min`/`max`).
 * - `passage` no string → `invalid_passage`. Se guarda `passage.trim()`
 *   (solo se recortan los extremos; se preservan saltos/espacios internos).
 * - >3000 palabras → rechazo con `passage_too_long` y `words`/`max:3000`; no
 *   hay campo `fragment`: el cliente elige un fragmento ≤3000 y reenvía.
 * - Códigos de privacidad/relación (`book_not_found`, `chapter_not_found`,
 *   `chapter_number_duplicate`) los produce la aplicación/repositorio; no
 *   distinguen «ajeno» de «no existe» (nunca `forbidden`).
 *
 * `status` (reading/finished/abandoned) está en la spec §2 pero no en
 * `modelo-datos` §3.2: H-301 no lo implementa (pregunta abierta en #205). Si
 * se añade, será una columna más en `content.books` y un campo opcional en
 * `ReadingBook`; el resto de este dominio no cambia.
 */
export const READING_LIMITS = {
	bookTitleMax: 200,
	authorMax: 120,
	chapterTitleMax: 200,
	passageMinWords: 150,
	passageMaxWords: 3000,
	chapterNumberMax: 2147483647,
	/** Nota DEV 50 · límites del import de un PDF entero (partes = capítulos). */
	importMaxParts: 200,
	importMaxTotalWords: 300_000
} as const;

export type ReadingErrorCode =
	| 'book_title_required'
	| 'book_title_too_long'
	| 'book_author_too_long'
	| 'chapter_number_invalid'
	| 'chapter_number_duplicate'
	| 'chapter_title_too_long'
	| 'passage_too_short'
	| 'passage_too_long'
	| 'invalid_passage'
	| 'book_not_found'
	| 'chapter_not_found'
	| 'invalid_parts'
	| 'too_many_parts'
	| 'book_too_large';

export type ReadingErrorField = 'title' | 'author' | 'number' | 'passage' | 'bookId' | 'parts';

/** Error de validación/relación. Solo código/campo/números: JAMÁS el pasaje. */
export interface ReadingError {
	code: ReadingErrorCode;
	field?: ReadingErrorField;
	/** Palabras del pasaje en `passage_too_short`/`passage_too_long`. */
	words?: number;
	min?: number;
	max?: number;
}

export interface ReadingBookValues {
	title: string;
	author: string | null;
}

export interface ReadingChapterValues {
	number: number;
	title: string | null;
	passage: string;
}

export type ReadingValidation<T> = { ok: true; value: T } | { ok: false; error: ReadingError };

/** Misma definición que `countPassageWords` de `shared/reading.ts`. */
export function readingWordCount(text: string): number {
	return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Quita caracteres de control de títulos/autor (no del pasaje). */
function stripControlChars(value: string): string {
	let out = '';
	for (const char of value) {
		const code = char.charCodeAt(0);
		if (code >= 32 && code !== 127) out += char;
	}
	return out.trim();
}

/**
 * Nota DEV 50 · fingerprint canónico del import de un PDF entero
 * (`{title,author,parts[number,title,passage]}`). Se usa para idempotencia
 * sin migración: doble envío del mismo libro devuelve el existente; mismo
 * título con otro contenido crea un libro nuevo. No incluye ids ni fechas.
 */
export function readingImportFingerprint(input: {
	title: string;
	author: string | null;
	chapters: ReadonlyArray<{ number: number; title: string | null; passage: string }>;
}): string {
	return JSON.stringify([
		input.title,
		input.author ?? '',
		[...input.chapters]
			.sort((a, b) => a.number - b.number)
			.map((chapter) => [chapter.number, chapter.title ?? '', chapter.passage])
	]);
}

function validateBookTitle(value: unknown): ReadingValidation<string> {
	const title = typeof value === 'string' ? stripControlChars(value) : '';
	if (!title) return { ok: false, error: { code: 'book_title_required', field: 'title' } };
	if (title.length > READING_LIMITS.bookTitleMax) {
		return { ok: false, error: { code: 'book_title_too_long', field: 'title' } };
	}
	return { ok: true, value: title };
}

function validateBookAuthor(value: unknown): ReadingValidation<string | null> {
	const author = typeof value === 'string' ? stripControlChars(value) : '';
	if (author.length > READING_LIMITS.authorMax) {
		return { ok: false, error: { code: 'book_author_too_long', field: 'author' } };
	}
	return { ok: true, value: author || null };
}

export function validateBookValues(input: {
	title?: unknown;
	author?: unknown;
}): ReadingValidation<ReadingBookValues> {
	const title = validateBookTitle(input.title);
	if (!title.ok) return title;
	const author = validateBookAuthor(input.author);
	if (!author.ok) return author;
	return { ok: true, value: { title: title.value, author: author.value } };
}

export function validateChapterNumberValue(value: unknown): ReadingValidation<number> {
	if (
		typeof value !== 'number' ||
		!Number.isInteger(value) ||
		value < 1 ||
		value > READING_LIMITS.chapterNumberMax
	) {
		return { ok: false, error: { code: 'chapter_number_invalid', field: 'number' } };
	}
	return { ok: true, value };
}

export function validateChapterTitleValue(value: unknown): ReadingValidation<string | null> {
	const title = typeof value === 'string' ? stripControlChars(value) : '';
	if (title.length > READING_LIMITS.chapterTitleMax) {
		return { ok: false, error: { code: 'chapter_title_too_long', field: 'title' } };
	}
	return { ok: true, value: title || null };
}

/**
 * Valida y normaliza un pasaje (crear o actualizar). No devuelve ni registra
 * el texto en errores; solo `words`/`min`/`max` si no cumple RN-87.
 */
export function validatePassageValue(passage: unknown): ReadingValidation<string> {
	if (typeof passage !== 'string') {
		return { ok: false, error: { code: 'invalid_passage', field: 'passage' } };
	}
	const text = passage.trim();
	const words = readingWordCount(text);
	if (words < READING_LIMITS.passageMinWords) {
		return {
			ok: false,
			error: {
				code: 'passage_too_short',
				field: 'passage',
				words,
				min: READING_LIMITS.passageMinWords
			}
		};
	}
	if (words > READING_LIMITS.passageMaxWords) {
		return {
			ok: false,
			error: {
				code: 'passage_too_long',
				field: 'passage',
				words,
				max: READING_LIMITS.passageMaxWords
			}
		};
	}
	return { ok: true, value: text };
}

export function validateChapterValues(input: {
	number?: unknown;
	title?: unknown;
	passage?: unknown;
}): ReadingValidation<ReadingChapterValues> {
	const number = validateChapterNumberValue(input.number);
	if (!number.ok) return number;
	const title = validateChapterTitleValue(input.title);
	if (!title.ok) return title;
	const passage = validatePassageValue(input.passage);
	if (!passage.ok) return passage;
	return {
		ok: true,
		value: { number: number.value, title: title.value, passage: passage.value }
	};
}

/** Convierte un error de validación/relación en resultado de aplicación. */
export function readingError(error: ReadingError): { ok: false; error: ReadingError } {
	return { ok: false, error };
}

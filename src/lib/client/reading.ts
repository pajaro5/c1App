/**
 * H-301 · Lógica pura del cliente para libro/capítulo:
 * - Conteo de palabras del pasaje (150–3000, RN-87) y clasificación.
 * - Recorte de un fragmento ≤3000 palabras para el paso "elegir fragmento".
 * - Validación de borradores de libro/capítulo antes de enviar.
 *
 * La definición de palabras, límites y parseo del número vienen de
 * `$lib/shared/reading` (la misma que usa el servidor), para que cliente y
 * servidor cuenten igual. El servidor valida otra vez. El pasaje nunca sale de
 * este módulo hacia URLs/logs.
 */
import {
  READING_LIMITS,
  countPassageWords,
  parseChapterNumber,
  takePassageFragment
} from '$lib/shared/reading';

export { parseChapterNumber };

export const READING_MIN_WORDS = READING_LIMITS.passageMinWords;
export const READING_MAX_WORDS = READING_LIMITS.passageMaxWords;
export const READING_BOOK_TITLE_MAX = READING_LIMITS.bookTitleMax;
export const READING_AUTHOR_MAX = READING_LIMITS.authorMax;
export const READING_CHAPTER_TITLE_MAX = READING_LIMITS.chapterTitleMax;
export const READING_CHAPTER_NUMBER_MAX = READING_LIMITS.chapterNumberMax;

export type ReadingPassageStatus = 'empty' | 'too_short' | 'ok' | 'too_long';

export type ReadingErrorCode =
  | 'book_title_required'
  | 'book_title_too_long'
  | 'book_author_too_long'
  | 'chapter_book_required'
  | 'chapter_number_invalid'
  | 'chapter_number_duplicate'
  | 'chapter_title_too_long'
  | 'passage_too_short'
  | 'passage_too_long'
  | 'book_not_found'
  | 'unknown';

/** Alias del conteo compartido (`trim().split(/\s+/).filter(Boolean).length`). */
export function countWords(text: string): number {
  return countPassageWords(text);
}

export function classifyPassageWords(words: number): ReadingPassageStatus {
  if (words <= 0) return 'empty';
  if (words < READING_MIN_WORDS) return 'too_short';
  if (words > READING_MAX_WORDS) return 'too_long';
  return 'ok';
}

export function classifyPassage(text: string): ReadingPassageStatus {
  return classifyPassageWords(countWords(text));
}

/**
 * Primeras `maxWords` palabras del texto pegado (mismo helper que el servidor).
 * Si cabe, devuelve el texto sin espacios en los extremos.
 */
export function takeWords(text: string, maxWords: number = READING_MAX_WORDS): string {
  return takePassageFragment(text, maxWords);
}

export interface ReadingBookDraft {
  title: string;
  author: string;
}

export function validateBookDraft(draft: ReadingBookDraft): ReadingErrorCode | null {
  const title = draft.title.trim();
  const author = draft.author.trim();
  if (!title) return 'book_title_required';
  if (title.length > READING_BOOK_TITLE_MAX) return 'book_title_too_long';
  if (author.length > READING_AUTHOR_MAX) return 'book_author_too_long';
  return null;
}

export interface ReadingChapterDraft {
  bookId: string;
  number: string | number;
  title: string;
  passage: string;
}

export function validateChapterDraft(
  draft: ReadingChapterDraft
): { errorCode: ReadingErrorCode; words: number; number: number | null } | null {
  const words = countWords(draft.passage);
  if (!draft.bookId) return { errorCode: 'chapter_book_required', words, number: null };
  const number = parseChapterNumber(String(draft.number));
  if (number === null) return { errorCode: 'chapter_number_invalid', words, number: null };
  if (draft.title.trim().length > READING_CHAPTER_TITLE_MAX) {
    return { errorCode: 'chapter_title_too_long', words, number };
  }
  const status = classifyPassageWords(words);
  if (status === 'too_short' || status === 'empty') {
    return { errorCode: 'passage_too_short', words, number };
  }
  if (status === 'too_long') return { errorCode: 'passage_too_long', words, number };
  return null;
}

/** Valida el fragmento elegido (>3000): debe quedar entre 150 y 3000 palabras. */
export function validateFragment(fragment: string): ReadingErrorCode | null {
  const status = classifyPassage(fragment);
  if (status === 'too_short' || status === 'empty') return 'passage_too_short';
  if (status === 'too_long') return 'passage_too_long';
  return null;
}

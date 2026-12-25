/**
 * H-301 · Contrato UI con `src/routes/app/+page.server.ts` (content-dev):
 * libros/capítulos del aprendiz **sin `passage`** en listados y resultado de
 * las acciones `?/addBook` / `?/addChapter`.
 */
export interface ReadingChapter {
  id: string;
  bookId?: string;
  number: number;
  title: string | null;
  /** H-305: capítulo terminado (solo booleano; sin frase/marcos en `/app`). */
  finished?: boolean;
}

export interface ReadingBook {
  id: string;
  title: string;
  author: string | null;
  chapters: ReadingChapter[];
}

export interface ReadingData {
  books: ReadingBook[];
}

export interface ReadingFormValues {
  title?: string;
  author?: string;
  bookId?: string;
  number?: string | number;
}

export type ReadingAdded = 'book' | 'chapter';

export interface ReadingActionResult {
  success: boolean;
  added?: ReadingAdded;
  bookId?: string;
  chapterId?: string;
  chapterNumber?: number;
  errorCode?: string;
  values?: ReadingFormValues;
  /** Palabras calculadas por el servidor (solo errores de pasaje). */
  words?: number;
}

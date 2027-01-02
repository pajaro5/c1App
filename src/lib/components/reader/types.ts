/**
 * H-302 · Contrato UI con `src/routes/app/read/[bookId]/[chapterId]/+page.server.ts`
 * (content-dev) y la API de glosa C-11. El pasaje pertenece al lector; la
 * lista de capturas vive en Dexie (no en el load) y la `sentence` nunca viaja
 * en el load ni en la URL.
 *
 * H-305 · El load del dueño añade `chapterFinished` y `spotIt` (marcos
 * detectados con `phrase`/`match`/`functionLabel`; solo dueño). Al terminar,
 * `POST /api/v1/reading/chapters/[chapterId]/finish` devuelve la misma forma.
 */
import type { SpotItFrame } from '$lib/client/spot-it';

export interface ReaderChapterView {
  id: string;
  bookId: string;
  number: number;
  title: string | null;
  bookTitle: string | null;
  author: string | null;
}

export interface ReaderChunkView {
  start: number;
  end: number;
  text?: string;
  kind: string;
  label?: string | null;
}

export type ReaderFontScale = 's' | 'm' | 'l';

/** Contrato de load v0.1 (auth-dev, entrega 2): partes del libro. */
export interface ReaderPart {
  id: string;
  number: number;
  title: string | null;
  wordCount: number;
  finished: boolean;
  isLastRead: boolean;
}

/** Contrato de load v0.1: posición guardada de ESTA parte. */
export interface ReaderPosition {
  pageIndex: number;
  anchorOffset: number;
  fontScale: ReaderFontScale;
  updatedAt: string;
}

export interface ReaderData {
  chapter: ReaderChapterView;
  passage: string;
  chunks: ReaderChunkView[];
  /** H-305: el capítulo ya se terminó (persistido; idempotente). */
  chapterFinished?: boolean;
  /** H-305: marcos notados y su frase (solo dueño; vacío si no terminado). */
  spotIt?: SpotItFrame[];
  /** Entrega 2 · partes del libro (si el load aún no las trae: ausente). */
  parts?: ReaderPart[];
  /** Entrega 2 · posición de esta parte; null/ausente => página 0, escala m. */
  position?: ReaderPosition | null;
  lastReadChapterId?: string | null;
  nextPartId?: string | null;
  previousPartId?: string | null;
}

export interface ReaderGlossMeaning {
  gloss: string;
  source?: string | null;
  /** Acepción PHaVE de la que sale la definición (solo PHaVE). */
  senseId?: string | null;
}

export interface ReaderGlossView {
  lemma?: string | null;
  zipf?: number | null;
  gloss?: string | null;
  source?: string | null;
  /** Encargo tanda 2 · 2–3 significados candidatos; PHaVE primero. */
  meanings?: ReaderGlossMeaning[] | null;
}

/**
 * H-302 · Contrato UI con `src/routes/app/read/[bookId]/[chapterId]/+page.server.ts`
 * (content-dev) y la API de glosa C-11. El pasaje pertenece al lector; la
 * lista de capturas vive en Dexie (no en el load) y la `sentence` nunca viaja
 * en el load ni en la URL.
 */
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

export interface ReaderData {
  chapter: ReaderChapterView;
  passage: string;
  chunks: ReaderChunkView[];
}

export interface ReaderGlossView {
  lemma?: string | null;
  zipf?: number | null;
  gloss?: string | null;
  source?: string | null;
}

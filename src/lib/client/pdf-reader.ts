/**
 * H-308 · Lector de PDF en el navegador (pdf.js). Este módulo se importa de
 * forma dinámica desde `ReadingNow.svelte` (solo cliente): pdf.js y su worker
 * nunca se evalúan en SSR.
 *
 * El archivo se lee con `File.arrayBuffer()` y se pasa a `getDocument({ data })`
 * en memoria. No se sube, no se guarda, no se pide por red y no se manda al
 * LLM; solo se devuelve el texto limpio de las páginas elegidas para que el
 * estudiante lo revise y confirme con la acción H-301 (`?/addChapter`).
 */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { countWords } from './reading';
import {
  cleanPdfPages,
  normalizePdfChapters,
  partitionPdfBook,
  type PdfBookPartitionResult,
  type PdfChapter,
  type PdfOutlineEntry,
  type PdfTextLine,
  type PdfTextPage
} from './pdf-text';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface LoadedPdf {
  title: string;
  author: string;
  pageCount: number;
  chapters: PdfChapter[];
  /** Extrae y limpia solo las páginas indicadas (1-based, inclusivas). */
  readPages(from: number, to: number): Promise<{ text: string; words: number }>;
  /**
   * Nota DEV 50 · extrae todas las páginas (en memoria) y las reparte en
   * partes por índice (si lo hay) o por tamaño; nunca sube ni guarda el PDF.
   */
  readBook(): Promise<PdfBookPartitionResult>;
  destroy(): Promise<void>;
}

type TextContentItem = {
  str?: unknown;
  transform?: unknown;
};

/** Agrupa los ítems de texto de pdf.js en líneas (misma Y), de arriba abajo. */
function linesFromTextItems(items: readonly unknown[]): PdfTextLine[] {
  const rows = new Map<number, Array<{ x: number; text: string }>>();
  for (const raw of items) {
    const item = raw as TextContentItem;
    if (typeof item.str !== 'string' || item.str.length === 0) continue;
    const transform: unknown[] = Array.isArray(item.transform) ? (item.transform as unknown[]) : [];
    const x = typeof transform[4] === 'number' ? transform[4] : 0;
    const y = typeof transform[5] === 'number' ? transform[5] : 0;
    const key = Math.round(y * 10) / 10;
    const row = rows.get(key) ?? [];
    row.push({ x, text: item.str });
    rows.set(key, row);
  }
  const lines: PdfTextLine[] = [];
  for (const [y, row] of [...rows.entries()].sort((a, b) => b[0] - a[0])) {
    let text = '';
    for (const part of row.sort((a, b) => a.x - b.x)) {
      if (!part.text) continue;
      if (!text) {
        text = part.text;
      } else if (/\s$/.test(text) || /^\s/.test(part.text)) {
        text += part.text;
      } else {
        text += ` ${part.text}`;
      }
    }
    text = text.replace(/\s+/g, ' ').trim();
    if (text) lines.push({ text, y });
  }
  return lines;
}

async function resolveDestPage(
  doc: pdfjs.PDFDocumentProxy,
  dest: unknown
): Promise<number | null> {
  try {
    let target: unknown = dest;
    if (typeof target === 'string') target = await doc.getDestination(target);
    if (!Array.isArray(target) || target.length === 0) return null;
    const ref: unknown = (target as unknown[])[0];
    if (!ref || typeof ref !== 'object') return null;
    const pageIndex = await doc.getPageIndex(ref as Parameters<typeof doc.getPageIndex>[0]);
    const page = pageIndex + 1;
    return page >= 1 && page <= doc.numPages ? page : null;
  } catch {
    return null;
  }
}

/**
 * Abre el PDF en memoria y devuelve metadatos, índice y lector de páginas.
 * Lanza el error de pdf.js tal cual (el componente lo clasifica: contraseña
 * → `protected`; resto → `invalid`). No registra el archivo ni el texto.
 */
export async function openPdf(file: Blob): Promise<LoadedPdf> {
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({
    data,
    disableFontFace: true,
    useWorkerFetch: false
  });
  let doc: pdfjs.PDFDocumentProxy;
  try {
    doc = await loadingTask.promise;
  } catch (error) {
    await loadingTask.destroy().catch(() => undefined);
    throw error;
  }

  let title = '';
  let author = '';
  try {
    const meta = await doc.getMetadata();
    const info = (meta.info ?? {}) as Record<string, unknown>;
    if (typeof info.Title === 'string') title = info.Title.replace(/\s+/g, ' ').trim();
    if (typeof info.Author === 'string') author = info.Author.replace(/\s+/g, ' ').trim();
  } catch {
    // Metadatos opcionales: el libro se puede escribir a mano.
  }

  let chapters: PdfChapter[];
  try {
    const outline = (await doc.getOutline()) ?? [];
    const entries: PdfOutlineEntry[] = [];
    for (const item of outline) {
      const rawTitle = typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim() : '';
      if (!rawTitle) continue;
      const page = await resolveDestPage(doc, item.dest);
      if (page !== null) entries.push({ title: rawTitle, page });
    }
    chapters = normalizePdfChapters(entries, doc.numPages);
  } catch {
    // Sin índice legible: siempre quedan las páginas.
    chapters = [];
  }

  const pageCount = doc.numPages;
  async function readRawPages(): Promise<PdfTextPage[]> {
    const pages: PdfTextPage[] = [];
    for (let number = 1; number <= pageCount; number += 1) {
      const pdfPage = await doc.getPage(number);
      try {
        const content = await pdfPage.getTextContent();
        pages.push({ lines: linesFromTextItems(content.items) });
      } finally {
        pdfPage.cleanup();
      }
    }
    return pages;
  }
  return {
    title,
    author,
    pageCount,
    chapters,
    async readPages(from: number, to: number) {
      const pages = [];
      for (let number = from; number <= to; number += 1) {
        const pdfPage = await doc.getPage(number);
        try {
          const content = await pdfPage.getTextContent();
          pages.push({ lines: linesFromTextItems(content.items) });
        } finally {
          pdfPage.cleanup();
        }
      }
      const text = cleanPdfPages(pages, { title, author });
      return { text, words: countWords(text) };
    },
    async readBook() {
      const pages = await readRawPages();
      return partitionPdfBook({ pages, chapters, title, author });
    },
    async destroy() {
      await loadingTask.destroy().catch(() => undefined);
    }
  };
}

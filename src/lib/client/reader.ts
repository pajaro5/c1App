/**
 * H-302 · Lógica pura del Reader (sin Svelte/Dexie):
 * - Segmenta el pasaje en chunks resaltados (offsets del servidor) y palabras
 *   tocables, conservando el texto exacto (incluidos espacios y saltos).
 * - Detecta la frase que contiene la selección (≤40 palabras) para la captura;
 *   la frase es privada y solo viaja al propio servidor (outbox/create).
 *
 * Los chunks vienen calculados del servidor (PHaVE + marcos C-07, sin LLM);
 * aquí solo se validan/solapan y se convierten en tokens de render.
 */
export interface ReaderChunk {
  start: number;
  end: number;
  text?: string;
  kind: string;
  label?: string | null;
}

export type ReaderInlineItem =
  | {
      kind: 'chunk';
      start: number;
      end: number;
      text: string;
      /** Puntuación inmediata que se queda pegada al botón para no quedar huérfana. */
      suffix?: string;
      chunkKind: string;
      label: string | null;
    }
  | { kind: 'word'; start: number; end: number; text: string; suffix?: string }
  | { kind: 'text'; start: number; end: number; text: string };

const WORD_PATTERN = /[A-Za-z][A-Za-z'’-]*/g;
const MAX_SENTENCE_WORDS = 40;
const MAX_SENTENCE_CHARS = 500;
// Puntuación de cierre que no debe empezar línea tras una palabra/chunk.
const TRAILING_PUNCTUATION = /[.,;:!?…’”")\]]/;

/** ¿El carácter cierra una frase si va seguido de espacio/fin? */
function isSentenceEnd(text: string, index: number): boolean {
  const ch = text[index];
  if (ch !== '.' && ch !== '!' && ch !== '?') return false;
  const next = text[index + 1];
  return next === undefined || /\s/.test(next);
}

/**
 * Normaliza los chunks del servidor: enteros, dentro del pasaje, no vacíos,
 * ordenados y sin solapamientos (se descartan los inválidos/solapados).
 */
export function normalizeChunks(passage: string, chunks: readonly ReaderChunk[]): ReaderChunk[] {
  const valid = chunks
    .filter(
      (chunk) =>
        Number.isInteger(chunk.start) &&
        Number.isInteger(chunk.end) &&
        chunk.start >= 0 &&
        chunk.end <= passage.length &&
        chunk.end > chunk.start
    )
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const result: ReaderChunk[] = [];
  let cursor = 0;
  for (const chunk of valid) {
    if (chunk.start < cursor) continue;
    result.push(chunk);
    cursor = chunk.end;
  }
  return result;
}

/** Tokeniza un tramo de texto llano en palabras (botones) y texto (espacios/puntuación). */
function tokenizePlain(text: string, baseOffset: number): ReaderInlineItem[] {
  const items: ReaderInlineItem[] = [];
  let last = 0;
  for (const match of text.matchAll(WORD_PATTERN)) {
    const index = match.index ?? 0;
    if (index > last) {
      items.push({
        kind: 'text',
        start: baseOffset + last,
        end: baseOffset + index,
        text: text.slice(last, index)
      });
    }
    let wordEnd = index + match[0].length;
    while (wordEnd < text.length && TRAILING_PUNCTUATION.test(text.charAt(wordEnd))) wordEnd += 1;
    items.push({
      kind: 'word',
      start: baseOffset + index,
      end: baseOffset + index + match[0].length,
      text: match[0],
      ...(wordEnd > index + match[0].length
        ? { suffix: text.slice(index + match[0].length, wordEnd) }
        : {})
    });
    last = wordEnd;
  }
  if (last < text.length) {
    items.push({
      kind: 'text',
      start: baseOffset + last,
      end: baseOffset + text.length,
      text: text.slice(last)
    });
  }
  return items;
}

/**
 * Construye la secuencia de render: los chunks son un único botón (se captura
 * la expresión entera); el texto entre chunks se parte en palabras + texto.
 * La concatenación de `text` de todos los items reproduce `passage` exacto.
 */
export function buildReaderItems(
  passage: string,
  chunks: readonly ReaderChunk[] = []
): ReaderInlineItem[] {
  const clean = normalizeChunks(passage, chunks);
  const items: ReaderInlineItem[] = [];
  let cursor = 0;
  for (const chunk of clean) {
    if (chunk.start > cursor) {
      items.push(...tokenizePlain(passage.slice(cursor, chunk.start), cursor));
    }
    let chunkEnd = chunk.end;
    while (chunkEnd < passage.length && TRAILING_PUNCTUATION.test(passage.charAt(chunkEnd))) {
      chunkEnd += 1;
    }
    items.push({
      kind: 'chunk',
      start: chunk.start,
      end: chunk.end,
      text: passage.slice(chunk.start, chunk.end),
      ...(chunkEnd > chunk.end ? { suffix: passage.slice(chunk.end, chunkEnd) } : {}),
      chunkKind: chunk.kind || 'chunk',
      label: chunk.label ?? null
    });
    cursor = chunkEnd;
  }
  if (cursor < passage.length) {
    items.push(...tokenizePlain(passage.slice(cursor), cursor));
  }
  return items;
}

/**
 * Frase que contiene la selección: desde el final de la frase anterior hasta el
 * final de la siguiente (punto/!/? seguido de espacio o fin, o salto de línea),
 * máximo 40 palabras y 500 caracteres. Si la frase natural supera 40 palabras,
 * se toma una ventana de 40 que contiene la selección.
 */
export function sentenceForSelection(
  passage: string,
  start: number,
  end: number
): string | null {
  if (typeof passage !== 'string' || passage.length === 0) return null;
  const safeStart = Math.max(0, Math.min(passage.length, Math.min(start, end)));
  const safeEnd = Math.max(safeStart, Math.min(passage.length, Math.max(start, end)));

  let from = safeStart;
  while (from > 0) {
    const previous = passage[from - 1];
    if (previous === '\n') break;
    if (isSentenceEnd(passage, from - 1)) break;
    from -= 1;
  }
  let to = safeEnd;
  while (to < passage.length) {
    const current = passage[to];
    if (current === '\n') {
      break;
    }
    if (isSentenceEnd(passage, to)) {
      to += 1;
      break;
    }
    to += 1;
  }

  const raw = passage.slice(from, to).replace(/\s+/g, ' ').trim();
  if (!raw) return null;

  const words = raw.split(' ').filter(Boolean);
  if (words.length <= MAX_SENTENCE_WORDS) {
    return raw.length <= MAX_SENTENCE_CHARS ? raw : raw.slice(0, MAX_SENTENCE_CHARS).trim();
  }

  // Frase natural > 40 palabras: ventana de 40 que incluye la selección.
  const prefix = passage.slice(from, safeStart);
  const beforeWords = prefix.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).length;
  const selectionWords = passage
    .slice(safeStart, safeEnd)
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean).length;
  const selectionIndex = Math.min(beforeWords, words.length - 1);
  const span = Math.max(selectionWords, 1);
  let windowStart = Math.max(0, selectionIndex - Math.floor((MAX_SENTENCE_WORDS - span) / 2));
  if (windowStart + MAX_SENTENCE_WORDS > words.length) {
    windowStart = Math.max(0, words.length - MAX_SENTENCE_WORDS);
  }
  const windowWords = words.slice(windowStart, windowStart + MAX_SENTENCE_WORDS);
  let sentence = windowWords.join(' ');
  while (sentence.length > MAX_SENTENCE_CHARS && windowWords.length > 1) {
    windowWords.pop();
    sentence = windowWords.join(' ');
  }
  return sentence.length > MAX_SENTENCE_CHARS ? sentence.slice(0, MAX_SENTENCE_CHARS).trim() : sentence;
}

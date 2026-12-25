/**
 * H-305 · Lógica pura de “Spot it” y del fin de capítulo (sin Svelte/Dexie).
 *
 * - El servidor (content/auth) detecta marcos desbloqueados y sin sembrar en
 *   el pasaje del dueño (determinista, sin LLM) y devuelve `SpotItFrame[]`:
 *   `{ frameId, functionId, functionLabel, phrase, match:{start,end}, wave,
 *   noticedAt }`. `phrase` es la frase del pasaje; `match` es el rango a
 *   resaltar con `<mark>` (offsets relativos a `phrase`).
 * - La UI no inventa marcos ni etiquetas: si no hay elegibles, `frames: []` y
 *   el estado vacío honesto. La frase es privada del dueño: no va en URL,
 *   logs, audit, ni en loads de terceros/admin/tutor.
 * - `normalize*` aceptan las variantes de nombre del contrato servidor
 *   (`frames`/`spotIt`, `phrase`/`sentence`, `functionId`/`function`,
 *   `functionLabel`/`label`) para que la UI no dependa de un alias concreto;
 *   el load del Reader debe exponer `phrase` (no `sentence`) y `spotIt`.
 */
export interface SpotItMatch {
  start: number;
  end: number;
}

export interface SpotItFrame {
  frameId: string;
  functionId: string;
  functionLabel: string;
  phrase: string;
  match: SpotItMatch;
  wave: 1 | 2;
  noticedAt: string | null;
}

export interface SpotItFinishResult {
  chapterFinished: boolean;
  alreadyFinished: boolean;
  frames: SpotItFrame[];
  newTomorrow: string | null;
}

export interface SpotItSegment {
  text: string;
  match: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function integer(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

/**
 * Divide `phrase` en segmentos normales y el rango `match` (para pintar
 * `<mark>`), sin HTML. Si el rango no es válido (fuera de límites, vacío o
 * invertido) devuelve la frase completa sin resaltado: nunca rompe ni miente
 * sobre el texto.
 */
export function spotItSegments(phrase: string, match: SpotItMatch | null | undefined): SpotItSegment[] {
  if (!phrase) return [];
  if (!match) return [{ text: phrase, match: false }];
  const { start, end } = match;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end > phrase.length ||
    end <= start
  ) {
    return [{ text: phrase, match: false }];
  }
  const segments: SpotItSegment[] = [];
  if (start > 0) segments.push({ text: phrase.slice(0, start), match: false });
  segments.push({ text: phrase.slice(start, end), match: true });
  if (end < phrase.length) segments.push({ text: phrase.slice(end), match: false });
  return segments;
}

function normalizeMatch(raw: Record<string, unknown>, phrase: string): SpotItMatch | null {
  const match = isRecord(raw.match) ? raw.match : raw.match_range;
  if (isRecord(match)) {
    const start = integer(match.start);
    const end = integer(match.end);
    if (start !== null && end !== null && start >= 0 && end > start && end <= phrase.length) {
      return { start, end };
    }
  }
  // Algunas variantes mandan solo el texto detectado; se localiza una vez en
  // la frase (el servidor ya lo validó) y se resalta esa aparición.
  const matched = text(raw.matchedText) || text(raw.matched_text) || text(raw.matchText);
  if (matched && phrase) {
    const index = phrase.toLowerCase().indexOf(matched.toLowerCase());
    if (index >= 0) return { start: index, end: index + matched.length };
  }
  return null;
}

function normalizeFrame(raw: unknown, fallbackFunctionLabel: boolean = false): SpotItFrame | null {
  if (!isRecord(raw)) return null;
  const phrase = text(raw.phrase) || text(raw.sentence) || text(raw.text);
  const frameId = text(raw.frameId) || text(raw.frame_id) || text(raw.id);
  const functionId = text(raw.functionId) || text(raw.function_id) || text(raw.functionCode) || text(raw.function);
  if (!phrase || !frameId || !functionId) return null;
  const notice = isRecord(raw.notice) ? raw.notice : null;
  const functionLabel =
    text(raw.functionLabel) ||
    text(raw.function_label) ||
    text(raw.label) ||
    text(raw.copy) ||
    text(notice?.label) ||
    text(raw.functionCopy);
  if (!functionLabel && !fallbackFunctionLabel) return null;
  const rawWave = integer(raw.wave) ?? integer(raw.wave_number);
  const wave: 1 | 2 = rawWave === 2 ? 2 : 1;
  const match = normalizeMatch(raw, phrase);
  const noticedAt = text(raw.noticedAt) || text(raw.noticed_at) || null;
  return {
    frameId,
    functionId,
    functionLabel: functionLabel || functionId,
    phrase,
    match: match ?? { start: 0, end: 0 },
    wave,
    noticedAt
  };
}

/** Marcos de la respuesta/load (`frames` o `spotIt`), en el orden del servidor. */
export function normalizeSpotItFrames(raw: unknown): SpotItFrame[] {
  const list = Array.isArray(raw)
    ? raw
    : isRecord(raw)
      ? Array.isArray(raw.frames)
        ? raw.frames
        : Array.isArray(raw.spotIt)
          ? raw.spotIt
          : Array.isArray(raw.framesSpotted)
            ? raw.framesSpotted
            : []
      : [];
  const seen = new Set<string>();
  const result: SpotItFrame[] = [];
  for (const item of list) {
    const frame = normalizeFrame(item, true);
    if (!frame || seen.has(frame.frameId)) continue;
    seen.add(frame.frameId);
    result.push(frame);
  }
  return result;
}

/**
 * Normaliza la respuesta de `POST …/finish` o el load del Reader. Acepta
 * `chapterFinished`/`alreadyFinished`/`finished` y `frames`/`spotIt`.
 * `chapterFinished` solo es true si el servidor lo confirma; nunca se asume
 * por tener marcos.
 */
export function normalizeFinishResult(raw: unknown): SpotItFinishResult {
  const record = isRecord(raw) ? raw : {};
  const frames = normalizeSpotItFrames(record);
  const alreadyFinished =
    record.alreadyFinished === true ||
    record.already_finished === true ||
    record.already_finished_before === true;
  const chapterFinished =
    record.chapterFinished === true ||
    record.chapter_finished === true ||
    record.finished === true ||
    alreadyFinished ||
    frames.length > 0;
  const newTomorrowRaw =
    record.newTomorrow ?? record.new_tomorrow ?? record.newItemsOn ?? record.new_items_on;
  const newTomorrow = typeof newTomorrowRaw === 'string' && newTomorrowRaw ? newTomorrowRaw : null;
  return { chapterFinished, alreadyFinished, frames, newTomorrow };
}

/** Atributos `data-*` de `li.spot-it__item` para QA. */
export function spotItDataAttributes(frame: SpotItFrame): Record<string, string> {
  return {
    'data-frame-id': frame.frameId,
    'data-function': frame.functionId,
    'data-wave': String(frame.wave),
    'data-noticed': 'true'
  };
}

/**
 * Texto de la función para “Spot it: {label}”. Si el servidor ya manda el
 * prefijo (“Spot it: …”), no se duplica; si manda solo la frase (“this writer
 * concedes a point before arguing”), la UI añade el prefijo desde i18n.
 */
export function spotItFunctionLabel(functionLabel: string): string {
  return functionLabel
    .trim()
    .replace(/^spot\s+it\s*:\s*/i, '')
    .trim();
}

/** El vacío honesto solo se pinta si el capítulo terminó y no hay marcos. */
export function spotItEmpty(chapterFinished: boolean, frames: readonly SpotItFrame[]): boolean {
  return chapterFinished && frames.length === 0;
}

/** ¿Hay que enseñar la sección Spot it? Tras terminar (con o sin marcos). */
export function spotItVisible(chapterFinished: boolean): boolean {
  return chapterFinished;
}

/**
 * Rango del marco para resaltar; si el `match` no es válido no inventa uno
 * (la frase se muestra sin `<mark>`). `null` significa “sin resaltado”.
 */
export function spotItMatchFor(frame: SpotItFrame): SpotItMatch | null {
  const { start, end } = frame.match;
  if (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    end > start &&
    end <= frame.phrase.length
  ) {
    return { start, end };
  }
  return null;
}

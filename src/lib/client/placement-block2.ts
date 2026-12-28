/**
 * H-401 · normalización de PlacementStage2 y PlacementListening.
 *
 * El load/acciones los publica auth-dev: sin claves, explicaciones ni score.
 * El audio de Listening no está en el load del bloque: solo se obtiene con
 * `?/play` (o en `review`); nunca se pinta una URL de audio antes de tiempo.
 */
export interface Stage2Item {
  id: string;
  kind: 'choice' | 'open';
  prompt: string;
  options: string[];
  passage: string | null;
  instructions: string | null;
}

export interface Stage2Part {
  part: string;
  title: string;
  instructions: string;
  items: Stage2Item[];
  answered: boolean;
}

export interface Stage2View {
  route: string | null;
  parts: Stage2Part[];
  currentPart: string;
  currentIndex: number;
  savedAnswers: Record<string, string>;
  progress: { answered: number; total: number };
}

export interface ListeningItem {
  id: string;
  prompt: string;
  options: string[];
}

export interface ListeningTurn {
  speaker: string;
  /** H-313: nombre completo de `voices[].name` o null → etiqueta actual. */
  name: string | null;
  text: string;
}

export interface ListeningExtract {
  id: string;
  part: string;
  transcript: string | null;
  /** H-313: solo en review; null durante la prueba. */
  turns: ListeningTurn[] | null;
  items: ListeningItem[];
  answers: Record<string, string>;
  playsUsed: number;
  playsLeft: number;
  audioUrl: string | null;
}

/** H-314 · palabra guardada en la transcripción (captura origin='listening'). */
export interface ListeningSavedWord {
  id: string;
  chapterId: string | null;
  origin: string;
  selection: string;
  sentence: string | null;
  channel: string;
  lemma: string | null;
  zipf: number | null;
  triageSuggested: string | null;
  triageFinal: string | null;
  triageRulesVersion: string | null;
  triageReason: string | null;
  proposedChunk: string | null;
  chunkAccepted: boolean | null;
  senseId: string | null;
  learnerItemId: string | null;
  senseCandidates: Array<{ senseId: string; definition: string }>;
  overloadWarning: boolean;
  chapterHighValueCount: number;
  gloss: string | null;
  status: string;
  createdAt: string;
  serverSeq: number;
}

export interface ListeningView {
  state: 'block' | 'review';
  extracts: ListeningExtract[];
  currentExtract: string;
  currentIndex: number;
  progress: { current: number; total: number };
  reviewSaved: boolean;
  /** H-314: solo review; en bloque siempre []. */
  savedWords: ListeningSavedWord[];
}

type Rec = Record<string, unknown>;

function rec(value: unknown): Rec | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Rec)
    : null;
}
function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function str(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}
function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}
function bool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return null;
}

/** Ids/partes pueden venir como número o string según el load (`2` / `'2'`). */
function idString(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.trunc(value));
  return str(value);
}

/** `answered` puede ser booleano o el número de ítems respondidos de la parte. */
function answeredFlag(value: unknown): boolean | null {
  const b = bool(value);
  if (b !== null) return b;
  const n = num(value);
  if (n !== null) return n > 0;
  if (Array.isArray(value)) return value.length > 0;
  return null;
}

function answerMap(raw: unknown): Record<string, string> {
  const obj = rec(raw);
  const out: Record<string, string> = {};
  if (obj) {
    for (const [key, value] of Object.entries(obj)) {
      const text = str(value) ?? (typeof value === 'number' ? String(value) : null);
      if (text !== null) out[key] = text;
    }
  }
  return out;
}

function optionsOf(raw: unknown): string[] {
  return arr(raw)
    .map((entry) => (typeof entry === 'string' ? entry : (str(rec(entry)?.text) ?? str(rec(entry)?.label) ?? '')))
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function stage2Item(raw: unknown, fallbackPart: string): Stage2Item | null {
  const obj = rec(raw);
  if (!obj) return null;
  const id = str(obj.id ?? obj.itemId ?? obj.item_id);
  if (!id) return null;
  const options = optionsOf(obj.options);
  const kind = str(obj.kind) === 'open' || (options.length === 0 && str(obj.kind) !== 'choice') ? 'open' : 'choice';
  return {
    id,
    kind,
    prompt: str(obj.prompt ?? obj.question ?? obj.text) ?? '',
    options,
    passage: str(obj.passage ?? obj.text),
    instructions: str(obj.instructions ?? obj.instruction),
    ...(fallbackPart ? {} : {})
  };
}

function stage2Part(raw: unknown, index: number): Stage2Part | null {
  const obj = rec(raw);
  if (!obj) return null;
  const partRaw = obj.part ?? obj.number ?? index + 1;
  const part = idString(partRaw) ?? String(index + 1);
  const items = arr(obj.items ?? obj.questions)
    .map((entry) => stage2Item(entry, part))
    .filter((entry): entry is Stage2Item => entry !== null);
  return {
    part,
    title: str(obj.title ?? obj.label ?? obj.name) ?? '',
    instructions: str(obj.instructions ?? obj.instruction) ?? '',
    items,
    answered: answeredFlag(obj.answered) ?? false
  };
}

export function normalizeStage2(data: unknown): Stage2View {
  const root = rec(data) ?? {};
  const source = rec(root.stage2) ?? root;
  const parts = arr(source.parts)
    .map((entry, index) => stage2Part(entry, index))
    .filter((entry): entry is Stage2Part => entry !== null);
  const savedAnswers = answerMap(source.savedAnswers ?? source.saved_answers ?? source.answers);
  let currentPart = idString(source.currentPart ?? source.current_part ?? source.part) ?? '';
  if (!currentPart || !parts.some((part) => part.part === currentPart)) {
    const pending = parts.find((part) => !part.answered);
    currentPart = pending?.part ?? parts[0]?.part ?? '1';
  }
  const currentIndex = Math.max(
    0,
    parts.findIndex((part) => part.part === currentPart)
  );
  const totalItems = parts.reduce((sum, part) => sum + part.items.length, 0);
  const answeredItems = parts.reduce(
    (sum, part) =>
      sum +
      part.items.filter((item) => {
        const value = savedAnswers[item.id];
        return value !== undefined && value.trim() !== '';
      }).length,
    0
  );
  const progressRaw = rec(source.progress);
  return {
    route: str(source.route ?? source.path ?? source.level) ?? null,
    parts,
    currentPart,
    currentIndex,
    savedAnswers,
    progress: {
      answered: num(progressRaw?.answered) ?? answeredItems,
      total: num(progressRaw?.total) ?? totalItems
    }
  };
}

function listeningTurns(raw: unknown): ListeningTurn[] | null {
  const turns = arr(raw)
    .map((entry) => {
      const obj = rec(entry);
      if (!obj) return null;
      const speaker = str(obj.speaker) ?? '';
      const nameRaw = str(obj.name);
      const name = nameRaw && nameRaw.trim().length > 0 ? nameRaw.trim() : null;
      const text = str(obj.text) ?? '';
      return speaker.length > 0 ? { speaker, name, text } : null;
    })
    .filter((entry): entry is ListeningTurn => entry !== null);
  return turns.length > 0 ? turns : null;
}

/** Compatibilidad: si el load antiguo solo trae `transcript` (`speaker: text`), turnos sin nombre. */
function turnsFromTranscript(transcript: string | null): ListeningTurn[] | null {
  if (!transcript) return null;
  const turns = transcript
    .split('\n')
    .map((line) => {
      const match = /^([^:]{1,24}):\s?(.*)$/.exec(line);
      return match
        ? { speaker: match[1].trim(), name: null, text: match[2] ?? '' }
        : { speaker: '', name: null, text: line };
    })
    .filter((turn) => turn.speaker.length > 0 || turn.text.trim().length > 0);
  return turns.length > 0 ? turns : null;
}

function listeningExtract(raw: unknown, index: number, review: boolean): ListeningExtract | null {
  const obj = rec(raw);
  if (!obj) return null;
  const id = idString(obj.id ?? obj.extractId ?? obj.extract_id) ?? String(index + 1);
  const partRaw = obj.part ?? obj.partNumber ?? index + 1;
  const part = idString(partRaw) ?? String(index + 1);
  const items = arr(obj.items ?? obj.questions)
    .map((entry, itemIndex) => {
      const item = rec(entry);
      if (!item) return null;
      const itemId = str(item.id ?? item.itemId ?? item.item_id) ?? `${id}-${itemIndex + 1}`;
      return {
        id: itemId,
        prompt: str(item.prompt ?? item.question ?? item.text) ?? '',
        options: optionsOf(item.options)
      };
    })
    .filter((entry): entry is ListeningItem => entry !== null);
  const audioUrl = str(obj.audioUrl ?? obj.audio_url ?? obj.audio);
  const transcript =
    str(obj.transcript ?? obj.transcriptText ?? obj.transcript_text ?? obj.transcriptText) ??
    (review ? str(obj.context) : null);
  const playsUsed = Math.max(0, Math.trunc(num(obj.playsUsed ?? obj.plays_used) ?? 0));
  const playsLeftRaw = num(obj.playsLeft ?? obj.plays_left);
  const playsLeft = Math.max(0, Math.min(2, Math.trunc(playsLeftRaw ?? 2 - playsUsed)));
  const turns = review
    ? (listeningTurns(obj.turns ?? obj.transcriptTurns) ?? turnsFromTranscript(transcript))
    : null;
  return {
    id,
    part,
    transcript,
    turns,
    items,
    answers: answerMap(obj.answers),
    playsUsed: Math.max(playsUsed, 2 - playsLeft),
    playsLeft,
    audioUrl: audioUrl ?? null
  };
}

function listeningSavedWords(raw: unknown): ListeningSavedWord[] {
  return arr(raw)
    .map((entry) => {
      const obj = rec(entry);
      if (!obj) return null;
      const id = idString(obj.id);
      if (!id) return null;
      const senseCandidates = arr(obj.senseCandidates ?? obj.sense_candidates)
        .map((candidateRaw) => {
          const candidate = rec(candidateRaw);
          if (!candidate) return null;
          const senseId = idString(candidate.senseId ?? candidate.sense_id);
          const definition = str(candidate.definition) ?? '';
          return senseId && definition ? { senseId, definition } : null;
        })
        .filter((candidate): candidate is { senseId: string; definition: string } => candidate !== null);
      return {
        id,
        chapterId: idString(obj.chapterId ?? obj.chapter_id) ?? null,
        origin: str(obj.origin) ?? 'reading',
        selection: str(obj.selection) ?? '',
        sentence: str(obj.sentence) ?? null,
        channel: str(obj.channel) ?? 'manual',
        lemma: str(obj.lemma) ?? null,
        zipf: num(obj.zipf) ?? null,
        triageSuggested: str(obj.triageSuggested ?? obj.triage_suggested) ?? null,
        triageFinal: str(obj.triageFinal ?? obj.triage_final) ?? null,
        triageRulesVersion: str(obj.triageRulesVersion ?? obj.triage_rules_version) ?? null,
        triageReason: str(obj.triageReason ?? obj.triage_reason) ?? null,
        proposedChunk: str(obj.proposedChunk ?? obj.proposed_chunk) ?? null,
        chunkAccepted: bool(obj.chunkAccepted ?? obj.chunk_accepted) ?? null,
        senseId: idString(obj.senseId ?? obj.sense_id) ?? null,
        learnerItemId: idString(obj.learnerItemId ?? obj.learner_item_id) ?? null,
        senseCandidates,
        overloadWarning: bool(obj.overloadWarning ?? obj.overload_warning) ?? false,
        chapterHighValueCount: Math.max(0, Math.trunc(num(obj.chapterHighValueCount ?? obj.chapter_high_value_count) ?? 0)),
        gloss: str(obj.gloss) ?? null,
        status: str(obj.status) ?? 'triaged',
        createdAt: str(obj.createdAt ?? obj.created_at) ?? '',
        serverSeq: Math.trunc(num(obj.serverSeq ?? obj.server_seq) ?? 0),
      };
    })
    .filter((entry): entry is ListeningSavedWord => entry !== null);
}

export function normalizeListening(data: unknown): ListeningView {
  const root = rec(data) ?? {};
  const source = rec(root.listening) ?? rec(root.placementListening) ?? root;
  const state = str(source.state) === 'review' ? 'review' : 'block';
  const review = state === 'review';
  const extracts = arr(source.extracts)
    .map((entry, index) => listeningExtract(entry, index, review))
    .filter((entry): entry is ListeningExtract => entry !== null);
  let currentExtract = idString(source.currentExtract ?? source.current_extract ?? source.extractId) ?? '';
  if (!currentExtract || !extracts.some((extract) => extract.id === currentExtract)) {
    currentExtract = extracts[0]?.id ?? '1';
  }
  const currentIndex = Math.max(
    0,
    extracts.findIndex((extract) => extract.id === currentExtract)
  );
  const progressRaw = rec(source.progress);
  const total = extracts.length;
  return {
    state,
    extracts,
    currentExtract,
    currentIndex,
    progress: {
      current: num(progressRaw?.current) ?? currentIndex + 1,
      total: num(progressRaw?.total) ?? total
    },
    reviewSaved: bool(source.reviewSaved ?? source.review_saved) ?? review,
    savedWords: review ? listeningSavedWords(source.savedWords ?? source.saved_words) : []
  };
}

/** Título visible de un extracto: `Extract 1 · Part 1`. */
export function extractTitle(extract: ListeningExtract, index: number): string {
  const part = /^part\b/i.test(extract.part) ? extract.part : `Part ${extract.part}`;
  return `Extract ${index + 1} · ${part}`;
}

/** Part label; `part` puede venir como número, `'1'` o `'Part 1'`. */
export function partLabel(part: string): string {
  return /^part\b/i.test(part) ? part : `Part ${part}`;
}

/** `audioUrl` solo es válida si es data URL (no se aceptan URLs externas). */
export function isDataAudioUrl(value: string | null): value is string {
  return typeof value === 'string' && value.startsWith('data:audio/');
}

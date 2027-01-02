/**
 * Entrega 2 · adaptador HTTP del lector.
 *
 * Única frontera de red de la UI del lector. Consume los contratos v0.1 de
 * `work/review-d2/`:
 * - load/posición (auth-dev): `?/position` en la misma ruta.
 * - significado/captura (content-dev): `/api/v1/reading/meanings`,
 *   `/meaning/check`, `/captures`, `/captures/{id}/meaning|review-choice|report`.
 *
 * Si un endpoint todavía no está en el backend local (404), se degrada de
 * forma honesta: los candidatos caen al `/gloss` legado (sin POS, avisando),
 * el check queda `unavailable` (se guarda no verificado) y la captura nueva
 * cae al outbox legacy. No se inventan otros endpoints ni respuestas.
 */
import type {
  ReaderFontScale,
  ReaderPosition
} from '$lib/components/reader/types';
import type { ReviewChoice, ReviewReason } from '$lib/client/reader-meaning';

export interface MeaningCandidate {
  senseId: string | null;
  gloss: string;
  pos: string | null;
  source: string;
  canonical: boolean;
}

export interface PhraseOffer {
  phrase: string;
  selection: string;
}

export interface ReaderMeaningsResponse {
  selection: string;
  lemma: string | null;
  pos: string | null;
  posAmbiguous: boolean;
  posWarning: string | null;
  candidates: MeaningCandidate[];
  phraseOffer: PhraseOffer | null;
  review: { choice: ReviewChoice; reason: ReviewReason };
}

export interface MeaningRef {
  senseId: string | null;
  gloss: string;
  pos: string | null;
}

export type MeaningCheckResponse =
  | { outcome: 'fit'; fits: true; canRetry: false; correct: MeaningRef; hint: null; why: null }
  | { outcome: 'not_fit'; fits: false; canRetry: true; hint: string; correct: null; why: null }
  | {
      outcome: 'not_fit_final';
      fits: false;
      canRetry: false;
      hint: string | null;
      why: string;
      correct: MeaningRef;
    }
  | { outcome: 'not_authorized'; fits: null; canRetry: false; correct: null; hint: null; why: null }
  | { outcome: 'unavailable'; fits: null; canRetry: false; correct: null; hint: null; why: null };

/** Campos nuevos de `CaptureViewExtended` (aditivos; legacy puede faltar). */
export interface CaptureExtendedFields {
  reviewChoice?: ReviewChoice | null;
  reviewReason?: ReviewReason | null;
  meaningStatus?: 'verified' | 'unverified' | 'reported' | null;
  meaningCheckedAt?: string | null;
  reportedAt?: string | null;
  reviewLegacyMapped?: boolean;
  triageFinal?: string | null;
}

export interface CaptureMutationBody {
  capture?: Record<string, unknown> & CaptureExtendedFields;
  review?: { choice: ReviewChoice; reason: string };
  srs?: {
    learnerItemId?: string | null;
    created?: boolean;
    retiredItemId?: string | null;
    shared?: boolean;
    reset?: boolean;
    warning?: string | null;
  };
  duplicate?: boolean;
}

export interface NewCaptureInput {
  captureId: string;
  chapterId: string;
  selection: string;
  sentence: string | null;
  channel: 'tap' | 'manual';
  gloss: string | null;
  senseId: string | null;
  /** Omitidos en captura manual sin significado (el servidor aplica defaults
   * legacy y la decisión se fija después con review-choice). */
  meaningStatus?: 'verified' | 'unverified';
  meaningCheckedAt?: string | null;
  reviewChoice?: ReviewChoice;
  reviewReason?: ReviewReason;
}

const API = '/api/v1/reading';

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    throw new Error(`http_${response.status}`);
  }
  return (await response.json()) as T;
}

function fallbackMeanings(
  selection: string,
  gloss: {
    lemma?: string | null;
    gloss?: string | null;
    meanings?: Array<{ gloss: string; source?: string | null; senseId?: string | null }> | null;
  }
): ReaderMeaningsResponse {
  const raw = Array.isArray(gloss.meanings) ? gloss.meanings : [];
  const list = raw.length > 0 ? raw : gloss.gloss ? [{ gloss: gloss.gloss, senseId: null }] : [];
  const candidates: MeaningCandidate[] = list
    .filter((entry) => typeof entry.gloss === 'string' && entry.gloss.trim().length > 0)
    .map((entry, index) => ({
      senseId: entry.senseId ?? null,
      gloss: entry.gloss.trim(),
      pos: null,
      source: entry.senseId ? 'phave' : 'wordnet',
      canonical: index === 0
    }));
  return {
    selection,
    lemma: gloss.lemma ?? null,
    pos: null,
    // El /gloss legado no trae POS: se avisa y se etiquetan/eligen igual.
    posAmbiguous: true,
    posWarning: null,
    candidates,
    phraseOffer: null,
    review: { choice: 'review', reason: 'looked_up' }
  };
}

/**
 * Candidatos (misma POS), decisión por defecto y frase completa. El servidor
 * es la fuente de verdad; si `/meanings` aún no existe en el backend local se
 * usa `/gloss` como respaldo honesto (sin POS ni phraseOffer).
 */
export async function fetchReaderMeanings(input: {
  selection: string;
  sentence: string | null;
  chapterId: string;
}): Promise<ReaderMeaningsResponse> {
  try {
    return await postJson<ReaderMeaningsResponse>(`${API}/meanings`, {
      selection: input.selection,
      ...(input.sentence ? { sentence: input.sentence } : {}),
      chapterId: input.chapterId
    });
  } catch (error) {
    if (error instanceof Error && error.message !== 'http_404' && error.message !== 'http_405') {
      throw error;
    }
  }
  const legacy = await postJson<{
    lemma?: string | null;
    gloss?: string | null;
    meanings?: Array<{ gloss: string; source?: string | null; senseId?: string | null }> | null;
  }>(`${API}/gloss`, { selection: input.selection });
  return fallbackMeanings(input.selection, legacy);
}

/** Check con IA; sin backend/red/consentimiento → `unavailable`/`not_authorized`. */
export async function checkReaderMeaning(input: {
  selection: string;
  sentence: string | null;
  chapterId: string;
  pos: string | null;
  selected: { senseId: string | null; gloss: string };
  attempt: 1 | 2;
}): Promise<MeaningCheckResponse> {
  try {
    return await postJson<MeaningCheckResponse>(`${API}/meaning/check`, {
      selection: input.selection,
      ...(input.sentence ? { sentence: input.sentence } : {}),
      chapterId: input.chapterId,
      ...(input.pos ? { pos: input.pos } : {}),
      selected: input.selected,
      attempt: input.attempt
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'http_401') {
      return { outcome: 'not_authorized', fits: null, canRetry: false, correct: null, hint: null, why: null };
    }
    if (error instanceof Error && error.message === 'http_404') {
      return { outcome: 'unavailable', fits: null, canRetry: false, correct: null, hint: null, why: null };
    }
    if (error instanceof Error && error.message.startsWith('http_')) throw error;
    return { outcome: 'unavailable', fits: null, canRetry: false, correct: null, hint: null, why: null };
  }
}

export type CaptureAttemptResult =
  | { kind: 'ok'; body: CaptureMutationBody }
  | { kind: 'fallback'; reason: 'network' | 'endpoint_missing' | 'unavailable' }
  | { kind: 'error'; status: number };

/**
 * Captura nueva online directa.
 * - Solo se cae al outbox offline si el endpoint aún no existe (404/405), no
 *   hay red (fetch lanza) o el servidor está caído (5xx).
 * - 400/401/403/409 son rechazos reales del servidor y se muestran; NO se
 *   guardan en silencio por el outbox (evita duplicar una captura que el
 *   servidor ya tiene o rechazó).
 */
export async function createCaptureOnline(input: NewCaptureInput): Promise<CaptureAttemptResult> {
  try {
    const payload = {
      captureId: input.captureId,
      chapterId: input.chapterId,
      selection: input.selection,
      ...(input.sentence ? { sentence: input.sentence } : {}),
      channel: input.channel,
      ...(input.gloss ? { gloss: input.gloss } : {}),
      ...(input.senseId ? { senseId: input.senseId } : {}),
      ...(input.meaningStatus ? { meaningStatus: input.meaningStatus } : {}),
      ...(input.meaningCheckedAt ? { meaningCheckedAt: input.meaningCheckedAt } : {}),
      ...(input.reviewChoice ? { reviewChoice: input.reviewChoice } : {}),
      ...(input.reviewReason ? { reviewReason: input.reviewReason } : {})
    };
    const body = await postJson<CaptureMutationBody>(`${API}/captures`, payload);
    return { kind: 'ok', body };
  } catch (error) {
    if (error instanceof TypeError) return { kind: 'fallback', reason: 'network' };
    if (error instanceof Error && /^http_/.test(error.message)) {
      const status = Number(error.message.slice(5));
      if (status === 404 || status === 405) return { kind: 'fallback', reason: 'endpoint_missing' };
      if (status >= 500) return { kind: 'fallback', reason: 'unavailable' };
      return { kind: 'error', status };
    }
    return { kind: 'fallback', reason: 'network' };
  }
}

/**
 * H-305 · Finish de una parte: mismo endpoint existente
 * `POST /api/v1/reading/chapters/{id}/finish` (sin LLM). Centralizado aquí
 * para que la UI no haga fetch directo y el contrato de red viva en un sitio.
 */
export async function finishReaderPart(partId: string): Promise<unknown> {
  const response = await fetch(`/api/v1/reading/chapters/${encodeURIComponent(partId)}/finish`, {
    method: 'POST',
    headers: { accept: 'application/json' },
    credentials: 'same-origin'
  });
  if (!response.ok) throw new Error(`http_${response.status}`);
  return (await response.json()) as unknown;
}

export async function setCaptureReviewChoice(
  captureId: string,
  reviewChoice: ReviewChoice
): Promise<CaptureMutationBody> {
  return postJson<CaptureMutationBody>(`${API}/captures/${encodeURIComponent(captureId)}/review-choice`, {
    reviewChoice
  });
}

export async function reportCaptureProblem(
  captureId: string,
  reason: string
): Promise<CaptureMutationBody> {
  return postJson<CaptureMutationBody>(`${API}/captures/${encodeURIComponent(captureId)}/report`, {
    reason
  });
}

export async function changeCaptureMeaning(
  captureId: string,
  input: {
    senseId: string | null;
    gloss: string;
    pos: string | null;
    meaningStatus: 'verified' | 'unverified';
    meaningCheckedAt: string | null;
  }
): Promise<CaptureMutationBody> {
  return postJson<CaptureMutationBody>(`${API}/captures/${encodeURIComponent(captureId)}/meaning`, {
    senseId: input.senseId,
    gloss: input.gloss,
    ...(input.pos ? { pos: input.pos } : {}),
    meaningStatus: input.meaningStatus,
    ...(input.meaningCheckedAt ? { meaningCheckedAt: input.meaningCheckedAt } : {})
  });
}

/**
 * Guarda la posición de lectura con la acción SvelteKit `?/position` de la
 * misma ruta (contrato auth-dev). Sin backend (404) o sin red se ignora: la
 * lectura no se bloquea y la posición sigue en memoria.
 */
export async function saveReadingPosition(input: {
  bookId: string;
  chapterId: string;
  pageIndex: number;
  anchorOffset: number;
  fontScale: ReaderFontScale;
  keepalive?: boolean;
}): Promise<ReaderPosition | null> {
  const form = new FormData();
  form.set('pageIndex', String(Math.max(0, Math.trunc(input.pageIndex))));
  form.set('anchorOffset', String(Math.max(0, Math.trunc(input.anchorOffset))));
  form.set('fontScale', input.fontScale);
  try {
    const response = await fetch(
      `/app/read/${encodeURIComponent(input.bookId)}/${encodeURIComponent(input.chapterId)}?/position`,
      {
        method: 'POST',
        headers: { accept: 'application/json', 'x-sveltekit-action': 'true' },
        credentials: 'same-origin',
        body: form,
        keepalive: input.keepalive === true
      }
    );
    if (!response.ok) return null;
    const text = await response.text();
    // La acción devuelve un ActionResult de SvelteKit (devalue); basta con
    // saber que fue 2xx. No se interpreta el cuerpo para no acoplar la UI.
    void text;
    return {
      pageIndex: Math.max(0, Math.trunc(input.pageIndex)),
      anchorOffset: Math.max(0, Math.trunc(input.anchorOffset)),
      fontScale: input.fontScale,
      updatedAt: new Date().toISOString()
    };
  } catch {
    return null;
  }
}

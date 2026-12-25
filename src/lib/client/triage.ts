/**
 * H-303 · Lógica pura del triage en el Reader (sin Svelte/Dexie).
 *
 * - Reglas de UI sobre la captura que viene del pull: qué opción confirma,
 *   cuándo hay que elegir acepción (CU-30b), propuesta de chunk, aviso RN-14
 *   (solo en la captura recién confirmada) y nota de re-triage con historial.
 * - La UI envía `capture.updated` vía outbox (auth) con `triageFinal`,
 *   `chunkAccepted` y `senseId`; content aplica reglas/ítem/contexto y el pull
 *   trae el estado resuelto. `triage_final` solo se fija al confirmar/cambiar.
 *
 * Los códigos de razón y valores de triage son estables; el texto vive en
 * i18n (`reader.triage.*`). No inventa datos: si no hay sugerencia, la UI
 * muestra que el triage aparecerá al sincronizar.
 */
export const TRIAGE_VALUES = ['high_value', 'low_frequency', 'book_only'] as const;
export type TriageValue = (typeof TRIAGE_VALUES)[number];

export const TRIAGE_REASONS = [
  'core_list',
  'useful_chunk',
  'common_exam',
  'less_common',
  'book_specific',
  'rare_word'
] as const;
export type TriageReason = (typeof TRIAGE_REASONS)[number];

export interface SenseCandidate {
  senseId: string;
  definition: string;
}

/** Campos de la captura que necesita la UI de triage (del pull/Dexie). */
export interface TriageCaptureState {
  id: string;
  triageSuggested?: string | null;
  triageFinal?: string | null;
  triageReason?: string | null;
  triageRulesVersion?: string | null;
  senseCandidates?: readonly SenseCandidate[] | null;
  senseId?: string | null;
  learnerItemId?: string | null;
  proposedChunk?: string | null;
  chunkAccepted?: boolean | null;
  overloadWarning?: boolean | null;
  chapterHighValueCount?: number | null;
  status?: string | null;
}

export type TriageUpdateFields = {
  triageFinal?: TriageValue;
  senseId?: string | null;
  chunkAccepted?: boolean;
};

export type TriageAction =
  | { kind: 'open-senses' }
  | { kind: 'send'; fields: TriageUpdateFields };

export function isTriageValue(value: unknown): value is TriageValue {
  return typeof value === 'string' && (TRIAGE_VALUES as readonly string[]).includes(value);
}

export function isTriageReason(value: unknown): value is TriageReason {
  return typeof value === 'string' && (TRIAGE_REASONS as readonly string[]).includes(value);
}

/** Clave i18n de la opción (`High value`, `Low frequency`, `Book-only`). */
export function triageLabelKey(value: TriageValue): `options.${TriageValue}` {
  return `options.${value}`;
}

/** Clave i18n de la razón (`core_list` → `reasons.core_list`); null si desconocida. */
export function triageReasonKey(reason: unknown): `reasons.${TriageReason}` | null {
  return isTriageReason(reason) ? `reasons.${reason}` : null;
}

/** Candidatas válidas (uuid + definición no vacía), sin duplicados por senseId. */
export function normalizeSenseCandidates(
  candidates: readonly SenseCandidate[] | null | undefined
): SenseCandidate[] {
  if (!candidates) return [];
  const seen = new Set<string>();
  const result: SenseCandidate[] = [];
  for (const candidate of candidates) {
    const senseId = typeof candidate?.senseId === 'string' ? candidate.senseId.trim() : '';
    const definition = typeof candidate?.definition === 'string' ? candidate.definition.trim() : '';
    if (!senseId || !definition || seen.has(senseId)) continue;
    seen.add(senseId);
    result.push({ senseId, definition });
  }
  return result;
}

/**
 * Acción al tocar una opción de triage:
 * - `high_value` con varias candidatas: abre el selector de acepción (no envía
 *   todavía `triage_final`; el estudiante elige y entonces se envía).
 * - `high_value` con una candidata: envía su `senseId`; sin candidatas (no
 *   PHaVE) envía `senseId:null` y content crea/reutiliza la acepción runtime.
 * - `low_frequency`/`book_only`: envía sin sentido (y limpia `senseId`).
 * Si el estudiante ya eligió una acepción (`senseId`) se reutiliza al volver a
 * `high_value`.
 */
export function triageChoiceAction(value: TriageValue, capture: TriageCaptureState): TriageAction {
  if (value === 'high_value') {
    const candidates = normalizeSenseCandidates(capture.senseCandidates);
    if (candidates.length > 1) {
      const chosen = capture.senseId;
      if (chosen && candidates.some((candidate) => candidate.senseId === chosen)) {
        return { kind: 'send', fields: { triageFinal: 'high_value', senseId: chosen } };
      }
      return { kind: 'open-senses' };
    }
    if (candidates.length === 1) {
      return {
        kind: 'send',
        fields: { triageFinal: 'high_value', senseId: candidates[0].senseId }
      };
    }
    return { kind: 'send', fields: { triageFinal: 'high_value', senseId: null } };
  }
  return { kind: 'send', fields: { triageFinal: value, senseId: null } };
}

/** Acción al elegir una acepción: confirma `high_value` con ese `senseId`. */
export function senseChoiceAction(
  senseId: string,
  capture: TriageCaptureState
): TriageAction | null {
  const candidates = normalizeSenseCandidates(capture.senseCandidates);
  if (!candidates.some((candidate) => candidate.senseId === senseId)) return null;
  return { kind: 'send', fields: { triageFinal: 'high_value', senseId } };
}

/** Acción de la propuesta de chunk: aceptar o rechazar (no toca selection local). */
export function chunkAction(accept: boolean): TriageAction {
  return { kind: 'send', fields: { chunkAccepted: accept } };
}

export function chunkProposalVisible(capture: TriageCaptureState): boolean {
  return Boolean(capture.proposedChunk) && capture.chunkAccepted === null;
}

/** La propuesta se puede aceptar/rechazar solo antes de decidir. */
export function chunkProposalPending(capture: TriageCaptureState): boolean {
  return Boolean(capture.proposedChunk) && (capture.chunkAccepted === null || capture.chunkAccepted === undefined);
}

/** true si hay que enseñar el selector de acepción (varias, sin elegir aún). */
export function senseSelectorVisible(capture: TriageCaptureState, opened: boolean): boolean {
  const candidates = normalizeSenseCandidates(capture.senseCandidates);
  if (candidates.length <= 1) return false;
  if (capture.senseId) return false;
  return opened || capture.triageFinal === 'high_value';
}

/**
 * Texto de la razón: solo tiene sentido mientras la sugerencia sigue siendo la
 * referencia (sin confirmar, o confirmada tal cual). Si el estudiante cambia a
 * low/book, la razón de la sugerencia ya no describe su elección.
 */
export function triageReasonVisible(capture: TriageCaptureState): boolean {
  return Boolean(capture.triageReason) && (capture.triageFinal == null || capture.triageFinal === capture.triageSuggested);
}

/** ¿La captura aún no tiene ni sugerencia ni final? (pendiente de sync). */
export function triagePending(capture: TriageCaptureState): boolean {
  return (
    capture.triageSuggested == null &&
    capture.triageFinal == null &&
    capture.status !== 'resolved' &&
    capture.status !== 'triaged'
  );
}

/**
 * RN-14 · El aviso se muestra **solo** en la captura que se acaba de confirmar
 * como high_value (no en todas las high_value del capítulo, aunque el servidor
 * marque `overloadWarning` en todas). Si no hay `overloadWarning`, se usa el
 * contador (`chapterHighValueCount > 15`) como respaldo.
 */
export function overloadVisible(capture: TriageCaptureState, justConfirmedId: string | null): boolean {
  if (!justConfirmedId || capture.id !== justConfirmedId) return false;
  if (capture.triageFinal !== 'high_value') return false;
  if (capture.overloadWarning === true) return true;
  return (capture.chapterHighValueCount ?? 0) > 15;
}

/** Nota de re-triage: el ítem con historial se conserva aunque baje a glosa. */
export function retriageNoteVisible(capture: TriageCaptureState): boolean {
  return (
    (capture.triageFinal === 'low_frequency' || capture.triageFinal === 'book_only') &&
    Boolean(capture.learnerItemId)
  );
}

/**
 * Atributos `data-*` de la tarjeta `li.reader-capture` para QA (contrato
 * H-303): estado de triage/chunk/acepción/ítem sin depender del texto.
 * `data-chunk-accepted` queda vacío mientras no se decide; `data-proposed-chunk`
 * vacío si no hay propuesta.
 */
export function triageDataAttributes(capture: TriageCaptureState): Record<string, string> {
  return {
    'data-triage-suggested': capture.triageSuggested ?? '',
    'data-triage-final': capture.triageFinal ?? '',
    'data-reason': capture.triageReason ?? '',
    'data-rules-version': capture.triageRulesVersion ?? '',
    'data-sense-id': capture.senseId ?? '',
    'data-learner-item': capture.learnerItemId ?? '',
    'data-chunk-accepted':
      capture.chunkAccepted === true ? 'true' : capture.chunkAccepted === false ? 'false' : '',
    'data-proposed-chunk': capture.proposedChunk ?? ''
  };
}

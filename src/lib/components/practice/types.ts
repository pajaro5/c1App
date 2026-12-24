/**
 * Formas de la sesión diaria y de las actividades de práctica (H-203/H-204).
 *
 * Contrato con el servidor (`/app/practice` de auth-dev + módulo `activities`
 * de product-architect): el load entrega el turno actual sin claves
 * (`answer`, `correctIndex`, `accepted`, `expected`, `explanation`, `form`,
 * `verb` no viajan antes de responder); el feedback con `expected`/`explanation`
 * solo llega tras enviar la respuesta.
 */

export type MasteryState =
  | 'captured'
  | 'noticed'
  | 'recognized'
  | 'produced_cued'
  | 'produced_free'
  | 'transferred';

export type ActivityKind =
  | 'drag_words'
  | 'multiple_choice'
  | 'fill_blanks'
  | 'write_definition';

export interface ActivityExamTarget {
  examPart?: string;
  subskills?: string[];
}

export interface ActivityItem {
  /** Id opaco del turno/actividad (hidden `activityId`; no es una clave). */
  id?: string;
  /** Alias tolerado si el servidor expone `activityId` en vez de `id`. */
  activityId?: string;
  /** Id del learner item (hidden `learnerItemId`; no es una clave). */
  learnerItemId?: string | null;
  /** Alias tolerado si el servidor expone `itemId` en vez de `learnerItemId`. */
  itemId?: string | null;
  /** Card/sense de PHaVE (p. ej. PHV-xxx-y; no es una clave; para e2e). */
  cardId?: string | null;
  kind?: ActivityKind;
  family?: string | null;
  state?: MasteryState | null;
  examTarget?: ActivityExamTarget | null;
  /** Etiqueta ya formateada para ExamTag (p. ej. "Use of English · Part 1"). */
  examLabel?: string | null;
  instruction?: string | null;
  prompt?: string | null;
  /** Frase de contexto; los huecos son `[[gap]]`. */
  context?: string | null;
  /** Definición (write_definition), sin primera letra. */
  definition?: string | null;
  /** Pista de fill_blanks (primeras letras, nunca la palabra completa). */
  hint?: string | null;
  /** drag_words: banco fijo de palabras (correctas + distractores, sin marcar). */
  chunks?: string[] | null;
  /** multiple_choice: 4 opciones en orden fijo, sin índice correcto. */
  options?: string[] | null;
  /** drag_words: nº de huecos (= apariciones de `[[gap]]`). */
  gaps?: number | null;
  /** 1 = primer intento; 2 = reintento del mismo ítem al final del repaso. */
  attemptNumber?: number | null;
}

export interface ActivityFeedback {
  correct?: boolean;
  outcome?: 'again' | 'hard' | 'good' | 'easy';
  /** Respuesta aceptada; solo se muestra después de enviar. */
  expected?: string | null;
  /** Explicación/definición; solo después de enviar. */
  explanation?: string | null;
  state?: string;
  movedUp?: boolean;
}

export interface PracticeProgress {
  current?: number;
  total?: number;
}

/** Tope de sesión (RN-03): `offerFinish` lo marca el servidor a partir de T. */
export interface PracticeCap {
  targetMinutes?: number;
  capMinutes?: number;
  offerFinish?: boolean;
  capReached?: boolean;
}

export interface SessionMovedUp {
  label?: string;
  itemId?: string;
  from?: string;
  to?: string;
}

export interface SessionChunkChoice {
  id?: string;
  label?: string;
}

export interface SessionTomorrow {
  reviews?: number;
  newItems?: number;
  minutes?: number;
}

export interface SessionCloseData {
  /** Duración real de la sesión en minutos (para "Today's session · N min"). */
  minutes?: number;
  movedUp?: SessionMovedUp[] | null;
  /** "One chunk for tomorrow" (radios `name="chunkId"`). */
  chunkChoices?: SessionChunkChoice[] | null;
  chosenChunkId?: string | null;
  tomorrow?: SessionTomorrow | null;
  capReached?: boolean;
  /** H-205 offline; en R1 0 o ausente. */
  pendingEvaluation?: number | null;
}

export interface PracticeData {
  phase?: 'activity' | 'close' | null;
  progress?: PracticeProgress | null;
  /** Minutos restantes para el tope (opcional; "· N min left"). */
  minutesLeft?: number | null;
  cap?: PracticeCap | null;
  activity?: ActivityItem | null;
  close?: SessionCloseData | null;
}

export interface PracticeActionData {
  /** Fallo de `?/answer` (`invalid_answer` | `stale_item` | `unknown`). */
  error?: string;
  /** Éxito de `?/answer`: feedback que se pinta y luego "Next"/"Finish". */
  feedback?: ActivityFeedback | null;
  /** Fallo de `?/close` (`chunk_required` | `invalid_chunk` | `unknown`). */
  closeError?: string;
  values?: { chunkId?: string | null } | null;
}

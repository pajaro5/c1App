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
  | 'write_definition'
  /** H-305 · turno nuevo C-07: MC de 4 marcos (sin C-08/PHaVE). */
  | 'frame_recognition'
  /** H-305 · turno nuevo C-07: MC de 4 ejemplos de estructura. */
  | 'structure_recognition';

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
  /** H-305 · C-07: `frame`/`structure`; `cardId` es null (no hay C-08). */
  itemType?: 'frame' | 'structure' | null;
  /** H-305 · C-07: `frameId` (`fr-…`) o `structureCode`; no es la respuesta. */
  c07Id?: string | null;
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
  /** H-310: `come out · meaning 2 of 3` (actividad PHaVE). */
  meaningLabel?: string | null;
  /** H-310: definición corta de la acepción (actividad PHaVE). */
  meaningDefinition?: string | null;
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
  /**
   * H-305 · feedback C-07 (solo después de enviar): ejemplo de otro tema,
   * `note` (marco) / `common_error` (estructura), `use`/`register` y, para
   * estructura, `name`/`pattern`. `expected` es la opción correcta.
   */
  example?: string | null;
  note?: string | null;
  use?: string[] | string | null;
  register?: string[] | string | null;
  commonError?: string | null;
  name?: string | null;
  pattern?: string | null;
  state?: string;
  movedUp?: boolean;
  /**
   * H-205 PR3: en modo offline la producción abierta se guarda como pending
   * evaluation (sin nota ni FSRS hasta que el servidor la evalúe al sincronizar).
   */
  pendingEvaluation?: boolean;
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

/** H-312 · etiqueta de un ítem practicado hoy en el cierre. */
export interface SessionPractised {
  itemId?: string;
  label?: string;
  state?: MasteryState;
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

/** H-311 · ítem nuevo del día en la ronda rápida del cierre (pista + hueco). */
export interface SessionQuickRoundItem {
  learnerItemId: string;
  senseId?: string;
  form?: string;
  hint?: string;
  sentence?: string;
  gap?: FirstEncounterGap;
  acceptedLemmas?: string[] | null;
}

export interface SessionCloseData {
  /** Duración real de la sesión en minutos (para "Today's session · N min"). */
  minutes?: number;
  movedUp?: SessionMovedUp[] | null;
  /** H-312: todos los ítems practicados hoy (repaso + fichas nuevas), con nivel. */
  practised?: SessionPractised[] | null;
  /** "One chunk for tomorrow" (radios `name="chunkId"`). */
  chunkChoices?: SessionChunkChoice[] | null;
  chosenChunkId?: string | null;
  tomorrow?: SessionTomorrow | null;
  capReached?: boolean;
  /** H-205 offline; en R1 0 o ausente. */
  pendingEvaluation?: number | null;
  /** H-311: ronda rápida (vacía si no hay ítems nuevos o ya se respondieron). */
  quickRound?: SessionQuickRoundItem[] | null;
}

export type FirstEncounterGap = 'full' | 'verb_only';
export type FirstEncounterLearnability = 'none' | 'directional' | 'aspectual' | 'idiomatic';
export type FirstEncounterStatus = 'unreviewed' | 'validated';
/** H-304 · PHaVE (H-207) o captura high_value. */
export type FirstEncounterSource = 'capture' | 'phave';
/** H-304 · ficha de autor, generada compartida o mínima privada (contrato v1.4). */
export type FirstEncounterCardSource = 'author' | 'ai' | 'minimal';
/** H-304 · la carga nunca bloquea: ficha lista o mínima (no hay pending/error). */
export type FirstEncounterGenerationState = 'ready' | 'minimal';
/** H-304 · origen de la ficha (`origin` del contrato). */
export type FirstEncounterOrigin = 'phave' | 'capture';
/** H-304 · motivo de la ficha mínima (sin PII). */
export type FirstEncounterMinimalReason =
  | 'no_consent'
  | 'reported'
  | 'llm_unavailable'
  | 'not_ready';
/** C-08 trae strings; se tolera también la forma de objeto de la spec §9. */
export type FirstEncounterPartner = string | { text?: string | null; position?: string | null };
export type FirstEncounterFamily = string | { word?: string | null; pos?: string | null };

export interface FirstEncounterImage {
  key?: string | null;
  /** Solo se pinta la imagen si hay `url` + `alt` y no está `reported`. */
  url?: string | null;
  alt?: string | null;
  status?: string | null;
}

export interface FirstEncounterNowYou {
  sentence?: string | null;
  gap?: FirstEncounterGap | null;
  /** Aceptadas para comparar en cliente (no se pintan antes de responder). */
  acceptedLemmas?: string[] | null;
}

export interface FirstEncounterItem {
  learnerItemId?: string | null;
  senseId?: string | null;
  cardId?: string | null;
  /** H-304 · captura high_value: origen, ficha y frase privada del dueño. */
  origin?: FirstEncounterOrigin | null;
  captureId?: string | null;
  encounterSource?: FirstEncounterSource | null;
  cardSource?: FirstEncounterCardSource | null;
  /** Ficha compartida: `unreviewed`/`validated`; mínima: null. */
  cardStatus?: 'unreviewed' | 'validated' | null;
  minimalReason?: FirstEncounterMinimalReason | null;
  /** Frase del libro (solo dueño; nunca en la ficha compartida ni en URL). */
  bookSentence?: string | null;
  /** RN-01: la completion quedó pendiente (ítem sigue `captured`; no bloquea). */
  pendingTomorrow?: boolean | null;
  /** Día local en que el pending entra al repaso (ISO date); solo tras completar. */
  pendingFor?: string | null;
  /** La carga devuelve ficha lista (`ready`) o mínima (`minimal`). */
  generationState?: FirstEncounterGenerationState | null;
  form?: string | null;
  /** H-310: número de acepción PHaVE (1–M) y total M del verbo. */
  sense?: number | null;
  senseCount?: number | null;
  /**
   * H-310/H-319: otra acepción reconocida del mismo verbo («New meaning…» y
   * comparación). `example` es el ejemplo de su ficha C-08; vacío si no hay.
   */
  previousSense?: { sense: number; definition: string; example?: string } | null;
  /** H-319: pauta del significado nuevo (p. ej. `go on to do`); null si no hay. */
  pattern?: string | null;
  ipa?: string | null;
  definition?: string | null;
  /** PHaVE: porcentaje de uso (10–100 → "41% of uses"). */
  usagePct?: number | string | null;
  exampleContext?: string | null;
  exampleOtherRegister?: string | null;
  partners?: FirstEncounterPartner[] | null;
  family?: FirstEncounterFamily[] | null;
  metaphor?: string | null;
  learnability?: FirstEncounterLearnability | null;
  /** `aspectual`: otras acepciones de la misma partícula que el aprendiz ya tiene. */
  otherSenses?: string[] | null;
  image?: FirstEncounterImage | null;
  audioKey?: string | null;
  audioUrl?: string | null;
  status?: FirstEncounterStatus | null;
  source?: string | null;
  nowYou?: FirstEncounterNowYou | null;
  examLabel?: string | null;
  examLabels?: string[] | null;
}

/** Nota DEV 48 · turno de error H-809 dentro de la sesión diaria. */
export interface PracticeErrorTurn {
  id: string;
  mode: 'first_encounter' | 'error_choice' | 'error_fix';
  type: string;
  original: string;
  correction: string;
  pattern: string;
  context: string | null;
  options?: string[];
}

export interface PracticeData {
  phase?: 'activity' | 'close' | 'first_encounter' | 'error_review' | null;
  errorTurn?: PracticeErrorTurn | null;
  progress?: PracticeProgress | null;
  /** Minutos restantes para el tope (opcional; "· N min left"). */
  minutesLeft?: number | null;
  cap?: PracticeCap | null;
  activity?: ActivityItem | null;
  /** H-207: primer encuentro de un ítem `captured` (ficha + Now you + Report). */
  firstEncounter?: FirstEncounterItem | null;
  close?: SessionCloseData | null;
}

export interface PracticeActionData {
  /** Fallo de `?/answer` (`invalid_answer` | `stale_item` | `unknown`) o de
   * `?/first-encounter` / `?/report` (H-207; los códigos los mapea la UI). */
  error?: string;
  /** H-304 · RN-01: el ítem queda pendiente para otro día (sigue capturado). */
  pendingTomorrow?: boolean;
  /** Día local en que el pending entra al repaso (ISO date). */
  pendingFor?: string | null;
  /** Éxito de `?/answer`: feedback que se pinta y luego "Next"/"Finish". */
  feedback?: ActivityFeedback | null;
  /** Fallo de `?/close` (`chunk_required` | `invalid_chunk` | `unknown`). */
  closeError?: string;
  /** H-311: éxito de `?/quick-round` (Attempt guardado, sin FSRS). */
  quickResult?: { learnerItemId: string; correct: boolean; expected: string } | null;
  values?: { chunkId?: string | null } | null;
}

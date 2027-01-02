/**
 * Tipos compartidos entre las páginas R1 y sus server loads/actions
 * (H-104, H-105, H-106; CU-02, CU-03). Los datos de los bancos NO viven aquí:
 * los ítems y opciones llegan del servidor en cada load.
 */

export interface InterestOption {
  value: string;
  label: string;
}

/** Metas del aprendiz (H-105 / CU-03). `minutes` siempre es número en el load. */
export interface GoalsValues {
  examDate: string | null;
  horizonMonths: number;
  minutes: number;
  interests: string[];
  /** H-412 · variedad de inglés (default en-US); el load puede exponerla aquí o en raíz. */
  speechLocale?: 'en-US' | 'en-GB';
}

/** Autoevaluación "can do" (C-01, content/placement/self-assessment.yaml). */
export interface SelfAssessmentData {
  instructions: string;
  scale: { value: number; label: string }[];
  descriptors: { id: string; text: string }[];
  answers: Record<string, string>;
}

/** Valores que el servidor devuelve en `fail(400, { error, values })`. */
export interface PlacementFormValues {
  examMode?: string | null;
  examDate?: string | null;
  minutes?: string | number | null;
  interests?: string[] | null;
  answers?: Record<string, string> | null;
}

export interface ProfilePageData {
  displayName?: string | null;
  goals?: GoalsValues | null;
  selfAssessment?: SelfAssessmentData | null;
  interestsOptions?: InterestOption[] | null;
}

/** `/app` (H-104/H-401): `result` = H-107 hecho; `stage2|listening|block3` = bloque 2/3. */
export type PlacementNextStep =
  | 'profile'
  | 'vocab'
  | 'stage1'
  | 'result'
  | 'stage2'
  | 'listening'
  | 'block3'
  | null;

/** H-401 · estado del bloque 2 en el hub (`/app`). */
export interface PlacementBlock2Hub {
  state: 'not_started' | 'stage2' | 'listening' | 'review';
  nextStep: 'stage2' | 'listening' | 'block3';
  href: string;
}

export interface PlacementStartData {
  displayName?: string | null;
  completedBlocks?: number;
  nextStep?: PlacementNextStep;
  placementBlock2?: PlacementBlock2Hub | null;
  /** H-405 · estado de la reevaluación de la semana 3 para el hub `/app`. */
  reassessment?: {
    status: 'initial_incomplete' | 'too_early' | 'eligible' | 'in_progress' | 'completed';
    nextStep: 'stage1' | 'stage2' | 'listening' | 'writing' | 'speaking' | 'result' | null;
    availableAt: string | null;
    completedAt: string | null;
  } | null;
}

/** `/app/placement/vocab` (H-106): load directo de placement-dev, por fases. */
export interface VocabProgress {
  current: number;
  total: number;
}

export interface VocabWordItem {
  kind?: 'word';
  id: string;
  word: string;
}

export interface VocabPhrasalItem {
  kind?: 'phrasal';
  id: string;
  /** Verbo PHaVE base de 2 palabras (dato; no se pinta como encabezado). */
  verb: string;
  /**
   * Forma completa a mostrar en el encabezado (#192): verbo + partícula cuando
   * la frase la usa (p. ej. verbo de 3 palabras). El servidor la manda siempre;
   * el fallback a `verb` cubre sesiones/ítems antiguos sin el campo.
   */
  displayVerb?: string | null;
  context: string;
  options: string[];
}

export interface VocabResult {
  range: { min: number; max: number };
  reliable: boolean;
  phaveBand: number | null;
}

export interface VocabWordsData {
  phase: 'words';
  progress: VocabProgress;
  item: VocabWordItem;
  result?: null;
}

export interface VocabPhrasesData {
  phase: 'phrases';
  progress: VocabProgress;
  item: VocabPhrasalItem;
  result?: null;
}

export interface VocabResultData {
  phase: 'result';
  result: VocabResult;
  progress?: null;
  item?: null;
}

export type VocabData = VocabWordsData | VocabPhrasesData | VocabResultData;

/**
 * Forma que consume la página: el load devuelve directamente `VocabData`
 * (con `phase`), pero se tipa con campos opcionales para tolerar el estado
 * sin datos mientras el server no está disponible.
 */
export interface VocabPageData {
  phase?: 'words' | 'phrases' | 'result' | null;
  progress?: VocabProgress | null;
  item?: VocabWordItem | VocabPhrasalItem | null;
  result?: VocabResult | null;
}

/* --------------------------------------------------------------------------
   H-107 · Etapa 1 de Use of English y Reading (12 preguntas de enrutamiento)
   -------------------------------------------------------------------------- */

export type SkillKey = 'reading' | 'use_of_english' | 'writing' | 'listening' | 'speaking';

export interface Stage1Item {
  id: string;
  part: 1 | 2 | 3 | 4 | 5;
  kind: 'choice' | 'open';
  prompt: string;
  /** Reading Part 5: pasaje que se muestra encima de la pregunta. */
  passage?: string | null;
  /** choice: 4 opciones en orden fijo; nunca incluye cuál es la correcta. */
  options?: string[] | null;
  /** Instrucción de la parte si el servidor la manda (p. ej. Part 4). */
  instructions?: string | null;
}

export interface Stage1Data {
  progress?: VocabProgress | null;
  item?: Stage1Item | null;
}

/* --------------------------------------------------------------------------
   H-108 · PlacementResult provisional y plan de 2 semanas
   -------------------------------------------------------------------------- */

export interface ResultEstimate {
  skill: string;
  lo: number;
  hi: number;
  provisional?: boolean;
  basis?: string;
}

export interface ResultSlot {
  slotKey?: string;
  weekStart: string;
  day: number | null;
  skill: string;
  kind: string;
  examPart?: number | null;
  examLabel?: string | null;
  focus?: string;
  minutes?: number;
  guidedTask?: {
    title?: string;
    instructions?: string;
    reflectionPrompt?: string;
  } | null;
}

export interface ResultPlan {
  status?: string;
  weekStarts?: string[];
  allocation?: Record<string, number>;
  slots?: ResultSlot[];
  writingGenre?: string;
  explanations?: string[];
  newItemsPerDay?: number;
  phaveBand?: number;
  sessionTargetMinutes?: number;
  sessionsPerWeek?: number;
}

export interface ResultData {
  plan?: ResultPlan | null;
  estimates?: ResultEstimate[] | null;
  vocabulary?: { range: { min: number; max: number }; reliable?: boolean } | null;
  phaveBand?: number | null;
  goal?: { target?: number; examDate?: string | null; horizonMonths?: number } | null;
}

/* --------------------------------------------------------------------------
   H-108 · Today mínimo con tareas guiadas `self_reported`
   -------------------------------------------------------------------------- */

export interface GuidedTask {
  id: string;
  skill: string;
  title: string;
  instructions: string;
  reflectionPrompt: string;
  minutes?: number | null;
  examLabel?: string | null;
  /** H-321: id de la tarea guiada de contenido (`listen-01`/`listen-02`); enlaza la práctica en la app. */
  guidedTaskId?: string | null;
  done?: boolean;
  reflection?: string | null;
  /** H-701: tarea del tutor que ocupa el slot (motivo, entrega y ExamTarget). */
  task?: {
    id: string;
    examPart: number;
    subskills: string[];
    dueDate: string;
    reason: string;
  } | null;
}

/** Resumen de la sesión diaria (H-204) que el load de Today expone. */
export interface TodaySession {
  /** 'ready' | 'in_progress' | 'done' (string para tolerar estados futuros). */
  state?: string;
  /** T (minutos objetivo de sesión). */
  targetMinutes?: number;
  /** Tope duro 1,2 × T (RN-03); lo aplica el servidor. */
  capMinutes?: number;
  /** Duración estimada de la sesión, para el preview. */
  estimatedMinutes?: number;
  /** Turnos de repaso de la sesión. */
  reviewCount?: number;
  /** H-207: primeros encuentros pendientes (ítems `captured`); 0 o ausente si no hay. */
  firstEncounterCount?: number | null;
  /** "Bloque del día" en R1 (p. ej. las tareas guiadas). */
  blockLabel?: string | null;
}

/** H-208: aviso in-app N-L1 (recordatorio diario) no leído de hoy. */
export interface ReminderNotice {
  id?: string | null;
  title?: string | null;
  body?: string | null;
}

export interface TodayData {
  displayName?: string | null;
  localDate?: string | null;
  weekStart?: string | null;
  tasks?: GuidedTask[] | null;
  goal?: { target?: number | null } | null;
  saved?: boolean;
  /** Bloques aún no disponibles (hoy: block2, block3) → aviso de plan provisional. */
  blocksPending?: string[] | null;
  session?: TodaySession | null;
  /** H-208: recordatorio in-app (title/body de la plantilla N-L1); null si no hay. */
  reminderNotice?: ReminderNotice | null;
  /** H-317: siguiente paso de Writing derivado de H-502/H-503/H-504. */
  writing?: TodayWriting | null;
  /** H-321: tareas guiadas de Listening con práctica dentro de la app. */
  listeningPracticeTaskIds?: string[] | null;
  /** Nota DEV 44: tareas guiadas de Speaking P1 con práctica dentro de la app. */
  speakingPracticeTaskIds?: string[] | null;
  /** H-808: tareas guiadas de Reading con práctica P8 dentro de la app. */
  readingP8TaskIds?: string[] | null;
  /** H-701: ajustes del tutor vigentes esta semana (motivo y vigencia). */
  adjustments?: TodayAdjustment[] | null;
}

/** H-701: ajuste visible del tutor en Today (RN-30). */
export interface TodayAdjustment {
  id: string;
  kind: string;
  skill: string | null;
  reason: string;
  validFrom: string;
  validTo: string | null;
}

/** Encargo tanda 3 · H-503: una sola tarjeta Weekly writing en Today. */
export interface TodayWriting {
  kind: 'writing';
  state: 'to_write' | 'done';
  href: '/app/writing/creative';
  genre: string | null;
  genreLabel: string | null;
  weekStart: string | null;
  submittedAt: string | null;
}

export interface TodayActionData {
  error?: string;
  taskId?: string;
  values?: { taskId?: string; reflection?: string } | null;
  /** H-208: fallo de `?/reminderRead`. */
  reminderError?: string;
  noticeId?: string;
}

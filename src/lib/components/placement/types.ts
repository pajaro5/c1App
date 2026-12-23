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

/** `/app` (H-104): load de placement-dev. */
export type PlacementNextStep = 'profile' | 'vocab' | 'stage1' | null;

export interface PlacementStartData {
  displayName?: string | null;
  completedBlocks?: number;
  nextStep?: PlacementNextStep;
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
  verb: string;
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

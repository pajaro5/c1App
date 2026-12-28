/**
 * H-411 · tipos de la UI de Writing (entrega y resultado/feedback).
 *
 * El contrato de load/acciones es de auth-dev; el cliente normaliza a estas
 * vistas para que la UI no dependa de alias. El texto del aprendiz y las
 * citas solo viven en el load del dueño: nunca en URL, logs ni `data-*`.
 */
export type WritingCriterionCode =
  | 'content'
  | 'communicative_achievement'
  | 'organisation'
  | 'language';

export const WRITING_CRITERIA: readonly WritingCriterionCode[] = [
  'content',
  'communicative_achievement',
  'organisation',
  'language'
] as const;

export type WritingEvaluationStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'partial'
  | 'pending'
  | 'not_authorized'
  | 'changed'
  | 'empty'
  | 'error';

export type WritingLowConfidenceSource = 'calibration' | 'dispersion' | 'both' | 'none';

export interface WritingQuote {
  start: number;
  end: number;
  text: string;
}

export interface WritingStrength {
  text: string;
  quotes: WritingQuote[];
}

export interface WritingImprovement {
  text: string;
  frame: string | null;
  quotes: WritingQuote[];
}

export interface WritingCriterionFeedback {
  code: WritingCriterionCode;
  band: number | null;
  /** Evidencia válida (start/end JS sobre el texto original). */
  quotes: WritingQuote[];
  descriptor: string | null;
  reason: string | null;
  nextStep: string | null;
  nextBand: number | null;
  nextBandNextStep: string | null;
  selfBand: number | null;
}

export interface WritingFeedbackView {
  strength: WritingStrength | null;
  improvements: WritingImprovement[];
  criteria: WritingCriterionFeedback[];
  partial: boolean;
}

export type WritingEvaluationOrigin = 'placement' | 'weekly' | 'practice';

export interface WritingRewriteComparison {
  bands: {
    v1: Record<string, number | null> | null;
    v2: Record<string, number | null> | null;
  };
  lowConfidence: { v1: boolean; v2: boolean };
}

export interface WritingRewriteView {
  baseEvaluationId: string;
  state: 'in_progress' | 'failed' | 'ready';
  v2Text: string;
  v2EvaluationId: string;
  v2Status: string;
  canRetry: boolean;
  createdAt: string;
  submittedAt: string;
  comparison: WritingRewriteComparison | null;
}

export interface WritingResultView {
  evaluationId: string;
  attemptId: string | null;
  status: WritingEvaluationStatus;
  /** H-316: origen real (placement, semanal o práctica) y autoevaluación. */
  origin: WritingEvaluationOrigin;
  autoFeedback: boolean;
  taskRef: string;
  createdAt: string;
  priorities: import('$lib/shared/writing-priorities').WritingPriority[];
  rewrite: WritingRewriteView | null;
  lowConfidence: boolean;
  lowConfidenceSource: WritingLowConfidenceSource;
  sigma: 15 | 10 | null;
  selfAssessed: boolean;
  selfAssessment: Partial<Record<WritingCriterionCode, number>>;
  selfDescriptors: Record<number, string> | null;
  essayText: string;
  taskPrompt: string;
  taskTitle: string;
  feedback: WritingFeedbackView | null;
  runCount: number | null;
  thirdRun: boolean;
  partial: boolean;
  error: string | null;
  consent: boolean;
  polling: boolean;
  canRetry: boolean;
  canSelfAssess: boolean;
}

export interface WritingSubmitView {
  taskTitle: string;
  taskPrompt: string;
  minWords: number;
  maxWords: number;
  attemptId: string;
  text: string;
  consent: boolean;
  state: 'idle' | 'not_authorized' | 'error';
  error: string | null;
}

export interface WritingSubmitActionData {
  writingError?: string;
  error?: string;
}

export interface WritingResultActionData {
  selfError?: string;
  retryError?: string;
  error?: string;
}

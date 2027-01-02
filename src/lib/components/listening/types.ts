/**
 * H-321 · contrato UI de la práctica de Listening de una tarea guiada
 * (`/app/listening/[taskId]`). El load trae contexto, audio, enunciados y
 * opciones (preguntas visibles desde el inicio, como H-401); las claves y la
 * transcripción llegan por las acciones después de responder (`?/check`,
 * `?/finish`).
 */
export interface ListeningPracticeTaskView {
  /** slotKey de la tarea guiada (H-108; es el `taskId` de `?/done`). */
  id: string;
  /** Id de la tarea de contenido (`listen-01`/`listen-02`). */
  guidedTaskId: string;
  title: string;
  reflectionPrompt: string;
  minutes: number;
  done: boolean;
  reflection: string | null;
}

export interface ListeningPracticeExtractView {
  id: string;
  part: number;
  variety: string;
  context: string;
  audioUrl: string;
}

export interface ListeningPracticeChoiceQuestionView {
  id: string;
  kind: 'choice';
  prompt: string;
  options: string[];
}

/** Part 2: frase con hueco; el `accepted`/`explanation` nunca llega al cliente. */
export interface ListeningPracticeGapQuestionView {
  id: string;
  kind: 'gap';
  prompt: string;
}

export type ListeningPracticeQuestionView =
  | ListeningPracticeChoiceQuestionView
  | ListeningPracticeGapQuestionView;

export interface ListeningPracticeTurnView {
  speaker: string;
  name: string | null;
  text: string;
}

export interface ListeningPracticeData {
  task: ListeningPracticeTaskView;
  extract: ListeningPracticeExtractView;
  questions: ListeningPracticeQuestionView[];
  /** Solo viene en el load si la tarea guiada ya está Done (H-108). */
  transcript: ListeningPracticeTurnView[] | null;
  /** Nota DEV 42: `llm_transfer` vigente; sin él la reflexión no se evalúa. */
  reflectionAiAvailable: boolean;
}

export type ListeningReflectionVerdict = 'supported' | 'partly' | 'not_supported';
export type ListeningReflectionRound = 1 | 2;

export interface ListeningReflectionFeedback {
  verdict: ListeningReflectionVerdict;
  strengths: string;
  gaps: string;
  where: string;
  round: ListeningReflectionRound;
  promptVersion?: string;
}

export type ListeningReflectionState =
  | 'idle'
  | 'checking'
  | 'feedback'
  | 'rewriting'
  | 'failed'
  | 'consent';

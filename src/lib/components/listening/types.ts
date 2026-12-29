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

export interface ListeningPracticeQuestionView {
  id: string;
  prompt: string;
  options: string[];
}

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
}

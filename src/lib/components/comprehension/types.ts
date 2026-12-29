/**
 * H-501 · contrato UI de Comprehension (`/app/read/[bookId]/[chapterId]/questions`).
 *
 * El backend (lead) entrega `ComprehensionData` en el load y resuelve
 * `POST ?/generate` y `POST ?/answer`; la UI no inventa preguntas, respuestas
 * ni evidencia. `questions`/`answers` solo existen en el load del dueño.
 */
/**
 * Estado del servidor (H-501 + encargo tanda 2): sin `llm_transfer` es
 * `needs_consent` (la UI ofrece activar AI feedback); la conexión se detecta
 * solo en cliente (`navigator.onLine`), nunca se infiere del estado del load.
 */
export type ComprehensionState = 'needs_consent' | 'needs_generation' | 'ready' | 'failed';

export type ComprehensionQuestionType = 'literal' | 'inference' | 'critical' | 'reorder';

export type ComprehensionVerdict = 'correct' | 'partial' | 'incorrect' | 'ungraded';

export interface ComprehensionParagraph {
  id: string;
  text: string;
}

export interface ComprehensionQuestion {
  index: number;
  type: ComprehensionQuestionType;
  stem: string;
  examLabel: string;
  options?: string[];
  paragraphs?: ComprehensionParagraph[];
}

export interface ComprehensionAnswer {
  questionIndex: number;
  verdict: ComprehensionVerdict;
  answer: string;
  evidence: string[];
  explanation: string;
  followUp?: string;
  counterpoint?: string;
  correctOrder?: string[];
}

export interface ComprehensionData {
  chapter: {
    id: string;
    bookId: string;
    number: number;
    title: string | null;
  };
  state: ComprehensionState;
  questions: ComprehensionQuestion[];
  answers: ComprehensionAnswer[];
  /** Fallback del banco si no se pueden generar/cargar preguntas. */
  bankHref: string;
}

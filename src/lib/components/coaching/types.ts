/**
 * H-612 · contrato UI de `WeeklyReview` (`/app/weekly-review`). Espejo del
 * `WeeklyReviewView` que expone `coaching.ts` (módulo servidor); el componente
 * no importa nada de servidor.
 */
export interface WeeklyReviewAdjustmentView {
  id: string;
  kind: string;
  skill: string | null;
  weightPercent: number | null;
  deltaPoints: number | null;
  weeks: number | null;
  reason: string;
  validFrom: string;
  validTo: string | null;
  status: string;
}

export interface WeeklyReviewView {
  id: string;
  weekStart: string;
  mode: string;
  status: string;
  decision: string;
  decisionReason: string | null;
  message: string;
  messageSource: string;
  noProduction: boolean;
  signals: Record<string, unknown>;
  studentNote: string | null;
  studentGoal: string | null;
  createdAt: string;
  openedAt: string | null;
  completedAt: string | null;
  adjustment: WeeklyReviewAdjustmentView | null;
}

export interface WeeklyReviewData {
  review: WeeklyReviewView | null;
  loadError: boolean;
}

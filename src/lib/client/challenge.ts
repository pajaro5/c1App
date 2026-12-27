/**
 * H-613 · normalización de las impugnaciones ("I disagree") del resultado H-411.
 *
 * El load de `/app/result/[evaluationId]` añade `challengeOpen` y `challenges`
 * por criterio (`content`, `communicative_achievement`, `organisation`,
 * `language`). La UI no inventa estados ni bandas: muestra el estado/resultado
 * que devuelve el servidor, conserva el texto del alumno y nunca reescribe su
 * producción. Solo Writing; Speaking no entra en H-613.
 */
import type { WritingCriterionCode } from '$lib/components/writing/types';
import { WRITING_CRITERIA } from '$lib/components/writing/types';

export type ChallengeStatus =
  | 'none'
  | 'queued'
  | 'running'
  | 'kept'
  | 'changed'
  | 'panel_queued'
  | 'panel_running'
  | 'panel_kept'
  | 'panel_changed'
  | 'pending'
  | 'not_authorized';

export interface ChallengePanelView {
  status: ChallengeStatus;
  bands: number[] | null;
  median: number | null;
  finalBand: number | null;
  candidate: boolean;
}

export interface CriterionChallengeView {
  status: ChallengeStatus;
  challengeId: string | null;
  canChallenge: boolean;
  canEscalate: boolean;
  originalBand: number;
  requestedBand: number | null;
  newBand: number | null;
  panel: ChallengePanelView | null;
  quote: string;
  requested: { band: number; reason: string; quote: string } | null;
  failureCode: string | null;
}

export interface ChallengesView {
  open: boolean;
  byCriterion: Record<WritingCriterionCode, CriterionChallengeView>;
}

type Rec = Record<string, unknown>;

const STATUSES: readonly ChallengeStatus[] = [
  'none',
  'queued',
  'running',
  'kept',
  'changed',
  'panel_queued',
  'panel_running',
  'panel_kept',
  'panel_changed',
  'pending',
  'not_authorized'
];

function rec(value: unknown): Rec | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Rec)
    : null;
}
function str(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}
function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}
function bool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return null;
}
function statusOf(value: unknown): ChallengeStatus {
  const raw = str(value);
  return raw && (STATUSES as readonly string[]).includes(raw) ? (raw as ChallengeStatus) : 'none';
}

export function isOpenChallenge(status: ChallengeStatus): boolean {
  return status === 'queued' || status === 'running' || status === 'panel_queued' || status === 'panel_running';
}

export function isPanelStatus(status: ChallengeStatus): boolean {
  return (
    status === 'panel_queued' ||
    status === 'panel_running' ||
    status === 'panel_kept' ||
    status === 'panel_changed'
  );
}

function emptyView(): CriterionChallengeView {
  return {
    status: 'none',
    challengeId: null,
    canChallenge: false,
    canEscalate: false,
    originalBand: 0,
    requestedBand: null,
    newBand: null,
    panel: null,
    quote: '',
    requested: null,
    failureCode: null
  };
}

function normalizeCriterion(raw: unknown): CriterionChallengeView {
  const obj = rec(raw);
  if (!obj) return emptyView();
  const status = statusOf(obj.status);
  const panelRaw = rec(obj.panel);
  const requestedRaw = rec(obj.requested);
  return {
    status,
    challengeId: str(obj.challengeId ?? obj.challenge_id),
    canChallenge: bool(obj.canChallenge ?? obj.can_challenge) === true,
    canEscalate: bool(obj.canEscalate ?? obj.can_escalate) === true,
    originalBand: num(obj.originalBand ?? obj.original_band) ?? 0,
    requestedBand: num(obj.requestedBand ?? obj.requested_band),
    newBand: num(obj.newBand ?? obj.new_band),
    panel: panelRaw
      ? {
          status: statusOf(panelRaw.status),
          bands: Array.isArray(panelRaw.bands)
            ? panelRaw.bands.map((value) => num(value) ?? 0)
            : null,
          median: num(panelRaw.median),
          finalBand: num(panelRaw.finalBand ?? panelRaw.final_band),
          candidate: bool(panelRaw.candidate) === true
        }
      : null,
    quote: str(obj.quote) ?? '',
    requested: requestedRaw
      ? {
          band: num(requestedRaw.band) ?? 0,
          reason: str(requestedRaw.reason) ?? '',
          quote: str(requestedRaw.quote) ?? ''
        }
      : null,
    failureCode: str(obj.failureCode ?? obj.failure_code)
  };
}

export function normalizeChallenges(data: unknown): ChallengesView | null {
  const root = rec(data);
  if (!root) return null;
  const evaluation = rec(root.evaluation);
  const raw = rec(root.challenges) ?? rec(evaluation?.challenges);
  if (!raw) return null;
  const byRaw = rec(raw.byCriterion) ?? rec(raw.by_criterion) ?? raw;
  const byCriterion = {} as Record<WritingCriterionCode, CriterionChallengeView>;
  let anyOpen = false;
  for (const criterion of WRITING_CRITERIA) {
    const view = normalizeCriterion(byRaw[criterion]);
    if (isOpenChallenge(view.status)) anyOpen = true;
    byCriterion[criterion] = view;
  }
  const open =
    bool(root.challengeOpen ?? raw.challengeOpen ?? raw.open ?? evaluation?.challengeOpen) ?? anyOpen;
  return { open, byCriterion };
}

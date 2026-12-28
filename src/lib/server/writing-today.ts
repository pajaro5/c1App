import type { Actor } from './auth/identity';
import { getCreativeView } from './creative';
import { getUpgradeView } from './upgrade';
import { getWritingPlanView } from './writing-plan';

/**
 * H-317 · Tarjeta de Writing en Today (`ajustes-pruebas-r2.md` §9).
 *
 * Un solo siguiente paso, en orden: planificar → escribir → ver feedback →
 * mejorar. Se deriva de las vistas H-502/H-503/H-504 (misma fuente de verdad
 * que sus pantallas) y no crea ni modifica datos. `null` cuando no hay tarea
 * semanal disponible (sin capítulo o sin consentimiento) para no prometer un
 * paso que la pantalla de Writing no puede cumplir.
 */
export type TodayWritingStep = 'plan' | 'write' | 'feedback' | 'improve';
export type TodayWritingStatus = 'in_progress' | 'ready' | 'failed';
export type TodayWritingHref = '/app/writing/plan' | '/app/writing/creative' | '/app/writing/upgrade';

export interface TodayWritingView {
  kind: 'writing';
  step: TodayWritingStep;
  href: TodayWritingHref;
  status: TodayWritingStatus | null;
  /** La corrección lleva más de 2 minutos en curso (aviso de espera). */
  slow: boolean;
  genre: string | null;
  weekStart: string | null;
}

const TWO_MINUTES_MS = 2 * 60 * 1000;

function isSlow(startedAt: string | null): boolean {
  if (!startedAt) return false;
  const start = Date.parse(startedAt);
  return Number.isFinite(start) && Date.now() - start >= TWO_MINUTES_MS;
}

export async function getTodayWritingView(actor: Actor): Promise<TodayWritingView | null> {
  const plan = await getWritingPlanView(actor);
  const creative = await getCreativeView(actor);
  const base = {
    kind: 'writing' as const,
    genre: creative.genre ?? null,
    weekStart: creative.weekStart ?? null
  };

  if (!creative.draft.submittedAt) {
    if (creative.state === 'no_chapter' || creative.state === 'not_authorized') return null;
    if (creative.state === 'chunks_unavailable') {
      if (!plan || plan.savedPlan || plan.skipped) return null;
      return { ...base, step: 'plan', href: '/app/writing/plan', status: null, slow: false };
    }
    if (plan && !plan.savedPlan && !plan.skipped) {
      return { ...base, step: 'plan', href: '/app/writing/plan', status: null, slow: false };
    }
    if (!plan) return null;
    return { ...base, step: 'write', href: '/app/writing/creative', status: null, slow: false };
  }

  const status = creative.evaluation?.status ?? null;
  if (status !== 'completed' && status !== 'partial') {
    const failed = status === 'pending';
    const startedAt = creative.evaluation?.createdAt ?? creative.draft.submittedAt;
    return {
      ...base,
      step: 'feedback',
      href: '/app/writing/creative',
      status: failed ? 'failed' : 'in_progress',
      slow: !failed && isSlow(startedAt)
    };
  }

  let upgrade: Awaited<ReturnType<typeof getUpgradeView>> = null;
  try {
    upgrade = await getUpgradeView(actor);
  } catch {
    // Sin H-504 disponible, el siguiente paso sigue siendo ver el feedback.
  }
  if (upgrade) {
    if (upgrade.state === 'comparing') {
      return { ...base, step: 'feedback', href: '/app/writing/upgrade', status: 'in_progress', slow: false };
    }
    if (upgrade.state === 'submitted') {
      return { ...base, step: 'feedback', href: '/app/writing/upgrade', status: 'ready', slow: false };
    }
    if (upgrade.state === 'ready' || upgrade.state === 'insufficient' || upgrade.state === 'error') {
      return { ...base, step: 'improve', href: '/app/writing/upgrade', status: null, slow: false };
    }
  }
  return { ...base, step: 'feedback', href: '/app/writing/creative', status: 'ready', slow: false };
}

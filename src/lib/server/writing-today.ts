import type { Actor } from './auth/identity';
import { getCreativeView } from './creative';

/**
 * Encargo tanda 3 · H-503/H-317: tarjeta única de Writing en Today.
 *
 * `Weekly writing` tiene un solo CTA: `Write` → `/app/writing/creative`; si el
 * texto de la semana está entregado (`learner.drafts.submitted_at`, H-503
 * `?/submit`), la tarjeta queda `done` y el CTA es `Open writing` → la misma
 * pantalla. No hay tarjeta por pasos (planificar → feedback → mejorar): el
 * texto y el feedback se ven en Write. `null` solo si no hay capítulo propio
 * o falta consentimiento (Write no podría cumplir); un fallo honesto de
 * marcos se muestra en Write y la tarjeta sigue ofreciendo escribir.
 *
 * Fuente del estado: `getCreativeView(actor)` (misma API de aplicación que
 * H-503); no se consulta `learner.drafts` desde planning ni se inventa estado
 * de evaluación: Done = entregado.
 */
export type TodayWritingState = 'to_write' | 'done';

export interface TodayWritingView {
  kind: 'writing';
  state: TodayWritingState;
  href: '/app/writing/creative';
  genre: string | null;
  genreLabel: string | null;
  weekStart: string | null;
  submittedAt: string | null;
}

export async function getTodayWritingView(actor: Actor): Promise<TodayWritingView | null> {
  const creative = await getCreativeView(actor);
  if (creative.state === 'no_chapter' || creative.state === 'not_authorized') return null;
  const submittedAt = creative.draft.submittedAt;
  return {
    kind: 'writing',
    state: submittedAt ? 'done' : 'to_write',
    href: '/app/writing/creative',
    genre: creative.genre ?? null,
    genreLabel: creative.genreLabel ?? null,
    weekStart: creative.weekStart ?? null,
    submittedAt
  };
}

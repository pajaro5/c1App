import { resolve } from '$app/paths';
import { copy } from '$lib/i18n';

/**
 * Destinos del aprendiz (design-system §4.1): Today · Read · Practice · Write ·
 * Progress. La misma lista alimenta el menú lateral (≥64rem) y la barra
 * inferior (<64rem) para que no diverjan.
 *
 * Write lleva a la producción creativa semanal (H-503), la entrada del flujo
 * de escritura; H-502 (plan), H-504 (upgrade) y H-411 (`/app/writing`) siguen
 * siendo pantallas propias. Write queda activo en todo `/app/writing/*`.
 */
export type LearnerNavKey = 'today' | 'read' | 'practice' | 'write' | 'progress' | 'notebook';

export interface LearnerNavItem {
  key: LearnerNavKey;
  label: string;
  href: string;
  match: (path: string) => boolean;
}

function isResultPath(path: string): boolean {
  return (
    path === '/app/placement/result' ||
    path.startsWith('/app/placement/result/') ||
    path === '/app/reassessment/result' ||
    path.startsWith('/app/reassessment/result/')
  );
}

export const learnerNavItems: LearnerNavItem[] = [
  {
    key: 'today',
    label: copy.nav.today,
    href: resolve('/app/today'),
    match: (path: string) =>
      path === '/app/today' ||
      path.startsWith('/app/today/') ||
      (path.startsWith('/app/placement') && !isResultPath(path)) ||
      // H-321: práctica de Listening de una tarea guiada de Today.
      path.startsWith('/app/listening')
  },
  {
    key: 'read',
    label: copy.nav.read,
    href: resolve('/app/read'),
    // Encargo tanda 3 §13: Read tiene pantalla propia y queda activo en todo
    // `/app/read/**` (índice, Reader y Questions); ya no cuelga de `/app`.
    match: (path: string) => path.startsWith('/app/read')
  },
  {
    key: 'practice',
    label: copy.nav.practice,
    href: resolve('/app/practice'),
    // Hub, sesión diaria (`/app/practice/session`) y los índices UoE/Listening.
    match: (path: string) => path.startsWith('/app/practice')
  },
  {
    key: 'write',
    label: copy.nav.write,
    href: resolve('/app/writing/creative'),
    match: (path: string) => path.startsWith('/app/writing')
  },
  {
    key: 'progress',
    label: copy.nav.progress,
    href: resolve('/app/progress'),
    match: (path: string) =>
      path.startsWith('/app/progress') ||
      // H-612 · la revisión semanal cuelga de Progress (mockup WeeklyReview).
      path.startsWith('/app/weekly-review') ||
      // Tanda 3 · punto 16: el Result (H-404/H-405 y también H-108, misma ruta)
      // cuelga de Progress; H-108 conserva su contenido y su "Back to placement".
      isResultPath(path)
  },
  {
    key: 'notebook',
    label: copy.nav.notebook,
    href: resolve('/app/notebook'),
    // H-811 · Notebook es entrada propia (6.º ítem), también en su print.
    match: (path: string) => path === '/app/notebook' || path.startsWith('/app/notebook/')
  }
];

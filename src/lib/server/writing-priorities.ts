/**
 * H-316 · prioridades para el resultado de Writing (CU-16/CU-44).
 *
 * Derivación determinista del feedback H-411 existente:
 * - primero los criterios con banda más baja (empate: orden canónico);
 * - `what` = por qué está en esa banda (`why.reason`); si falta, la sugerencia
 *   del improvement;
 * - `quote` = cita del improvement o la primera cita del criterio (acortada);
 * - `how` = `why.nextStep` (cómo subir); si falta, no se inventa: el criterio
 *   queda fuera;
 * - `example` = `improvements[].suggestion` (marco o ejemplo de otro tema);
 *   si no hay improvement para ese criterio, `null` (no se inventa).
 * No se llama al LLM ni se escribe producción del alumno (ADR-016).
 */
import type {
  WritingFeedbackCriterionView,
  WritingFeedbackImprovement,
  WritingFeedbackView
} from '$lib/server/modules/content/domain/writing-feedback';
import type {
  WritingPriority,
  WritingPriorityCriterion
} from '$lib/shared/writing-priorities';

const ORDER: readonly WritingPriorityCriterion[] = [
  'content',
  'communicative_achievement',
  'organisation',
  'language'
];
const MAX_QUOTE = 160;
const MAX_PRIORITIES = 3;

function criterionOf(value: string): WritingPriorityCriterion | null {
  return (ORDER as readonly string[]).includes(value)
    ? (value as WritingPriorityCriterion)
    : null;
}

function clean(value: string | null | undefined): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** Cita corta y legible; si se acorta, termina en `…` sin cortar a mitad de palabra. */
export function shortenPriorityQuote(value: string): string {
  const text = clean(value);
  if (text.length <= MAX_QUOTE) return text;
  const cut = text.slice(0, MAX_QUOTE - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > 40 ? cut.slice(0, lastSpace) : cut;
  return `${base.trimEnd()}…`;
}

export function deriveWritingPriorities(
  feedback: Pick<WritingFeedbackView, 'criteria' | 'improvements'>
): WritingPriority[] {
  const improvements = feedback.improvements as readonly WritingFeedbackImprovement[];
  const criteria = [...feedback.criteria]
    .filter((entry): entry is WritingFeedbackCriterionView & { band: number } => {
      return entry.band !== null && typeof entry.band === 'number';
    })
    .sort((a, b) => {
      if (a.band !== b.band) return a.band - b.band;
      const ai = ORDER.indexOf(a.criterion);
      const bi = ORDER.indexOf(b.criterion);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });

  const priorities: WritingPriority[] = [];
  for (const entry of criteria) {
    if (priorities.length >= MAX_PRIORITIES) break;
    const criterion = criterionOf(entry.criterion);
    if (!criterion) continue;
    const why = entry.why;
    const improvement = improvements.find((item) => item.criterion === entry.criterion);
    const quote = shortenPriorityQuote(
      improvement?.quote ?? why?.quotes?.[0]?.quote ?? entry.evidence?.[0]?.quote ?? ''
    );
    const how = clean(why?.nextStep);
    const suggestion = clean(improvement?.suggestion) || null;
    const what = clean(why?.reason) || suggestion || '';
    if (!quote || !what || !how) continue;
    priorities.push({
      criterion,
      what,
      quote,
      how,
      example: suggestion && suggestion !== what ? suggestion : null
    });
  }
  return priorities;
}

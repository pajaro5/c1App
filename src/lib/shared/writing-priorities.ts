/**
 * H-316 · forma de las prioridades de feedback de Writing.
 *
 * Las prioridades se derivan del feedback H-411 ya existente (nunca de una
 * llamada nueva al LLM): criterios más bajos primero, con qué mejorar, una
 * cita corta del texto, cómo hacerlo y un ejemplo de otro contenido si existe.
 * `example` es `null` cuando el feedback no trae sugerencia: no se inventa.
 */
export type WritingPriorityCriterion =
  | 'content'
  | 'communicative_achievement'
  | 'organisation'
  | 'language';

export interface WritingPriority {
  criterion: WritingPriorityCriterion;
  what: string;
  quote: string;
  how: string;
  example: string | null;
}

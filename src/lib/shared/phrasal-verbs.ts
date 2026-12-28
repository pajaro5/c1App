/**
 * H-311 · reglas de uso de phrasal verbs en la escritura semanal (RN-101).
 *
 * - Bien usado (`good`/`easy`): cuenta en la pista productiva.
 * - Mal usado (`hard`): solo feedback; no se registra en el SRS.
 * - No usado (`absent`): no penaliza; no se registra en el SRS.
 */
export type PhrasalVerbUseRating = 'good' | 'easy' | 'hard' | 'absent';

export function phrasalVerbCountsForProductive(rating: PhrasalVerbUseRating): boolean {
  return rating === 'good' || rating === 'easy';
}

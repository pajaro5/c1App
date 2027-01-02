/**
 * Punto 57 · presentación del resultado de vocabulario.
 *
 * El cálculo no cambia: solo se decide si hay una estimación que mostrar. Con
 * `range.min === 0 && range.max === 0` (todo «No» en la evaluación de
 * vocabulario) no hay estimación y las pantallas muestran un mensaje honesto
 * en vez de «Between 0 and 0 words» o de calificarla de sólida. Cualquier otro
 * rango —incluidos `min=0, max>0`, rangos amplios y `reliable=false`— sigue
 * mostrándose como antes.
 */
export interface VocabResultRange {
	min: number;
	max: number;
}

/** `false` solo con 0–0; `true` para el resto de rangos. */
export function hasVocabEstimate(range: VocabResultRange): boolean {
	return !(range.min === 0 && range.max === 0);
}

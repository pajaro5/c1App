/**
 * H-315 · nivel de andamiaje (inicios de párrafo) a partir de las bandas de
 * Organisation de los textos de práctica, en orden cronológico.
 *
 * - `full` (inicial) → todo inicio; `partial` → solo introducción y conclusión;
 *   `none` → ninguno.
 * - Sube full→partial tras 2 textos seguidos con Organisation ≥3 y
 *   partial→none tras 2 textos seguidos con Organisation ≥4. No baja de nivel.
 * - Solo práctica: los textos de evaluación inicial ya vienen excluidos por la
 *   consulta que alimenta esta función.
 */
export type ScaffoldingLevel = 'full' | 'partial' | 'none';

export function deriveScaffoldingLevel(
  orgBands: readonly (number | null | undefined)[]
): ScaffoldingLevel {
  let state: ScaffoldingLevel = 'full';
  let streak3 = 0;
  let streak4 = 0;
  for (const raw of orgBands) {
    const band = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    streak3 = band !== null && band >= 3 ? streak3 + 1 : 0;
    streak4 = band !== null && band >= 4 ? streak4 + 1 : 0;
    // Una transición por texto: alcanzar partial no salta a none en el mismo
    // texto; los dos textos siguientes con ≥4 sí lo hacen.
    if (state === 'full' && streak3 >= 2) {
      state = 'partial';
    } else if (state === 'partial' && streak4 >= 2) {
      state = 'none';
    }
  }
  return state;
}

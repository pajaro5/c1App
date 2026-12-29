/**
 * Presentación de definiciones PHaVE (encargo tanda 2, hallazgo 36; H-614+).
 *
 * `STH`/`SB` son abreviaturas de la PHaVE List para "something"/"someone".
 * Se expanden **solo al mostrar** (capa de lectura/presentación): los datos de
 * `content/phave/encounters/*.yaml`, `content.lexical_senses` y las
 * definiciones originales guardadas no se modifican.
 *
 * - `STH/SB` → `something / someone`; `SB/STH` → `someone / something`.
 * - `STH` → `something`; `SB` → `someone`.
 * - Límites de palabra (no toca `STHS`, `SBA`, etc.) y solo mayúsculas: el
 *   texto en minúsculas no se altera. El resto del texto se conserva.
 * - Idempotente: volver a aplicarlo a un texto ya expandido no cambia nada.
 */
export function expandPhaveAbbreviations(text: string): string {
	if (typeof text !== 'string' || text.length === 0) return text;
	return text
		.replace(/\bSTH\s*\/\s*SB\b/g, 'something / someone')
		.replace(/\bSB\s*\/\s*STH\b/g, 'someone / something')
		.replace(/\bSTH\b/g, 'something')
		.replace(/\bSB\b/g, 'someone');
}

/** Alias semántico para las salidas de definiciones PHaVE. */
export const formatPhaveDefinition = expandPhaveAbbreviations;

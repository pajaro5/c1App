/**
 * H-301 · Lectura privada del estudiante (CU-36; `docs/specs/lectura-escritura.md`
 * §2; RN-87; ADR-010). Helpers y límites compartidos cliente/servidor para
 * que la UI y el servidor cuenten y recorten igual el pasaje.
 *
 * - Un pasaje tiene 150–3000 palabras (RN-87). Si se pega más, la UI pide
 *   elegir un fragmento ≤3000 y reenvía ese fragmento; el servidor rechaza
 *   >3000 con `passage_too_long` (nunca acepta un campo `fragment`).
 * - `countPassageWords`: `trim().split(/\s+/).filter(Boolean).length`.
 *   `readingWordCount` en `domain/reading.ts` replica la misma definición
 *   (el dominio no puede importar `shared` por H-002); un test comprueba que
 *   ambos coinciden.
 * - Nada de aquí toca la BD ni conoce el pasaje de otros: el texto solo lo ve
 *   su dueño.
 */
export const READING_LIMITS = {
	bookTitleMax: 200,
	authorMax: 120,
	chapterTitleMax: 200,
	passageMinWords: 150,
	passageMaxWords: 3000,
	chapterNumberMax: 2147483647
} as const;

/** Palabras del pasaje: espacios/retornos colapsados; 0 si está vacío. */
export function countPassageWords(text: string): number {
	return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Primeras `maxWords` palabras de un texto pegado (para el paso «elegir
 * fragmento ≤3000» de la UI). Si ya cabe, devuelve el texto sin espacios en
 * los extremos; si no, une las `maxWords` primeras palabras con un espacio.
 */
export function takePassageFragment(
	text: string,
	maxWords: number = READING_LIMITS.passageMaxWords
): string {
	const trimmed = text.trim();
	if (countPassageWords(trimmed) <= maxWords) return trimmed;
	return trimmed.split(/\s+/).filter(Boolean).slice(0, maxWords).join(' ');
}

/**
 * Parsea el `number` de un capítulo desde un formulario: solo dígitos
 * (`^\d+$`), entero 1..2147483647; si no, null (`chapter_number_invalid`).
 * `01` → 1; `1.5`, `0`, `-1`, `1e3`, `abc` o vacío → null.
 */
export function parseChapterNumber(raw: string): number | null {
	const trimmed = raw.trim();
	if (!/^\d+$/.test(trimmed)) return null;
	const value = Number(trimmed);
	if (!Number.isSafeInteger(value)) return null;
	if (value < 1 || value > READING_LIMITS.chapterNumberMax) return null;
	return value;
}

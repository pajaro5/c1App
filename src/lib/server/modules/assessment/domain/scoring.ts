/**
 * Scoring puro de la evaluación inicial bloque 1 (H-106, CU-02c, RN-43).
 *
 * Reglas (content/placement/vocab-yes-no.yaml, content/placement/phave-recognition.yaml,
 * docs/backlog-mvp.md H-106, docs/specs/puntuacion.md §2.4):
 * - Vocabulario: f = pseudopalabras marcadas / total de pseudopalabras.
 *   Por banda: h = palabras reales marcadas / total de la banda;
 *   p = (h - f) / (1 - f) recortado a [0, 1].
 *   Tamaño estimado = Σ p × size de cada banda (máximo Σ size).
 *   Rango: ±15 % del tamaño estimado; si f > 0,25 la estimación es poco fiable
 *   y el rango se amplía a ±30 %.
 * - PHaVE: una acepción es "reconocida" si la opción elegida es la correcta.
 *   Banda inicial de siembra = primera banda (ascendente) con menos de 8/10
 *   aciertos; si todas las bandas probadas superan el umbral, la siguiente
 *   banda (tope: última banda de PHaVE).
 *
 * `domain` no importa nada externo: solo TypeScript puro y testeable.
 */

/** f > 0,25 ⇒ resultado poco fiable (RN-43; H-106). */
export const FALSE_ALARM_THRESHOLD = 0.25;
/** Margen del rango cuando la estimación es fiable. */
export const VOCAB_RANGE_MARGIN = 0.15;
/** Margen del rango cuando la estimación es poco fiable. */
export const VOCAB_RANGE_MARGIN_UNRELIABLE = 0.3;
/** Proporción mínima de aciertos para considerar superada una banda PHaVE (8/10). */
export const PHAVE_BAND_PASS_RATIO = 0.8;
/** Última banda de la PHaVE List (bandas 1–6). */
export const PHAVE_LAST_BAND = 6;

export interface VocabularyBandDefinition {
	/** Id de la banda de frecuencia (p. ej. K1-2); nunca se envía al cliente con la palabra. */
	id: string;
	/** Tamaño de la banda en palabras (2 000, 1 000, …). */
	size: number;
	/** Palabras reales de la banda (10 en el banco validado). */
	words: readonly string[];
}

export interface VocabularyTestDefinition {
	bands: readonly VocabularyBandDefinition[];
	pseudowords: readonly string[];
}

export interface VocabularyBandScore {
	id: string;
	/** Proporción de palabras reales de la banda marcadas como conocidas (0–1). */
	h: number;
	/** Proporción conocida corregida por falsas alarmas, recortada a [0, 1]. */
	p: number;
	size: number;
	known: number;
	total: number;
	estimatedSize: number;
}

export interface VocabularyScore {
	/** Tasa de falsa alarma: pseudopalabras marcadas / total de pseudopalabras (0–1). */
	f: number;
	/** true si f > 0,25. */
	unreliable: boolean;
	bands: VocabularyBandScore[];
	/** Tamaño estimado de vocabulario (redondeado, nunca mayor que Σ size). */
	estimatedSize: number;
	/** Rango que se muestra al aprendiz: siempre rango, nunca un número exacto. */
	range: { lo: number; hi: number };
}

function clamp01(value: number): number {
	if (!Number.isFinite(value) || value <= 0) return 0;
	if (value >= 1) return 1;
	return value;
}

/**
 * Corrige el tamaño de vocabulario por falsas alarmas (RN-43).
 *
 * @param test Definición del banco (bandas con `size` y palabras reales; pseudopalabras).
 * @param knownWords Palabras que el aprendiz marcó como conocidas ("Yes"). Las
 *   palabras que no estén en el banco se ignoran; las no incluidas cuentan como "No".
 */
export function scoreVocabulary(
	test: VocabularyTestDefinition,
	knownWords: Iterable<string>
): VocabularyScore {
	const known = new Set(knownWords);

	const pseudowords = test.pseudowords;
	const pseudoMarked = pseudowords.reduce((count, word) => count + (known.has(word) ? 1 : 0), 0);
	const f = pseudowords.length === 0 ? 0 : pseudoMarked / pseudowords.length;
	const unreliable = f > FALSE_ALARM_THRESHOLD;

	const bands: VocabularyBandScore[] = test.bands.map((band) => {
		const total = band.words.length;
		const bandKnown = band.words.reduce((count, word) => count + (known.has(word) ? 1 : 0), 0);
		const h = total === 0 ? 0 : bandKnown / total;
		// Con f = 1 el denominador es 0; no hay evidencia de conocimiento real.
		const p = f >= 1 ? 0 : clamp01((h - f) / (1 - f));
		return {
			id: band.id,
			h,
			p,
			size: band.size,
			known: bandKnown,
			total,
			estimatedSize: p * band.size
		};
	});

	const totalSize = test.bands.reduce((sum, band) => sum + band.size, 0);
	const rawEstimate = bands.reduce((sum, band) => sum + band.estimatedSize, 0);
	const estimatedSize = Math.round(Math.min(rawEstimate, totalSize));

	const margin = unreliable ? VOCAB_RANGE_MARGIN_UNRELIABLE : VOCAB_RANGE_MARGIN;
	const lo = Math.max(0, Math.round(estimatedSize * (1 - margin)));
	const hi = Math.min(totalSize, Math.round(estimatedSize * (1 + margin)));

	return { f, unreliable, bands, estimatedSize, range: { lo, hi } };
}

export interface PhaveScoringItem {
	/** Id del ítem de reconocimiento (contenido). */
	id: string;
	/** Banda PHaVE del ítem (1–6). */
	band: number;
	/** Índice (0-based) de la opción correcta dentro de `options`. */
	correctIndex: number;
}

export interface PhaveBandScore {
	band: number;
	known: number;
	total: number;
}

export interface PhaveScore {
	/** Aciertos por banda, en orden ascendente de banda. */
	bands: PhaveBandScore[];
	/** Ids de los ítems reconocidos, en el orden de entrada. */
	recognizedIds: string[];
	correctCount: number;
	/** Banda inicial de siembra (primera banda con < 8/10; si todas pasan, la siguiente). */
	initialBand: number;
}

/**
 * Puntúa la prueba de reconocimiento PHaVE.
 *
 * @param items Ítems con su banda y el índice de la opción correcta.
 * @param answers Opción elegida por id de ítem (0..3). Un id ausente o fuera de
 *   rango cuenta como no reconocido; la aplicación valida antes de llamar.
 */
export function scorePhave(
	items: readonly PhaveScoringItem[],
	answers: Readonly<Record<string, number>>
): PhaveScore {
	const recognizedIds: string[] = [];
	const byBand = new Map<number, { known: number; total: number }>();

	for (const item of items) {
		const chosen = answers[item.id];
		const recognized = typeof chosen === 'number' && Number.isInteger(chosen) && chosen === item.correctIndex;
		if (recognized) recognizedIds.push(item.id);

		const current = byBand.get(item.band) ?? { known: 0, total: 0 };
		current.total += 1;
		if (recognized) current.known += 1;
		byBand.set(item.band, current);
	}

	const bands: PhaveBandScore[] = [...byBand.entries()]
		.sort(([a], [b]) => a - b)
		.map(([band, counts]) => ({ band, known: counts.known, total: counts.total }));

	return {
		bands,
		recognizedIds,
		correctCount: recognizedIds.length,
		initialBand: initialPhaveBand(bands)
	};
}

/**
 * Banda inicial de siembra PHaVE: primera banda con menos de 8/10 reconocidas.
 * Si todas las bandas evaluadas superan el umbral, empieza en la siguiente
 * banda (limitada a la última de PHaVE). Sin bandas evaluadas, banda 1.
 */
export function initialPhaveBand(
	bands: readonly { band: number; known: number; total: number }[]
): number {
	const evaluated = bands
		.filter((band) => band.total > 0)
		.slice()
		.sort((a, b) => a.band - b.band);

	for (const band of evaluated) {
		// known/total < 8/10, sin errores de coma flotante.
		if (band.known * 10 < band.total * 8) return band.band;
	}

	if (evaluated.length === 0) return 1;
	const last = evaluated[evaluated.length - 1];
	return Math.min(last.band + 1, PHAVE_LAST_BAND);
}

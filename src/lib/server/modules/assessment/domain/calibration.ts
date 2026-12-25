/**
 * H-410 · Métricas y puerta de calibración (evaluacion.md §6, llm.md §5).
 *
 * - §6.1 (interno): por criterio y en total (pool de todas las ratings),
 *   acuerdo ±1 ≥ 80 %, sesgo medio entre −0,5 y +0,5; exacto y kappa se
 *   informan (kappa cuadrática ponderada); fiabilidad entre corridas queda
 *   pendiente (una pasada por ancla en H-410) → `reliabilityPct: null`.
 * - §6.4 (referencia externa): mismo cálculo contra las bandas de las
 *   muestras de Cambridge, con ≥ 80 % ±1 y |sesgo| ≤ 0,5 en total y por
 *   criterio. Solo se guardan métricas/recuentos, nunca textos.
 * - `run.passes` = §6.1 interno; `externalReference.currentPassing` = existe
 *   check externo con la combinación vigente y pasa §6.4.
 * - `lowConfidence = state !== 'approved' || !run.passes || !currentPassing`.
 */
export const CALIBRATION_THRESHOLDS = {
	within1Pct: 80,
	exactPct: 50,
	biasMin: -0.5,
	biasMax: 0.5,
	kappa: 0.6,
	reliabilityPct: 90
} as const;

export interface CalibrationMetrics {
	/** Porcentaje 0..100 redondeado a 1 decimal. */
	within1Pct: number;
	exactPct: number;
	/** Sesgo medio (modelo − referencia/referencia), redondeado a 2 decimales. */
	meanBias: number;
	kappa: number | null;
	reliabilityPct: number | null;
	n: number;
}

export interface CriterionMetrics {
	code: string;
	within1Pct: number;
	exactPct: number;
	meanBias: number;
	n: number;
}

export interface CalibrationScoreMetrics {
	total: CalibrationMetrics;
	criteria: CriterionMetrics[];
}

export interface CalibrationRunMetrics extends CalibrationScoreMetrics {
	/** Disparo: `prompt_changed` | `rubric_changed` | `anchors_changed` | `model_changed` | `monthly` | `manual`. */
	autoTrigger: { reason: string; at: string } | null;
	/** Agregado de la referencia externa si se corrió; sin textos. */
	externalReference?: Record<string, unknown> | null;
}

export interface CalibrationPair {
	criterion: string;
	/** Banda de la referencia/ancla (0..5). */
	expected: number;
	/** Banda del evaluador (0..5). */
	actual: number;
}

export type CalibrationTriggerReason =
	| 'prompt_changed'
	| 'rubric_changed'
	| 'anchors_changed'
	| 'model_changed'
	| 'monthly'
	| 'manual';

export function round1(value: number): number {
	return Math.round(value * 10) / 10;
}

export function round2(value: number): number {
	return Math.round(value * 100) / 100;
}

/** Kappa cuadrática ponderada (categorías 0..5); `null` si no hay varianza. */
export function quadraticWeightedKappa(pairs: readonly CalibrationPair[]): number | null {
	if (pairs.length === 0) return null;
	const categories = 6;
	const observed = Array.from({ length: categories }, () => Array<number>(categories).fill(0));
	const expectedCounts = Array.from({ length: categories }, () => Array<number>(categories).fill(0));
	const rowTotals = Array<number>(categories).fill(0);
	const colTotals = Array<number>(categories).fill(0);
	for (const pair of pairs) {
		const a = Math.max(0, Math.min(5, Math.round(pair.expected)));
		const b = Math.max(0, Math.min(5, Math.round(pair.actual)));
		observed[a][b] = (observed[a][b] ?? 0) + 1;
		rowTotals[a] = (rowTotals[a] ?? 0) + 1;
		colTotals[b] = (colTotals[b] ?? 0) + 1;
	}
	const n = pairs.length;
	for (let i = 0; i < categories; i += 1) {
		for (let j = 0; j < categories; j += 1) {
			expectedCounts[i][j] = ((rowTotals[i] ?? 0) * (colTotals[j] ?? 0)) / n;
		}
	}
	const weight = (i: number, j: number) => ((i - j) * (i - j)) / 25;
	let observedDisagreement = 0;
	let expectedDisagreement = 0;
	for (let i = 0; i < categories; i += 1) {
		for (let j = 0; j < categories; j += 1) {
			const w = weight(i, j);
			observedDisagreement += w * (observed[i][j] ?? 0);
			expectedDisagreement += w * (expectedCounts[i][j] ?? 0);
		}
	}
	if (expectedDisagreement === 0) return null;
	const kappa = 1 - observedDisagreement / expectedDisagreement;
	return Number.isFinite(kappa) ? round2(kappa) : null;
}

export function metricOf(pairs: readonly CalibrationPair[]): CalibrationMetrics {
	const n = pairs.length;
	if (n === 0) {
		return { within1Pct: 0, exactPct: 0, meanBias: 0, kappa: null, reliabilityPct: null, n: 0 };
	}
	let within1 = 0;
	let exact = 0;
	let bias = 0;
	for (const pair of pairs) {
		const diff = pair.actual - pair.expected;
		if (Math.abs(diff) <= 1) within1 += 1;
		if (diff === 0) exact += 1;
		bias += diff;
	}
	return {
		within1Pct: round1((within1 / n) * 100),
		exactPct: round1((exact / n) * 100),
		meanBias: round2(bias / n),
		kappa: quadraticWeightedKappa(pairs),
		reliabilityPct: null,
		n
	};
}

/**
 * Agrupa pares por criterio y calcula total (pool de todas las ratings) y
 * por criterio. `criterionOrder` fija el orden de salida (los 4 de Writing).
 */
export function computeScoreMetrics(
	pairs: readonly CalibrationPair[],
	criterionOrder: readonly string[]
): CalibrationScoreMetrics {
	const total = metricOf(pairs);
	const byCriterion = new Map<string, CalibrationPair[]>();
	for (const criterion of criterionOrder) byCriterion.set(criterion, []);
	for (const pair of pairs) {
		if (!byCriterion.has(pair.criterion)) byCriterion.set(pair.criterion, []);
		byCriterion.get(pair.criterion)!.push(pair);
	}
	const criteria: CriterionMetrics[] = criterionOrder.map((code) => {
		const metrics = metricOf(byCriterion.get(code) ?? []);
		return {
			code,
			within1Pct: metrics.within1Pct,
			exactPct: metrics.exactPct,
			meanBias: metrics.meanBias,
			n: metrics.n
		};
	});
	return { total, criteria };
}

export interface GateThresholds {
	within1Pct: number;
	exactPct?: number;
	biasMin: number;
	biasMax: number;
}

const INTERNAL_THRESHOLDS: GateThresholds = {
	within1Pct: 80,
	exactPct: 50,
	biasMin: -0.5,
	biasMax: 0.5
};

const EXTERNAL_THRESHOLDS: GateThresholds = {
	within1Pct: 80,
	biasMin: -0.5,
	biasMax: 0.5
};

function metricsMeet(
	metrics: { within1Pct: number; exactPct: number; meanBias: number; n: number },
	thresholds: GateThresholds
): boolean {
	if (metrics.n === 0) return false;
	if (metrics.within1Pct < thresholds.within1Pct) return false;
	if (typeof thresholds.exactPct === 'number' && metrics.exactPct < thresholds.exactPct) return false;
	if (metrics.meanBias < thresholds.biasMin || metrics.meanBias > thresholds.biasMax) return false;
	return true;
}

/** §6.1: total y **cada** criterio cumplen ±1 ≥ 80 % y |sesgo| ≤ 0,5. */
export function internalMetricsPass(metrics: CalibrationScoreMetrics): boolean {
	return (
		metrics.criteria.length > 0 &&
		metricsMeet(metrics.total, INTERNAL_THRESHOLDS) &&
		metrics.criteria.every((criterion) => metricsMeet(criterion, INTERNAL_THRESHOLDS))
	);
}

/**
 * §6.4: referencia externa; ≥ 80 % ±1 y |sesgo| ≤ 0,5 en total y por criterio
 * (el acuerdo exacto no es puerta aquí).
 */
export function externalMetricsPass(metrics: CalibrationScoreMetrics): boolean {
	return (
		metrics.criteria.length > 0 &&
		metricsMeet(metrics.total, EXTERNAL_THRESHOLDS) &&
		metrics.criteria.every((criterion) => metricsMeet(criterion, EXTERNAL_THRESHOLDS))
	);
}

export interface ExternalSummary {
	total: { exact: number; within1: number; n: number; bias: number };
	byCriterion: Record<string, { exact: number; within1: number; n: number; bias: number }>;
	passed: boolean;
	thresholds: { within1Pct: number; biasMin: number; biasMax: number };
}

/** Resumen de un check externo con recuentos (misma forma que content). */
export function summarizeExternalPairs(
	pairs: readonly CalibrationPair[],
	criterionOrder: readonly string[]
): ExternalSummary {
	const summarize = (list: readonly CalibrationPair[]) => {
		let exact = 0;
		let within1 = 0;
		let bias = 0;
		for (const pair of list) {
			const diff = pair.actual - pair.expected;
			if (diff === 0) exact += 1;
			if (Math.abs(diff) <= 1) within1 += 1;
			bias += diff;
		}
		return {
			exact,
			within1,
			n: list.length,
			bias: list.length > 0 ? round2(bias / list.length) : 0
		};
	};
	const byCriterion: ExternalSummary['byCriterion'] = {};
	for (const criterion of criterionOrder) {
		byCriterion[criterion] = summarize(pairs.filter((pair) => pair.criterion === criterion));
	}
	const metrics = computeScoreMetrics(pairs, criterionOrder);
	return {
		total: summarize(pairs),
		byCriterion,
		passed: externalMetricsPass(metrics),
		thresholds: {
			within1Pct: EXTERNAL_THRESHOLDS.within1Pct,
			biasMin: EXTERNAL_THRESHOLDS.biasMin,
			biasMax: EXTERNAL_THRESHOLDS.biasMax
		}
	};
}

export function sameCombo(
	a: { promptVersion: string; rubricVersion: string; anchorSetVersion: string; model: string },
	b: { promptVersion: string; rubricVersion: string; anchorSetVersion: string; model: string }
): boolean {
	return (
		a.promptVersion === b.promptVersion &&
		a.rubricVersion === b.rubricVersion &&
		a.anchorSetVersion === b.anchorSetVersion &&
		a.model === b.model
	);
}

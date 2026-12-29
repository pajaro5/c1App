/**
 * H-108 · Estimación por destreza `estimate-v1` (puntuacion.md §2.4, §3, §4).
 *
 * Modelo (Kalman 1D):
 * - Inicio: media = prior de autoevaluación (C1 182 / B2 alto 172 / B2 162,
 *   puntuacion.md §2.4), varianza P = 15².
 * - Por cada observación (o, σ) en orden de `occurred_at`, a Δ semanas de la
 *   anterior: P += q·Δ (q = 1 punto²/semana); K = P / (P + σ²);
 *   m += K·(o − m); P = (1 − K)·P.
 * - La primera observación no añade Δ (como el ejemplo E3 de puntuacion.md).
 * - Salida: mean = m, sd = √P, intervalo del 80 % = m ± 1,2816·sd, recortado
 *   a [142, 210].
 * - Provisional: (a) solo hay autoevaluación y evaluación inicial, o
 *   (b) sd > 8. En R1 todas las estimaciones del bloque 1 son provisionales.
 *
 * Evaluación inicial (`placement-v1`):
 * - Etapa 1 por sección: `obs = 150 + 40 · p`, con p = marcas obtenidas /
 *   marcas posibles de la sección (C-03: Reading 9 marcas, UoE 8 marcas) y
 *   σ = 11. Un ítem solo aporta marcas si es totalmente correcto.
 * - Reading y UoE reciben la observación de la etapa 1; Writing, Listening y
 *   Speaking se quedan con el prior (mean = score, sd = 15).
 *
 * `domain` no importa nada externo.
 */
import type { Stage1ScoreSection } from './stage1';

export const ESTIMATE_SKILLS = [
	'reading',
	'use_of_english',
	'writing',
	'listening',
	'speaking'
] as const;
export type EstimateSkill = (typeof ESTIMATE_SKILLS)[number];

export const ESTIMATE_MODEL_VERSION = 'estimate-v1';
export const ESTIMATE_CONVERSION_VERSION = 'conversion-v1';
export const ESTIMATE_SOURCE_SELF_ASSESSMENT = 'self_assessment';
export const ESTIMATE_SOURCE_PLACEMENT = 'placement';

/** σ del prior de autoevaluación (puntuacion.md §3). */
export const SELF_ASSESSMENT_SIGMA = 15;
/** σ de la observación etapa 1 (Reading o UoE; puntuacion.md §3). */
export const PLACEMENT_STAGE1_SIGMA = 11;
/** Una estimación es provisional si sd > 8 (puntuacion.md §4.2). */
export const PROVISIONAL_SD_THRESHOLD = 8;
/** z del intervalo del 80 % (puntuacion.md §4.1). */
export const ESTIMATE_INTERVAL_Z = 1.2816;
/** q = 1 punto² por semana (puntuacion.md §4.1). */
export const ESTIMATE_Q_PER_WEEK = 1;
export const ESTIMATE_SCALE_MIN = 142;
export const ESTIMATE_SCALE_MAX = 210;

export interface EstimatePrior {
	mean: number;
	sd: number;
}

export type EstimateObservationSource = 'self_assessment' | 'placement' | 'reassessment' | 'practice' | 'mock';

export interface EstimateObservation {
	scaleScore: number;
	sd: number;
	occurredAt: Date;
	source: EstimateObservationSource;
}

export interface KalmanEstimate {
	mean: number;
	sd: number;
	lo: number;
	hi: number;
}

export interface PlacementSectionMarks {
	marksEarned: number;
	marksPossible: number;
}

export interface PlacementEstimateResult {
	mean: number;
	lo: number;
	hi: number;
	sd: number;
	provisional: boolean;
	source: 'self_assessment' | 'placement' | 'reassessment' | 'practice' | 'mock';
	modelVersion: string;
	conversionVersion: string;
	evidenceCount: number;
}

export interface PlacementPriorInput {
	/** Puntuación del prior (162/172/182). */
	score: number;
	/** σ del prior; por defecto 15. */
	sigma?: number;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Redondea a 1 decimal (columnas numeric(5,1)/numeric(4,1)). */
export function roundToTenth(value: number): number {
	return Math.round((value + Number.EPSILON) * 10) / 10;
}

function clampScale(value: number): number {
	return Math.min(ESTIMATE_SCALE_MAX, Math.max(ESTIMATE_SCALE_MIN, value));
}

/**
 * Filtro de Kalman de una dimensión (puntuacion.md §4.1).
 * Las observaciones se ordenan por `occurredAt`; el resultado no depende del
 * orden de llegada (Gherkin "El orden de llegada no importa").
 */
export function kalmanEstimate(
	prior: EstimatePrior,
	observations: readonly EstimateObservation[],
	options: { asOf?: Date; q?: number } = {}
): KalmanEstimate {
	const q = options.q ?? ESTIMATE_Q_PER_WEEK;
	const sorted = [...observations].sort(
		(a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()
	);

	let mean = prior.mean;
	let variance = prior.sd * prior.sd;
	const firstObservation = sorted[0];
	let lastTime = firstObservation ? firstObservation.occurredAt.getTime() : null;

	for (const observation of sorted) {
		if (lastTime !== null) {
			const deltaWeeks = Math.max(0, (observation.occurredAt.getTime() - lastTime) / WEEK_MS);
			variance += q * deltaWeeks;
		}
		const observationVariance = observation.sd * observation.sd;
		const gain = variance / (variance + observationVariance);
		mean = mean + gain * (observation.scaleScore - mean);
		variance = (1 - gain) * variance;
		lastTime = observation.occurredAt.getTime();
	}

	// Predicción pura si se pide la estimación vigente en una fecha posterior
	// a la última observación (puntuacion.md §4.1).
	if (options.asOf && lastTime !== null) {
		const deltaWeeks = Math.max(0, (options.asOf.getTime() - lastTime) / WEEK_MS);
		variance += q * deltaWeeks;
	}

	const sd = Math.sqrt(Math.max(0, variance));
	const m = clampScale(mean);
	return {
		mean: m,
		sd,
		lo: clampScale(m - ESTIMATE_INTERVAL_Z * sd),
		hi: clampScale(m + ESTIMATE_INTERVAL_Z * sd)
	};
}

/** provisional = (solo autoevaluación/placement) o sd > 8 (puntuacion.md §4.2). */
export function isEstimateProvisional(
	observations: readonly EstimateObservation[],
	sd: number
): boolean {
	const onlyInitial = observations.every(
		(observation) =>
			observation.source === 'self_assessment' || observation.source === 'placement'
	);
	return onlyInitial || sd > PROVISIONAL_SD_THRESHOLD;
}

/** Observación etapa 1 por sección: `150 + 40 × p`, redondeada a 1 decimal. */
export function stage1ScaleScore(section: PlacementSectionMarks): number {
	const p =
		section.marksPossible > 0
			? Math.min(1, Math.max(0, section.marksEarned / section.marksPossible))
			: 0;
	return roundToTenth(150 + 40 * p);
}

export interface PlacementEstimateInput {
	priors: Record<EstimateSkill, PlacementPriorInput>;
	/** Secciones de la etapa 1 con sus marcas (C-03). */
	stage1Sections?: Partial<Record<Stage1ScoreSection, PlacementSectionMarks>> | null;
	/** Fin de la etapa 1 (occurred_at de la observación). */
	stage1CompletedAt?: Date | null;
	/**
	 * H-401: observaciones extra del bloque 2 (etapa 2 σ9 en reading/UoE,
	 * Listening σ12); se añaden a las de etapa 1 para recalcular las 5
	 * estimaciones. Sin esto el cálculo de H-107/H-108 no cambia.
	 */
	extraObservations?: Partial<Record<EstimateSkill, EstimateObservation[]>> | null;
}

/**
 * Calcula las 5 estimaciones tras el bloque 1 (H-108):
 * - Reading y Use of English: prior + observación etapa 1 (σ 11).
 * - Writing, Listening y Speaking: prior de autoevaluación (σ 15).
 * Devuelve valores redondeados a 1 decimal (mean/lo/hi/sd).
 */
export function computePlacementEstimates(
	input: PlacementEstimateInput
): Record<EstimateSkill, PlacementEstimateResult> {
	const result = {} as Record<EstimateSkill, PlacementEstimateResult>;

	for (const skill of ESTIMATE_SKILLS) {
		const priorInput = input.priors[skill];
		const priorScore = priorInput.score;
		const priorSigma = priorInput.sigma ?? SELF_ASSESSMENT_SIGMA;
		const observations: EstimateObservation[] = [];

		if (
			(skill === 'reading' || skill === 'use_of_english') &&
			input.stage1Sections &&
			input.stage1CompletedAt
		) {
			const section = input.stage1Sections[skill];
			if (section && section.marksPossible > 0) {
				observations.push({
					scaleScore: stage1ScaleScore(section),
					sd: PLACEMENT_STAGE1_SIGMA,
					occurredAt: input.stage1CompletedAt,
					source: 'placement'
				});
			}
		}

		if (input.extraObservations?.[skill]?.length) {
			observations.push(...input.extraObservations[skill]);
		}

		const kalman = kalmanEstimate({ mean: priorScore, sd: priorSigma }, observations);
		const provisional = isEstimateProvisional(observations, kalman.sd);
		result[skill] = {
			mean: roundToTenth(kalman.mean),
			lo: roundToTenth(kalman.lo),
			hi: roundToTenth(kalman.hi),
			sd: roundToTenth(kalman.sd),
			provisional,
			source: observations.length > 0 ? 'placement' : 'self_assessment',
			modelVersion: ESTIMATE_MODEL_VERSION,
			conversionVersion: ESTIMATE_CONVERSION_VERSION,
			evidenceCount: observations.length
		};
	}

	return result;
}

/**
 * H-108 · Estimación `estimate-v1` (puntuacion.md §2.4, §3, §4).
 *
 * Comprueba el modelo con priors 162/172/182 y σ 15, la observación etapa 1
 * `150 + 40·p` con σ 11 (p por marcas C-03), el filtro de Kalman, el intervalo
 * del 80 %, el recorte [142, 210], la provisionalidad y el ejemplo E3.
 */
import { describe, expect, it } from 'vitest';
import {
	ESTIMATE_INTERVAL_Z,
	ESTIMATE_MODEL_VERSION,
	ESTIMATE_SKILLS,
	PLACEMENT_STAGE1_SIGMA,
	PROVISIONAL_SD_THRESHOLD,
	SELF_ASSESSMENT_SIGMA,
	computePlacementEstimates,
	isEstimateProvisional,
	kalmanEstimate,
	roundToTenth,
	stage1ScaleScore,
	type EstimateSkill,
	type PlacementPriorInput
} from '../../../src/lib/server/modules/assessment/domain/estimates';

const PRIOR_172: Record<EstimateSkill, PlacementPriorInput> = {
	reading: { score: 172, sigma: 15 },
	use_of_english: { score: 172, sigma: 15 },
	writing: { score: 172, sigma: 15 },
	listening: { score: 172, sigma: 15 },
	speaking: { score: 172, sigma: 15 }
};

const AT = new Date('2026-12-23T17:00:00Z');

describe('H-108 · constants y conversión etapa 1', () => {
	it('constantes del modelo (puntuacion.md §3/§4)', () => {
		expect(ESTIMATE_MODEL_VERSION).toBe('estimate-v1');
		expect(SELF_ASSESSMENT_SIGMA).toBe(15);
		expect(PLACEMENT_STAGE1_SIGMA).toBe(11);
		expect(PROVISIONAL_SD_THRESHOLD).toBe(8);
		expect(ESTIMATE_INTERVAL_Z).toBe(1.2816);
		expect([...ESTIMATE_SKILLS].sort()).toEqual([
			'listening',
			'reading',
			'speaking',
			'use_of_english',
			'writing'
		]);
	});

	it('p = marcas obtenidas / posibles; obs = 150 + 40·p redondeada a 1 decimal', () => {
		expect(stage1ScaleScore({ marksEarned: 9, marksPossible: 9 })).toBe(190);
		expect(stage1ScaleScore({ marksEarned: 8, marksPossible: 9 })).toBe(185.6);
		expect(stage1ScaleScore({ marksEarned: 0, marksPossible: 9 })).toBe(150);
		expect(stage1ScaleScore({ marksEarned: 6, marksPossible: 8 })).toBe(180);
		expect(stage1ScaleScore({ marksEarned: 5, marksPossible: 8 })).toBe(175);
		expect(stage1ScaleScore({ marksEarned: 0, marksPossible: 0 })).toBe(150);
		expect(roundToTenth(178.615)).toBe(178.6);
	});
});

describe('H-108 · Kalman y intervalo del 80 %', () => {
	it('solo prior: media = prior, sd = 15, intervalo ±1,2816·15', () => {
		const k = kalmanEstimate({ mean: 172, sd: 15 }, []);
		expect(k.mean).toBeCloseTo(172, 10);
		expect(k.sd).toBeCloseTo(15, 10);
		expect(roundToTenth(k.lo)).toBe(152.8);
		expect(roundToTenth(k.hi)).toBe(191.2);

		expect(roundToTenth(kalmanEstimate({ mean: 162, sd: 15 }, []).lo)).toBe(142.8);
		expect(roundToTenth(kalmanEstimate({ mean: 162, sd: 15 }, []).hi)).toBe(181.2);
		expect(roundToTenth(kalmanEstimate({ mean: 182, sd: 15 }, []).lo)).toBe(162.8);
		expect(roundToTenth(kalmanEstimate({ mean: 182, sd: 15 }, []).hi)).toBe(201.2);
	});

	it('ejemplo E3 (prior 172, σ15; observación 181 con σ9): K=0,735, media 178,6, sd 7,72, intervalo 168,7–188,5', () => {
		const k = kalmanEstimate(
			{ mean: 172, sd: 15 },
			[{ scaleScore: 181, sd: 9, occurredAt: AT, source: 'placement' }]
		);
		const gain = 225 / (225 + 81);
		expect(gain).toBeCloseTo(0.7353, 3);
		expect(k.mean).toBeCloseTo(172 + gain * (181 - 172), 10);
		expect(k.sd).toBeCloseTo(Math.sqrt((1 - gain) * 225), 10);
		expect(roundToTenth(k.mean)).toBe(178.6);
		expect(roundToTenth(k.sd)).toBe(7.7);
		expect(roundToTenth(k.lo)).toBe(168.7);
		expect(roundToTenth(k.hi)).toBe(188.5);
	});

	it('etapa 1: K = 225/(225+121) ≈ 0,6503, sd ≈ 8,87; observación 185,6 con prior 172 → 180,8 (169,5–192,2)', () => {
		const k = kalmanEstimate(
			{ mean: 172, sd: 15 },
			[{ scaleScore: 185.6, sd: 11, occurredAt: AT, source: 'placement' }]
		);
		expect(k.mean).toBeCloseTo(172 + (225 / 346) * (185.6 - 172), 10);
		expect(roundToTenth(k.mean)).toBe(180.8);
		expect(roundToTenth(k.sd)).toBe(8.9);
		expect(roundToTenth(k.lo)).toBe(169.5);
		expect(roundToTenth(k.hi)).toBe(192.2);
	});

	it('el orden de llegada no importa: ordenar por occurredAt da el mismo resultado', () => {
		const t0 = new Date('2026-12-01T00:00:00Z');
		const t1 = new Date('2026-12-22T00:00:00Z');
		const a = { scaleScore: 181, sd: 11, occurredAt: t0, source: 'placement' as const };
		const b = { scaleScore: 186, sd: 10, occurredAt: t1, source: 'practice' as const };
		const chronological = kalmanEstimate({ mean: 172, sd: 15 }, [a, b]);
		const reversed = kalmanEstimate({ mean: 172, sd: 15 }, [b, a]);
		expect(reversed.mean).toBeCloseTo(chronological.mean, 12);
		expect(reversed.sd).toBeCloseTo(chronological.sd, 12);
		expect(reversed.lo).toBeCloseTo(chronological.lo, 12);
		expect(reversed.hi).toBeCloseTo(chronological.hi, 12);
	});

	it('entre observaciones la varianza crece q·Δ (q=1 punto²/semana)', () => {
		const threeWeeks = 3 * 7 * 24 * 60 * 60 * 1000;
		const t0 = new Date('2026-12-01T00:00:00Z');
		const t1 = new Date(t0.getTime() + threeWeeks);
		const k = kalmanEstimate(
			{ mean: 172, sd: 15 },
			[
				{ scaleScore: 181, sd: 11, occurredAt: t0, source: 'placement' },
				{ scaleScore: 186, sd: 10, occurredAt: t1, source: 'practice' }
			]
		);
		// Tras la primera obs: P1 = (1-K1)*225; antes de la segunda: P = P1 + 3.
		const k1 = 225 / (225 + 121);
		const p1 = (1 - k1) * 225;
		const variance = p1 + 3;
		const k2 = variance / (variance + 100);
		const expectedMean = 172 + k1 * (181 - 172) + k2 * (186 - (172 + k1 * (181 - 172)));
		expect(k.mean).toBeCloseTo(expectedMean, 10);
		expect(k.sd).toBeCloseTo(Math.sqrt((1 - k2) * variance), 10);
	});

	it('el intervalo se recorta a [142, 210]', () => {
		const low = kalmanEstimate({ mean: 145, sd: 15 }, []);
		expect(low.lo).toBe(142);
		const high = kalmanEstimate({ mean: 205, sd: 15 }, []);
		expect(high.hi).toBe(210);
	});
});

describe('H-108 · provisionalidad', () => {
	it('provisional si solo hay autoevaluación/placement o sd > 8', () => {
		const obs = (source: 'placement' | 'practice') => ({
			scaleScore: 180,
			sd: 10,
			occurredAt: AT,
			source
		});
		expect(isEstimateProvisional([], 15)).toBe(true);
		expect(isEstimateProvisional([obs('placement')], 8.9)).toBe(true);
		expect(isEstimateProvisional([obs('placement')], 7)).toBe(true);
		expect(isEstimateProvisional([obs('practice')], 9)).toBe(true);
		expect(isEstimateProvisional([obs('practice')], 7)).toBe(false);
	});
});

describe('H-108 · estimaciones tras el bloque 1 (computePlacementEstimates)', () => {
	it('5 destrezas: R/UoE con observación etapa 1 (placement, σ11), L/W/S con prior (self_assessment, σ15)', () => {
		const estimates = computePlacementEstimates({
			priors: PRIOR_172,
			stage1Sections: {
				reading: { marksEarned: 8, marksPossible: 9 },
				use_of_english: { marksEarned: 6, marksPossible: 8 }
			},
			stage1CompletedAt: AT
		});

		expect(Object.keys(estimates).sort()).toEqual([...ESTIMATE_SKILLS].sort());
		expect(estimates.reading).toMatchObject({
			mean: 180.8,
			lo: 169.5,
			hi: 192.2,
			sd: 8.9,
			provisional: true,
			source: 'placement',
			modelVersion: 'estimate-v1',
			conversionVersion: 'conversion-v1',
			evidenceCount: 1
		});
		expect(estimates.use_of_english).toMatchObject({
			mean: 177.2,
			lo: 165.8,
			hi: 188.6,
			sd: 8.9,
			provisional: true,
			source: 'placement',
			evidenceCount: 1
		});
		for (const skill of ['writing', 'listening', 'speaking'] as const) {
			expect(estimates[skill]).toEqual({
				mean: 172,
				lo: 152.8,
				hi: 191.2,
				sd: 15,
				provisional: true,
				source: 'self_assessment',
				modelVersion: 'estimate-v1',
				conversionVersion: 'conversion-v1',
				evidenceCount: 0
			});
		}

		// L/W/S solo tienen autoevaluación: rango más ancho que R/UoE.
		const readingWidth = estimates.reading.hi - estimates.reading.lo;
		const writingWidth = estimates.writing.hi - estimates.writing.lo;
		expect(writingWidth).toBeGreaterThan(readingWidth);
		expect(writingWidth).toBeCloseTo(38.4, 1);
		expect(readingWidth).toBeCloseTo(22.7, 1);
		// Intervalo = media ± z·sd (redondeado).
		expect(estimates.reading.mean).toBeGreaterThan(estimates.reading.lo);
		expect(estimates.reading.mean).toBeLessThan(estimates.reading.hi);
	});

	it('priors altos/bajos (162/172/182) y extremos de la etapa 1', () => {
		const priors = {
			...PRIOR_172,
			reading: { score: 182, sigma: 15 },
			use_of_english: { score: 162, sigma: 15 },
			writing: { score: 162, sigma: 15 },
			listening: { score: 172, sigma: 15 },
			speaking: { score: 182, sigma: 15 }
		};
		const estimates = computePlacementEstimates({
			priors,
			stage1Sections: {
				reading: { marksEarned: 9, marksPossible: 9 }, // 190
				use_of_english: { marksEarned: 0, marksPossible: 8 } // 150
			},
			stage1CompletedAt: AT
		});
		expect(estimates.reading.mean).toBe(187.2);
		expect(estimates.reading.lo).toBe(175.8);
		expect(estimates.reading.hi).toBe(198.6);
		expect(estimates.use_of_english.mean).toBe(154.2);
		expect(estimates.use_of_english.lo).toBe(142.8);
		expect(estimates.use_of_english.hi).toBe(165.6);
		expect(estimates.writing).toMatchObject({ mean: 162, lo: 142.8, hi: 181.2, source: 'self_assessment' });
		expect(estimates.speaking).toMatchObject({ mean: 182, lo: 162.8, hi: 201.2, source: 'self_assessment' });
	});

	it('sin etapa 1 (o sin secciones) todas las destrezas quedan con el prior', () => {
		const estimates = computePlacementEstimates({ priors: PRIOR_172 });
		for (const skill of ESTIMATE_SKILLS) {
			expect(estimates[skill]).toMatchObject({
				mean: 172,
				sd: 15,
				provisional: true,
				source: 'self_assessment',
				evidenceCount: 0
			});
		}
	});
});

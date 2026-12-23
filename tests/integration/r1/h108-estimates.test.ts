import { describe, expect, it } from 'vitest';
import {
  ESTIMATE_CONVERSION_VERSION,
  ESTIMATE_MODEL_VERSION,
  ESTIMATE_SCALE_MAX,
  ESTIMATE_SCALE_MIN,
  ESTIMATE_SKILLS,
  PLACEMENT_STAGE1_SIGMA,
  PROVISIONAL_SD_THRESHOLD,
  SELF_ASSESSMENT_SIGMA,
  computePlacementEstimates,
  isEstimateProvisional,
  kalmanEstimate,
  stage1ScaleScore,
  type EstimateObservation,
  type EstimateSkill,
  type PlacementPriorInput,
} from '../../../src/lib/server/modules/assessment/domain/estimates';

/**
 * H-108 · estimaciones `estimate-v1` (puntuacion.md §2.4, §4; v0.8.24) y
 * ejemplos de §4.1. Dominio puro: sin BD. Cubre:
 * - observación etapa 1 por **marcas** (C-03): 150 + 40p con σ11 (Reading 9
 *   marcas; UoE 8 marcas) y Kalman con prior de autoevaluación (σ15, P=225);
 * - L/W/S solo con el prior: rango más ancho y `provisional`;
 * - `provisional = true` en R1 (solo autoeval+placement) o sd > 8;
 * - intervalo 80 % = mean ± 1,2816·sd, recortado a [142, 210]; E3 de §4.1.
 */

const K_PLACEMENT = 225 / (225 + 121); // ≈ 0,6503

function close(value: number, expected: number, tolerance = 0.11, label = ''): void {
  expect(
    Math.abs(value - expected),
    `${label} (${value} vs ${expected} ±${tolerance})`,
  ).toBeLessThanOrEqual(tolerance);
}

function priors(score: number): Record<EstimateSkill, PlacementPriorInput> {
  return Object.fromEntries(
    ESTIMATE_SKILLS.map((skill) => [skill, { score }]),
  ) as Record<EstimateSkill, PlacementPriorInput>;
}

const COMPLETED_AT = new Date('2026-12-23T15:00:00Z');

describe('H-108 · estimate-v1 · observación etapa 1 por marcas y Kalman', () => {
  it('ejemplo del lead (prior 172): Reading 8/9 marcas → obs 185,6; mean ≈180,8, sd ≈8,9, rango ≈169,5–192,2', () => {
    const result = computePlacementEstimates({
      priors: priors(172),
      stage1Sections: {
        reading: { marksEarned: 8, marksPossible: 9 },
        use_of_english: { marksEarned: 0, marksPossible: 8 },
      },
      stage1CompletedAt: COMPLETED_AT,
    });

    // obs = round1(150 + 40 × 8/9) = 185,6; K = 225 / 346.
    expect(stage1ScaleScore({ marksEarned: 8, marksPossible: 9 })).toBe(185.6);
    close(result.reading.mean, 172 + K_PLACEMENT * (185.6 - 172), 0.11, 'mean Reading');
    close(result.reading.mean, 180.8, 0.11, 'mean Reading (redondeado)');
    close(result.reading.sd, 8.87, 0.06, 'sd Reading');
    close(result.reading.lo, 169.48, 0.11, 'lo Reading');
    close(result.reading.hi, 192.21, 0.11, 'hi Reading');
    // sd > 8 y solo autoeval+placement → provisional.
    expect(result.reading.provisional).toBe(true);
    expect(result.reading.source).toBe('placement');
    expect(result.reading.evidenceCount).toBe(1);
    expect(result.reading.modelVersion).toBe(ESTIMATE_MODEL_VERSION);
    expect(result.reading.conversionVersion).toBe(ESTIMATE_CONVERSION_VERSION);
    expect(ESTIMATE_MODEL_VERSION).toBe('estimate-v1');
    expect(ESTIMATE_CONVERSION_VERSION).toBe('conversion-v1');
    expect(PLACEMENT_STAGE1_SIGMA).toBe(11);

    // UoE con 0/8 marcas → obs 150; mean = 172 + K·(150−172).
    expect(stage1ScaleScore({ marksEarned: 0, marksPossible: 8 })).toBe(150);
    close(result.use_of_english.mean, 172 + K_PLACEMENT * (150 - 172), 0.11, 'mean UoE');
    close(result.use_of_english.mean, 157.69, 0.11, 'mean UoE (redondeado)');
    expect(result.use_of_english.source).toBe('placement');
    expect(result.use_of_english.evidenceCount).toBe(1);
    expect(result.use_of_english.provisional).toBe(true);

    // L/W/S: solo prior de autoevaluación (σ 15) → mean 172; 172 ± 1,2816×15.
    for (const skill of ['writing', 'listening', 'speaking'] as const) {
      expect(result[skill].mean, `${skill}: prior`).toBe(172);
      expect(result[skill].sd, `${skill}: sd 15`).toBe(SELF_ASSESSMENT_SIGMA);
      close(result[skill].lo, 152.8, 0.11, `${skill}: lo`);
      close(result[skill].hi, 191.2, 0.11, `${skill}: hi`);
      expect(result[skill].provisional, `${skill}: provisional`).toBe(true);
      expect(result[skill].source, `${skill}: source`).toBe('self_assessment');
      expect(result[skill].evidenceCount).toBe(0);
    }

    // L/W/S tienen el rango más ancho que Reading/UoE (misma sd para R/UoE).
    const width = (skill: EstimateSkill): number => result[skill].hi - result[skill].lo;
    for (const broad of ['writing', 'listening', 'speaking'] as const) {
      expect(width(broad), `${broad} más ancho que Reading`).toBeGreaterThan(width('reading'));
      expect(width(broad), `${broad} más ancho que UoE`).toBeGreaterThan(width('use_of_english'));
    }
    for (const skill of ESTIMATE_SKILLS) {
      expect(result[skill].lo, `${skill}: intervalo`).toBeLessThan(result[skill].mean);
      expect(result[skill].hi).toBeGreaterThan(result[skill].mean);
    }
  });

  it('prior C1 (182): Reading 9/9 marcas → obs 190 → mean 187,2; L/W/S 182 con rango 162,8–201,2', () => {
    const result = computePlacementEstimates({
      priors: priors(182),
      stage1Sections: {
        reading: { marksEarned: 9, marksPossible: 9 },
        use_of_english: { marksEarned: 8, marksPossible: 8 },
      },
      stage1CompletedAt: COMPLETED_AT,
    });
    expect(stage1ScaleScore({ marksEarned: 9, marksPossible: 9 })).toBe(190);
    expect(stage1ScaleScore({ marksEarned: 8, marksPossible: 8 })).toBe(190);
    close(result.reading.mean, 182 + K_PLACEMENT * 8, 0.11, 'mean Reading');
    close(result.reading.mean, 187.2, 0.11, 'mean Reading (redondeado)');
    close(result.reading.lo, 175.83, 0.11, 'lo Reading');
    close(result.reading.hi, 198.57, 0.11, 'hi Reading');
    close(result.use_of_english.mean, 187.2, 0.11, 'mean UoE');
    expect(result.reading.sd).toBe(result.use_of_english.sd);
    close(result.reading.sd, 8.87, 0.06, 'sd Reading');
    for (const skill of ['writing', 'listening', 'speaking'] as const) {
      expect(result[skill].mean).toBe(182);
      close(result[skill].lo, 162.8, 0.11, `${skill}: lo`);
      close(result[skill].hi, 201.2, 0.11, `${skill}: hi`);
      expect(result[skill].provisional).toBe(true);
    }
    // En R1 las 5 son provisionales.
    for (const skill of ESTIMATE_SKILLS) expect(result[skill].provisional, skill).toBe(true);
  });

  it('cada destreza usa SU prior (C1 182 / B2 alto 172 / B2 162), no un valor único', () => {
    const mixed: Record<EstimateSkill, PlacementPriorInput> = {
      reading: { score: 182 },
      use_of_english: { score: 172 },
      writing: { score: 162 },
      listening: { score: 172 },
      speaking: { score: 182 },
    };
    const result = computePlacementEstimates({ priors: mixed });
    expect(result.reading.mean).toBe(182);
    expect(result.use_of_english.mean).toBe(172);
    expect(result.writing.mean).toBe(162);
    expect(result.listening.mean).toBe(172);
    expect(result.speaking.mean).toBe(182);
    // Sin etapa 1 no hay observaciones: R/UoE también son solo autoevaluación.
    for (const skill of ESTIMATE_SKILLS) {
      expect(result[skill].source, skill).toBe('self_assessment');
      expect(result[skill].evidenceCount, skill).toBe(0);
      expect(result[skill].provisional, skill).toBe(true);
    }
    close(result.writing.lo, 142.8, 0.11, 'writing lo');
    close(result.writing.hi, 181.2, 0.11, 'writing hi');
    close(result.speaking.lo, 162.8, 0.11, 'speaking lo');
    close(result.speaking.hi, 201.2, 0.11, 'speaking hi');
  });
});

describe('H-108 · estimate-v1 · conversión, provisional y Kalman (puntuacion.md §4)', () => {
  it('stage1ScaleScore = 150 + 40 × marcas/marcas posibles (p ∈ [0,1]), redondeo a 1 decimal', () => {
    expect(stage1ScaleScore({ marksEarned: 8, marksPossible: 9 })).toBe(185.6);
    expect(stage1ScaleScore({ marksEarned: 5, marksPossible: 9 })).toBe(172.2);
    expect(stage1ScaleScore({ marksEarned: 3, marksPossible: 8 })).toBe(165);
    expect(stage1ScaleScore({ marksEarned: 1, marksPossible: 8 })).toBe(155);
    expect(stage1ScaleScore({ marksEarned: 0, marksPossible: 8 })).toBe(150);
    expect(stage1ScaleScore({ marksEarned: 9, marksPossible: 9 })).toBe(190);
    expect(stage1ScaleScore({ marksEarned: 8, marksPossible: 8 })).toBe(190);
    // Se recorta p a [0,1] y un divisor 0 da 150.
    expect(stage1ScaleScore({ marksEarned: 99, marksPossible: 9 })).toBe(190);
    expect(stage1ScaleScore({ marksEarned: 0, marksPossible: 0 })).toBe(150);
  });

  it('provisional: solo autoeval+placement siempre; con práctica/mock, solo si sd > 8', () => {
    expect(PROVISIONAL_SD_THRESHOLD).toBe(8);
    const base = new Date('2026-12-23T15:00:00Z');
    const observation = (
      source: EstimateObservation['source'],
      sd = 5,
    ): EstimateObservation => ({ scaleScore: 180, sd, occurredAt: base, source });

    // Solo fuentes iniciales → provisional aunque la sd sea pequeña.
    expect(isEstimateProvisional([observation('self_assessment', 2)], 2)).toBe(true);
    expect(isEstimateProvisional([observation('placement', 2)], 2)).toBe(true);
    expect(isEstimateProvisional([observation('self_assessment'), observation('placement')], 5)).toBe(
      true,
    );
    // Con una práctica/mock ya no es "solo inicial": manda sd > 8.
    expect(isEstimateProvisional([observation('practice', 5)], 5)).toBe(false);
    expect(isEstimateProvisional([observation('mock', 7.9)], 7.9)).toBe(false);
    expect(isEstimateProvisional([observation('mock', 8)], 8)).toBe(false);
    expect(isEstimateProvisional([observation('mock', 9)], 9)).toBe(true);
    expect(isEstimateProvisional([observation('self_assessment'), observation('practice', 9)], 8.5)).toBe(
      true,
    );
    expect(isEstimateProvisional([], 0), 'sin observaciones: solo inicial → provisional').toBe(true);
  });

  it('Kalman E3 (puntuacion.md §4.1): prior 172 σ15; 181 σ9 en semana 0; 186 σ10 en semana 3', () => {
    const t0 = new Date('2026-12-01T00:00:00Z');
    const t3 = new Date(t0.getTime() + 21 * 24 * 60 * 60 * 1000);
    const observations: EstimateObservation[] = [
      { scaleScore: 181, sd: 9, occurredAt: t0, source: 'practice' },
      { scaleScore: 186, sd: 10, occurredAt: t3, source: 'practice' },
    ];
    const afterOne = kalmanEstimate({ mean: 172, sd: 15 }, observations.slice(0, 1));
    close(afterOne.mean, 178.6, 0.06, 'E3 semana 0 mean');
    close(afterOne.sd, 7.72, 0.02, 'E3 semana 0 sd');
    close(afterOne.lo, 168.7, 0.12, 'E3 semana 0 lo');
    close(afterOne.hi, 188.5, 0.12, 'E3 semana 0 hi');

    const afterTwo = kalmanEstimate({ mean: 172, sd: 15 }, observations);
    close(afterTwo.mean, 181.5, 0.06, 'E3 semana 3 mean');
    close(afterTwo.sd, 6.2, 0.02, 'E3 semana 3 sd');
    close(afterTwo.lo, 173.5, 0.12, 'E3 semana 3 lo');
    close(afterTwo.hi, 189.4, 0.12, 'E3 semana 3 hi');

    // El orden de llegada no importa: se ordena por occurredAt.
    expect(kalmanEstimate({ mean: 172, sd: 15 }, [...observations].reverse())).toEqual(afterTwo);

    // Fecha posterior a la última observación: solo predice (la sd crece).
    const t15 = new Date(t3.getTime() + 12 * 7 * 24 * 60 * 60 * 1000);
    const later = kalmanEstimate({ mean: 172, sd: 15 }, observations, { asOf: t15 });
    expect(later.mean).toBeCloseTo(afterTwo.mean, 6);
    expect(later.sd).toBeGreaterThan(afterTwo.sd);
    expect(later.lo).toBeLessThan(afterTwo.lo);
    expect(later.hi).toBeGreaterThan(afterTwo.hi);
  });

  it('intervalo 80 % = mean ± 1,2816·sd y se recorta a [142, 210]', () => {
    const noObs = kalmanEstimate({ mean: 180, sd: 15 }, []);
    close(noObs.lo, 180 - 1.2816 * 15, 1e-9, 'lo');
    close(noObs.hi, 180 + 1.2816 * 15, 1e-9, 'hi');
    expect(noObs.mean).toBe(180);

    const low = kalmanEstimate({ mean: 150, sd: 15 }, []);
    expect(low.lo, 'recorte inferior').toBe(ESTIMATE_SCALE_MIN);
    expect(low.lo).toBe(142);
    expect(low.hi).toBeLessThan(ESTIMATE_SCALE_MAX);

    const high = kalmanEstimate({ mean: 205, sd: 15 }, []);
    expect(high.hi, 'recorte superior').toBe(ESTIMATE_SCALE_MAX);
    expect(high.hi).toBe(210);
    expect(high.lo).toBeGreaterThan(ESTIMATE_SCALE_MIN);
  });

  it('computePlacementEstimates: sd de R/UoE ≈8,87 (<15) y L/W/S = 15; rango de L/W/S más ancho', () => {
    const result = computePlacementEstimates({
      priors: priors(182),
      stage1Sections: {
        reading: { marksEarned: 4, marksPossible: 9 },
        use_of_english: { marksEarned: 4, marksPossible: 8 },
      },
      stage1CompletedAt: COMPLETED_AT,
    });
    const width = (skill: EstimateSkill): number => result[skill].hi - result[skill].lo;
    for (const skill of ['reading', 'use_of_english'] as const) {
      expect(result[skill].sd, `${skill}: sd`).toBeLessThan(9);
      expect(result[skill].sd).toBeGreaterThan(8);
      expect(result[skill].provisional).toBe(true);
      expect(width(skill)).toBeLessThan(24);
    }
    for (const skill of ['writing', 'listening', 'speaking'] as const) {
      expect(result[skill].sd, `${skill}: sd 15`).toBe(15);
      expect(width(skill), `${skill}: rango ancho`).toBeGreaterThan(38);
      expect(width(skill)).toBeGreaterThan(width('reading'));
      expect(width(skill)).toBeGreaterThan(width('use_of_english'));
    }
    // 5 destrezas, sin datos de más.
    expect(Object.keys(result).sort()).toEqual([...ESTIMATE_SKILLS].sort());
  });
});

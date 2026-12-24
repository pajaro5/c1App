import { describe, expect, it } from 'vitest';
import {
  MAP_V1_THRESHOLDS,
  MAPPING_VERSION,
  mapAttemptToGrade,
  mapEvaluationCategory,
  type AttemptFacts,
} from '../../../src/lib/shared/fsrs/mapping';

/**
 * H-201 · `map-v1` (srs.md §4.3, RN-08). Pruebas de borde del mapeo intento →
 * nota, desde fuera del módulo y sin depender de ítems ni claves:
 * - incorrecto / vacío / paráfrasis → `again`;
 * - correcto con 2.º intento, pista extra o error formal menor → `hard`;
 * - correcto con latencia > umbral lento de la familia → `hard`
 *   (recognition 15 s, cued_recall 20 s, production 30 s);
 * - correcto, primer intento, sin pistas y latencia < 8 s SOLO en production → `easy`;
 * - resto → `good`; free_production con detección → `good`.
 */

const CORRECT: AttemptFacts = { correct: true };

describe('H-201 · map-v1 · mapeo intento → nota', () => {
  it('versión del mapeo y resultados base: incorrecto → again; correcto sin extras → good', () => {
    expect(MAPPING_VERSION).toBe('map-v1');
    for (const family of ['recognition', 'cued_recall', 'production'] as const) {
      expect(mapAttemptToGrade(family, { correct: false }), `${family}: incorrecto`).toBe('again');
      expect(mapAttemptToGrade(family, CORRECT), `${family}: correcto sin latencia`).toBe('good');
    }
    expect(mapAttemptToGrade('free_production', { correct: true, detected: true })).toBe('good');
  });

  it('umbrales lentos: recognition 15 s, cued_recall 20 s, production 30 s (justo en el umbral = good; por encima = hard)', () => {
    expect(mapAttemptToGrade('recognition', { correct: true, latencyMs: 15_000 })).toBe('good');
    expect(mapAttemptToGrade('recognition', { correct: true, latencyMs: 15_001 })).toBe('hard');
    expect(mapAttemptToGrade('recognition', { correct: true, latencyMs: 60_000 })).toBe('hard');

    expect(mapAttemptToGrade('cued_recall', { correct: true, latencyMs: 20_000 })).toBe('good');
    expect(mapAttemptToGrade('cued_recall', { correct: true, latencyMs: 20_001 })).toBe('hard');
    expect(mapAttemptToGrade('cued_recall', { correct: true, latencyMs: 45_000 })).toBe('hard');

    expect(mapAttemptToGrade('production', { correct: true, latencyMs: 30_000 })).toBe('good');
    expect(mapAttemptToGrade('production', { correct: true, latencyMs: 30_001 })).toBe('hard');
    expect(mapAttemptToGrade('production', { correct: true, latencyMs: 120_000 })).toBe('hard');
  });

  it('easy rápido: producción, primer intento, sin pistas y latencia < 8 s (8000 ms ya no es easy)', () => {
    expect(mapAttemptToGrade('production', { correct: true, latencyMs: 0 })).toBe('easy');
    expect(mapAttemptToGrade('production', { correct: true, latencyMs: 1_000 })).toBe('easy');
    expect(mapAttemptToGrade('production', { correct: true, latencyMs: 7_999 })).toBe('easy');
    expect(mapAttemptToGrade('production', { correct: true, latencyMs: 8_000 })).toBe('good');
    expect(mapAttemptToGrade('production', { correct: true, latencyMs: 8_001 })).toBe('good');
    expect(mapAttemptToGrade('production', { correct: true, latencyMs: 29_999 })).toBe('good');
  });

  it('solo production puede recibir easy: recognition y cued_recall rápidos son good', () => {
    expect(mapAttemptToGrade('recognition', { correct: true, latencyMs: 500 })).toBe('good');
    expect(mapAttemptToGrade('cued_recall', { correct: true, latencyMs: 500 })).toBe('good');
    expect(mapAttemptToGrade('recognition', { correct: true, latencyMs: 0 })).toBe('good');
    expect(mapAttemptToGrade('cued_recall', { correct: true, latencyMs: 0 })).toBe('good');
  });

  it('hard por 2.º intento, pista extra o error formal menor aunque sea rápido y correcto', () => {
    for (const family of ['recognition', 'cued_recall', 'production'] as const) {
      expect(
        mapAttemptToGrade(family, { correct: true, latencyMs: 500, secondAttempt: true }),
        `${family}: 2.º intento`,
      ).toBe('hard');
      expect(
        mapAttemptToGrade(family, { correct: true, latencyMs: 500, hintsUsed: 1 }),
        `${family}: pista extra`,
      ).toBe('hard');
      expect(
        mapAttemptToGrade(family, { correct: true, latencyMs: 500, minorErrorAccepted: true }),
        `${family}: error formal menor`,
      ).toBe('hard');
    }
    // En producción, un easy rápido con pista/2.º intento/error menor deja de ser easy.
    expect(
      mapAttemptToGrade('production', { correct: true, latencyMs: 1_000, secondAttempt: true }),
    ).toBe('hard');
    expect(
      mapAttemptToGrade('production', { correct: true, latencyMs: 1_000, hintsUsed: 2 }),
    ).toBe('hard');
    expect(
      mapAttemptToGrade('production', {
        correct: true,
        latencyMs: 1_000,
        minorErrorAccepted: true,
      }),
    ).toBe('hard');
  });

  it('incorrecto manda sobre latencia/pistas: again', () => {
    for (const family of ['recognition', 'cued_recall', 'production'] as const) {
      expect(
        mapAttemptToGrade(family, {
          correct: false,
          latencyMs: 1_000,
          secondAttempt: true,
          hintsUsed: 1,
          minorErrorAccepted: true,
        }),
        family,
      ).toBe('again');
      expect(mapAttemptToGrade(family, { correct: false, latencyMs: 999_999 }), family).toBe(
        'again',
      );
    }
  });

  it('umbrales versionados de map-v1 y categorías del evaluador LLM (R2)', () => {
    expect(MAP_V1_THRESHOLDS).toEqual({
      recognitionSlowMs: 15_000,
      cuedRecallSlowMs: 20_000,
      productionFastMs: 8_000,
      productionSlowMs: 30_000,
    });
    // free_production no se mapea con umbrales: su detección se registra como good
    // (se prueba en applyAttemptProgression/recordAttempt).
    expect(mapEvaluationCategory('blocking_error')).toBe('again');
    expect(mapEvaluationCategory('minor_error')).toBe('hard');
    expect(mapEvaluationCategory('correct')).toBe('good');
    expect(mapEvaluationCategory('correct_with_variation')).toBe('easy');
  });
});

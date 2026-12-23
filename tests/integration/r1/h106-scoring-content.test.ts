import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import {
  FALSE_ALARM_THRESHOLD,
  PHAVE_BAND_PASS_RATIO,
  VOCAB_RANGE_MARGIN,
  VOCAB_RANGE_MARGIN_UNRELIABLE,
  initialPhaveBand,
  scorePhave,
  scoreVocabulary,
} from '../../../src/lib/server/modules/assessment/domain/scoring';

/**
 * H-106 · scoring real contra el banco validado de `content/placement/`
 * (leído en runtime; sin copiar palabras, ítems ni claves).
 *
 * Complementa los tests sintéticos de assessment: comprueba los Gherkin de
 * RN-43 con los datos reales y las constantes exportadas.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PLACEMENT = path.join(REPO_ROOT, 'content', 'placement');

interface VocabBand {
  id: string;
  size: number;
  words: string[];
}

interface VocabContent {
  bands: VocabBand[];
  pseudowords: string[];
}

interface PhaveItem {
  id: string;
  verb: string;
  sense: number;
  rank: number;
  band: number;
  options: string[];
  answer: number;
}

interface PhaveContent {
  items: PhaveItem[];
}

function readVocab(): VocabContent {
  return YAML.parse(fs.readFileSync(path.join(PLACEMENT, 'vocab-yes-no.yaml'), 'utf8')) as VocabContent;
}

function readPhave(): PhaveContent {
  return YAML.parse(
    fs.readFileSync(path.join(PLACEMENT, 'phave-recognition.yaml'), 'utf8'),
  ) as PhaveContent;
}

const vocab = readVocab();
const phave = readPhave();
const totalBandSize = vocab.bands.reduce((sum, band) => sum + band.size, 0);

/** Marca la primera mitad de cada banda (5 de 10) + las pseudopalabras indicadas. */
function knownHalfBands(plusPseudowords: number): string[] {
  const known: string[] = [];
  for (const band of vocab.bands) known.push(...band.words.slice(0, band.words.length / 2));
  known.push(...vocab.pseudowords.slice(0, plusPseudowords));
  return known;
}

describe('H-106 · scoring con el banco real (RN-43)', () => {
  it('las constantes del scoring son las de la spec', () => {
    expect(FALSE_ALARM_THRESHOLD).toBe(0.25);
    expect(VOCAB_RANGE_MARGIN).toBe(0.15);
    expect(VOCAB_RANGE_MARGIN_UNRELIABLE).toBe(0.3);
    expect(PHAVE_BAND_PASS_RATIO).toBe(0.8);
  });

  it('5 de 20 pseudopalabras (f = 0,25): corrige el tamaño a la baja, es fiable y da rango ±15 %', () => {
    const withoutPseudo = scoreVocabulary(vocab, knownHalfBands(0));
    const score = scoreVocabulary(vocab, knownHalfBands(5));

    expect(score.f).toBe(0.25);
    expect(score.unreliable, 'f = 0,25 no supera el umbral (> 0,25)').toBe(false);
    expect(score.estimatedSize).toBeLessThan(withoutPseudo.estimatedSize);
    expect(score.estimatedSize).toBeLessThanOrEqual(totalBandSize);

    // Rango: siempre un intervalo, nunca un número exacto; márgenes del 15 %.
    expect(score.range.lo).toBeLessThan(score.range.hi);
    expect(score.range.lo).toBe(Math.max(0, Math.round(score.estimatedSize * (1 - 0.15))));
    expect(score.range.hi).toBe(
      Math.min(totalBandSize, Math.round(score.estimatedSize * (1 + 0.15))),
    );
  });

  it('6 de 20 pseudopalabras (f = 0,30): marca la estimación como poco fiable y amplía el rango a ±30 %', () => {
    const score = scoreVocabulary(vocab, knownHalfBands(6));

    expect(score.f).toBeCloseTo(0.3, 10);
    expect(score.unreliable, 'f = 0,30 supera el umbral (> 0,25)').toBe(true);
    expect(score.range.lo).toBeLessThan(score.range.hi);
    expect(score.range.lo).toBe(Math.round(score.estimatedSize * (1 - 0.3)));
    expect(score.range.hi).toBe(
      Math.min(totalBandSize, Math.round(score.estimatedSize * (1 + 0.3))),
    );
  });

  it('una banda con 8 de 10 palabras y f = 0,10 tiene p = (0,8 − 0,1) / (1 − 0,1) ≈ 0,78', () => {
    const band = vocab.bands[2];
    if (!band) throw new Error('el banco no tiene la tercera banda');
    const known = [...band.words.slice(0, 8), ...vocab.pseudowords.slice(0, 2)];
    const score = scoreVocabulary(vocab, known);

    expect(score.f).toBeCloseTo(0.1, 10);
    expect(score.unreliable).toBe(false);
    const bandScore = score.bands.find((candidate) => candidate.id === band.id);
    expect(bandScore, 'banda puntuada').toBeDefined();
    expect(bandScore?.known).toBe(8);
    expect(bandScore?.total).toBe(10);
    expect(bandScore?.h).toBeCloseTo(0.8, 10);
    expect(bandScore?.p).toBeCloseTo((0.8 - 0.1) / (1 - 0.1), 10);
    expect(bandScore?.p).toBeCloseTo(7 / 9, 10);
    // Las demás bandas (0 reales conocidas) quedan recortadas a 0, no negativas.
    for (const other of score.bands) {
      if (other.id === band.id) continue;
      expect(other.p, `banda ${other.id}: p no puede ser negativa`).toBe(0);
    }
  });

  it('9 de 10 en banda 1 y 4 de 10 en banda 2: la banda inicial de siembra es la 2 y las reconocidas quedan marcadas', () => {
    const band1 = phave.items.filter((item) => item.band === 1);
    const band2 = phave.items.filter((item) => item.band === 2);
    expect(band1).toHaveLength(10);
    expect(band2).toHaveLength(10);

    const answers: Record<string, number> = {};
    const expectedRecognized: string[] = [];
    band1.forEach((item, index) => {
      if (index < 9) {
        answers[item.id] = item.answer;
        expectedRecognized.push(item.id);
      } else {
        answers[item.id] = (item.answer + 1) % item.options.length;
      }
    });
    band2.forEach((item, index) => {
      if (index < 4) {
        answers[item.id] = item.answer;
        expectedRecognized.push(item.id);
      } else {
        answers[item.id] = (item.answer + 1) % item.options.length;
      }
    });

    const items = phave.items.map((item) => ({
      id: item.id,
      band: item.band,
      correctIndex: item.answer,
    }));
    const result = scorePhave(items, answers);

    expect(result.bands).toEqual([
      { band: 1, known: 9, total: 10 },
      { band: 2, known: 4, total: 10 },
    ]);
    expect(result.initialBand).toBe(2);
    expect(result.correctCount).toBe(13);
    expect(result.recognizedIds).toEqual(expectedRecognized);
    expect(new Set(result.recognizedIds).size, 'reconocidas sin duplicados').toBe(13);
  });

  it('la banda inicial es la primera con menos de 8/10; si todas pasan, la siguiente (tope 6)', () => {
    expect(initialPhaveBand([{ band: 1, known: 9, total: 10 }, { band: 2, known: 4, total: 10 }])).toBe(2);
    // 8/10 justo en el umbral: la banda se supera (no es < 8/10).
    expect(initialPhaveBand([{ band: 1, known: 8, total: 10 }, { band: 2, known: 4, total: 10 }])).toBe(2);
    // 7/10: no llega al umbral → esa es la banda inicial.
    expect(initialPhaveBand([{ band: 1, known: 7, total: 10 }, { band: 2, known: 10, total: 10 }])).toBe(1);
    // Todas las bandas probadas superan el umbral → empieza en la siguiente.
    expect(initialPhaveBand([{ band: 1, known: 9, total: 10 }, { band: 2, known: 8, total: 10 }])).toBe(3);
    // Sin bandas evaluadas → banda 1.
    expect(initialPhaveBand([])).toBe(1);
    // Tope: nunca por encima de la última banda de PHaVE.
    expect(initialPhaveBand([{ band: 6, known: 10, total: 10 }])).toBe(6);
  });

  it('sin respuestas (o con opciones fuera de rango) no hay reconocidas y la banda inicial es la 1', () => {
    const items = phave.items.map((item) => ({
      id: item.id,
      band: item.band,
      correctIndex: item.answer,
    }));
    const empty = scorePhave(items, {});
    expect(empty.correctCount).toBe(0);
    expect(empty.recognizedIds).toEqual([]);
    expect(empty.initialBand).toBe(1);

    const invalid: Record<string, number> = {};
    for (const item of phave.items) invalid[item.id] = 99;
    expect(scorePhave(items, invalid).correctCount).toBe(0);
  });
});

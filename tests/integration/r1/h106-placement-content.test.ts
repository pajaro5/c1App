import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';

/**
 * H-106 · invariantes del contenido de la evaluación inicial que se lee en
 * runtime (sin copiar ítems ni claves a los tests).
 *
 * - `content/placement/vocab-yes-no.yaml`: 6 bandas × 10 palabras reales
 *   (60) + 20 pseudopalabras, sin solapamiento.
 * - `content/placement/phave-recognition.yaml`: 20 ítems (10 de banda 1 y 10
 *   de banda 2); cada uno con la definición correcta de su acepción y 3
 *   distractores de otras acepciones de la misma banda.
 *
 * Los distractores del YAML son definiciones de la PHaVE List; 3 de ellos y 4
 * respuestas correctas usan una variante editorial de la definición (no
 * literal). Por eso la comparación es exacta o por similitud de tokens
 * (Jaccard ≥ 0,75) contra las definiciones de la misma banda del JSON oficial.
 * Si cambia el contenido, el test falla y nombra el id del ítem (sin volcar
 * definiciones).
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CONTENT = path.join(REPO_ROOT, 'content', 'placement');
const PHAVE_SOURCE = path.join(
  REPO_ROOT,
  'docs',
  'referencias',
  'phave',
  'phave-list-2014.json',
);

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
  status: string;
}

interface PhaveContent {
  source_list: string;
  items: PhaveItem[];
}

interface SourceSense {
  sense: number;
  definition: string;
}

interface SourceVerb {
  rank: number;
  band: number;
  verb: string;
  senses: SourceSense[];
}

interface SourceList {
  verbs: SourceVerb[];
}

function readVocab(): VocabContent {
  return YAML.parse(fs.readFileSync(path.join(CONTENT, 'vocab-yes-no.yaml'), 'utf8')) as VocabContent;
}

function readPhave(): PhaveContent {
  return YAML.parse(
    fs.readFileSync(path.join(CONTENT, 'phave-recognition.yaml'), 'utf8'),
  ) as PhaveContent;
}

function readSource(): SourceList {
  return JSON.parse(fs.readFileSync(PHAVE_SOURCE, 'utf8')) as SourceList;
}

function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, ' ')
      .split(/\s+/)
      .filter(Boolean),
  );
}

/** Similitud de Jaccard sobre tokens (1 = misma definición salvo puntuación). */
function similarity(a: string, b: string): number {
  const left = tokens(a);
  const right = tokens(b);
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / (left.size + right.size - shared);
}

const MIN_VARIANT_SIMILARITY = 0.75;

describe('H-106 · contenido de vocabulario y PHaVE (lectura en runtime)', () => {
  it('la prueba de vocabulario tiene 60 palabras reales en 6 bandas y 20 pseudopalabras sin solaparse', () => {
    const vocab = readVocab();
    expect(vocab.bands).toHaveLength(6);

    const realWords: string[] = [];
    for (const band of vocab.bands) {
      expect(band.words, `banda ${band.id}: debe tener 10 palabras`).toHaveLength(10);
      expect(band.size, `banda ${band.id}: tamaño de referencia`).toBeGreaterThan(0);
      for (const word of band.words) {
        expect(typeof word, `banda ${band.id}: palabra no textual`).toBe('string');
        expect(word.trim().length, `banda ${band.id}: palabra vacía`).toBeGreaterThan(0);
        realWords.push(word);
      }
    }
    expect(realWords).toHaveLength(60);
    expect(new Set(realWords).size, 'palabras reales duplicadas').toBe(60);

    expect(vocab.pseudowords).toHaveLength(20);
    expect(new Set(vocab.pseudowords).size, 'pseudopalabras duplicadas').toBe(20);
    const realSet = new Set(realWords.map((word) => word.toLowerCase()));
    for (const pseudo of vocab.pseudowords) {
      expect(typeof pseudo, 'pseudopalabra no textual').toBe('string');
      expect(pseudo.trim().length, 'pseudopalabra vacía').toBeGreaterThan(0);
      expect(
        realSet.has(pseudo.toLowerCase()),
        'una pseudopalabra coincide con una palabra real',
      ).toBe(false);
    }
  });

  it('la prueba de PHaVE tiene 20 ítems validados, 10 por banda (1 y 2), con 4 opciones y respuesta válida', () => {
    const phave = readPhave();
    const source = readSource();
    const byVerb = new Map(source.verbs.map((verb) => [verb.verb, verb]));

    expect(phave.source_list).toBe('phave-list-2014');
    expect(phave.items).toHaveLength(20);
    expect(new Set(phave.items.map((item) => item.id)).size, 'ids de ítem duplicados').toBe(20);

    const perBand = new Map<number, number>();
    for (const item of phave.items) {
      perBand.set(item.band, (perBand.get(item.band) ?? 0) + 1);
      expect(item.status, `ítem ${item.id}: debe estar validated`).toBe('validated');
      expect(item.options, `ítem ${item.id}: 4 opciones`).toHaveLength(4);
      expect(new Set(item.options).size, `ítem ${item.id}: opciones repetidas`).toBe(4);
      expect(Number.isInteger(item.answer), `ítem ${item.id}: answer no es entero`).toBe(true);
      expect(item.answer, `ítem ${item.id}: answer fuera de rango`).toBeGreaterThanOrEqual(0);
      expect(item.answer, `ítem ${item.id}: answer fuera de rango`).toBeLessThan(4);
      for (const option of item.options) {
        expect(option.trim().length, `ítem ${item.id}: opción vacía`).toBeGreaterThan(0);
      }

      // La acepción del ítem existe en la PHaVE List oficial con ese rango y banda.
      const verb = byVerb.get(item.verb);
      expect(verb, `ítem ${item.id}: verbo fuera de la lista oficial`).toBeDefined();
      expect(verb?.rank, `ítem ${item.id}: rank no coincide con la lista oficial`).toBe(item.rank);
      expect(verb?.band, `ítem ${item.id}: banda no coincide con la lista oficial`).toBe(item.band);
      expect(
        verb?.senses.some((sense) => sense.sense === item.sense),
        `ítem ${item.id}: número de acepción inexistente`,
      ).toBe(true);
    }
    expect(perBand.get(1), 'ítems de banda 1').toBe(10);
    expect(perBand.get(2), 'ítems de banda 2').toBe(10);
    expect(perBand.size, 'solo bandas 1 y 2 en R1').toBe(2);
  });

  it('cada ítem PHaVE tiene la definición correcta y 3 distractores de otras acepciones de la misma banda', () => {
    const phave = readPhave();
    const source = readSource();

    const sensesByBand = new Map<number, Array<{ verb: string; sense: number; definition: string }>>();
    for (const verb of source.verbs) {
      const band = Math.ceil(verb.rank / 25);
      const list = sensesByBand.get(band) ?? [];
      for (const sense of verb.senses) {
        list.push({ verb: verb.verb, sense: sense.sense, definition: sense.definition });
      }
      sensesByBand.set(band, list);
    }

    for (const item of phave.items) {
      const candidates = sensesByBand.get(item.band) ?? [];
      expect(candidates.length, `ítem ${item.id}: sin definiciones en su banda`).toBeGreaterThan(3);

      const bestMatch = (option: string) => {
        let best: { verb: string; sense: number; similarity: number } | null = null;
        for (const candidate of candidates) {
          const score = similarity(option, candidate.definition);
          if (!best || score > best.similarity) {
            best = { verb: candidate.verb, sense: candidate.sense, similarity: score };
          }
        }
        return best;
      };

      // La opción correcta es la definición de la acepción del ítem (literal o
      // variante editorial) y ninguna otra acepción de la banda la explica mejor.
      const correct = item.options[item.answer];
      const correctMatch = bestMatch(correct);
      expect(correctMatch, `ítem ${item.id}: sin match para la correcta`).not.toBeNull();
      expect(
        correctMatch?.similarity ?? 0,
        `ítem ${item.id}: la opción correcta no coincide con su definición`,
      ).toBeGreaterThanOrEqual(MIN_VARIANT_SIMILARITY);
      expect(
        { verb: correctMatch?.verb, sense: correctMatch?.sense },
        `ítem ${item.id}: la opción correcta no es la definición de su acepción`,
      ).toEqual({ verb: item.verb, sense: item.sense });

      // Los 3 distractores son definiciones de OTRAS acepciones de la misma banda.
      const distractorSenses: string[] = [];
      for (let optionIndex = 0; optionIndex < item.options.length; optionIndex += 1) {
        if (optionIndex === item.answer) continue;
        const match = bestMatch(item.options[optionIndex]);
        expect(match, `ítem ${item.id}: sin match para un distractor`).not.toBeNull();
        expect(
          match?.similarity ?? 0,
          `ítem ${item.id}: distractor sin definición de la misma banda`,
        ).toBeGreaterThanOrEqual(MIN_VARIANT_SIMILARITY);
        const isOwnSense =
          match?.verb === item.verb && match?.sense === item.sense;
        expect(isOwnSense, `ítem ${item.id}: un distractor define la acepción correcta`).toBe(false);
        distractorSenses.push(`${match?.verb}/${match?.sense}`);
      }
      expect(
        new Set(distractorSenses).size,
        `ítem ${item.id}: los 3 distractores deben ser acepciones distintas`,
      ).toBe(3);
    }
  });
});

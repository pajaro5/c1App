import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import {
  STAGE1_DEFAULT_THRESHOLD,
  gradeStage1,
  isStage1AnswerCorrect,
  isValidStage1AnswerFormat,
  normalizeStage1Answer,
  stage2RouteForScore,
  type Stage1ItemDefinition,
  type Stage1Part,
  type Stage1ScoreSection,
} from '../../../src/lib/server/modules/assessment/domain/stage1';

/**
 * H-107 · calificación de la etapa 1 (dominio puro `stage1.ts`) contra el banco
 * real C-01 leído en runtime. Cubre: normalización de respuestas abiertas
 * (mayúsculas, doble espacio, apóstrofos tipográficos), aceptadas de Part 4,
 * fuera de lista incorrecta, **sin corrección parcial**, umbral 8/12 (difícil)
 * vs 7/12 (fácil), marcas por sección de C-03 para H-108 (Reading: Parts 1 y 5,
 * 9 marcas; UoE: Parts 2–4, 8 marcas) y retoma/incompleto.
 *
 * Lee el YAML y exam-parts.yaml en runtime; no copia enunciados ni claves.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ROUTING = path.join(REPO_ROOT, 'content', 'placement', 'routing-stage1.yaml');
const EXAM_PARTS = path.join(REPO_ROOT, 'content', 'exam-parts.yaml');

interface RawRoutingItem {
  id: string;
  part: number;
  subskill: string;
  difficulty?: number;
  prompt: string;
  options?: string[];
  answer?: number;
  answer_text?: string[];
  passage?: string;
}

interface RawRoutingBank {
  routing_threshold: number;
  items: RawRoutingItem[];
}

interface RawExamPart {
  part: number;
  score_section: Stage1ScoreSection;
  marks_per_item: number;
}

interface RawExamParts {
  sections: { reading_and_use_of_english: { parts: RawExamPart[] } };
}

function loadItems(): { items: Stage1ItemDefinition[]; threshold: number } {
  const bank = YAML.parse(fs.readFileSync(ROUTING, 'utf8')) as RawRoutingBank;
  const exam = YAML.parse(fs.readFileSync(EXAM_PARTS, 'utf8')) as RawExamParts;
  const parts = new Map(
    exam.sections.reading_and_use_of_english.parts.map((part) => [part.part, part] as const),
  );
  const items: Stage1ItemDefinition[] = bank.items.map((item) => {
    const part = parts.get(item.part);
    if (!part) throw new Error(`Parte ${item.part} sin score_section/marks en exam-parts.yaml`);
    return {
      id: item.id,
      part: item.part as Stage1Part,
      subskill: item.subskill,
      examPart: `RUE${item.part}`,
      difficulty: item.difficulty ?? 0,
      prompt: item.prompt,
      scoreSection: part.score_section,
      marks: part.marks_per_item,
      options: item.options,
      answerIndex: item.answer,
      acceptedAnswers: item.answer_text,
      passageId: item.passage ?? null,
    };
  });
  return { items, threshold: bank.routing_threshold };
}

const { items, threshold } = loadItems();

type OpenMode = 'plain' | 'normalized' | 'out-of-list' | 'partial';
interface Entry {
  correct: boolean;
  openMode?: OpenMode;
}

/** Respuesta cruda para un ítem según el plan (calculada del banco en runtime). */
function responseFor(item: Stage1ItemDefinition, entry: Entry): string {
  if (item.options && item.answerIndex !== undefined) {
    return String(
      entry.correct ? item.answerIndex : (item.answerIndex + 1) % item.options.length,
    );
  }
  const accepted = item.acceptedAnswers ?? [];
  const first = accepted[0];
  if (!first) throw new Error(`Ítem ${item.id}: sin respuestas aceptadas`);
  if (entry.correct) {
    const base = accepted.find((value) => value.includes("'")) ?? first;
    return entry.openMode === 'normalized'
      ? base.toUpperCase().split(/\s+/).join('  ')
      : base;
  }
  if (entry.openMode === 'partial') return first.split(/\s+/)[0] ?? first;
  return `${first} extra`;
}

function answersFromPlan(plan: Record<string, Entry>): Record<string, string> {
  const answers: Record<string, string> = {};
  for (const item of items) {
    const entry = plan[item.id];
    if (!entry) throw new Error(`Sin plan para ${item.id}`);
    answers[item.id] = responseFor(item, entry);
  }
  return answers;
}

const HARD_PLAN: Record<string, Entry> = {
  'R1-01': { correct: true },
  'R1-02': { correct: true },
  'R1-03': { correct: true },
  'R1-04': { correct: true },
  'R1-05': { correct: false },
  'R1-06': { correct: false },
  'R1-07': { correct: false },
  'R1-08': { correct: true, openMode: 'normalized' },
  'R1-09': { correct: false, openMode: 'partial' },
  'R1-10': { correct: true },
  'R1-11': { correct: true },
  'R1-12': { correct: true },
};

const EASY_PLAN: Record<string, Entry> = {
  'R1-01': { correct: true },
  'R1-02': { correct: true },
  'R1-03': { correct: true },
  'R1-04': { correct: true },
  'R1-05': { correct: false },
  'R1-06': { correct: false },
  'R1-07': { correct: false },
  'R1-08': { correct: false, openMode: 'out-of-list' },
  'R1-09': { correct: false, openMode: 'partial' },
  'R1-10': { correct: true },
  'R1-11': { correct: true },
  'R1-12': { correct: true },
};

describe('H-107 · normalización de respuestas abiertas (RN-44 / Gherkin)', () => {
  it('normaliza mayúsculas, espacios, apóstrofos tipográficos y Unicode; conserva la puntuación', () => {
    expect(normalizeStage1Answer('  Wish   I\u2019d  studied  ')).toBe("wish i'd studied");
    expect(normalizeStage1Answer('WISH I\u2019D  STUDIED')).toBe("wish i'd studied");
    expect(normalizeStage1Answer("\tWish I'd\nstudied ")).toBe("wish i'd studied");
    expect(normalizeStage1Answer('“Wish” I’d studied')).toBe('“wish” i\'d studied');
    expect(normalizeStage1Answer('Hello,  world!')).toBe('hello, world!');
    // NFD (e + combining acute) se compone con NFKC y se compara igual.
    expect(normalizeStage1Answer('cafe\u0301')).toBe(normalizeStage1Answer('café'));
  });

  it('acepta variantes equivalentes de la lista de Part 4; fuera de lista y parcial son incorrectas', () => {
    const part4 = items.filter((item) => item.part === 4);
    expect(part4, 'C-01 tiene 2 ítems de Part 4').toHaveLength(2);

    for (const item of part4) {
      const accepted = item.acceptedAnswers ?? [];
      expect(accepted.length).toBeGreaterThanOrEqual(2);
      // Cada aceptada, con mayúsculas y doble espacio, sigue siendo correcta.
      for (const candidate of accepted) {
        expect(
          isStage1AnswerCorrect(item, candidate.toUpperCase().split(/\s+/).join('  ')),
          `${item.id}: aceptada normalizada`,
        ).toBe(true);
        if (candidate.includes("'")) {
          // Variante con apóstrofo tipográfico (’).
          expect(
            isStage1AnswerCorrect(item, candidate.replace(/'/g, '\u2019')),
            `${item.id}: apóstrofo tipográfico`,
          ).toBe(true);
        }
      }
      // Fuera de lista → incorrecta (no hay corrección parcial).
      expect(isStage1AnswerCorrect(item, `${accepted[0]} extra`), `${item.id}: fuera de lista`).toBe(
        false,
      );
      // Solo una parte de la respuesta → incorrecta.
      expect(isStage1AnswerCorrect(item, (accepted[0] ?? '').split(/\s+/)[0] ?? ''), `${item.id}: parcial`).toBe(
        false,
      );
      // Paráfrasis / otra forma no listada → incorrecta.
      expect(
        isStage1AnswerCorrect(item, `not ${accepted[0]}`),
        `${item.id}: paráfrasis`,
      ).toBe(false);
      // Vacío y solo espacios → formato inválido.
      expect(isValidStage1AnswerFormat(item, '   '), `${item.id}: vacío`).toBe(false);
    }
  });
});

describe('H-107 · calificación de ítems (opción múltiple y abiertas de Partes 2–4)', () => {
  it('opción múltiple: solo el índice correcto es válido; fuera de rango o no numérico → incorrecto', () => {
    const choice = items.filter((item) => item.options);
    expect(choice).toHaveLength(6);
    for (const item of choice) {
      expect(item.answerIndex, `${item.id}: answerIndex`).toBeTypeOf('number');
      expect(isStage1AnswerCorrect(item, String(item.answerIndex)), `${item.id}: correcta`).toBe(true);
      for (let index = 0; index < (item.options?.length ?? 0); index += 1) {
        if (index === item.answerIndex) continue;
        expect(isStage1AnswerCorrect(item, String(index)), `${item.id}: opción ${index}`).toBe(false);
      }
      expect(isStage1AnswerCorrect(item, '4'), `${item.id}: fuera de rango`).toBe(false);
      expect(isStage1AnswerCorrect(item, '-1'), `${item.id}: negativo`).toBe(false);
      expect(isStage1AnswerCorrect(item, 'abc'), `${item.id}: no numérico`).toBe(false);
      expect(isStage1AnswerCorrect(item, '1.0'), `${item.id}: decimal`).toBe(false);
      expect(isStage1AnswerCorrect(item, ''), `${item.id}: vacío`).toBe(false);
    }
  });

  it('abiertas de Partes 2–4: acepta las de la lista normalizadas y rechaza variantes no listadas', () => {
    const open = items.filter((item) => !item.options);
    expect(open).toHaveLength(6);
    for (const item of open) {
      const accepted = item.acceptedAnswers ?? [];
      expect(accepted.length, `${item.id}: aceptadas`).toBeGreaterThan(0);
      for (const candidate of accepted) {
        expect(
          isStage1AnswerCorrect(item, `  ${candidate.toUpperCase()}  `),
          `${item.id}: aceptada con mayúsculas/espacios`,
        ).toBe(true);
      }
      expect(isStage1AnswerCorrect(item, `${accepted[0]} extra`), `${item.id}: fuera de lista`).toBe(
        false,
      );
      // Variante parcial: una respuesta abreviada (sin la última palabra si es
      // multi-palabra; sin el último carácter si es una sola palabra) no está en
      // la lista y, por tanto, es incorrecta (sin corrección parcial).
      const first = accepted[0] ?? '';
      const partial = /\s/.test(first) ? first.split(/\s+/).slice(0, -1).join(' ') : first.slice(0, -1);
      expect(partial.length, `${item.id}: variante parcial no vacía`).toBeGreaterThan(0);
      expect(
        accepted.map((candidate) => normalizeStage1Answer(candidate)),
        `${item.id}: la parcial no está en la lista`,
      ).not.toContain(normalizeStage1Answer(partial));
      expect(isStage1AnswerCorrect(item, partial), `${item.id}: parcial incorrecta`).toBe(false);
    }
  });
});

describe('H-107 · ruta etapa 2 y secciones/marcas (Gherkin 8/12 → difícil, 7/12 → fácil)', () => {
  it('umbral del banco: 8/12 → hard; 7/12 → easy; ruta por ítems, no por marcas', () => {
    expect(threshold).toBe(8);
    expect(STAGE1_DEFAULT_THRESHOLD).toBe(8);
    expect(stage2RouteForScore(8)).toBe('hard');
    expect(stage2RouteForScore(7)).toBe('easy');
    expect(stage2RouteForScore(12)).toBe('hard');
    expect(stage2RouteForScore(0)).toBe('easy');
    expect(stage2RouteForScore(9, 10)).toBe('easy');
    expect(stage2RouteForScore(10, 10)).toBe('hard');
  });

  it('8/12 con Part 4 normalizada y parcial incorrecta → hard; Reading 9/9 marcas, UoE 3/8 marcas', () => {
    const answers = answersFromPlan(HARD_PLAN);
    // La parcial de R1-09 no suma: si hubiera corrección parcial serían 9/12.
    expect(gradeStage1(items, answers, threshold)).toMatchObject({
      correct: 8,
      total: 12,
      answered: 12,
      completed: true,
      route: 'hard',
    });
    const grade = gradeStage1(items, answers, threshold);
    expect(grade.items['R1-08'], 'Part 4 normalizada aceptada').toBe(true);
    expect(grade.items['R1-09'], 'Part 4 parcial incorrecta').toBe(false);
    expect(grade.items['R1-05']).toBe(false);
    expect(grade.items['R1-06']).toBe(false);
    expect(grade.items['R1-07']).toBe(false);
    // C-03: Reading = Part 1 (3×1) + Part 5 (3×2) = 9 marcas; UoE = Part 2
    // (2×1) + Part 3 (2×1) + Part 4 (2×2) = 8 marcas.
    expect(grade.sections.reading).toEqual({
      correctItems: 6,
      totalItems: 6,
      marksEarned: 9,
      marksPossible: 9,
    });
    expect(grade.sections.use_of_english).toEqual({
      correctItems: 2,
      totalItems: 6,
      marksEarned: 3,
      marksPossible: 8,
    });
  });

  it('7/12 con fuera de lista + parcial incorrectas → easy; Reading 9/9, UoE 1/8 marcas', () => {
    const answers = answersFromPlan(EASY_PLAN);
    const grade = gradeStage1(items, answers, threshold);
    expect(grade).toMatchObject({
      correct: 7,
      total: 12,
      answered: 12,
      completed: true,
      route: 'easy',
    });
    expect(grade.items['R1-08'], 'fuera de lista incorrecta').toBe(false);
    expect(grade.items['R1-09'], 'parcial incorrecta').toBe(false);
    expect(grade.sections.reading).toEqual({
      correctItems: 6,
      totalItems: 6,
      marksEarned: 9,
      marksPossible: 9,
    });
    expect(grade.sections.use_of_english).toEqual({
      correctItems: 1,
      totalItems: 6,
      marksEarned: 1,
      marksPossible: 8,
    });
  });

  it('incompleta (retoma en la pregunta 7): 6 respuestas → route null; secciones cuentan solo lo respondido', () => {
    const firstSix = items.slice(0, 6);
    const answers: Record<string, string> = {};
    for (const item of firstSix) {
      answers[item.id] = responseFor(item, HARD_PLAN[item.id] ?? { correct: false });
    }
    const grade = gradeStage1(items, answers, threshold);
    expect(grade.answered).toBe(6);
    expect(grade.completed).toBe(false);
    expect(grade.route).toBeNull();
    expect(grade.correct, 'R1-01..R1-04 correctas; R1-05..R1-06 incorrectas').toBe(4);
    // Totales de sección: todos los ítems del banco; aciertos/marcas solo lo respondido.
    expect(grade.sections.reading.totalItems).toBe(6);
    expect(grade.sections.reading.marksPossible).toBe(9);
    expect(grade.sections.reading.correctItems).toBe(3); // R1-01..03
    expect(grade.sections.use_of_english.totalItems).toBe(6);
    expect(grade.sections.use_of_english.marksPossible).toBe(8);
    expect(grade.sections.use_of_english.correctItems).toBe(1); // R1-04
    expect(grade.sections.use_of_english.marksEarned).toBe(1);
  });
});

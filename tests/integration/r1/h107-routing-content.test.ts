import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';

/**
 * H-107 · invariantes del banco de enrutamiento C-01 leídos en runtime
 * (`content/placement/routing-stage1.yaml`): 12 ítems de UoE 1–4 y Reading 5,
 * umbral 8/12, 6 de opción múltiple y 6 abiertos (Part 2/3/4) con lista de
 * respuestas aceptadas. No copia enunciados, opciones ni claves: solo cuenta y
 * valida estructura; los fallos nombran el id del ítem.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ROUTING = path.join(REPO_ROOT, 'content', 'placement', 'routing-stage1.yaml');

interface RoutingItem {
  id: string;
  part: number;
  subskill: string;
  prompt: string;
  options?: string[];
  answer?: number;
  answer_text?: string[];
  status: string;
}

interface RoutingBank {
  routing_threshold: number;
  items: RoutingItem[];
}

function readBank(): RoutingBank {
  return YAML.parse(fs.readFileSync(ROUTING, 'utf8')) as RoutingBank;
}

describe('H-107 · banco de enrutamiento (lectura en runtime)', () => {
  it('tiene 12 ítems validados de UoE 1–4 y Reading 5, con umbral 8/12', () => {
    const bank = readBank();
    expect(bank.routing_threshold, 'umbral de RN-44 en el banco').toBe(8);
    expect(bank.items).toHaveLength(12);
    expect(new Set(bank.items.map((item) => item.id)).size, 'ids duplicados').toBe(12);

    // UoE Partes 1–4 y Reading Parte 5 (C-01): 3 + 2 + 2 + 2 + 3.
    const perPart = new Map<number, number>();
    for (const item of bank.items) {
      perPart.set(item.part, (perPart.get(item.part) ?? 0) + 1);
    }
    expect(Object.fromEntries(perPart)).toEqual({ 1: 3, 2: 2, 3: 2, 4: 2, 5: 3 });

    for (const item of bank.items) {
      expect(item.status, `ítem ${item.id}: debe estar validated`).toBe('validated');
      // Cada ítem entrena su parte: RUE<part>.* (RN-65).
      expect(item.subskill.startsWith(`RUE${item.part}.`), `ítem ${item.id}: subskill de otra parte`).toBe(
        true,
      );
      expect(item.prompt.trim().length, `ítem ${item.id}: sin enunciado`).toBeGreaterThan(0);
    }
  });

  it('6 ítems de opción múltiple (Partes 1 y 5) con 4 opciones únicas y respuesta válida', () => {
    const bank = readBank();
    const multipleChoice = bank.items.filter((item) => Array.isArray(item.options));
    expect(multipleChoice).toHaveLength(6);
    expect(multipleChoice.map((item) => item.part).sort()).toEqual([1, 1, 1, 5, 5, 5]);

    for (const item of multipleChoice) {
      expect(item.options, `ítem ${item.id}: 4 opciones`).toHaveLength(4);
      expect(new Set(item.options).size, `ítem ${item.id}: opciones repetidas`).toBe(4);
      expect(Number.isInteger(item.answer), `ítem ${item.id}: answer no es entero`).toBe(true);
      expect(item.answer, `ítem ${item.id}: answer fuera de rango`).toBeGreaterThanOrEqual(0);
      expect(item.answer, `ítem ${item.id}: answer fuera de rango`).toBeLessThan(4);
      expect(item.answer_text, `ítem ${item.id}: no debe mezclar answer_text`).toBeUndefined();
    }
  });

  it('6 ítems abiertos (Partes 2, 3 y 4) con respuestas aceptadas; Part 4 con lista de aceptadas', () => {
    const bank = readBank();
    const open = bank.items.filter((item) => !Array.isArray(item.options));
    expect(open).toHaveLength(6);
    expect(open.map((item) => item.part).sort()).toEqual([2, 2, 3, 3, 4, 4]);

    for (const item of open) {
      expect(Array.isArray(item.answer_text), `ítem ${item.id}: answer_text debe ser lista`).toBe(true);
      expect(item.answer_text?.length ?? 0, `ítem ${item.id}: sin respuestas aceptadas`).toBeGreaterThan(0);
      for (const accepted of item.answer_text ?? []) {
        expect(typeof accepted, `ítem ${item.id}: respuesta aceptada no textual`).toBe('string');
        expect(accepted.trim().length, `ítem ${item.id}: respuesta aceptada vacía`).toBeGreaterThan(0);
      }
      expect(
        new Set((item.answer_text ?? []).map((value) => value.trim())).size,
        `ítem ${item.id}: respuestas aceptadas duplicadas`,
      ).toBe(item.answer_text?.length);
      expect(item.answer, `ítem ${item.id}: no debe mezclar answer`).toBeUndefined();
    }

    // Gherkin H-107: Part 4 debe aceptar variantes equivalentes (al menos un
    // ítem con la forma desarrollada y la contraída, p. ej. "wish I had
    // studied" / "wish I'd studied").
    const part4 = bank.items.filter((item) => item.part === 4);
    expect(part4).toHaveLength(2);
    for (const item of part4) {
      expect(item.answer_text?.length ?? 0, `ítem ${item.id}: lista de aceptadas`).toBeGreaterThanOrEqual(2);
    }
    const withContractionVariants = part4.filter((item) => {
      const accepted = item.answer_text ?? [];
      return (
        accepted.some((value) => value.includes("'")) &&
        accepted.some((value) => !value.includes("'"))
      );
    });
    expect(
      withContractionVariants.length,
      'Part 4 debe aceptar variantes con y sin contracción',
    ).toBeGreaterThanOrEqual(1);
  });
});

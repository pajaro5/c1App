import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';

/**
 * #191/#192 · invariantes externos del banco PHaVE v1.1.0 leídos en runtime
 * (`content/placement/phave-recognition.yaml`).
 *
 * Complementa (no duplica) los fixtures del validador de content-dev y los
 * tests de loader de product-architect: aquí se comprueba, desde fuera, que el
 * banco tiene la forma esperada por el loader (`display_verb` = verbo base de
 * 2 palabras + 1 partícula, opcional; 20 ítems, 10 por banda), sin copiar
 * enunciados, opciones ni claves. Los fallos nombran el id del ítem.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PHAVE = path.join(REPO_ROOT, 'content', 'placement', 'phave-recognition.yaml');

interface PhaveItem {
  id: string;
  verb: string;
  display_verb?: string;
  sense: number;
  rank: number;
  band: number;
  context: string;
  options: string[];
  answer: number;
  status: string;
}

interface PhaveFile {
  version: string;
  status: string;
  source_list: string;
  citation: string;
  subskill: string;
  items: PhaveItem[];
}

function readBank(): PhaveFile {
  return YAML.parse(fs.readFileSync(PHAVE, 'utf8')) as PhaveFile;
}

function words(value: string): string[] {
  return value.trim().split(/\s+/);
}

describe('#191/#192 · banco PHaVE v1.1.0 (lectura en runtime)', () => {
  it('es la versión 1.1.0 (≥ 1.1.0), validada, con 20 ítems: 10 por banda y 4 formas completas', () => {
    const bank = readBank();
    expect(bank.source_list).toBe('phave-list-2014');
    expect(bank.citation).toContain('Garnier');
    expect(bank.citation).toContain('Schmitt');
    expect(bank.subskill).toBe('RUE1.PHRV');
    expect(bank.status).toBe('validated');
    const [major, minor] = bank.version.split('.').map(Number);
    expect(
      major !== undefined && minor !== undefined && (major > 1 || (major === 1 && minor >= 1)),
      `versión ${bank.version} ≥ 1.1.0`,
    ).toBe(true);

    expect(bank.items).toHaveLength(20);
    expect(new Set(bank.items.map((item) => item.id)).size).toBe(20);
    expect(bank.items.filter((item) => item.band === 1)).toHaveLength(10);
    expect(bank.items.filter((item) => item.band === 2)).toHaveLength(10);
    for (const item of bank.items) {
      expect(item.status, `${item.id}: validated`).toBe('validated');
      expect(item.rank, `${item.id}: rank`).toBeGreaterThan(0);
      expect(item.sense, `${item.id}: sense`).toBeGreaterThan(0);
      expect(item.context.trim().length, `${item.id}: contexto`).toBeGreaterThan(0);
      expect(words(item.verb), `${item.id}: verb base de 2 palabras`).toHaveLength(2);
    }

    const withDisplay = bank.items.filter((item) => item.display_verb !== undefined);
    expect(withDisplay, 'la revisión #191/#192 dejó 4 verbos de 3 palabras con forma completa').toHaveLength(4);
    for (const item of bank.items) {
      if (item.display_verb === undefined) continue;
      expect(item.display_verb, `${item.id}: display_verb sin espacios sobrantes`).toBe(
        item.display_verb.trim().replace(/\s+/g, ' '),
      );
      const displayWords = words(item.display_verb);
      const baseWords = words(item.verb);
      expect(displayWords, `${item.id}: display_verb = 3 palabras`).toHaveLength(3);
      // Forma completa = verbo base + exactamente una partícula.
      expect(displayWords.slice(0, 2), `${item.id}: empieza por el verbo base`).toEqual(baseWords);
      expect(item.display_verb, `${item.id}: no es igual al verbo base`).not.toBe(item.verb);
    }
  });

  it('cada ítem tiene 4 opciones únicas, answer en rango 0..3 y sin claves en campos visibles', () => {
    const bank = readBank();
    for (const item of bank.items) {
      expect(item.options, `${item.id}: 4 opciones`).toHaveLength(4);
      expect(new Set(item.options).size, `${item.id}: opciones únicas`).toBe(4);
      for (const [index, option] of item.options.entries()) {
        expect(typeof option, `${item.id}: opción ${index} textual`).toBe('string');
        expect(option.trim().length, `${item.id}: opción ${index} no vacía`).toBeGreaterThan(0);
      }
      expect(Number.isInteger(item.answer), `${item.id}: answer entero`).toBe(true);
      expect(item.answer, `${item.id}: answer ≥ 0`).toBeGreaterThanOrEqual(0);
      expect(item.answer, `${item.id}: answer < 4`).toBeLessThan(4);
      // La definición correcta no puede aparecer en los campos visibles
      // (evitaría que el ítem mida reconocimiento).
      const correct = (item.options[item.answer] ?? '').trim();
      if (correct.length >= 12) {
        for (const [field, value] of [
          ['verb', item.verb],
          ['display_verb', item.display_verb ?? ''],
          ['context', item.context],
        ] as const) {
          expect(
            value.toLowerCase().includes(correct.toLowerCase()),
            `${item.id}: ${field} no filtra la definición correcta`,
          ).toBe(false);
        }
      }
    }
  });

  it('display_verb no introduce campos de respuesta en el YAML (sin answer_text/accepted en ítems)', () => {
    const bank = readBank() as unknown as { items: Array<Record<string, unknown>> };
    for (const item of bank.items) {
      const keys = Object.keys(item);
      expect(keys, 'campos de respuesta esperados: id/verb/answer/options...').not.toContain(
        'answer_text',
      );
      expect(keys).not.toContain('acceptedAnswers');
      expect(keys).not.toContain('accepted');
      expect(keys).not.toContain('explanation');
    }
    // `display_verb` es la única forma extra; `display` (nombre antiguo) ya no existe.
    expect(bank.items.some((item) => 'display' in item)).toBe(false);
  });
});

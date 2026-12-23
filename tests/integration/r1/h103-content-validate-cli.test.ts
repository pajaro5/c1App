import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { makeTempDir, REPO_ROOT, runPnpm } from './helpers';

/**
 * H-103 · `pnpm content:validate` con el comando real.
 *
 * Cubre los Gherkin de fuera del módulo (content-dev cubre la función y su
 * fixture interna):
 * - el contenido actual de `content/` valida;
 * - un ítem sin subskill falla y nombra archivo e id;
 * - una subskill de otra parte falla con el mensaje exacto
 *   "subskill RUE1.COLLOC does not belong to RUE3" (RN-65).
 *
 * Las mutaciones se hacen sobre una copia temporal de los YAML que valida
 * `content:validate` (exam-parts, subskills y placement); nunca se imprimen
 * enunciados, opciones ni claves.
 */

const CONTENT_DIR = path.join(REPO_ROOT, 'content');
const tempDirs: string[] = [];

interface RoutingItem {
  id: string;
  part: number;
  subskill?: string;
}

interface RoutingDoc {
  items: RoutingItem[];
  [key: string]: unknown;
}

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

/** Copia a un temporal solo lo que valida `content:validate` (C-01/C-02/C-03). */
function copyValidatedContent(): string {
  const dir = makeTempDir('c1-r1-validate-');
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'subskills'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'placement'), { recursive: true });
  fs.copyFileSync(
    path.join(CONTENT_DIR, 'exam-parts.yaml'),
    path.join(dir, 'exam-parts.yaml'),
  );
  fs.copyFileSync(
    path.join(CONTENT_DIR, 'subskills', 'subskills.yaml'),
    path.join(dir, 'subskills', 'subskills.yaml'),
  );
  for (const entry of fs.readdirSync(path.join(CONTENT_DIR, 'placement'))) {
    if (!entry.endsWith('.yaml')) continue;
    fs.copyFileSync(
      path.join(CONTENT_DIR, 'placement', entry),
      path.join(dir, 'placement', entry),
    );
  }
  return dir;
}

function readRouting(dir: string): RoutingDoc {
  return YAML.parse(
    fs.readFileSync(path.join(dir, 'placement', 'routing-stage1.yaml'), 'utf8'),
  ) as RoutingDoc;
}

function writeRouting(dir: string, doc: RoutingDoc): void {
  fs.writeFileSync(
    path.join(dir, 'placement', 'routing-stage1.yaml'),
    YAML.stringify(doc),
    'utf8',
  );
}

describe('H-103 · CLI `content:validate`', () => {
  it('el contenido actual de content/ valida', () => {
    const result = runPnpm(['content:validate']);
    expect(result.status, `salida:\n${result.output}`).toBe(0);
  }, 120_000);

  it('un ítem sin subskill falla y nombra archivo e id', () => {
    const dir = copyValidatedContent();
    const doc = readRouting(dir);
    const item = doc.items.find((candidate) => Boolean(candidate.subskill));
    if (!item) throw new Error('routing-stage1.yaml no tiene ítems con subskill');
    delete item.subskill;
    writeRouting(dir, doc);

    const result = runPnpm(['content:validate', '--content-dir', dir]);
    expect(result.status, `salida:\n${result.output}`).toBe(1);
    expect(result.output).toContain('routing-stage1.yaml');
    expect(result.output).toContain(`${item.id} · subskill is required`);
  }, 120_000);

  it('una subskill de otra parte falla con el mensaje exacto del Gherkin', () => {
    const dir = copyValidatedContent();
    const doc = readRouting(dir);
    // Ítem de RUE3 (part 3) etiquetado con una subskill de RUE1 (RUE1.COLLOC).
    const item = doc.items.find(
      (candidate) => candidate.part === 3 && candidate.subskill?.startsWith('RUE3.'),
    );
    if (!item) throw new Error('routing-stage1.yaml no tiene ítems de RUE3');
    item.subskill = 'RUE1.COLLOC';
    writeRouting(dir, doc);

    const result = runPnpm(['content:validate', '--content-dir', dir]);
    expect(result.status, `salida:\n${result.output}`).toBe(1);
    expect(result.output).toContain('routing-stage1.yaml');
    expect(result.output).toContain(
      `${item.id} · subskill RUE1.COLLOC does not belong to RUE3`,
    );
  }, 120_000);
});

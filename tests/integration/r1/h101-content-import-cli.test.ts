import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  acquireR1Lock,
  closeR1Pool,
  countRows,
  makeTempDir,
  pool,
  REPO_ROOT,
  restorePhaveBaseline,
  runPnpm,
  truncateSchemas,
} from './helpers';

/**
 * H-101 · Importar PHaVE con el comando real `pnpm content:import phave`.
 *
 * Verifica los Gherkin de fuera del módulo (los tests internos de content-dev
 * cubren la función de importación y sus fixtures):
 * - importación completa: 150 LexicalItem + 288 LexicalSense, origen PHaVE,
 *   versión y cita por acepción (RN-27), learnability nula y sin autor (RN-55);
 * - importación repetida: no duplica ítems ni acepciones y conserva UUIDs y
 *   learnability ya inferida;
 * - archivo con errores: no importa nada y el error nombra fila y campo.
 *
 * El JSON oficial se lee en runtime; las copias con errores se hacen en un
 * temporal y nunca se imprimen definiciones ni ejemplos.
 */

const PHAVE_JSON = path.join(
  REPO_ROOT,
  'docs',
  'referencias',
  'phave',
  'phave-list-2014.json',
);

interface PhaveSense {
  sense: number;
  definition: string;
  usage_pct: number;
  example: string;
  learnability: string | null;
}

interface PhaveVerb {
  rank: number;
  band: number;
  verb: string;
  senses: PhaveSense[];
}

interface PhaveFile {
  meta: {
    id: string;
    name: string;
    version: string;
    citation: string;
    counts: { verbs: number; senses: number };
  };
  verbs: PhaveVerb[];
}

function readPhaveFile(): PhaveFile {
  return JSON.parse(fs.readFileSync(PHAVE_JSON, 'utf8')) as PhaveFile;
}

const tempDirs: string[] = [];
const qaEmails: string[] = [];

function writeJsonFixture(fileName: string, data: PhaveFile): string {
  const base = tempDirs[0];
  if (!base) throw new Error('Falta el directorio temporal del test');
  const dir = fs.mkdtempSync(path.join(base, 'case-'));
  const file = path.join(dir, fileName);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

async function contentCounts(): Promise<{ items: number; senses: number; lists: number }> {
  const items = await countRows('select count(*) from content.lexical_items');
  const senses = await countRows('select count(*) from content.lexical_senses');
  const lists = await countRows('select count(*) from content.reference_lists');
  return { items, senses, lists };
}

describe('H-101 · CLI `content:import phave`', () => {
  beforeAll(async () => {
    await acquireR1Lock();
    tempDirs.push(makeTempDir('c1-r1-h101-'));
  });

  beforeEach(async () => {
    await truncateSchemas(['content']);
  });

  afterAll(async () => {
    try {
      await truncateSchemas(['content']);
    } finally {
      for (const email of qaEmails) {
        await pool.query('delete from identity.users where email = $1', [email]);
      }
      await closeR1Pool();
      // Deja la base de tests como la encontró el job (PHaVE importada).
      await restorePhaveBaseline();
      for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('importa 150 verbos y 288 acepciones con versión, cita y learnability nula', async () => {
    const source = readPhaveFile();
    const result = runPnpm(['content:import', 'phave']);
    expect(result.status, `salida:\n${result.output}`).toBe(0);

    expect(await contentCounts()).toEqual({ items: 150, senses: 288, lists: 1 });

    const list = await pool.query<{ id: string; title: string; citation: string; version: string }>(
      'select id, title, citation, version from content.reference_lists where id = $1',
      ['phave-list-2014'],
    );
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]?.version, 'versión de la lista (RN-27)').toBe(source.meta.version);
    expect(list.rows[0]?.citation, 'cita de la lista (RN-27)').toBe(source.meta.citation);
    expect(list.rows[0]?.title.length ?? 0).toBeGreaterThan(0);

    // Todos los ítems son phrasal_verb y todas las acepciones vienen de PHaVE.
    expect(
      await countRows("select count(*) from content.lexical_items where kind = 'phrasal_verb'"),
    ).toBe(150);
    expect(
      await countRows(
        "select count(*) from content.lexical_senses where source_list_id = 'phave-list-2014'",
      ),
    ).toBe(288);

    // Rangos 1..150 únicos, acepciones (rank, sense) únicas y bandas coherentes
    // con ceil(rank/25) (la banda es derivable del rango; no se almacena).
    const ranks = await pool.query<{ distinct_ranks: string; min_rank: string; max_rank: string }>(
      `select count(distinct source_rank)::text as distinct_ranks,
              min(source_rank)::text as min_rank,
              max(source_rank)::text as max_rank
         from content.lexical_senses`,
    );
    expect(ranks.rows[0]).toEqual({ distinct_ranks: '150', min_rank: '1', max_rank: '150' });
    expect(
      await countRows(
        'select count(*) from (select distinct source_rank, source_sense_no from content.lexical_senses) pairs',
      ),
    ).toBe(288);
    for (const verb of source.verbs) {
      expect(verb.band, 'banda del JSON oficial').toBe(Math.ceil(verb.rank / 25));
    }

    // Cada acepción tiene definición, ejemplo y porcentaje de uso.
    const completeness = await pool.query<{
      empty_definitions: string;
      empty_examples: string;
      missing_pct: string;
    }>(`select
          count(*) filter (where definition is null or btrim(definition) = '')::text as empty_definitions,
          count(*) filter (where example is null or btrim(example) = '')::text as empty_examples,
          count(*) filter (where usage_pct is null)::text as missing_pct
        from content.lexical_senses`);
    expect(completeness.rows[0]).toEqual({
      empty_definitions: '0',
      empty_examples: '0',
      missing_pct: '0',
    });

    // Learnability nula y sin autor en las 288 (RN-55).
    const learnability = await pool.query<{
      with_value: string;
      with_author: string;
      with_date: string;
      with_reason: string;
    }>(`select
          count(*) filter (where learnability is not null)::text as with_value,
          count(*) filter (where learnability_set_by is not null)::text as with_author,
          count(*) filter (where learnability_set_at is not null)::text as with_date,
          count(*) filter (where learnability_reason is not null)::text as with_reason
        from content.lexical_senses`);
    expect(learnability.rows[0]).toEqual({
      with_value: '0',
      with_author: '0',
      with_date: '0',
      with_reason: '0',
    });
  }, 120_000);

  it('reimportar no duplica ítems ni acepciones y conserva UUIDs y learnability inferida', async () => {
    const first = runPnpm(['content:import', 'phave']);
    expect(first.status, `salida:\n${first.output}`).toBe(0);
    const before = await contentCounts();
    expect(before).toEqual({ items: 150, senses: 288, lists: 1 });

    const itemIdsBefore = (
      await pool.query<{ id: string }>('select id from content.lexical_items order by id')
    ).rows.map((row) => row.id);
    const senseIdsBefore = (
      await pool.query<{ id: string }>('select id from content.lexical_senses order by id')
    ).rows.map((row) => row.id);

    // Simula que el tutor ya infirió la learnability de una acepción (RN-55).
    const source = readPhaveFile();
    const firstVerb = source.verbs[0];
    const firstSense = firstVerb.senses[0];
    expect(firstVerb).toBeDefined();
    expect(firstSense).toBeDefined();
    if (!firstVerb || !firstSense) throw new Error('JSON oficial sin verbos/acepciones');

    const userId = randomUUID();
    const email = `qa-r1-reimport-${randomUUID().slice(0, 8)}@example.test`;
    qaEmails.push(email);
    await pool.query(
      `insert into identity.users (id, email, display_name, status, created_at)
       values ($1, $2, 'QA R1 Reimport', 'active', now())`,
      [userId, email],
    );

    const target = await pool.query<{ id: string }>(
      `update content.lexical_senses
          set learnability = 'idiomatic',
              learnability_set_by = $1,
              learnability_set_at = now(),
              learnability_reason = 'qa reimport check'
        where source_rank = $2 and source_sense_no = $3
        returning id`,
      [userId, firstVerb.rank, firstSense.sense],
    );
    expect(target.rows).toHaveLength(1);
    const learnedSenseId = target.rows[0]?.id;

    const second = runPnpm(['content:import', 'phave']);
    expect(second.status, `salida:\n${second.output}`).toBe(0);

    // Sin duplicados.
    expect(await contentCounts()).toEqual(before);
    const itemIdsAfter = (
      await pool.query<{ id: string }>('select id from content.lexical_items order by id')
    ).rows.map((row) => row.id);
    const senseIdsAfter = (
      await pool.query<{ id: string }>('select id from content.lexical_senses order by id')
    ).rows.map((row) => row.id);
    expect(itemIdsAfter, 'la reimportación no debe cambiar los UUID de los ítems').toEqual(
      itemIdsBefore,
    );
    expect(senseIdsAfter, 'la reimportación no debe cambiar los UUID de las acepciones').toEqual(
      senseIdsBefore,
    );

    // La learnability inferida y su autor se conservan.
    const kept = await pool.query<{
      id: string;
      learnability: string | null;
      learnability_set_by: string | null;
      learnability_reason: string | null;
    }>(
      `select id, learnability, learnability_set_by, learnability_reason
         from content.lexical_senses
        where source_rank = $1 and source_sense_no = $2`,
      [firstVerb.rank, firstSense.sense],
    );
    expect(kept.rows[0]).toMatchObject({
      id: learnedSenseId,
      learnability: 'idiomatic',
      learnability_set_by: userId,
      learnability_reason: 'qa reimport check',
    });
  }, 120_000);

  it('un archivo con una acepción sin definición no importa nada y nombra fila y campo', async () => {
    const source = readPhaveFile();
    const broken = structuredClone(source);
    const firstVerb = broken.verbs[0];
    const firstSense = firstVerb?.senses[0];
    if (!firstVerb || !firstSense) throw new Error('JSON oficial sin verbos/acepciones');
    firstSense.definition = '';
    const file = writeJsonFixture('sin-definicion.json', broken);

    const result = runPnpm(['content:import', 'phave', '--file', file]);
    expect(result.status, `salida:\n${result.output}`).toBe(1);
    expect(result.output).toMatch(
      new RegExp(
        `fila 1 \\(rank ${firstVerb.rank}, sense ${firstSense.sense}\\): campo "definition"`,
      ),
    );
    expect(result.output, 'no debe imprimir la definición del ítem').not.toContain(
      source.verbs[0]?.senses[0]?.definition ?? '',
    );
    expect(await contentCounts()).toEqual({ items: 0, senses: 0, lists: 0 });
  }, 120_000);

  it('un archivo con un rango repetido no importa nada y nombra fila y campo', async () => {
    const source = readPhaveFile();
    const broken = structuredClone(source);
    const firstVerb = broken.verbs[0];
    const secondVerb = broken.verbs[1];
    if (!firstVerb || !secondVerb) throw new Error('JSON oficial sin dos verbos');
    // Duplica el rango del primer verbo en el segundo (misma banda para que el
    // único error sea el rango repetido). Las acepciones siguen siendo 288.
    secondVerb.rank = firstVerb.rank;
    secondVerb.band = firstVerb.band;
    const duplicateRow = firstVerb.senses.length + 1; // 1-based en el archivo aplanado
    const duplicateSense = secondVerb.senses[0];
    if (!duplicateSense) throw new Error('segundo verbo sin acepciones');
    const file = writeJsonFixture('rango-repetido.json', broken);

    const result = runPnpm(['content:import', 'phave', '--file', file]);
    expect(result.status, `salida:\n${result.output}`).toBe(1);
    // El error de rango repetido es del verbo (no de una acepción concreta):
    // `fila N (rank R): campo "rank": duplicate rank R (first used at fila F)`.
    expect(result.output).toMatch(
      new RegExp(
        `fila ${duplicateRow} \\(rank ${firstVerb.rank}\\): campo "rank": duplicate rank ${firstVerb.rank} \\(first used at fila 1\\)`,
      ),
    );
    // La fila nombrada es la de la primera acepción del verbo duplicado.
    expect(duplicateSense.sense).toBeGreaterThanOrEqual(1);
    expect(await contentCounts()).toEqual({ items: 0, senses: 0, lists: 0 });
  }, 120_000);
});

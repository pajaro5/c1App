import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
  acquireR1Lock,
  closeR1Pool,
  countRows,
  makeTempDir,
  pool,
  releaseR1Lock,
  runPnpm,
} from './helpers';

/**
 * H-207 bis · QA externo de `content:images` (CLI real en `c1_test`).
 *
 * - Sin imágenes: exit 0, "0 imágenes locales", no toca BD ni almacenamiento.
 * - Fixture temporal (PNG sintético + `image.alt` en la ficha): convierte a
 *   WebP 512×512, guarda en el adaptador local `<storage>/phave/{id}.webp`,
 *   fija `image.key='phave/{id}.webp'` y `image_status='generated'` sin tocar
 *   `status`; 2.º pase idempotente (`unchanged=1`, no reescribe archivo).
 * - Ficha reportada: `content:import encounters` no quita `reported` ni la
 *   imagen; el CLI la salta (`skippedReported`), no la revive ni la sube.
 *
 * No se toca `content/phave/images` real ni el YAML C-08: la imagen vive en un
 * directorio temporal; la fila de la ficha se restaura y se limpia el catálogo
 * de encounters al terminar (misma línea base que los tests de content).
 * Sin ítems ni claves: los datos de la ficha no se copian a los asserts.
 */

let tmpRoot = '';
let imagesDir = '';
let storeDir = '';
let senseId = '';
let cardId = '';

async function cardRow(): Promise<{
  status: string;
  image_status: string;
  image_key: string | null;
  image_alt: string | null;
}> {
  const { rows } = await pool.query<{
    status: string;
    image_status: string;
    image_key: string | null;
    image_alt: string | null;
  }>('select status, image_status, image_key, image_alt from content.encounter_cards where sense_id = $1', [
    senseId,
  ]);
  const row = rows[0];
  if (!row) throw new Error('La ficha de la prueba no existe');
  return row;
}

beforeAll(async () => {
  await acquireR1Lock();
  // Asegurar PHaVE + C-08 importados en c1_test (los tests de content dejan 0 encounters).
  const phave = await countRows(
    'select count(*) from content.lexical_senses where source_rank is not null',
  );
  if (phave < 288) {
    const imported = runPnpm(['content:import', 'phave']);
    if (imported.status !== 0) throw new Error(`content:import phave falló: ${imported.output.slice(-200)}`);
  }
  const encounters = runPnpm(['content:import', 'encounters']);
  if (encounters.status !== 0) {
    throw new Error(`content:import encounters falló: ${encounters.output.slice(-200)}`);
  }
  expect(await countRows('select count(*) from content.encounter_cards'), '288 fichas C-08').toBe(288);

  const { rows } = await pool.query<{
    sense_id: string;
    source_rank: number;
    source_sense_no: number;
  }>(
    `select ec.sense_id, ls.source_rank, ls.source_sense_no
       from content.encounter_cards ec
       join content.lexical_senses ls on ls.id = ec.sense_id
      where ec.status <> 'reported'
      order by ls.source_rank, ls.source_sense_no
      limit 1`,
  );
  const row = rows[0];
  if (!row) throw new Error('No hay ficha C-08 para la prueba de content:images');
  senseId = row.sense_id;
  cardId = `PHV-${String(row.source_rank).padStart(3, '0')}-${row.source_sense_no}`;

  tmpRoot = makeTempDir('qa-h207bis-cli-');
  imagesDir = path.join(tmpRoot, 'images');
  storeDir = path.join(tmpRoot, 'store');
  fs.mkdirSync(imagesDir, { recursive: true });
  fs.mkdirSync(storeDir, { recursive: true });
});

afterAll(async () => {
  try {
    if (senseId) {
      await pool.query(
        `update content.encounter_cards
            set status = 'unreviewed', image_status = 'pending', image_key = null, image_alt = null
          where sense_id = $1`,
        [senseId],
      );
    }
    await pool.query('delete from content.encounter_cards');
    if (tmpRoot) {
      // Best-effort: en Windows un handle recién cerrado (sharp/CLI) puede
      // retener el temporal; es desechable y no debe tumbar el test.
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        /* temporal desechable */
      }
    }
  } finally {
    await releaseR1Lock();
    await closeR1Pool();
  }
});

describe('H-207 bis · content:images CLI (local, WebP 512, idempotente, reported)', () => {
  it('sin imágenes: exit 0, "0 imágenes locales", no toca la BD ni el almacenamiento', async () => {
    const before = await cardRow();
    const result = runPnpm([
      'content:images',
      '--images-dir',
      imagesDir,
      '--storage-dir',
      storeDir,
    ]);
    expect(result.status, `exit 0 (salida: ${result.output.slice(-300)})`).toBe(0);
    expect(result.output).toMatch(/0 im\S+genes locales/);
    const after = await cardRow();
    expect(after, 'sin imágenes no cambia la ficha').toEqual(before);
    expect(after.image_key, 'image_key sigue null').toBeNull();
    expect(after.image_status, 'image_status sigue pending').toBe('pending');
    expect(fs.existsSync(path.join(storeDir, 'phave')), 'no crea phave/ en storage').toBe(false);
  });

  it('fixture PNG: WebP 512×512 en storage local, image.key/status generados, status intacto; 2.º pase unchanged', async () => {
    // La ficha necesita `image.alt` en BD para que el CLI la considere apta.
    await pool.query("update content.encounter_cards set image_alt = 'Synthetic QA image' where sense_id = $1", [
      senseId,
    ]);
    const pngPath = path.join(imagesDir, `${cardId}.png`);
    await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 90, g: 140, b: 190 } },
    })
      .png()
      .toFile(pngPath);

    const first = runPnpm([
      'content:images',
      '--images-dir',
      imagesDir,
      '--storage-dir',
      storeDir,
    ]);
    expect(first.status, `exit 0 (salida: ${first.output.slice(-400)})`).toBe(0);
    expect(first.output).toMatch(/1 imagen\(es\) local\(es\)/);
    expect(first.output).toMatch(/1 subida\(s\)\/actualizada\(s\)/);
    expect(first.output).toMatch(/0 sin cambios/);
    expect(first.output).toMatch(/0 reportada\(s\)/);
    expect(first.output).toContain('Almacenamiento local');

    const webpPath = path.join(storeDir, 'phave', `${cardId}.webp`);
    expect(fs.existsSync(webpPath), 'archivo WebP en <storage>/phave/{id}.webp').toBe(true);
    const meta = await sharp(webpPath).metadata();
    expect(meta.format, 'formato WebP').toBe('webp');
    expect(meta.width, 'ancho 512').toBe(512);
    expect(meta.height, 'alto 512').toBe(512);
    expect(fs.existsSync(pngPath), 'no toca el PNG de entrada').toBe(true);

    const row = await cardRow();
    expect(row.image_key, 'image.key fijado').toBe(`phave/${cardId}.webp`);
    expect(row.image_status, 'image_status generated').toBe('generated');
    expect(row.status, 'status de la ficha intacto (unreviewed)').toBe('unreviewed');
    expect(row.image_alt, 'alt intacto').toBe('Synthetic QA image');

    // 2.º pase: idempotente; no reescribe archivo ni BD.
    const statBefore = fs.statSync(webpPath);
    const bytesBefore = fs.readFileSync(webpPath);
    const second = runPnpm([
      'content:images',
      '--images-dir',
      imagesDir,
      '--storage-dir',
      storeDir,
    ]);
    expect(second.status, `exit 0 (salida: ${second.output.slice(-400)})`).toBe(0);
    expect(second.output).toMatch(/0 subida\(s\)\/actualizada\(s\)/);
    expect(second.output).toMatch(/1 sin cambios/);
    const statAfter = fs.statSync(webpPath);
    expect(statAfter.size, 'tamaño sin cambios').toBe(statBefore.size);
    expect(statAfter.mtimeMs, 'no reescribe el archivo').toBe(statBefore.mtimeMs);
    expect(fs.readFileSync(webpPath).equals(bytesBefore), 'bytes idénticos').toBe(true);
    expect(await cardRow(), 'BD sin cambios en el 2.º pase').toEqual(row);
  });

  it('reportada + reimport: conserva reported e imagen; el CLI la salta sin revivirla ni subirla', async () => {
    // Marcar la ficha/imagen como reportadas.
    await pool.query(
      "update content.encounter_cards set status = 'reported', image_status = 'reported' where sense_id = $1",
      [senseId],
    );
    const reportedBefore = await cardRow();
    expect(reportedBefore).toMatchObject({
      status: 'reported',
      image_status: 'reported',
      image_key: `phave/${cardId}.webp`,
    });

    // Reimportar C-08 no quita `reported` ni la imagen ya subida.
    const reimport = runPnpm(['content:import', 'encounters']);
    expect(reimport.status, `content:import encounters exit 0 (${reimport.output.slice(-300)})`).toBe(0);
    const afterReimport = await cardRow();
    expect(afterReimport.status, 'reimport no quita reported').toBe('reported');
    expect(afterReimport.image_status, 'reimport conserva image_status reported').toBe('reported');
    expect(afterReimport.image_key, 'reimport conserva image_key').toBe(`phave/${cardId}.webp`);

    // El CLI salta la reportada: no sube ni revive.
    const result = runPnpm([
      'content:images',
      '--images-dir',
      imagesDir,
      '--storage-dir',
      storeDir,
    ]);
    expect(result.status, `exit 0 (salida: ${result.output.slice(-400)})`).toBe(0);
    expect(result.output).toMatch(/0 subida\(s\)\/actualizada\(s\)/);
    expect(result.output).toMatch(/1 reportada\(s\)/);
    const after = await cardRow();
    expect(after, 'la ficha reportada no cambia').toEqual(afterReimport);
    expect(after.status, 'sigue reported').toBe('reported');
    expect(after.image_status, 'imagen sigue reported').toBe('reported');
    expect(after.image_key, 'image_key sigue igual').toBe(`phave/${cardId}.webp`);
    const webpPath = path.join(storeDir, 'phave', `${cardId}.webp`);
    expect(fs.existsSync(webpPath), 'el archivo sigue en storage').toBe(true);
    const meta = await sharp(webpPath).metadata();
    expect(meta.width).toBe(512);
    expect(meta.height).toBe(512);
  });
});

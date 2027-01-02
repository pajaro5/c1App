import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acquireR1Lock,
  closeR1Pool,
  countRows,
  pool,
  releaseR1Lock,
  runPnpm,
} from './helpers';

/**
 * H-207 · C-08 por CLI real contra `c1_test`:
 * - `pnpm content:validate` valida 81 archivos (12 base + 6 bandas C-08 + 2 notificaciones + 4 legales + 3 C-07 + 50 H-410 + 2 H-304 + 1 H-411)
 *   plantillas de notificaciones + avisos de privacidad v1 (registro) y v2
 *   (vigente) EN/ES de H-306/#231 + 3 C-07 de H-305);
 *   (vigente) EN/ES de H-306/#231);
 * - `pnpm content:import encounters` carga las 288 fichas como `unreviewed`
 *   (`source=ai`, `image_status=pending`) y registra la release con
 *   `encounter_cards=288`;
 * - es idempotente: la 2.ª pasada no inserta ni actualiza nada;
 * - una ficha `reported` no se pisa al reimportar (conserva `status` e
 *   `image_status='reported'`).
 *
 * No duplica los fixtures de content-dev (validación/import de casos de error):
 * aquí se prueba el comando real y el estado de la BD. Los datos son
 * estructurales (ids/estados); no se copian ítems ni claves.
 */

describe('H-207 · C-08 content:validate y content:import encounters (CLI real)', () => {
  beforeAll(async () => {
    await acquireR1Lock();
    // `content:import encounters` exige las 288 acepciones PHaVE importadas
    // (`source_rank` no nulo); si solo hay fixtures sueltos, se importa PHaVE.
    const phaveSenses = await countRows(
      'select count(*) from content.lexical_senses where source_rank is not null',
    );
    if (phaveSenses < 288) {
      const imported = runPnpm(['content:import', 'phave']);
      if (imported.status !== 0) throw new Error(`No se pudo importar PHaVE:\n${imported.output}`);
    }
    const encounters = runPnpm(['content:import', 'encounters']);
    if (encounters.status !== 0) {
      throw new Error(`No se pudo importar encounters:\n${encounters.output}`);
    }
  });

  afterAll(async () => {
    try {
      // Restaura el baseline de content-dev tras los tests (0 fichas C-08).
      await pool.query('delete from content.encounter_cards');
    } finally {
      await releaseR1Lock();
      await closeR1Pool();
    }
  });

  it('content:validate valida 95 archivos, incluidas las 6 bandas C-08, los textos legales v1+v2, C-07, H-410, LP3 y meaning-check-v1', () => {
    const result = runPnpm(['content:validate'], { timeoutMs: 180_000 });
    expect(result.status, result.output).toBe(0);
    // H-208: 12 base + 6 bandas C-08 + 2 plantillas de notificaciones (N-L1 y weekly-review).
    // H-306/#231: + avisos de privacidad v1 (registro) y v2 (vigente), EN y ES (content/legal/*).
    expect(result.output).toContain('95 archivo(s) validado(s)');
    expect(result.output).toContain('content/phave/encounters/band-1.yaml');
    expect(result.output).toContain('content/phave/encounters/band-6.yaml');
    expect(result.output).toContain('content/notifications/n-l1-reminder.yaml');
    expect(result.output).toContain('content/notifications/weekly-review.yaml');
    expect(result.output).toContain('content/legal/privacy-notice-v1.md');
    expect(result.output).toContain('content/legal/privacy-notice-v1.es.md');
    expect(result.output).toContain('content/legal/privacy-notice-v2.md');
    expect(result.output).toContain('content/legal/privacy-notice-v2.es.md');
  });

  it('content:import encounters: 288 fichas unreviewed (source ai, image pending), release con encounter_cards=288; reimportar no cambia nada', async () => {
    expect(await countRows('select count(*) from content.encounter_cards')).toBe(288);
    expect(
      await countRows("select count(*) from content.encounter_cards where status <> 'unreviewed'"),
      'C-08 se importa como unreviewed',
    ).toBe(0);
    expect(
      await countRows("select count(*) from content.encounter_cards where source <> 'ai'"),
    ).toBe(0);
    expect(
      await countRows("select count(*) from content.encounter_cards where image_status <> 'pending'"),
      'sin imágenes: image_status pending',
    ).toBe(0);
    // Una fila por acepción PHaVE importada.
    expect(
      await countRows(
        `select count(*) from content.encounter_cards ec
           join content.lexical_senses ls on ls.id = ec.sense_id`,
      ),
    ).toBe(288);
    const release = await pool.query<{ encounter_cards: string | null }>(
      `select summary->>'encounter_cards' as encounter_cards
         from content.content_releases
        order by imported_at desc
        limit 1`,
    );
    expect(Number(release.rows[0]?.encounter_cards), 'release con encounter_cards=288').toBe(288);

    const again = runPnpm(['content:import', 'encounters'], { timeoutMs: 120_000 });
    expect(again.status, again.output).toBe(0);
    expect(again.output).toContain('insertadas 0, actualizadas 0, sin cambios 288');
    expect(await countRows('select count(*) from content.encounter_cards')).toBe(288);
  });

  it('reported no se pisa al reimportar: conserva status e image_status reported', async () => {
    const { rows } = await pool.query<{ sense_id: string }>(
      'select sense_id from content.encounter_cards order by sense_id limit 1',
    );
    const senseId = rows[0]?.sense_id;
    if (!senseId) throw new Error('Sin fichas C-08 para marcar reported');
    await pool.query(
      "update content.encounter_cards set status = 'reported', image_status = 'reported' where sense_id = $1",
      [senseId],
    );
    const again = runPnpm(['content:import', 'encounters'], { timeoutMs: 120_000 });
    expect(again.status, again.output).toBe(0);
    expect(again.output, 'la ficha reportada se conserva').toContain('reportadas conservadas 1');
    expect(
      await countRows(
        "select count(*) from content.encounter_cards where sense_id = $1 and status = 'reported' and image_status = 'reported'",
        [senseId],
      ),
      'status e image_status reported intactos tras reimportar',
    ).toBe(1);
    expect(await countRows('select count(*) from content.encounter_cards')).toBe(288);
  });
});

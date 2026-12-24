import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  audioKeyForCard,
  runContentAudioCli,
  setAudioKeyForCard,
  setCardReported,
  startFakeTts,
  type FakeTts,
} from '../../e2e/helpers/audio-cli';
import {
  acquireR1Lock,
  closeR1Pool,
  countRows,
  makeTempDir,
  pool,
  releaseR1Lock,
  runPnpm,
  testDatabaseUrl,
} from './helpers';

/**
 * H-210 Â· QA externo de `content:audio` con el **CLI real** sobre `c1_test`.
 *
 * - Sin clave / `AI_MODE=fake`: exit 0, mensaje, sin tocar BD ni almacenamiento.
 * - Con HTTP TTS falso (`AI_MODE=real` + `AZURE_SPEECH_ENDPOINT` local): genera
 *   un MP3 no vacÃ­o por ficha, fija `audio_key='phave/{cardId}.mp3'`, manifest
 *   e idempotencia (2.Âº pase sin cambios; `--force` regenera).
 * - `reported`: se salta sin revivir (no llama TTS ni pisa `audio_key`);
 *   `content:import encounters` preserva un `audio_key` ya puesto.
 *
 * No se usa Azure real ni claves reales. No se toca `.data/content-audio` del
 * worktree: el storage es un directorio temporal; las filas se restauran y el
 * catÃ¡logo queda como baseline (0 encounters) al terminar.
 */

interface ChosenCard {
  cardId: string;
}

let tts: FakeTts;
let tmpDir = '';
let cards: ChosenCard[] = [];
let cardIds: string[] = [];

async function selectedCardIds(): Promise<string[]> {
  const { rows } = await pool.query<{ source_rank: number; source_sense_no: number }>(
    `select ls.source_rank, ls.source_sense_no
       from content.encounter_cards ec
       join content.lexical_senses ls on ls.id = ec.sense_id
      where ec.status <> 'reported'
      order by ls.source_rank, ls.source_sense_no
      limit 2`,
  );
  return rows.map((row) => `PHV-${String(row.source_rank).padStart(3, '0')}-${row.source_sense_no}`);
}

beforeAll(async () => {
  await acquireR1Lock();
  const phave = await countRows(
    'select count(*) from content.lexical_senses where source_rank is not null',
  );
  if (phave < 288) {
    const imported = runPnpm(['content:import', 'phave']);
    if (imported.status !== 0) throw new Error(`content:import phave fallÃ³: ${imported.output.slice(-200)}`);
  }
  const encounters = runPnpm(['content:import', 'encounters']);
  if (encounters.status !== 0) {
    throw new Error(`content:import encounters fallÃ³: ${encounters.output.slice(-200)}`);
  }
  expect(await countRows('select count(*) from content.encounter_cards'), '288 fichas').toBe(288);
  cardIds = await selectedCardIds();
  cards = cardIds.map((cardId) => ({ cardId }));
  expect(cards.length, 'dos fichas C-08 para audio').toBe(2);
  for (const id of cardIds) await setAudioKeyForCard(id, null, testDatabaseUrl);
  tmpDir = makeTempDir('qa-h210-audio-');
  tts = await startFakeTts();
});

afterAll(async () => {
  try {
    for (const id of cardIds) {
      await setCardReported(id, false, testDatabaseUrl);
      await setAudioKeyForCard(id, null, testDatabaseUrl);
    }
    await pool.query('delete from content.encounter_cards');
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        /* temporal desechable (Windows) */
      }
    }
    if (tts) await tts.close();
  } finally {
    await releaseR1Lock();
    await closeR1Pool();
  }
});

describe('H-210 Â· content:audio CLI real (TTS falso, idempotencia y reported)', () => {
  it('sin clave / AI_MODE=fake: exit 0, mensaje y sin tocar BD, archivos ni manifest', async () => {
    const result = await runContentAudioCli(['--only', cardIds.join(','), '--storage-dir', tmpDir], {
      AI_MODE: 'fake',
      AZURE_SPEECH_KEY: '',
      AZURE_SPEECH_REGION: '',
      DATABASE_URL: testDatabaseUrl,
    });
    expect(result.status, `exit 0 (${result.output.slice(-300)})`).toBe(0);
    expect(result.output, 'mensaje de content:audio').toMatch(/content:audio/);
    expect(result.output, 'motivo (fake/sin clave)').toMatch(/AI_MODE|fake|clave|Azure|configurad/i);
    expect(fs.readdirSync(tmpDir), 'no crea archivos').toEqual([]);
    expect(tts.calls, 'no llama al TTS').toEqual([]);
    for (const id of cardIds) {
      expect(await audioKeyForCard(id, testDatabaseUrl), `${id}: audio_key intacto`).toBeNull();
    }
    expect(fs.existsSync(path.join(tmpDir, 'manifest.json')), 'no crea manifest').toBe(false);
  });

  it('TTS falso: 2 MP3 no vacÃ­os, audio_key y manifest; 2.Âº pase sin cambios y --force regenera', async () => {
    const env = {
      AI_MODE: 'real',
      AZURE_SPEECH_KEY: 'qa-fake-key',
      AZURE_SPEECH_REGION: 'eastus',
      AZURE_SPEECH_ENDPOINT: tts.endpoint,
      DATABASE_URL: testDatabaseUrl,
    };
    const first = await runContentAudioCli(['--only', cardIds.join(','), '--force', '--storage-dir', tmpDir], env);
    expect(first.status, `exit 0 (${first.output.slice(-300)})`).toBe(0);
    expect(first.output).toMatch(/2 ficha\(s\): 2 generada\(s\)/);
    expect(tts.calls.length, 'una sÃ­ntesis por ficha').toBe(2);
    for (const id of cardIds) {
      expect(await audioKeyForCard(id, testDatabaseUrl), `${id}: audio_key`).toBe(`phave/${id}.mp3`);
      const file = path.join(tmpDir, 'phave', `${id}.mp3`);
      expect(fs.existsSync(file), `${id}: MP3 en storage temporal`).toBe(true);
      const bytes = fs.readFileSync(file);
      expect(bytes.byteLength, `${id}: MP3 no vacÃ­o`).toBeGreaterThan(0);
      expect(bytes.subarray(0, 3).toString('utf8'), `${id}: cabecera ID3 del fake`).toBe('ID3');
    }
    expect(fs.existsSync(path.join(tmpDir, 'manifest.json')), 'manifest creado').toBe(true);

    const second = await runContentAudioCli(['--only', cardIds.join(','), '--storage-dir', tmpDir], env);
    expect(second.status, `exit 0 (${second.output.slice(-300)})`).toBe(0);
    expect(second.output).toMatch(/2 ficha\(s\): 0 generada\(s\), 2 sin cambios/);
    expect(tts.calls.length, 'idempotente: no vuelve a llamar al TTS').toBe(2);
    for (const id of cardIds) {
      expect(await audioKeyForCard(id, testDatabaseUrl), `${id}: audio_key sigue`).toBe(
        `phave/${id}.mp3`,
      );
    }

    const forced = await runContentAudioCli(
      ['--only', cardIds.join(','), '--force', '--storage-dir', tmpDir],
      env,
    );
    expect(forced.status, `exit 0 (${forced.output.slice(-300)})`).toBe(0);
    expect(forced.output).toMatch(/2 ficha\(s\): 2 generada\(s\)/);
    expect(tts.calls.length, '--force regenera las 2').toBe(4);
  });

  it('reported: se salta sin revivir ni pisar audio_key; reimportar encounters preserva audio_key', async () => {
    const [reportedId, otherId] = cardIds;
    if (!reportedId || !otherId) throw new Error('Faltan fichas');
    const env = {
      AI_MODE: 'real',
      AZURE_SPEECH_KEY: 'qa-fake-key',
      AZURE_SPEECH_REGION: 'eastus',
      AZURE_SPEECH_ENDPOINT: tts.endpoint,
      DATABASE_URL: testDatabaseUrl,
    };
    // La ficha 1 ya tiene audio del test anterior; se marca reportada y se
    // fuerza un pase: no debe sintetizarse ni perder su audio_key.
    await setCardReported(reportedId, true, testDatabaseUrl);
    const callsBefore = tts.calls.length;
    const pass = await runContentAudioCli(
      ['--only', cardIds.join(','), '--force', '--storage-dir', tmpDir],
      env,
    );
    expect(pass.status, `exit 0 (${pass.output.slice(-300)})`).toBe(0);
    expect(pass.output, '1 reportada saltada').toMatch(/1 reportada\(s\) saltada\(s\)/);
    expect(pass.output, 'solo se genera la otra').toMatch(/2 ficha\(s\): 1 generada\(s\)/);
    expect(tts.calls.length, 'no se sintetiza la reportada').toBe(callsBefore + 1);
    expect(await audioKeyForCard(reportedId, testDatabaseUrl), 'audio_key de la reportada se conserva').toBe(
      `phave/${reportedId}.mp3`,
    );
    expect(await audioKeyForCard(otherId, testDatabaseUrl)).toBe(`phave/${otherId}.mp3`);

    // Reimportar C-08 (YAML sin audio_key) preserva las claves puestas por el CLI.
    await setCardReported(reportedId, false, testDatabaseUrl);
    const reimport = runPnpm(['content:import', 'encounters']);
    expect(reimport.status, `content:import encounters exit 0 (${reimport.output.slice(-300)})`).toBe(0);
    for (const id of cardIds) {
      expect(await audioKeyForCard(id, testDatabaseUrl), `${id}: reimport conserva audio_key`).toBe(
        `phave/${id}.mp3`,
      );
    }

    // Un pase mÃ¡s sin cambios no llama al TTS.
    const callsBeforeStable = tts.calls.length;
    const stable = await runContentAudioCli(['--only', otherId, '--storage-dir', tmpDir], env);
    expect(stable.status, `exit 0 (${stable.output.slice(-300)})`).toBe(0);
    expect(stable.output).toMatch(/1 ficha\(s\): 0 generada\(s\), 1 sin cambios/);
    expect(tts.calls.length, 'sin cambios no sintetiza').toBe(callsBeforeStable);
  });
});

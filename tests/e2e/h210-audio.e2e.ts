import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  AUDIO_STORAGE_DIR,
  audioFilePath,
  audioKeyForCard,
  runContentAudioCli,
  setAudioKeyForCard,
  startFakeTts,
  type FakeTts,
} from './helpers/audio-cli';
import {
  assertEncountersImported,
  makeReviewItemsNotDue,
  pickMetaphorCards,
  seedCapturedEncounters,
} from './helpers/encounter-db';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';

/**
 * H-210 Â· Audio C-08 en FirstEncounter y `/media/phave/{cardId}.mp3`.
 *
 * Fixture controlada (1 ficha con metÃ¡fora sembrada como `captured`, como en
 * H-207): primero **sin audio** â†’ no hay `#encounter-audio` y `/media/...` es
 * 404. DespuÃ©s se provisiona con el **CLI real** `content:audio` + TTS HTTP
 * falso (`AI_MODE=real` + claves fake + `AZURE_SPEECH_ENDPOINT` local; sin
 * Azure real ni claves de Pablo) en `.data/content-audio` del worktree: el
 * botÃ³n aparece al recargar, al pulsarlo pide `/media/phave/{id}.mp3` (200
 * `audio/mpeg`) y el MP3 se sirve directo; rutas ajenas/traversal â†’ 404. Al
 * quitar el audio (`audio_key=null` + archivo) el botÃ³n desaparece y `/media`
 * vuelve a 404.
 *
 * axe/320â€“1920 con el botÃ³n. Limpieza: `audio_key` a null, `.data/content-audio`
 * se borra si no existÃ­a antes, cuentas e2e; `c1` queda con 288 fichas sin
 * audio ni reportes de prueba.
 */

let tts: FakeTts;
let storageExisted = false;
const trackedCards: string[] = [];
/** H-412 QA: con `c1` audio 288, H-210 debe apartar el audio de la ficha y restaurarlo (no dejar `audio_key` null). */
const originalAudio = new Map<string, { key: string | null; backup: string | null }>();

test.beforeAll(async () => {
  await assertEncountersImported();
  tts = await startFakeTts();
  storageExisted = fs.existsSync(AUDIO_STORAGE_DIR);
});

test.afterAll(async () => {
  for (const cardId of trackedCards) {
    const info = originalAudio.get(cardId);
    if (!info) {
      await setAudioKeyForCard(cardId, null).catch(() => undefined);
      continue;
    }
    await setAudioKeyForCard(cardId, info.key).catch(() => undefined);
    const mp3 = audioFilePath(cardId);
    if (info.backup && fs.existsSync(info.backup)) {
      fs.renameSync(info.backup, mp3);
    }
  }
  if (!storageExisted) {
    try {
      fs.rmSync(AUDIO_STORAGE_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* temporal del worktree (Windows) */
    }
  }
  await cleanupE2eAccounts();
  await tts.close();
});

test.describe('H-210 Â· audio C-08', () => {
  test('sin audio no hay botÃ³n; con content:audio (TTS falso) aparece #encounter-audio, pide /media y suena; /media sirve solo phave/PHV-*.mp3; axe 320â€“1920', async ({
    page,
    request,
  }) => {
    test.setTimeout(240_000);
    const email = await createInvitedAccount('learner', 'h210-audio');
    await completeBlock1ToToday(page, email);
    await makeReviewItemsNotDue(email);
    const chosen = await pickMetaphorCards(1, { email });
    const card = chosen[0];
    if (!card) throw new Error('No hay ficha C-08 con metÃ¡fora para el audio e2e');
    await seedCapturedEncounters(email, chosen);
    // Baseline H-210: sin audio para la ficha elegida. En `c1` con audio 288 se
    // aparta (audio_key + MP3) y se restaura en afterAll; en CI (audio 0) es no-op.
    const originalAudioKey = await audioKeyForCard(card.cardId);
    const originalMp3 = audioFilePath(card.cardId);
    let backupMp3: string | null = null;
    if (fs.existsSync(originalMp3)) {
      backupMp3 = `${originalMp3}.h210bak`;
      fs.renameSync(originalMp3, backupMp3);
    }
    await setAudioKeyForCard(card.cardId, null);
    originalAudio.set(card.cardId, { key: originalAudioKey, backup: backupMp3 });
    trackedCards.push(card.cardId);
    const mediaUrl = `/media/phave/${card.cardId}.mp3`;
    const encounter = page.locator('article.first-encounter');

    // --- Sin audio: sin botÃ³n y /media 404 ---
    await page.goto('/app/practice/session');
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await settleUi(page);
    await expect(encounter).toHaveCount(1);
    await expect(encounter).toHaveAttribute('data-card-id', card.cardId);
    await expect(page.locator('#encounter-audio'), 'sin audio no hay botÃ³n').toHaveCount(0);
    expect((await request.get(mediaUrl)).status(), 'sin audio /media 404').toBe(404);

    // --- Provisionar con CLI real + TTS HTTP falso (datos en c1) ---
    const cli = await runContentAudioCli(['--only', card.cardId, '--force'], {
      AI_MODE: 'real',
      AZURE_SPEECH_KEY: 'qa-fake-key',
      AZURE_SPEECH_REGION: 'eastus',
      AZURE_SPEECH_ENDPOINT: tts.endpoint,
      DATABASE_URL: process.env.DATABASE_URL ?? '',
    });
    expect(cli.status, `content:audio exit 0 (${cli.output.slice(-300)})`).toBe(0);
    expect(cli.output, '1 ficha generada').toMatch(/1 ficha\(s\): 1 generada\(s\)/);
    expect(tts.calls.length, 'TTS falso llamado').toBeGreaterThanOrEqual(1);
    expect(await audioKeyForCard(card.cardId), 'audio_key en c1').toBe(`phave/${card.cardId}.mp3`);
    const mp3Path = audioFilePath(card.cardId);
    expect(fs.existsSync(mp3Path), 'MP3 en .data/content-audio').toBe(true);
    expect(fs.readFileSync(path.join(AUDIO_STORAGE_DIR, 'manifest.json')).byteLength).toBeGreaterThan(0);

    // --- Recargar prÃ¡ctica: el botÃ³n aparece y reproduce pidiendo /media ---
    await page.reload();
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await settleUi(page);
    await expect(encounter).toHaveAttribute('data-card-id', card.cardId);
    const audioButton = page.locator('#encounter-audio');
    await expect(audioButton, 'botÃ³n de audio con audioUrl').toBeVisible();
    await expect(audioButton).toHaveAttribute('aria-label', 'Play pronunciation');
    const audioResponse = page.waitForResponse(
      (response) => response.url().endsWith(mediaUrl) && response.request().method() === 'GET',
      { timeout: 10_000 },
    );
    await audioButton.click();
    const media = await audioResponse;
    expect(media.status(), 'el botÃ³n pide /media/phave/{id}.mp3').toBe(200);
    expect(media.headers()['content-type'] ?? '', 'audio/mpeg').toContain('audio/mpeg');

    // Responsive/axe con el botÃ³n de audio en la ficha.
    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, 'FirstEncounter con audio');
      if (width === 390 || width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `FirstEncounter con audio @${width}`);
      }
    }
    await setViewport(page, 1280);

    // --- /media directo: 200 audio/mpeg con cachÃ© pÃºblica; rutas ajenas 404 ---
    const direct = await request.get(mediaUrl);
    expect(direct.status(), '/media/phave/{id}.mp3 200').toBe(200);
    expect(direct.headers()['content-type'] ?? '', 'audio/mpeg').toContain('audio/mpeg');
    expect(direct.headers()['cache-control'] ?? '', 'cachÃ© pÃºblica del MP3').toContain('max-age=86400');
    const body = await direct.body();
    expect(body.byteLength, 'MP3 servido no vacÃ­o').toBeGreaterThan(0);
    expect(body.subarray(0, 3).toString('utf8'), 'bytes del MP3 local').toBe('ID3');

    const blocked: Array<[string, string]> = [
      ['otra carpeta', '/media/other/PHV-001-1.mp3'],
      ['ficha inexistente', '/media/phave/PHV-999-99.mp3'],
      ['extensiÃ³n ajena', `/media/phave/${card.cardId}.webp`],
      ['traversal codificado', '/media/phave/..%2F..%2Fpackage.json'],
      ['sin prefijo phave', '/media/package.json'],
    ];
    for (const [label, url] of blocked) {
      const res = await request.get(url);
      expect([404, 400], `${label}: ${url} bloqueado`).toContain(res.status());
    }

    // --- Quitar el audio: el botÃ³n desaparece y /media vuelve a 404 ---
    await setAudioKeyForCard(card.cardId, null);
    fs.rmSync(mp3Path, { force: true });
    await page.reload();
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await settleUi(page);
    await expect(encounter).toHaveAttribute('data-card-id', card.cardId);
    await expect(page.locator('#encounter-audio'), 'sin audio vuelve a no haber botÃ³n').toHaveCount(0);
    expect((await request.get(mediaUrl)).status(), 'sin archivo /media 404').toBe(404);
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { createInvitedAccount } from './helpers/accounts';
import {
  answerAndSubmit,
  cleanupH401bis,
  openBlockLX1,
  openReview,
  playListeningOnce,
  postAction,
  REVIEW_EXTRACTS,
  reviewAudio,
  reviewExtract,
  reviewId,
  reviewPlayer,
  waitReviewReady,
  type ReviewExtractId,
} from './helpers/h401bis-flow';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';

/**
 * H-401 bis (#237) · QA e2e del reproductor de Listening **review**
 * (`placement.md` §4.1, `estados-y-copy.md` §4; docs `dc511c4`/`b3ec506`;
 * task-130). Solo review:
 * - por extracto `[data-review-extract][data-extract="LX1|LX3"]` con
 *   `[data-review-player]` (`role=group`, aria `Review player: extract {n}`,
 *   `data-player-state="paused|playing|ended"`, `data-current-ms`,
 *   `data-duration-ms`, `<audio id="listening-review-audio-{id}">`):
 *   `#listening-review-play-{id}` Play↔Pause (aria `Play extract {n}` / `Pause
 *   extract {n}`, sin `aria-pressed`), `#listening-review-start-again-{id}`
 *   “Start again” (0 + reproduce; aria `Start again: extract {n}`),
 *   `#listening-review-seek-{id}` range nativo step 1 s (`aria-label="Position
 *   in extract {n}"`, `aria-valuetext="0:07 of 0:34"`, flechas/Home/End),
 *   `#listening-review-time-{id}` `0:07 / 0:34`, `#listening-review-speed-{id}`
 *   (aria `Playback speed: extract {n}`; 0.75/1/1.25 persistentes por extracto).
 * - Semántica: Play reanuda; Pause conserva; Start again 0+playing y pausa al
 *   otro; seek sonando <duración sigue sonando; pausado/ended + seek <duración
 *   queda pausado en posición (Play reanuda); End/ended → `ended`; suena + End
 *   termina; Play desde ended → 0; velocidad se mantiene y no reinicia/pausa;
 *   un extracto pausa al otro conservando posición/velocidad; ended no
 *   reproduce el otro; sin límite; sin contador/`?/play` en review; metadatos
 *   (`data-duration-ms`/total/seek/Start again) antes de reproducir.
 * - Transcripción visible, respuestas read-only, Continue; directos
 *   `?/answer`/`?/submit`/`?/play` en review → 409 `invalid_state`.
 * - **Bloque intacto**: `#listening-audio` único, sin `#listening-review-*`/
 *   Pause/Start again/barra/velocidad/transcript; máx. 2, 3.ª 409
 *   `no_plays_left`, contador/recarga/offline; H-401 A/B se actualizan solo en
 *   review (nuevos IDs/audio por extracto) y cubren el bloque en regresión.
 *
 * Sin ítems/claves/PII; audio C-02 real local (sin LLM). c1 audio 288 y
 * calibración real (5 runs) intactas; limpieza sesiones/obs/estimates/plan +
 * cuenta e2e.
 */

const CAMPAIGN = 'h401bis';

function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H401BIS_SCREENSHOT_DIR;
  if (!dir) return Promise.resolve();
  fs.mkdirSync(dir, { recursive: true });
  return page
    .screenshot({ path: path.join(dir, `${name}.png`), fullPage: true })
    .then(() => undefined);
}

function secs(min: string, sec: string): number {
  return Number(min) * 60 + Number(sec);
}

async function currentMs(page: Page, id: ReviewExtractId): Promise<number> {
  return Number((await reviewPlayer(page, id).getAttribute('data-current-ms')) ?? 0);
}

async function durationMs(page: Page, id: ReviewExtractId): Promise<number> {
  return Number((await reviewPlayer(page, id).getAttribute('data-duration-ms')) ?? 0);
}

async function seekValue(page: Page, id: ReviewExtractId): Promise<number> {
  return Number(await page.locator(reviewId.seek(id)).inputValue());
}

async function timeText(page: Page, id: ReviewExtractId): Promise<string> {
  return (await page.locator(reviewId.time(id)).innerText()).trim();
}

async function ariaValueText(page: Page, id: ReviewExtractId): Promise<string> {
  return (await page.locator(reviewId.seek(id)).getAttribute('aria-valuetext')) ?? '';
}

/** Comprueba coherencia `data-*` / time / aria-valuetext / range / audio. */
async function expectPlayerConsistent(page: Page, id: ReviewExtractId): Promise<void> {
  const dur = await durationMs(page, id);
  expect(dur, `${id} duración > 0`).toBeGreaterThan(0);
  const cur = await currentMs(page, id);
  const time = await timeText(page, id);
  const match = /^(\d+):(\d{2}) \/ (\d+):(\d{2})$/.exec(time);
  expect(match, `${id} time M:SS / M:SS (${time})`).toBeTruthy();
  const totalSec = secs(match![3]!, match![4]!);
  const curSec = secs(match![1]!, match![2]!);
  expect(totalSec, `${id} total = floor(duración)`).toBe(Math.floor(dur / 1000));
  expect(Math.abs(curSec - Math.floor(cur / 1000)), `${id} actual ≈ data-current-ms`).toBeLessThanOrEqual(1);
  const aria = await ariaValueText(page, id);
  const ariaMatch = /^(\d+):(\d{2}) of (\d+):(\d{2})$/.exec(aria);
  expect(ariaMatch, `${id} aria-valuetext "M:SS of M:SS" (${aria})`).toBeTruthy();
  expect(
    Math.abs(secs(ariaMatch![1]!, ariaMatch![2]!) - curSec),
    `${id} aria actual ≈ current`,
  ).toBeLessThanOrEqual(1);
  expect(secs(ariaMatch![3]!, ariaMatch![4]!), `${id} aria total = total`).toBe(totalSec);
  const max = Number(await page.locator(reviewId.seek(id)).getAttribute('max'));
  expect(Math.abs(max - dur / 1000), `${id} max ≈ duración(s)`).toBeLessThanOrEqual(1);
  expect(
    Math.abs((await seekValue(page, id)) - cur / 1000),
    `${id} value ≈ current(s)`,
  ).toBeLessThanOrEqual(1.6);
  const audio = reviewAudio(page, id);
  const audioTime = await audio.evaluate((el) => (el as HTMLAudioElement).currentTime);
  const audioDur = await audio.evaluate((el) => (el as HTMLAudioElement).duration);
  expect(Math.abs(audioTime * 1000 - cur), `${id} audio.currentTime ≈ data-current-ms`).toBeLessThanOrEqual(1200);
  expect(Math.abs(audioDur * 1000 - dur), `${id} audio.duration ≈ data-duration-ms`).toBeLessThanOrEqual(1000);
}

async function expectTarget44(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  expect(box, `${selector} caja visible`).toBeTruthy();
  expect(box!.height, `${selector} alto ≥44`).toBeGreaterThanOrEqual(44);
  expect(box!.width, `${selector} ancho ≥44`).toBeGreaterThanOrEqual(44);
}

/** Tras `data-player-state=ended`: Play visible; Play/Start again reinician en 0. */
async function expectEnded(page: Page, id: ReviewExtractId): Promise<void> {
  await expect(reviewPlayer(page, id)).toHaveAttribute('data-player-state', 'ended');
  const play = page.locator(reviewId.play(id));
  await expect(play).toHaveText('Play');
  expect((await play.getAttribute('aria-label')) ?? '', 'Play desde ended').toBe(
    `Play extract ${id === 'LX1' ? 1 : 2}`,
  );
  await expect(page.locator(reviewId.seek(id))).toHaveAttribute('data-player-state', 'ended');
  expect(await currentMs(page, id), 'ended en duración').toBeGreaterThanOrEqual((await durationMs(page, id)) - 120);
}

test.describe.configure({ mode: 'serial' });

test.describe('H-401 bis · reproductor de Listening review (Play/Pause, Start again, barra, velocidad y bloque intacto)', () => {
  test('A: Play↔Pause conserva posición; Start again 0+playing; barra/teclado Home/End/flechas y aria-valuetext; velocidad se mantiene; ended→Play 0; sin límite; axe/targets', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-a`);
    try {
      await openReview(page, email, 'easy');
      const playReqs = trackPlayRequests(page);
      const play1 = page.locator(reviewId.play('LX1'));
      const start1 = page.locator(reviewId.startAgain('LX1'));
      const seek1 = page.locator(reviewId.seek('LX1'));
      const time1 = page.locator(reviewId.time('LX1'));
      const speed1 = page.locator(reviewId.speed('LX1'));
      const audio1 = reviewAudio(page, 'LX1');

      // ---------- Metadatos sin Play: duración, total, seek/Start again listos; estado inicial paused ----------
      await waitReviewReady(page);
      await expect(reviewExtract(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('role', 'group');
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute(
        'aria-label',
        'Review player: extract 1',
      );
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-extract', 'LX1');
      await expect(play1).toHaveText('Play');
      await expect(play1).toHaveAttribute('aria-label', 'Play extract 1');
      expect(await play1.getAttribute('aria-pressed'), 'sin aria-pressed').toBeNull();
      await expect(start1).toHaveText('Start again');
      await expect(start1).toHaveAttribute('aria-label', 'Start again: extract 1');
      await expect(start1).toBeEnabled();
      await expect(seek1).toBeEnabled();
      await expect(seek1).toHaveAttribute('aria-label', 'Position in extract 1');
      await expect(seek1).toHaveAttribute('type', 'range');
      await expect(seek1).toHaveAttribute('step', '1');
      await expect(speed1).toHaveAttribute('aria-label', 'Playback speed: extract 1');
      await expect(speed1).toHaveValue('1');
      await expect(time1).toHaveAttribute('aria-live', 'off');
      await expect(time1).toHaveText(/^0:00 \/ \d+:\d{2}$/);
      await expect(seek1).toHaveAttribute('aria-valuetext', /^0:00 of \d+:\d{2}$/);
      await expectPlayerConsistent(page, 'LX1');
      const totalSec1 = Math.floor((await durationMs(page, 'LX1')) / 1000);
      expect(totalSec1, 'LX1 con duración').toBeGreaterThan(5);

      // Targets ≥44: Play, Start again, barra y velocidad.
      await expectTarget44(page, reviewId.play('LX1'));
      await expectTarget44(page, reviewId.startAgain('LX1'));
      await expectTarget44(page, reviewId.seek('LX1'));
      await expectTarget44(page, reviewId.speed('LX1'));

      // ---------- Play → Pause (mismo botón) conserva posición; Play reanuda ----------
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      await expect(reviewExtract(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      await expect(play1).toHaveText('Pause');
      await expect(play1).toHaveAttribute('aria-label', 'Pause extract 1');
      await expect
        .poll(async () => currentMs(page, 'LX1'), { timeout: 8_000, message: 'la posición avanza' })
        .toBeGreaterThan(400);
      await page.waitForTimeout(450);
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      await expect(play1).toHaveText('Play');
      await expect(play1).toHaveAttribute('aria-label', 'Play extract 1');
      const pausedAt = await currentMs(page, 'LX1');
      expect(pausedAt, 'pausa con posición > 0').toBeGreaterThan(300);
      await page.waitForTimeout(350);
      expect(Math.abs((await currentMs(page, 'LX1')) - pausedAt), 'en pausa la posición no avanza').toBeLessThanOrEqual(
        120,
      );
      expect(
        await audio1.evaluate((el) => (el as HTMLAudioElement).paused),
        'audio pausado',
      ).toBe(true);
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      await page.waitForTimeout(350);
      expect(await currentMs(page, 'LX1'), 'reanuda desde la posición pausada').toBeGreaterThanOrEqual(
        pausedAt - 180,
      );
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');

      // ---------- Velocidad 0.75: se mantiene al pausar/reanudar/Start again; no reinicia ni pausa ----------
      const beforeSpeed = await currentMs(page, 'LX1');
      await speed1.selectOption('0.75');
      await expect(speed1).toHaveValue('0.75');
      expect(await audio1.evaluate((el) => (el as HTMLAudioElement).playbackRate), 'rate 0.75').toBe(0.75);
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      expect(Math.abs((await currentMs(page, 'LX1')) - beforeSpeed), 'cambiar velocidad no reinicia').toBeLessThanOrEqual(
        120,
      );
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      expect(await audio1.evaluate((el) => (el as HTMLAudioElement).playbackRate), 'rate 0.75 al reanudar').toBe(0.75);
      await page.waitForTimeout(300);
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      expect(await audio1.evaluate((el) => (el as HTMLAudioElement).playbackRate), 'rate 0.75 tras pausar').toBe(0.75);

      await start1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      await expect(play1).toHaveText('Pause');
      await expect
        .poll(async () => currentMs(page, 'LX1'), { timeout: 3_000, message: 'Start again vuelve a 0' })
        .toBeLessThan(900);
      expect(await audio1.evaluate((el) => (el as HTMLAudioElement).playbackRate), 'Start again conserva 0.75').toBe(
        0.75,
      );
      await page.waitForTimeout(300);
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      await speed1.selectOption('1.25');
      await expect(speed1).toHaveValue('1.25');
      expect(await audio1.evaluate((el) => (el as HTMLAudioElement).playbackRate), 'rate 1.25').toBe(1.25);
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      expect(await audio1.evaluate((el) => (el as HTMLAudioElement).playbackRate), 'rate 1.25 al reanudar').toBe(1.25);
      await page.waitForTimeout(250);
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');

      // ---------- Barra: teclado Home/ArrowRight/ArrowLeft/End; aria-valuetext/tiempo ----------
      await seek1.focus();
      await expect(seek1).toBeFocused();
      await seek1.press('Home');
      await expect.poll(async () => currentMs(page, 'LX1'), { timeout: 4_000, message: 'Home → 0' }).toBeLessThan(150);
      await expect(seek1).toHaveAttribute('aria-valuetext', /^0:00 of \d+:\d{2}$/);
      await expect(time1).toHaveText(/^0:00 \/ \d+:\d{2}$/);
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      await seek1.press('ArrowRight');
      await expect.poll(async () => currentMs(page, 'LX1'), { timeout: 4_000, message: '→ +1 s' }).toBeGreaterThanOrEqual(
        900,
      );
      await expect(seek1).toHaveAttribute('aria-valuetext', /^0:01 of \d+:\d{2}$/);
      await expect(time1).toHaveText(/^0:01 \/ \d+:\d{2}$/);
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      await seek1.press('ArrowLeft');
      await expect.poll(async () => currentMs(page, 'LX1'), { timeout: 4_000, message: '← −1 s' }).toBeLessThan(250);
      await seek1.press('ArrowRight');
      await seek1.press('ArrowRight');
      await expect.poll(async () => currentMs(page, 'LX1'), { timeout: 4_000, message: '→→ 2 s' }).toBeGreaterThanOrEqual(
        1_900,
      );
      await expectPlayerConsistent(page, 'LX1');
      await seek1.press('End');
      await expectEnded(page, 'LX1');
      await expect(seek1).toHaveAttribute('aria-valuetext', /^\d+:\d{2} of \d+:\d{2}$/);
      await expect(time1).toHaveText(/^\d+:\d{2} \/ \d+:\d{2}$/);
      const totalText = await timeText(page, 'LX1');
      const [curEnd, totalEnd] = totalText.split(' / ');
      expect(curEnd, 'End: actual = total').toBe(totalEnd);
      expect((await audio1.evaluate((el) => (el as HTMLAudioElement).playbackRate)), 'ended conserva 1.25').toBe(1.25);

      // Play desde ended → 0 y playing, velocidad 1.25 conservada.
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      await expect
        .poll(async () => currentMs(page, 'LX1'), { timeout: 3_000, message: 'Play desde ended → 0' })
        .toBeLessThan(1_000);
      expect(await audio1.evaluate((el) => (el as HTMLAudioElement).playbackRate), 'Play desde ended conserva 1.25').toBe(
        1.25,
      );
      await page.waitForTimeout(220);

      // ---------- Suena + seek < fin sigue sonando; suena + End termina/pausa ----------
      await seek1.press('Home');
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      await expect.poll(async () => currentMs(page, 'LX1'), { timeout: 3_000, message: 'Home mientras suena → 0' }).toBeLessThan(
        800,
      );
      // H-238: el reloj del audio headless no siempre avanza 260 ms exactos tras
      // el seek (a veces 208/228 ms). En vez de un timeout fijo, esperamos a que
      // la posición supere 300 ms: sigue sonando y avanza tras el seek < fin.
      await expect
        .poll(async () => currentMs(page, 'LX1'), {
          timeout: 10_000,
          message: 'sigue sonando tras seek < fin',
        })
        .toBeGreaterThan(300);
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      await seek1.press('End');
      await expectEnded(page, 'LX1');

      // ---------- Start again desde ended → 0 + playing; conserva velocidad ----------
      await start1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      await expect
        .poll(async () => currentMs(page, 'LX1'), { timeout: 3_000, message: 'Start again desde ended → 0' })
        .toBeLessThan(900);
      expect(await audio1.evaluate((el) => (el as HTMLAudioElement).playbackRate), 'Start again conserva 1.25').toBe(1.25);
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');

      // ---------- Final natural: seek cerca del final + Play → ended; Play → 0 ----------
      await seek1.press('End');
      await expectEnded(page, 'LX1');
      await seek1.press('ArrowLeft');
      await expect
        .poll(async () => currentMs(page, 'LX1'), { timeout: 4_000, message: 'End−1 s' })
        .toBeGreaterThanOrEqual((await durationMs(page, 'LX1')) - 1_600);
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'ended', { timeout: 8_000 });
      await expectEnded(page, 'LX1');
      await play1.click();
      await expect
        .poll(async () => currentMs(page, 'LX1'), { timeout: 3_000, message: 'Play tras final natural → 0' })
        .toBeLessThan(1_100);
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');

      // ---------- Sin límite: varias reproducciones/Start again sin deshabilitar ni 409; sin ?/play/contador ----------
      for (let index = 0; index < 4; index += 1) {
        await start1.click();
        await page.waitForTimeout(120);
      }
      await expect(start1).toBeEnabled();
      await expect(play1).toBeEnabled();
      await expect(play1).toHaveText('Pause');
      await expect(page.locator('#listening-audio-error')).toHaveCount(0);
      await expect(page.locator('#listening-plays-left')).toHaveCount(0);
      await expect(page.locator('#listening-audio')).toHaveCount(0);
      expect(playReqs(), 'review no llama a ?/play').toBe(0);
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');

      // ---------- axe/targets/scroll ----------
      await setViewport(page, 1280);
      await maybeShot(page, 'h401bis-review-1280');
      await expectNoAxeViolations(page, 'H-401 bis review @1280');
      for (const width of [390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-401 bis review @${width}`);
      }
      await setViewport(page, 390);
      await maybeShot(page, 'h401bis-review-390');
      await expectNoAxeViolations(page, 'H-401 bis review @390');
      await setViewport(page, 1280);
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupH401bis(email).catch(() => undefined);
    }
  });

  test('B: dos extractos — Play/Start again pausa al otro conservando posición/velocidad; velocidades independientes; ended no auto-reproduce; read-only/Continue; directos 409; axe 390/1280/1920 y 320 sin scroll', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-b`);
    try {
      await openReview(page, email, 'easy');
      const playReqs = trackPlayRequests(page);
      const play1 = page.locator(reviewId.play('LX1'));
      const play2 = page.locator(reviewId.play('LX3'));
      const start1 = page.locator(reviewId.startAgain('LX1'));
      const seek1 = page.locator(reviewId.seek('LX1'));
      const seek2 = page.locator(reviewId.seek('LX3'));
      const speed1 = page.locator(reviewId.speed('LX1'));
      const speed2 = page.locator(reviewId.speed('LX3'));
      const audio1 = reviewAudio(page, 'LX1');
      const audio2 = reviewAudio(page, 'LX3');

      // ---------- Review read-only: transcripciones visibles, 6 preguntas/24 radios disabled, Continue ----------
      await expect(page.locator('#placement-review')).toBeVisible();
      await expect(page.locator('[data-review-extract]')).toHaveCount(2);
      await expect(reviewExtract(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      await expect(reviewExtract(page, 'LX3')).toHaveAttribute('data-player-state', 'paused');
      await expect(reviewPlayer(page, 'LX3')).toHaveAttribute(
        'aria-label',
        'Review player: extract 2',
      );
      await expect(play2).toHaveAttribute('aria-label', 'Play extract 2');
      await expect(page.locator(reviewId.startAgain('LX3'))).toHaveAttribute(
        'aria-label',
        'Start again: extract 2',
      );
      await expect(seek2).toHaveAttribute('aria-label', 'Position in extract 2');
      await expect(speed2).toHaveAttribute('aria-label', 'Playback speed: extract 2');
      await expect(page.locator('#listening-transcript')).toBeVisible();
      await expect(page.locator('#listening-transcript-2')).toBeVisible();
      expect((await page.locator('#listening-transcript').innerText()).trim().length, 'transcript 1').toBeGreaterThan(20);
      expect((await page.locator('#listening-transcript-2').innerText()).trim().length, 'transcript 2').toBeGreaterThan(20);
      expect(await page.locator('#placement-review details').count(), 'sin <details>').toBe(0);
      await expect(page.locator('#placement-review fieldset[data-item-id]')).toHaveCount(6);
      const radios = page.locator('#placement-review fieldset[data-item-id] input[type="radio"]');
      expect(await radios.count(), '6×4 radios read-only').toBe(24);
      for (let index = 0; index < 24; index += 1) await expect(radios.nth(index)).toBeDisabled();
      expect(await page.locator('#placement-review fieldset[data-item-id] input[type="radio"]:checked').count()).toBe(6);
      expect(
        await page.locator('#placement-review #stage2-pause, #placement-review #listening-submit').count(),
        'sin Pause/Submit de bloque en review',
      ).toBe(0);
      const continueLink = page.locator('#placement-continue-block3');
      await expect(continueLink).toHaveText('Continue to Block 3');
      await expect(continueLink).toHaveAttribute('href', '/app/placement/writing');
      await expect(page.locator('#listening-plays-left')).toHaveCount(0);
      await expect(page.locator('#listening-audio')).toHaveCount(0);

      // ---------- Velocidades independientes (0.75 LX1 / 1.25 LX3) ----------
      await speed1.selectOption('0.75');
      await speed2.selectOption('1.25');
      expect(await audio1.evaluate((el) => (el as HTMLAudioElement).playbackRate), 'LX1 rate 0.75').toBe(0.75);
      expect(await audio2.evaluate((el) => (el as HTMLAudioElement).playbackRate), 'LX3 rate 1.25').toBe(1.25);

      // ---------- Reproducir LX1 y luego LX3: LX1 se pausa conservando posición; LX3 suena ----------
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      await expect.poll(async () => currentMs(page, 'LX1'), { timeout: 8_000 }).toBeGreaterThan(450);
      const pos1 = await currentMs(page, 'LX1');
      await play2.click();
      await expect(reviewPlayer(page, 'LX3')).toHaveAttribute('data-player-state', 'playing');
      await expect(reviewExtract(page, 'LX3')).toHaveAttribute('data-player-state', 'playing');
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      await expect(reviewExtract(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      await expect(page.locator(reviewId.play('LX1'))).toHaveText('Play');
      await expect(page.locator(reviewId.play('LX1'))).toHaveAttribute('aria-label', 'Play extract 1');
      const pos1After = await currentMs(page, 'LX1');
      expect(pos1After, 'LX1 conserva posición al pausarse').toBeGreaterThanOrEqual(pos1 - 250);
      expect(await audio1.evaluate((el) => (el as HTMLAudioElement).paused), 'audio LX1 pausado').toBe(true);
      expect(await audio2.evaluate((el) => (el as HTMLAudioElement).paused), 'audio LX3 sonando').toBe(false);
      await expect.poll(async () => currentMs(page, 'LX3'), { timeout: 8_000 }).toBeGreaterThan(400);
      const pos3 = await currentMs(page, 'LX3');

      // ---------- Play LX1 pausa LX3 conservando su posición; una sola fuente activa ----------
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      await expect(reviewPlayer(page, 'LX3')).toHaveAttribute('data-player-state', 'paused');
      await expect(page.locator(reviewId.play('LX3'))).toHaveText('Play');
      const pos3After = await currentMs(page, 'LX3');
      expect(pos3After, 'LX3 conserva posición al pausarse').toBeGreaterThanOrEqual(pos3 - 250);
      expect(await audio2.evaluate((el) => (el as HTMLAudioElement).paused), 'audio LX3 pausado').toBe(true);
      const playingCount = await page
        .locator('[data-review-extract][data-player-state="playing"]')
        .count();
      expect(playingCount, 'un solo extracto suena a la vez').toBe(1);
      await page.waitForTimeout(300);

      // ---------- ended de LX1 no auto-reproduce LX3; Start again en LX1 pausa LX3 ----------
      await seek1.focus();
      await seek1.press('End');
      await expectEnded(page, 'LX1');
      await expect(reviewPlayer(page, 'LX3')).toHaveAttribute('data-player-state', 'paused');
      expect(await audio2.evaluate((el) => (el as HTMLAudioElement).paused), 'ended no reproduce el otro').toBe(true);
      await start1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      await expect(reviewPlayer(page, 'LX3')).toHaveAttribute('data-player-state', 'paused');
      expect(await audio1.evaluate((el) => (el as HTMLAudioElement).playbackRate), 'LX1 conserva 0.75').toBe(0.75);
      expect(await audio2.evaluate((el) => (el as HTMLAudioElement).playbackRate), 'LX3 conserva 1.25').toBe(1.25);
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');

      // ---------- Directos ?/answer, ?/submit, ?/play en review → 409 invalid_state; sin ?/play ----------
      const reviewItemId = (await page.locator('#placement-review fieldset[data-item-id]').first().getAttribute('data-item-id')) ?? '';
      expect(reviewItemId, 'itemId real del DOM').not.toBe('');
      for (const [label, target, form] of [
        ['?/answer', '/app/placement/listening?/answer', { extractId: 'LX1', itemId: reviewItemId, option: '1' }],
        ['?/submit', '/app/placement/listening?/submit', { extractId: 'LX3' }],
        ['?/play', '/app/placement/listening?/play', { extractId: 'LX1' }],
      ] as const) {
        const result = await postAction(page, target, { ...form });
        expect(result.status, `${label} en review → 409`).toBe(409);
        expect(result.text, `${label} invalid_state`).toContain('invalid_state');
      }
      expect(playReqs(), 'review no llama a ?/play').toBe(0);

      // ---------- axe 390/1280/1920; 320/390/768/1280/1920 sin scroll; targets ----------
      await setViewport(page, 1280);
      await maybeShot(page, 'h401bis-review-two-1280');
      await expectNoAxeViolations(page, 'H-401 bis review dos extractos @1280');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await expectNoHorizontalOverflow(page, width, `H-401 bis review dos extractos @${width}`);
      }
      await setViewport(page, 1920);
      await maybeShot(page, 'h401bis-review-1920');
      await expectNoAxeViolations(page, 'H-401 bis review dos extractos @1920');
      await setViewport(page, 390);
      await expectNoAxeViolations(page, 'H-401 bis review dos extractos @390');
      await maybeShot(page, 'h401bis-review-two-390');
      for (const id of REVIEW_EXTRACTS) {
        await expectTarget44(page, reviewId.play(id));
        await expectTarget44(page, reviewId.startAgain(id));
        await expectTarget44(page, reviewId.seek(id));
        await expectTarget44(page, reviewId.speed(id));
      }
      await setViewport(page, 1280);
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupH401bis(email).catch(() => undefined);
    }
  });

  test('C: recarga conserva transcripción/respuestas/velocidad y vuelve a paused/0; directos 409; Continue; bloque intacto (sin controles de review, 2 plays, 3.ª 409, contador/recarga/offline)', async ({
    browser,
  }) => {
    test.setTimeout(600_000);
    const contexts: BrowserContext[] = [];
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    const playReqs = trackPlayRequests(page);
    const email = await createInvitedAccount('learner', `${CAMPAIGN}-c`);
    try {
      // ---------- Bloque LX1: sin controles de review; offline no consume; 2 plays; 3.ª 409; contador/recarga ----------
      await openBlockLX1(page, email);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'block');
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-extract', 'LX1');
      await expect(page.locator('#listening-audio')).toHaveText('Play extract');
      await expect(page.locator('#listening-audio')).toHaveAttribute('data-plays-left', '2');
      await expect(page.locator('#listening-plays-left')).toHaveText(/Plays left: 2/);
      await expect(page.locator('#listening-transcript')).toHaveCount(0);
      for (const selector of [
        '#placement-review',
        '[data-review-player]',
        '[data-review-extract]',
        '#listening-review-play-LX1',
        '#listening-review-start-again-LX1',
        '#listening-review-seek-LX1',
        '#listening-review-time-LX1',
        '#listening-review-speed-LX1',
      ]) {
        await expect(page.locator(selector), `bloque sin ${selector}`).toHaveCount(0);
      }
      // No hay botón Pause/Start again en el bloque (solo `#listening-audio` como audio).
      expect(await page.locator('#placement-listening button').filter({ hasText: /paus|start again/i }).count()).toBe(0);
      // Offline: no llama a ?/play, no consume, aviso + Try again; contador sigue 2.
      await ctx.setOffline(true);
      await page.waitForTimeout(200);
      await page.locator('#listening-audio').click();
      await expect(page.locator('#listening-audio-error')).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('#listening-audio-error')).toContainText('Audio needs a connection.');
      await expect(page.locator('#listening-audio-retry')).toHaveText('Try again');
      await expect(page.locator('#listening-audio')).toHaveAttribute('data-plays-left', '2');
      await expect(page.locator('#listening-plays-left')).toHaveText(/Plays left: 2/);
      await ctx.setOffline(false);
      await page.waitForTimeout(250);
      await page.reload();
      await ready(page);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'block');
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-extract', 'LX1');
      await expect(page.locator('#listening-audio')).toHaveText('Play extract');

      // 2 reproducciones; botón deshabilitado/No plays left; 3.ª directa 409 no_plays_left.
      await playListeningOnce(page, 1);
      await expect(page.locator('#listening-audio')).toHaveText('Play again');
      await playListeningOnce(page, 0);
      await expect(page.locator('#listening-audio')).toBeDisabled();
      await expect(page.locator('#listening-audio')).toHaveText('No plays left');
      await expect(page.locator('#listening-plays-left')).toHaveAttribute('data-plays-left', '0');
      const third = await postAction(page, '/app/placement/listening?/play', { extractId: 'LX1' });
      expect(third.status, '3.ª ?/play → 409').toBe(409);
      expect(third.text, 'no_plays_left').toContain('no_plays_left');
      expect(await page.locator('[data-review-player]').count(), 'sin player en bloque').toBe(0);

      // Recarga en bloque: contador/estado intactos, sin review/controles nuevos.
      await page.reload();
      await ready(page);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'block');
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-extract', 'LX1');
      await expect(page.locator('#listening-audio')).toBeDisabled();
      await expect(page.locator('#listening-audio')).toHaveText('No plays left');
      await expect(page.locator('#listening-plays-left')).toHaveAttribute('data-plays-left', '0');
      await expect(page.locator('#placement-review')).toHaveCount(0);
      for (const selector of [
        '[data-review-player]',
        '#listening-review-play-LX1',
        '#listening-review-seek-LX1',
        '#listening-review-speed-LX1',
      ]) {
        await expect(page.locator(selector), `bloque recargado sin ${selector}`).toHaveCount(0);
      }

      // ---------- LX1 → LX3 → review (desde el bloque real) ----------
      await answerAndSubmit(page, 'LX3');
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-extract', 'LX3');
      await expect(page.locator('#listening-audio')).toHaveText('Play extract');
      await answerAndSubmit(page, 'review');
      await waitReviewReady(page);
      await expect(page.locator('#placement-review')).toBeVisible();
      await expect(page.locator('#listening-review-status')).toHaveText('Block 2 saved.');
      const playCountAtReview = playReqs();
      expect(playCountAtReview, 'solo los 2 plays del bloque antes de review').toBe(2);
      await expect(page.locator('#placement-review fieldset[data-item-id]')).toHaveCount(6);
      expect(
        await page.locator('#placement-review fieldset[data-item-id] input[type="radio"]:disabled').count(),
      ).toBe(24);
      expect(
        await page.locator('#placement-review fieldset[data-item-id] input[type="radio"]:checked').count(),
      ).toBe(6);

      // Velocidades distintas, pausa/posición y recarga → persisten; player vuelve a paused/0.
      const speed1 = page.locator(reviewId.speed('LX1'));
      const speed2 = page.locator(reviewId.speed('LX3'));
      await speed1.selectOption('0.75');
      await speed2.selectOption('1.25');
      const play1 = page.locator(reviewId.play('LX1'));
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'playing');
      await expect.poll(async () => currentMs(page, 'LX1'), { timeout: 8_000 }).toBeGreaterThan(500);
      await play1.click();
      await expect(reviewPlayer(page, 'LX1')).toHaveAttribute('data-player-state', 'paused');
      expect(await currentMs(page, 'LX1'), 'posición pausada > 0').toBeGreaterThan(400);
      const transcript1 = (await page.locator('#listening-transcript').innerText()).trim();
      await page.reload();
      await ready(page);
      await waitReviewReady(page);
      await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'review');
      await expect(page.locator('#placement-review')).toBeVisible();
      await expect(page.locator('#listening-transcript')).toContainText(transcript1.slice(0, 24));
      await expect(page.locator('#listening-transcript-2')).toBeVisible();
      expect(
        await page.locator('#placement-review fieldset[data-item-id] input[type="radio"]:disabled').count(),
      ).toBe(24);
      expect(
        await page.locator('#placement-review fieldset[data-item-id] input[type="radio"]:checked').count(),
      ).toBe(6);
      await expect(page.locator(reviewId.speed('LX1')), 'velocidad LX1 persiste').toHaveValue('0.75');
      await expect(page.locator(reviewId.speed('LX3')), 'velocidad LX3 persiste').toHaveValue('1.25');
      expect(await reviewAudio(page, 'LX1').evaluate((el) => (el as HTMLAudioElement).playbackRate), 'rate LX1 tras recarga').toBe(
        0.75,
      );
      expect(await reviewAudio(page, 'LX3').evaluate((el) => (el as HTMLAudioElement).playbackRate), 'rate LX3 tras recarga').toBe(
        1.25,
      );
      // Recarga: estado inicial paused/0 (no auto-play), sin ?/play ni contador.
      for (const id of REVIEW_EXTRACTS) {
        await expect(reviewPlayer(page, id)).toHaveAttribute('data-player-state', 'paused');
        expect(await currentMs(page, id), `${id} en 0 tras recarga`).toBeLessThan(200);
        await expect(page.locator(reviewId.play(id))).toHaveText('Play');
      }
      expect(playReqs(), 'recarga/entrada en review no llama a ?/play').toBe(playCountAtReview);
      await expect(page.locator('#listening-plays-left')).toHaveCount(0);
      await expect(page.locator('#listening-audio')).toHaveCount(0);

      // Directos en review → 409; Continue sigue disponible.
      const reviewItemId = (await page.locator('#placement-review fieldset[data-item-id]').first().getAttribute('data-item-id')) ?? '';
      expect(reviewItemId, 'itemId real del DOM').not.toBe('');
      for (const [label, target, form] of [
        ['?/answer', '/app/placement/listening?/answer', { extractId: 'LX1', itemId: reviewItemId, option: '1' }],
        ['?/submit', '/app/placement/listening?/submit', { extractId: 'LX3' }],
        ['?/play', '/app/placement/listening?/play', { extractId: 'LX3' }],
      ] as const) {
        const result = await postAction(page, target, { ...form });
        expect(result.status, `${label} en review → 409`).toBe(409);
        expect(result.text).toContain('invalid_state');
      }
      const continueLink = page.locator('#placement-continue-block3');
      await expect(continueLink).toHaveText('Continue to Block 3');
      await expect(continueLink).toHaveAttribute('href', '/app/placement/writing');
      await expect(continueLink).toBeVisible();
      await expectNoAxeViolations(page, 'H-401 bis review recargada @1280');
      await maybeShot(page, 'h401bis-review-reloaded-1280');
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      await cleanupH401bis(email).catch(() => undefined);
    }
  });
});

/** `ready` local para no importar el helper de H-402 solo por esto. */
async function ready(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(120);
}

/** Cuenta peticiones a `?/play` de esta página (debe ser 0 en review). */
function trackPlayRequests(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (request.url().includes('?/play')) count += 1;
  });
  return () => count;
}

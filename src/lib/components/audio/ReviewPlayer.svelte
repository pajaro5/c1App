<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import {
    dataAudioUrlToBlobUrl,
    formatAudioTime,
    isDataAudioUrl,
    type ReviewPlayerState
  } from '$lib/client/audio';

  // H-401 bis (#237) · reproductor reutilizable de review para Listening.
  // Un solo botón Play↔Pause (reanuda donde estaba), Start again (0 + reproduce),
  // barra de posición accesible (input range, ±1 s/Home/End), tiempo actual/total,
  // velocidad persistida por extracto y sin reiniciar al cambiarla. El padre
  // coordina `activeId` para que reproducir un extracto pause al otro; el bloque
  // evaluado de H-401 no usa este componente (sigue con máximo 2 y sin pausa).
  interface Labels {
    play: string;
    pause: string;
    startAgain: string;
    playbackSpeed: string;
    speed075: string;
    speed1: string;
    speed125: string;
    seekThrough: string;
    reviewPlayer: string;
  }

  interface Props {
    /** Data URL de audio del extracto (solo review; no viaja en el load). */
    src: string | null;
    /** Id lógico del extracto para coordinar pausa/velocidad y sufijo de IDs. */
    extractId: string;
    /** Posición 1-based para nombres accesibles (“extract 1”/“extract 2”). */
    index?: number;
    /** Id del extracto que está sonando (o null); los demás se pausan. */
    activeId?: string | null;
    idPrefix?: string;
    speedIdPrefix?: string;
    storageKey?: string;
    /** Cambia para reintentar la carga del audio tras un error. */
    retryToken?: number;
    labels: Labels;
    /**
     * H-801: máximo de reproducciones nuevas (pausar/reanudar no consume).
     * Sin valor, el reproductor no limita (H-321/H-401 review).
     */
    maxPlays?: number;
    /** H-801: avisa de reproducciones usadas/restantes para pintar el contador. */
    onPlaysChange?: (used: number, remaining: number) => void;
    onActivate?: (extractId: string) => void;
    onStateChange?: (
      extractId: string,
      state: ReviewPlayerState,
      currentMs: number,
      durationMs: number
    ) => void;
    onError?: (extractId: string) => void;
  }

  let {
    src,
    extractId,
    index = 1,
    activeId = null,
    idPrefix = 'listening-review',
    speedIdPrefix = 'listening-review-speed',
    storageKey = 'c1.listening.reviewSpeeds',
    retryToken = 0,
    labels,
    maxPlays,
    onPlaysChange,
    onActivate,
    onStateChange,
    onError
  }: Props = $props();

  // H-401 bis · los IDs llevan el sufijo del extracto (`-LX1`/`-LX3`), no `-2`.
  const suffix = $derived(`-${extractId}`);
  const ids = $derived({
    play: `${idPrefix}-play${suffix}`,
    startAgain: `${idPrefix}-start-again${suffix}`,
    seek: `${idPrefix}-seek${suffix}`,
    time: `${idPrefix}-time${suffix}`,
    audio: `${idPrefix}-audio${suffix}`,
    speed: `${speedIdPrefix}${suffix}`
  });

  let audioEl = $state<HTMLAudioElement | null>(null);
  let playerState = $state<ReviewPlayerState>('paused');
  let currentMs = $state(0);
  let durationMs = $state(0);
  let speed = $state(1);
  let playsUsed = $state(0);
  // El blob NO es estado reactivo: si el efecto de carga lo leyera como
  // dependencia, `releaseBlob()` al reejecutarse revocaría el blob vivo y
  // dejaría el <audio> sin fuente (bucle de blobs/NO_SOURCE).
  let blobUrl: string | null = null;
  let mounted = false;

  function emit(): void {
    if (!mounted) return;
    // Las lecturas de estado para el callback no deben convertirse en
    // dependencias del efecto que llama a `emit` (solo src/extractId/retryToken).
    untrack(() => {
      onStateChange?.(extractId, playerState, currentMs, durationMs);
    });
  }

  function releaseBlob(): void {
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      blobUrl = null;
    }
  }

  function readSpeed(): number {
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (!raw) return 1;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const value = parsed[extractId];
      return value === 0.75 || value === 1 || value === 1.25 ? value : 1;
    } catch {
      return 1;
    }
  }

  function writeSpeed(value: number): void {
    try {
      const raw = sessionStorage.getItem(storageKey);
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      parsed[extractId] = value;
      sessionStorage.setItem(storageKey, JSON.stringify(parsed));
    } catch {
      // Sin sessionStorage la velocidad sigue aplicándose en esta vista.
    }
  }

  function applySpeed(): void {
    if (audioEl) audioEl.playbackRate = speed;
  }

  function emitSafe(): void {
    emit();
  }

  onMount(() => {
    mounted = true;
    speed = readSpeed();
    applySpeed();
    emitSafe();
    return () => {
      mounted = false;
    };
  });

  onDestroy(() => {
    mounted = false;
    releaseBlob();
  });

  // Carga el audio del extracto como blob URL (CSP `media-src 'self' blob:`);
  // al cambiar de fuente/extracto se revoca el blob anterior y se vuelve a
  // `paused` en 0. La velocidad se lee sin rastrear para que cambiarla no
  // recree el audio ni reinicie la posición.
  $effect(() => {
    const source = src;
    const key = extractId;
    void key;
    void retryToken;
    releaseBlob();
    playerState = 'paused';
    currentMs = 0;
    durationMs = 0;
    playsUsed = 0;
    if (maxPlays !== undefined) {
      untrack(() => onPlaysChange?.(0, maxPlays));
    }
    const player = audioEl;
    if (!player) {
      emitSafe();
      return;
    }
    player.pause();
    player.removeAttribute('src');
    player.load();
    if (source && isDataAudioUrl(source)) {
      blobUrl = dataAudioUrlToBlobUrl(source);
      if (blobUrl) {
        player.src = blobUrl;
        // La velocidad no es dependencia del efecto: cambiarla no recrea el
        // audio ni reinicia la posición.
        player.playbackRate = untrack(() => speed);
        player.load();
      }
    }
    emitSafe();
  });

  // Un solo extracto suena a la vez: si el padre activa otro, este se pausa
  // conservando la posición (no se reinicia).
  $effect(() => {
    const active = activeId;
    if (active !== null && active !== extractId && playerState === 'playing') {
      audioEl?.pause();
    }
  });

  function canStartNewPlay(): boolean {
    return maxPlays === undefined || playsUsed < maxPlays;
  }

  function isAtEnd(): boolean {
    const player = audioEl;
    return (
      playerState === 'ended' ||
      (durationMs > 0 && currentMs >= durationMs - 20) ||
      Boolean(player?.ended)
    );
  }

  function isResuming(): boolean {
    return playerState === 'paused' && currentMs > 50 && !isAtEnd();
  }

  function playDisabled(): boolean {
    if (!src) return true;
    if (playerState === 'playing') return false;
    return !isResuming() && !canStartNewPlay();
  }

  function startAgainDisabled(): boolean {
    return !src || durationMs <= 0 || !canStartNewPlay();
  }

  /** Cuenta una reproducción nueva (no pausa/reanudación); false si agotó el tope. */
  function countNewPlay(): boolean {
    if (maxPlays === undefined) return true;
    if (playsUsed >= maxPlays) return false;
    playsUsed += 1;
    onPlaysChange?.(playsUsed, Math.max(0, maxPlays - playsUsed));
    return true;
  }

  function togglePlay(): void {
    const player = audioEl;
    if (!player) return;
    if (playerState === 'playing') {
      player.pause();
      return;
    }
    const resuming = isResuming();
    if (!resuming) {
      if (isAtEnd()) {
        player.currentTime = 0;
        currentMs = 0;
      }
      if (!countNewPlay()) return;
    }
    onActivate?.(extractId);
    player.playbackRate = speed;
    void player.play().catch(() => {
      if (playerState !== 'playing') playerState = 'paused';
      emitSafe();
      onError?.(extractId);
    });
  }

  function startAgain(): void {
    const player = audioEl;
    if (!player) return;
    if (!countNewPlay()) return;
    onActivate?.(extractId);
    player.currentTime = 0;
    currentMs = 0;
    player.playbackRate = speed;
    void player.play().catch(() => {
      if (playerState !== 'playing') playerState = 'paused';
      emitSafe();
      onError?.(extractId);
    });
  }

  function onPlayEvent(): void {
    playerState = 'playing';
    onActivate?.(extractId);
    emitSafe();
  }

  function onPauseEvent(): void {
    const player = audioEl;
    const atEnd =
      player !== null &&
      ((durationMs > 0 && currentMs >= durationMs - 20) || Math.abs(player.currentTime - (durationMs / 1000)) < 0.03);
    if (player?.ended || atEnd) {
      playerState = 'ended';
      currentMs = durationMs;
    } else if (playerState === 'playing') {
      playerState = 'paused';
    }
    emitSafe();
  }

  function onEndedEvent(): void {
    const player = audioEl;
    playerState = 'ended';
    currentMs = durationMs || (player ? Math.round(player.duration * 1000) : 0);
    emitSafe();
  }

  function onTimeUpdateEvent(): void {
    const player = audioEl;
    if (!player) return;
    if (!Number.isFinite(player.duration)) return;
    if (durationMs === 0 && player.duration > 0) {
      durationMs = Math.round(player.duration * 1000);
    }
    currentMs = Math.round(player.currentTime * 1000);
    if (player.ended) {
      playerState = 'ended';
      currentMs = durationMs;
    }
    emitSafe();
  }

  function onMetadataEvent(): void {
    const player = audioEl;
    if (!player) return;
    if (Number.isFinite(player.duration) && player.duration > 0) {
      durationMs = Math.round(player.duration * 1000);
      if (currentMs > durationMs) currentMs = durationMs;
    }
    player.playbackRate = speed;
    emitSafe();
  }

  // Si el estudiante (o un test) mueve el audio directo al final, el estado
  // pasa a `ended` también cuando está pausado; Play reinicia desde 0.
  function onSeekedEvent(): void {
    const player = audioEl;
    if (!player) return;
    const atEnd =
      durationMs > 0 &&
      (player.ended || currentMs >= durationMs - 20 || player.currentTime >= player.duration - 0.02);
    if (atEnd) {
      playerState = 'ended';
      currentMs = durationMs;
      if (!player.paused) player.pause();
    } else if (playerState === 'ended') {
      playerState = 'paused';
    }
    emitSafe();
  }

  function onSeekInput(event: Event & { currentTarget: HTMLInputElement }): void {
    const player = audioEl;
    if (!player) return;
    const value = Number(event.currentTarget.value);
    const max = Number(event.currentTarget.max);
    const durationSec = durationMs / 1000;
    // `max` de la barra es floor(duración) con step=1; End/valor máximo (p. ej.
    // 34 s en un audio de 34,188 s) significa final: estado `ended`, posición
    // en la duración real y Play reinicia en 0.
    if (max >= 0 && value >= max) {
      if (!player.paused) player.pause();
      player.currentTime = durationSec;
      playerState = 'ended';
      currentMs = durationMs;
      emitSafe();
      return;
    }
    const clamped = Math.max(0, Math.min(durationSec, value));
    player.currentTime = clamped;
    currentMs = Math.round(clamped * 1000);
    if (playerState === 'ended') playerState = 'paused';
    emitSafe();
  }

  function onAudioError(): void {
    playerState = 'paused';
    emitSafe();
    onError?.(extractId);
  }

  function onSpeedChange(event: Event & { currentTarget: HTMLSelectElement }): void {
    const next = Number(event.currentTarget.value);
    const safe = next === 0.75 || next === 1.25 ? next : 1;
    speed = safe;
    writeSpeed(safe);
    // Cambiar la velocidad no reinicia la posición ni corta la reproducción.
    applySpeed();
  }

  const timeText = $derived(`${formatAudioTime(currentMs)} / ${formatAudioTime(durationMs)}`);
  // `max` = floor(duración) con step=1; el valor mostrado nunca supera `max`
  // (al final, 34/34 aunque la duración real sea 34,188 s).
  const seekMax = $derived(durationMs > 0 ? Math.floor(durationMs / 1000) : 0);
  const seekValue = $derived(
    seekMax > 0 ? Math.min(seekMax, currentMs / 1000) : 0
  );
  // Nombres accesibles del contrato: “Play extract 1” / “Pause extract 1”,
  // “Start again: extract 1”, “Position in extract 1”, “Playback speed: extract 1”.
  const ariaName = $derived(`extract ${index}`);
  const groupAria = $derived(`${labels.reviewPlayer}: ${ariaName}`);
  const playAria = $derived(
    `${playerState === 'playing' ? labels.pause : labels.play} ${ariaName}`
  );
  const startAgainAria = $derived(`${labels.startAgain}: ${ariaName}`);
  const seekAria = $derived(`${labels.seekThrough} ${ariaName}`);
  const speedAria = $derived(`${labels.playbackSpeed}: ${ariaName}`);
  const seekValueText = $derived(
    `${formatAudioTime(currentMs)} of ${formatAudioTime(durationMs)}`
  );
</script>

<div
  class={['review-player', playerState === 'playing' ? 'review-player--playing' : '']
    .filter(Boolean)
    .join(' ')}
  data-review-player
  data-player-state={playerState}
  data-extract={extractId}
  data-current-ms={currentMs}
  data-duration-ms={durationMs}
  data-plays-used={maxPlays === undefined ? undefined : playsUsed}
  data-plays-left={maxPlays === undefined ? undefined : Math.max(0, maxPlays - playsUsed)}
  role="group"
  aria-label={groupAria}
>
  <audio
    bind:this={audioEl}
    id={ids.audio}
    class="visually-hidden"
    preload="metadata"
    onplay={onPlayEvent}
    onpause={onPauseEvent}
    onended={onEndedEvent}
    ontimeupdate={onTimeUpdateEvent}
    onloadedmetadata={onMetadataEvent}
    ondurationchange={onMetadataEvent}
    onseeked={onSeekedEvent}
    onerror={onAudioError}
  ></audio>

  <div class="review-player__controls">
    <Button
      id={ids.play}
      type="button"
      variant="secondary"
      aria-label={playAria}
      data-player-state={playerState}
      data-extract={extractId}
      disabled={playDisabled()}
      onclick={togglePlay}
    >
      <span class="review-player__icon" aria-hidden="true">
        {#if playerState === 'playing'}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" focusable="false">
            <rect x="6" y="5" width="4" height="14" rx="1"></rect>
            <rect x="14" y="5" width="4" height="14" rx="1"></rect>
          </svg>
        {:else}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" focusable="false">
            <path d="M8 5v14l11-7z"></path>
          </svg>
        {/if}
      </span>
      <span>{playerState === 'playing' ? labels.pause : labels.play}</span>
    </Button>
    <Button
      id={ids.startAgain}
      type="button"
      variant="ghost"
      aria-label={startAgainAria}
      data-extract={extractId}
      disabled={startAgainDisabled()}
      onclick={startAgain}
    >
      <span class="review-player__icon" aria-hidden="true">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          focusable="false"
        >
          <path d="M4 12a8 8 0 1 0 2.3-5.7"></path>
          <path d="M4 5v4h4"></path>
        </svg>
      </span>
      <span>{labels.startAgain}</span>
    </Button>
    <span
      class="review-player__time"
      id={ids.time}
      data-current-ms={currentMs}
      data-duration-ms={durationMs}
      aria-live="off"
    >
      {timeText}
    </span>
  </div>

  <input
    class="review-player__seek"
    id={ids.seek}
    type="range"
    min="0"
    max={seekMax}
    step="1"
    value={seekValue}
    aria-label={seekAria}
    aria-valuetext={seekValueText}
    data-current-ms={currentMs}
    data-duration-ms={durationMs}
    data-player-state={playerState}
    disabled={!src || durationMs <= 0}
    oninput={onSeekInput}
  />

  <label class="review-player__speed-label" for={ids.speed}>
    {labels.playbackSpeed}
    <select
      id={ids.speed}
      class="review-player__speed"
      aria-label={speedAria}
      data-extract={extractId}
      data-speed={String(speed)}
      value={String(speed)}
      onchange={onSpeedChange}
    >
      <option value="0.75">{labels.speed075}</option>
      <option value="1">{labels.speed1}</option>
      <option value="1.25">{labels.speed125}</option>
    </select>
  </label>
</div>

<style>
  .review-player {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .review-player__controls {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-items: center;
  }

  .review-player__icon {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
  }

  .review-player__time {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    padding-inline: var(--space-2);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
    line-height: var(--leading-snug);
    white-space: nowrap;
  }

  .review-player__seek {
    inline-size: 100%;
    min-block-size: var(--target-min);
    margin: 0;
    accent-color: var(--color-primary);
    cursor: pointer;
  }

  .review-player__seek:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .review-player__seek:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  .review-player__speed-label {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .review-player__speed {
    min-block-size: var(--target-min);
    padding-inline: var(--space-2);
    border: var(--border-width-strong) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-sm);
  }

  .review-player__speed:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }
</style>

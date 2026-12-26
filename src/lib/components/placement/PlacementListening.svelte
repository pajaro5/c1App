<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import {
    extractTitle,
    isDataAudioUrl,
    type ListeningExtract,
    type ListeningItem,
    type ListeningView
  } from '$lib/client/placement-block2';

  // H-401 · PlacementListening (LX1 y LX3). Bloque: un extracto a la vez, audio
  // máximo 2 veces (servidor; `#listening-audio` es el único botón de audio),
  // respuestas autoguardadas con `?/answer` y entrega por extracto con
  // `?/submit`; sin transcripción ni velocidad. Review: misma ruta con
  // `data-state="review"`, transcripción visible, `Play again` sin límite,
  // velocidad 0.75/1/1.25, respuestas read-only y `Block 2 saved.`.
  let { view, errorCode = null }: { view: ListeningView; errorCode?: string | null } = $props();

  const c = copy.placement.listening;
  const isReview = $derived(view.state === 'review');
  const extract = $derived<ListeningExtract | null>(
    view.extracts[view.currentIndex] ?? view.extracts[0] ?? null
  );
  const extractNumber = $derived(view.currentIndex + 1);
  const totalExtracts = $derived(view.extracts.length || 1);
  const extractKey = $derived(`${view.state}:${extract?.id ?? ''}`);

  let playsLeft = $state<number>(untrack(() => extract?.playsLeft ?? 2));
  let answers = $state<Record<string, string>>(untrack(() => ({ ...(extract?.answers ?? {}) })));
  let blockAudioUrl = $state<string | null>(untrack(() => (view.state === 'block' ? (extract?.audioUrl ?? null) : null)));
  let lastKey = '';
  let audioEl = $state<HTMLAudioElement | null>(null);
  let reviewAudio = $state<HTMLAudioElement | null>(null);
  // La CSP de H-209 permite `media-src 'self' blob:` (no `data:`). El servidor
  // entrega el audio como data URL (solo en `?/play`/review, H-401); aquí se
  // convierte a blob URL para que el navegador pueda reproducirlo sin ampliar
  // la CSP.
  let blockAudioBlobUrl: string | null = null;
  const reviewAudioBlobUrls = new SvelteMap<string, string>();

  function dataAudioUrlToBlobUrl(dataUrl: string): string | null {
    if (!isDataAudioUrl(dataUrl)) return null;
    try {
      const comma = dataUrl.indexOf(',');
      if (comma < 0) return null;
      const meta = dataUrl.slice(0, comma);
      if (!/;base64$/i.test(meta)) return null;
      const mime = /^data:([^;,]+)/i.exec(meta)?.[1] ?? 'audio/mpeg';
      const binary = atob(dataUrl.slice(comma + 1));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: mime }));
    } catch {
      return null;
    }
  }

  function releaseBlockAudio(): void {
    if (blockAudioBlobUrl) {
      URL.revokeObjectURL(blockAudioBlobUrl);
      blockAudioBlobUrl = null;
    }
  }

  function releaseReviewAudio(): void {
    for (const url of reviewAudioBlobUrls.values()) URL.revokeObjectURL(url);
    reviewAudioBlobUrls.clear();
  }

  onDestroy(() => {
    releaseBlockAudio();
    releaseReviewAudio();
  });

  // Al cambiar de extracto/estado se reinician contador, respuestas y audio
  // local; en review el audio viene del load y no consume reproducciones.
  $effect(() => {
    const key = extractKey;
    if (key !== lastKey) {
      lastKey = key;
      playsLeft = extract?.playsLeft ?? 2;
      answers = { ...(extract?.answers ?? {}) };
      blockAudioUrl = view.state === 'block' ? (extract?.audioUrl ?? null) : null;
      releaseBlockAudio();
      releaseReviewAudio();
      answerError = null;
      submitError = null;
      audioError = null;
      savingCount = 0;
      lastSaved = false;
      submitting = false;
      if (view.state === 'block') {
        void tick().then(() => {
          document.getElementById('placement-listening-title')?.focus();
        });
      } else {
        void tick().then(() => {
          document.getElementById('placement-review-title')?.focus();
        });
      }
    }
  });

  let playing = $state(false);
  let audioError = $state<string | null>(null);
  let savingCount = $state(0);
  let lastSaved = $state(false);
  let answerError = $state<string | null>(null);
  let submitError = $state<string | null>(null);
  let submitting = $state(false);
  let reviewSpeeds = $state<Record<string, number>>({});
  let playingReviewId = $state<string | null>(null);

  // La velocidad de review sobrevive la recarga (H-401 §4: “Recargar en review
  // mantiene transcripción, respuestas y velocidad”); es preferencia de sesión
  // del navegador, sin PII ni servidor.
  const REVIEW_SPEEDS_KEY = 'c1.h401.listening.reviewSpeeds';
  onMount(() => {
    try {
      const raw = sessionStorage.getItem(REVIEW_SPEEDS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const next: Record<string, number> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (value === 0.75 || value === 1 || value === 1.25) next[key] = value;
      }
      if (Object.keys(next).length > 0) reviewSpeeds = next;
    } catch {
      // Sin sessionStorage (modo privado) se queda en 1×.
    }
  });

  const playLabel = $derived.by(() => {
    if (playsLeft <= 0) return c.noPlays;
    if (playsLeft >= 2) return c.playFirst;
    return c.playAgain;
  });
  const playsText = $derived.by(() => {
    if (playsLeft <= 0) return c.noPlaysLeft;
    if (playsLeft === 1) return c.onePlayLeft;
    return formatMessage(c.playsLeft, { n: playsLeft });
  });
  const statusText = $derived.by(() => {
    if (savingCount > 0) return c.savingAnswer;
    if (lastSaved) return c.savedAnswer;
    return '';
  });
  const errorText = $derived.by(() => answerError ?? submitError ?? errorCodeText(errorCode));
  const canSubmit = $derived(savingCount === 0 && !submitting);

  function errorCodeText(code: string | null): string | null {
    if (!code) return null;
    return c.errors.generic;
  }

  function focusById(id: string) {
    void tick().then(() => {
      document.getElementById(id)?.focus();
    });
  }

  function playAudio(): void {
    if (!blockAudioUrl) return;
    const blobUrl = dataAudioUrlToBlobUrl(blockAudioUrl);
    if (!blobUrl) {
      audioError = c.errors.audioGeneric;
      focusById('listening-audio-error');
      return;
    }
    releaseBlockAudio();
    blockAudioBlobUrl = blobUrl;
    void tick().then(() => {
      const player = audioEl;
      if (!player) return;
      player.src = blobUrl;
      void player.play().catch(() => {
        audioError = c.errors.audioGeneric;
        focusById('listening-audio-error');
      });
    });
  }

  // `?/play`: si no hay red no se llama (no consume reproducción); en éxito
  // llega `audioUrl` data URL y `playsLeft`; 3.ª → 409 `no_plays_left`.
  const submitPlay: SubmitFunction = ({ cancel }) => {
    if (playing || playsLeft <= 0 || !extract) {
      cancel();
      return;
    }
    audioError = null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      cancel();
      audioError = c.offline;
      focusById('listening-audio-error');
      return;
    }
    playing = true;
    return async ({ result, update }) => {
      try {
        if (result.type === 'success') {
          const data = (result.data ?? {}) as {
            audioUrl?: unknown;
            playsLeft?: unknown;
          };
          const url = typeof data.audioUrl === 'string' ? data.audioUrl : null;
          if (typeof data.playsLeft === 'number') {
            playsLeft = Math.max(0, Math.min(2, Math.trunc(data.playsLeft)));
          }
          if (url && isDataAudioUrl(url)) {
            blockAudioUrl = url;
            playAudio();
          } else {
            audioError = c.errors.audioGeneric;
            focusById('listening-audio-error');
          }
          void update;
        } else if (result.type === 'failure') {
          const data = (result.data ?? {}) as { error?: unknown; playsLeft?: unknown };
          const code = typeof data.error === 'string' ? data.error : '';
          if (typeof data.playsLeft === 'number') {
            playsLeft = Math.max(0, Math.min(2, Math.trunc(data.playsLeft)));
          }
          if (code === 'no_plays_left' || code === 'play_limit') {
            playsLeft = 0;
          } else {
            audioError = c.errors.audioGeneric;
            focusById('listening-audio-error');
          }
        } else {
          audioError =
            typeof navigator !== 'undefined' && navigator.onLine === false
              ? c.offline
              : c.errors.audioGeneric;
          focusById('listening-audio-error');
        }
      } finally {
        playing = false;
      }
    };
  };

  const playForm = enhancedForm(submitPlay);

  function setAnswer(itemId: string, value: string) {
    answers = { ...answers, [itemId]: value };
    answerError = null;
    lastSaved = false;
  }

  // `?/answer`: autoguarda al marcar una opción; JSON `{saved:true,answer}`.
  const submitAnswer: SubmitFunction = ({ cancel, formData }) => {
    if (!extract) {
      cancel();
      return;
    }
    answerError = null;
    lastSaved = false;
    savingCount += 1;
    formData.set('extractId', extract.id);
    return async ({ result }) => {
      try {
        if (result.type === 'success') {
          lastSaved = true;
        } else {
          answerError = c.answerError;
          focusById('listening-error');
        }
      } finally {
        savingCount = Math.max(0, savingCount - 1);
      }
    };
  };
  const answerForm = enhancedForm(submitAnswer);

  const submitExtract: SubmitFunction = ({ cancel, formData }) => {
    if (!extract || submitting || savingCount > 0) {
      cancel();
      return;
    }
    submitError = null;
    answerError = null;
    submitting = true;
    formData.set('extractId', extract.id);
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          submitError = c.submitError;
          await update({ reset: false });
          focusById('listening-error');
        } else if (result.type === 'error') {
          // Fallo de red: no se pierde lo marcado; se puede reintentar.
          submitError = c.submitError;
          focusById('listening-error');
        } else {
          // El 303 vuelve a la MISMA ruta (extracto 2 / review): `update()`
          // solo no recarga el load; `invalidateAll()` trae el estado nuevo.
          await update();
          await invalidateAll();
        }
      } finally {
        submitting = false;
      }
    };
  };
  const submitForm = enhancedForm(submitExtract);

  function reviewSpeed(extractId: string): number {
    return reviewSpeeds[extractId] ?? 1;
  }

  function playReview(item: ListeningExtract): void {
    const url = item.audioUrl;
    if (!url || !isDataAudioUrl(url)) return;
    const player = reviewAudio;
    if (!player) return;
    const previous = reviewAudioBlobUrls.get(item.id);
    if (previous) URL.revokeObjectURL(previous);
    const blobUrl = dataAudioUrlToBlobUrl(url);
    if (!blobUrl) return;
    reviewAudioBlobUrls.set(item.id, blobUrl);
    audioError = null;
    const speed = reviewSpeed(item.id);
    player.src = blobUrl;
    player.playbackRate = speed;
    playingReviewId = item.id;
    void player.play().catch(() => {
      playingReviewId = null;
      audioError = c.errors.audioGeneric;
      focusById('listening-audio-error');
    });
    player.onended = () => {
      playingReviewId = null;
    };
  }

  function setReviewSpeed(item: ListeningExtract, raw: string): void {
    const speed = Number(raw);
    const safe = speed === 0.75 || speed === 1.25 ? speed : 1;
    reviewSpeeds = { ...reviewSpeeds, [item.id]: safe };
    try {
      sessionStorage.setItem(REVIEW_SPEEDS_KEY, JSON.stringify(reviewSpeeds));
    } catch {
      // Sin sessionStorage la velocidad sigue aplicándose en esta vista.
    }
    if (playingReviewId === item.id && reviewAudio) reviewAudio.playbackRate = safe;
  }

  function firstAnswer(extractItem: ListeningExtract | null, item: ListeningItem): string {
    if (!extractItem) return '';
    return extractItem.answers[item.id] ?? '';
  }
</script>

<AppShell variant="focus" wide="reading">
  {#snippet topbar()}
    <Link href={resolve('/app')} standalone>{c.back}</Link>
    {#if !isReview && view.extracts.length > 0}
      <span class="listening__topbar">
        {formatMessage(c.extractCount, { current: extractNumber, total: totalExtracts })}
      </span>
    {/if}
  {/snippet}

  {#if isReview}
    <div
      class="listening listening--review"
      id="placement-listening"
      data-state="review"
      data-current-extract={view.progress.current}
      data-extract={view.currentExtract}
    >
      <header class="listening__header">
        <ExamTag label={c.eyebrow} />
        <h1 id="placement-review-title" tabindex="-1">{c.reviewTitle}</h1>
        <p class="listening__intro">{c.reviewIntro}</p>
      </header>

      <div id="placement-review" class="listening__review">
        <p class="listening__saved" id="listening-review-status" role="status">
          {c.reviewSaved}
        </p>

        {#if errorText}
          <div id="listening-error" role="alert" tabindex="-1" class="listening__error">
            <Alert tone="error">{errorText}</Alert>
          </div>
        {/if}

        {#if audioError}
          <div id="listening-audio-error" role="alert" tabindex="-1" class="listening__error">
            <Alert tone="error">{audioError}</Alert>
          </div>
        {/if}

        <audio bind:this={reviewAudio} preload="none" class="visually-hidden"></audio>

        {#each view.extracts as item, index (item.id)}
          <section
            class="listening__card"
            data-review-extract
            data-extract={item.id}
            aria-labelledby={`review-extract-${item.id}`}
          >
            <h2 class="listening__extract-title" id={`review-extract-${item.id}`}>
              {extractTitle(item, index)}
            </h2>

            <div class="listening__transcript">
              <h3 class="listening__h3">{c.transcriptTitle}</h3>
              <p
                class="listening__transcript-text"
                id={index === 0 ? 'listening-transcript' : `listening-transcript-${index + 1}`}
              >
                {item.transcript ?? ''}
              </p>
            </div>

            <div class="listening__audio-row">
              <Button
                id={index === 0 ? 'listening-play-again' : `listening-play-again-${index + 1}`}
                type="button"
                variant="secondary"
                data-extract={item.id}
                onclick={() => playReview(item)}
              >
                {c.playAgain}
              </Button>
              <label class="listening__speed-label" for={index === 0 ? 'listening-speed' : `listening-speed-${index + 1}`}>
                {c.playbackSpeed}
                <select
                  id={index === 0 ? 'listening-speed' : `listening-speed-${index + 1}`}
                  class="listening__speed"
                  aria-label={c.playbackSpeed}
                  data-extract={item.id}
                  value={String(reviewSpeed(item.id))}
                  onchange={(event) => setReviewSpeed(item, event.currentTarget.value)}
                >
                  <option value="0.75">{c.speed075}</option>
                  <option value="1">{c.speed1}</option>
                  <option value="1.25">{c.speed125}</option>
                </select>
              </label>
            </div>

            <div class="listening__answers" data-review-answers>
              <h3 class="listening__h3">{c.readOnly}</h3>
              {#each item.items as q (q.id)}
                <fieldset class="listening__question" data-item-id={q.id}>
                  <legend class="listening__prompt">{q.prompt}</legend>
                  <div class="listening__options">
                    {#each q.options as option, optionIndex (optionIndex)}
                      <label class="option option--readonly" for={`review-${item.id}-${q.id}-${optionIndex}`}>
                        <input
                          id={`review-${item.id}-${q.id}-${optionIndex}`}
                          type="radio"
                          name={`review-${item.id}-${q.id}`}
                          value={String(optionIndex)}
                          checked={firstAnswer(item, q) === String(optionIndex)}
                          disabled
                        />
                        <span class="option__text">{option}</span>
                      </label>
                    {/each}
                  </div>
                </fieldset>
              {/each}
            </div>
          </section>
        {/each}

        <div class="listening__continue">
          <Link
            id="placement-continue-block3"
            href={resolve('/app/placement/writing' as '/app')}
            standalone
          >
            {c.continueBlock3}
          </Link>
        </div>
      </div>
    </div>
  {:else}
    <div
      class="listening"
      id="placement-listening"
      data-state="block"
      data-current-extract={view.progress.current}
      data-extract={extract?.id ?? ''}
      data-plays-left={playsLeft}
      data-plays-used={Math.max(0, 2 - playsLeft)}
    >
      {#if extract}
        <div
          class="listening__progress"
          id="listening-progress"
          role="progressbar"
          aria-label={c.progressLabel}
          aria-valuemin={1}
          aria-valuemax={totalExtracts}
          aria-valuenow={extractNumber}
        >
          {#each view.extracts as entry, index (entry.id)}
            <span
              class={[index < extractNumber - 1 ? 'on' : '', index === extractNumber - 1 ? 'now' : '']
                .filter(Boolean)
                .join(' ')}
              aria-hidden="true"
            ></span>
          {/each}
        </div>

        <header class="listening__header">
          <ExamTag label={c.eyebrow} />
          <h1 id="placement-listening-title" tabindex="-1">{c.title}</h1>
          <p class="listening__intro">{c.intro}</p>
        </header>

        <section class="listening__card" aria-labelledby="listening-extract-title">
          <div class="listening__extract-head">
            <h2 class="listening__extract-title" id="listening-extract-title">
              {extractTitle(extract, extractNumber - 1)}
            </h2>
            <span class="listening__count">
              {formatMessage(c.extractCount, { current: extractNumber, total: totalExtracts })}
            </span>
          </div>

          <audio bind:this={audioEl} preload="none" class="visually-hidden"></audio>

          <form class="listening__audio-form" id="listening-audio-form" method="POST" action="?/play" {@attach playForm} novalidate>
            <input type="hidden" name="extractId" value={extract.id} />
            <div class="listening__audio-row">
              <Button
                id="listening-audio"
                type="submit"
                variant="secondary"
                loading={playing}
                disabled={playsLeft <= 0 || playing}
                data-plays-left={playsLeft}
              >
                {playLabel}
              </Button>
              <span
                class="listening__plays"
                id="listening-plays-left"
                role="status"
                aria-live="polite"
                data-plays-left={playsLeft}
              >
                {playsText}
              </span>
            </div>
            {#if audioError}
              <div id="listening-audio-error" role="alert" tabindex="-1" class="listening__error">
                <Alert tone="error">{audioError}</Alert>
              </div>
              <Button id="listening-audio-retry" type="submit" variant="secondary">
                {c.tryAgain}
              </Button>
            {/if}
          </form>

          <p class="listening__note">{c.note}</p>

          {#if errorText}
            <div id="listening-error" role="alert" tabindex="-1" class="listening__error">
              <Alert tone="error">{errorText}</Alert>
            </div>
          {/if}

          <div class="listening__questions">
            {#each extract.items as q (q.id)}
              <fieldset class="listening__question" data-item-id={q.id}>
                <legend class="listening__prompt">{q.prompt}</legend>
                <form
                  class="listening__question-form"
                  method="POST"
                  action="?/answer"
                  {@attach answerForm}
                  novalidate
                >
                  <input type="hidden" name="extractId" value={extract.id} />
                  <input type="hidden" name="itemId" value={q.id} />
                  <input type="hidden" name="answer" value={answers[q.id] ?? ''} />
                  <div class="listening__options">
                    {#each q.options as option, optionIndex (optionIndex)}
                      <label class="option" for={`listen-${q.id}-${optionIndex}`}>
                        <input
                          id={`listen-${q.id}-${optionIndex}`}
                          type="radio"
                          name="option"
                          value={String(optionIndex)}
                          checked={answers[q.id] === String(optionIndex)}
                          onchange={(event) => {
                            const form = event.currentTarget.form;
                            setAnswer(q.id, String(optionIndex));
                            void tick().then(() => form?.requestSubmit());
                          }}
                        />
                        <span class="option__text">{option}</span>
                      </label>
                    {/each}
                  </div>
                </form>
              </fieldset>
            {/each}
          </div>

          <form class="listening__submit-form" id="listening-submit-form" method="POST" action="?/submit" {@attach submitForm} novalidate>
            <input type="hidden" name="extractId" value={extract.id} />
            <Button
              id="listening-submit"
              type="submit"
              fullWidth
              loading={submitting}
              disabled={!canSubmit}
            >
              {c.submit}
            </Button>
          </form>
          <p class="listening__saving" id="listening-status" role="status" aria-live="polite">
            {statusText}
          </p>
        </section>
      {:else}
        <Alert tone="error">{copy.placement.errors.generic}</Alert>
        <div><Link href={resolve('/app')} standalone>{c.back}</Link></div>
      {/if}
    </div>
  {/if}
</AppShell>

<style>
  .listening {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .listening__topbar {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .listening__progress {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    gap: 6px;
  }

  .listening__progress span {
    block-size: 6px;
    border-radius: 3px;
    background: var(--color-border);
  }

  .listening__progress span.on {
    background: var(--color-primary);
  }

  .listening__progress span.now {
    background: var(--color-primary-soft);
    outline: var(--border-width) solid var(--color-primary);
  }

  .listening__header {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .listening h1 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .listening__intro {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .listening__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .listening__extract-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    align-items: baseline;
    justify-content: space-between;
  }

  .listening__extract-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .listening h1:focus-visible,
  .listening__extract-title:focus-visible,
  .listening__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .listening__count {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .listening__audio-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2) var(--space-3);
    align-items: center;
  }

  .listening__audio-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .listening__plays {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-large, 2.75rem);
    padding-inline: var(--space-2);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .listening__note {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .listening__error :global(.alert) {
    margin: 0;
  }

  .listening__questions {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .listening__question {
    min-inline-size: 0;
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .listening__prompt {
    padding: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: 600;
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .listening__options {
    display: grid;
    gap: var(--space-1);
    margin-block-start: var(--space-2);
  }

  .listening__submit-form {
    display: flex;
  }

  .listening__saving {
    margin: 0;
    min-block-size: 1.25rem;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .listening__saved {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .listening__review {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .listening__transcript {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .listening__h3 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: 600;
    line-height: var(--leading-snug);
  }

  .listening__transcript-text {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .listening__speed-label {
    display: inline-flex;
    gap: var(--space-2);
    align-items: center;
    min-block-size: var(--target-large, 2.75rem);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .listening__speed {
    min-block-size: var(--target-large, 2.75rem);
    padding-inline: var(--space-2);
    border: var(--border-width-strong) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-sm);
  }

  .listening__speed:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .listening__answers {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .listening__continue {
    display: flex;
    justify-content: flex-end;
  }

  @media (min-width: 48rem) {
    .listening__options {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>

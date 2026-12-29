<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import ReviewPlayer from '$lib/components/audio/ReviewPlayer.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { dataAudioUrlToBlobUrl, type ReviewPlayerState } from '$lib/client/audio';
  import { enhancedForm } from '$lib/client/enhance';
  import type { TriageUpdateFields } from '$lib/client/triage';
  import { copy, formatMessage } from '$lib/i18n';
  import ReaderCaptureTriage from '$lib/components/reader/ReaderCaptureTriage.svelte';
  import {
    extractTitle,
    isDataAudioUrl,
    type ListeningExtract,
    type ListeningItem,
    type ListeningView
  } from '$lib/client/placement-block2';
  import { listeningTokens, type ListeningToken } from '$lib/shared/listening-words';

  // H-401 · PlacementListening (LX1 y LX3). Bloque: un extracto a la vez, audio
  // máximo 2 veces (servidor; `#listening-audio` es el único botón de audio),
  // respuestas autoguardadas con `?/answer` y entrega por extracto con
  // `?/submit`; sin transcripción ni velocidad. Review: misma ruta con
  // `data-state="review"`, transcripción visible, `Play again` sin límite,
  // velocidad 0.75/1/1.25, respuestas read-only y `Block 2 saved.`.
  let {
    view,
    errorCode = null,
    formMissingItemIds = []
  }: { view: ListeningView; errorCode?: string | null; formMissingItemIds?: string[] } = $props();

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
  // H-401/H-405 · preguntas que el servidor señaló como sin responder en el
  // último `?/submit`; se limpian al responder esa pregunta o cambiar de extracto.
  let missingItemIds = $state<string[]>(untrack(() => [...formMissingItemIds]));
  let blockAudioUrl = $state<string | null>(untrack(() => (view.state === 'block' ? (extract?.audioUrl ?? null) : null)));
  let lastKey = '';
  let audioEl = $state<HTMLAudioElement | null>(null);
  // La CSP de H-209 permite `media-src 'self' blob:` (no `data:`). El bloque
  // convierte su data URL a blob URL con el helper compartido; review usa
  // `ReviewAudioPlayer`, que crea/revoca sus propios blobs por extracto.
  let blockAudioBlobUrl: string | null = null;

  function releaseBlockAudio(): void {
    if (blockAudioBlobUrl) {
      URL.revokeObjectURL(blockAudioBlobUrl);
      blockAudioBlobUrl = null;
    }
  }

  onDestroy(() => {
    releaseBlockAudio();
  });

  // Al cambiar de extracto/estado se reinician contador, respuestas y audio
  // local; en review el audio viene del load y no consume reproducciones.
  $effect(() => {
    const key = extractKey;
    if (key !== lastKey) {
      const hadKey = lastKey !== '';
      lastKey = key;
      if (hadKey) missingItemIds = [];
      playsLeft = extract?.playsLeft ?? 2;
      answers = { ...(extract?.answers ?? {}) };
      blockAudioUrl = view.state === 'block' ? (extract?.audioUrl ?? null) : null;
      releaseBlockAudio();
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
  // H-401 bis · estado del reproductor de review por extracto. El padre solo
  // coordina qué extracto suena (`activeId`) y refleja estado/posición en
  // `[data-review-extract]`; `ReviewPlayer` posee audio, blobs y velocidad.
  let activeReviewId = $state<string | null>(null);
  let reviewPlayerStates = $state<
    Record<string, { state: ReviewPlayerState; currentMs: number; durationMs: number }>
  >({});
  let reviewRetryTokens = $state<Record<string, number>>({});
  let reviewErrorExtractId = $state<string | null>(null);

  // H-314 · palabra/chunk de la transcripción (solo review): glosa C-11 en
  // contexto + Save (captura origin listening) + triage del lector (H-303).
  interface ActiveWord {
    extractId: string;
    turnIndex: number;
    word: string;
    start: number;
    end: number;
    sentence: string;
  }
  let activeWord = $state<ActiveWord | null>(null);
  let lookupState = $state<'loading' | 'ready' | 'error'>('loading');
  let lookupGloss = $state<string | null>(null);
  let lookupSeq = 0;
  let wordSaving = $state(false);
  let wordError = $state<string | null>(null);
  let wordStatus = $state<string | null>(null);
  let triageSavingId = $state<string | null>(null);
  let triageErrorId = $state<string | null>(null);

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
  const missingSet = $derived(new Set(missingItemIds));
  const missingNumbers = $derived.by(() => questionNumbers(missingItemIds));
  const missingMessage = $derived.by(() => missingMessageForNumbers(missingNumbers));
  const errorText = $derived.by(
    () => answerError ?? submitError ?? missingMessage ?? errorCodeText(errorCode)
  );
  const canSubmit = $derived(savingCount === 0 && !submitting);

  function errorCodeText(code: string | null): string | null {
    if (!code) return null;
    return c.errors.generic;
  }

  function questionNumbers(ids: string[]): number[] {
    if (!extract) return [];
    const byId = new Map(extract.items.map((item, index) => [item.id, index + 1]));
    return ids
      .map((id) => byId.get(id))
      .filter((number): number is number => typeof number === 'number');
  }

  function formatQuestionNumbers(numbers: number[]): string {
    if (numbers.length <= 1) return numbers[0]?.toString() ?? '';
    if (numbers.length === 2) return `${numbers[0]} and ${numbers[1]}`;
    return `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`;
  }

  function missingMessageForNumbers(numbers: number[]): string | null {
    if (numbers.length === 0) return null;
    if (numbers.length === 1) {
      return formatMessage(c.missingAnswersOne, { number: numbers[0] });
    }
    return formatMessage(c.missingAnswersMany, { numbers: formatQuestionNumbers(numbers) });
  }

  function focusFirstMissing(ids: string[]): void {
    const first = extract?.items.find((item) => ids.includes(item.id));
    if (!first) {
      focusById('listening-error');
      return;
    }
    void tick().then(() => {
      document.getElementById(`listen-${first.id}-0`)?.focus();
    });
  }

  /** Al responder una pregunta marcada se limpia su aviso (y el mensaje si ya no falta ninguna). */
  function clearMissing(itemId: string): void {
    if (!missingItemIds.includes(itemId)) return;
    const next = missingItemIds.filter((id) => id !== itemId);
    missingItemIds = next;
    if (submitError) submitError = missingMessageForNumbers(questionNumbers(next));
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
    clearMissing(itemId);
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
    missingItemIds = [];
    submitting = true;
    formData.set('extractId', extract.id);
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          const data = (result.data ?? {}) as {
            error?: unknown;
            missingItemIds?: unknown;
          };
          const ids = Array.isArray(data.missingItemIds)
            ? data.missingItemIds.filter((id): id is string => typeof id === 'string')
            : [];
          if (data.error === 'missing_answers' && ids.length > 0) {
            // Se señalan las preguntas que faltan y se enfoca la primera; no se
            // pierde lo ya marcado y el resto de errores sigue igual.
            missingItemIds = ids;
            submitError = missingMessageForNumbers(questionNumbers(ids));
            await tick();
            focusFirstMissing(ids);
          } else {
            submitError = c.submitError;
            await update({ reset: false });
            focusById('listening-error');
          }
        } else if (result.type === 'error') {
          // Fallo de red: no se pierde lo marcado; se puede reintentar.
          submitError = c.submitError;
          focusById('listening-error');
        } else {
          // El 303 vuelve a la MISMA ruta (extracto 2 / review): `update()`
          // solo no recarga el load; `invalidateAll()` trae el estado nuevo.
          missingItemIds = [];
          await update();
          await invalidateAll();
        }
      } finally {
        submitting = false;
      }
    };
  };
  const submitForm = enhancedForm(submitExtract);

  function handleReviewActivate(extractId: string): void {
    activeReviewId = extractId;
  }

  function handleReviewState(
    extractId: string,
    state: ReviewPlayerState,
    currentMs: number,
    durationMs: number
  ): void {
    reviewPlayerStates = {
      ...reviewPlayerStates,
      [extractId]: { state, currentMs, durationMs }
    };
  }

  function handleReviewError(extractId: string): void {
    reviewErrorExtractId = extractId;
    audioError = c.offline;
    focusById('listening-audio-error');
  }

  function retryReviewAudio(): void {
    const extractId = reviewErrorExtractId;
    audioError = null;
    if (extractId) {
      reviewRetryTokens = {
        ...reviewRetryTokens,
        [extractId]: (reviewRetryTokens[extractId] ?? 0) + 1
      };
    }
    focusById(extractId ? `listening-review-play-${extractId}` : 'listening-audio-error');
  }

  function firstAnswer(extractItem: ListeningExtract | null, item: ListeningItem): string {
    if (!extractItem) return '';
    return extractItem.answers[item.id] ?? '';
  }

  // H-314 · POST a una acción SvelteKit con `x-sveltekit-action` (mismo patrón
  // que H-401 bis): `{type:'success'}` → ok; `{type:'failure'}` → error code.
  async function postListeningAction(
    action: 'save-word' | 'triage',
    form: FormData
  ): Promise<{ ok: boolean; error: string | null }> {
    try {
      const response = await fetch(`?/${action}`, {
        method: 'POST',
        headers: { 'x-sveltekit-action': 'true', accept: 'application/json' },
        body: form
      });
      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      const parsed = payload as {
        type?: unknown;
        data?: { error?: unknown };
      } | null;
      if (parsed?.type === 'success') return { ok: true, error: null };
      return {
        ok: false,
        error: typeof parsed?.data?.error === 'string' ? parsed.data.error : 'error'
      };
    } catch {
      return { ok: false, error: 'network' };
    }
  }

  async function selectWord(
    extractId: string,
    turnIndex: number,
    token: ListeningToken,
    sentence: string
  ): Promise<void> {
    const seq = ++lookupSeq;
    activeWord = {
      extractId,
      turnIndex,
      word: token.text,
      start: token.start,
      end: token.end,
      sentence
    };
    lookupGloss = null;
    lookupState = 'loading';
    wordError = null;
    wordStatus = null;
    focusById('listening-word-panel');
    // Glosa C-11 sin diccionario externo ni LLM: solo la palabra (sin frase ni URL).
    try {
      const response = await fetch('/api/v1/reading/gloss', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ selection: token.text })
      });
      if (!response.ok) throw new Error('gloss');
      const data = (await response.json()) as { gloss?: unknown };
      if (seq !== lookupSeq) return;
      lookupGloss =
        typeof data.gloss === 'string' && data.gloss.trim().length > 0 ? data.gloss.trim() : null;
      lookupState = 'ready';
    } catch {
      if (seq !== lookupSeq) return;
      lookupGloss = null;
      lookupState = 'error';
    }
  }

  function closeWord(): void {
    lookupSeq += 1;
    activeWord = null;
    wordError = null;
    wordSaving = false;
    lookupGloss = null;
  }

  async function saveWord(): Promise<void> {
    if (!activeWord || wordSaving) return;
    const current = activeWord;
    const form = new FormData();
    form.set('extractId', current.extractId);
    form.set('turnIndex', String(current.turnIndex));
    form.set('start', String(current.start));
    form.set('end', String(current.end));
    wordSaving = true;
    wordError = null;
    const result = await postListeningAction('save-word', form);
    wordSaving = false;
    if (!result.ok) {
      wordError = c.saveWordError;
      focusById('listening-word-error');
      return;
    }
    lookupSeq += 1;
    activeWord = null;
    wordStatus = c.savedWord;
    await invalidateAll();
  }

  async function triageSavedWord(captureId: string, fields: TriageUpdateFields): Promise<void> {
    if (triageSavingId) return;
    triageSavingId = captureId;
    triageErrorId = null;
    const form = new FormData();
    form.set('captureId', captureId);
    if (fields.triageFinal !== undefined) form.set('triageFinal', fields.triageFinal);
    if (fields.senseId !== undefined) form.set('senseId', fields.senseId ?? '');
    if (fields.chunkAccepted !== undefined) {
      form.set('chunkAccepted', fields.chunkAccepted ? 'true' : 'false');
    }
    const result = await postListeningAction('triage', form);
    triageSavingId = null;
    if (!result.ok) {
      triageErrorId = captureId;
      return;
    }
    await invalidateAll();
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
      class="listening listening--review tone-listening"
      id="placement-listening"
      data-state="review"
      data-skill="listening"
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
          <Button id="listening-audio-retry" type="button" variant="secondary" onclick={retryReviewAudio}>
            {c.tryAgain}
          </Button>
        {/if}

        {#each view.extracts as item, index (item.id)}
          <section
            class="listening__card"
            data-review-extract
            data-extract={item.id}
            data-player-state={reviewPlayerStates[item.id]?.state ?? 'paused'}
            data-current-ms={reviewPlayerStates[item.id]?.currentMs ?? 0}
            data-duration-ms={reviewPlayerStates[item.id]?.durationMs ?? 0}
            aria-labelledby={`review-extract-${item.id}`}
          >
            <h2 class="listening__extract-title" id={`review-extract-${item.id}`}>
              {extractTitle(item, index)}
            </h2>

            <div class="listening__columns">
              <div class="listening__transcript">
                <h3 class="listening__h3">{c.transcriptTitle}</h3>
                <div
                  class="listening__transcript-text"
                  id={index === 0 ? 'listening-transcript' : `listening-transcript-${index + 1}`}
                >
                  {#each item.turns ?? [] as turn, turnIndex (turnIndex)}
                    <p class="listening__turn" data-turn data-speaker={turn.speaker}>
                      <strong class="listening__speaker" data-turn-speaker>
                        {turn.name ?? turn.speaker}
                      </strong>
                      <span class="listening__turn-text">
                        {#each listeningTokens(turn.text) as token (token.start)}
                          {#if token.word}
                            <button
                              type="button"
                              class={`listening__word${
                                activeWord?.extractId === item.id &&
                                activeWord.turnIndex === turnIndex &&
                                activeWord.start === token.start
                                  ? ' listening__word--active'
                                  : ''
                              }`}
                              data-word
                              data-turn-index={turnIndex}
                              data-start={token.start}
                              data-end={token.end}
                              onclick={() =>
                                void selectWord(item.id, turnIndex, token, turn.text)}
                            >
                              {token.text}
                            </button>
                          {:else}{token.text}{/if}
                        {/each}
                      </span>
                    </p>
                  {/each}
                </div>

                {#if activeWord && activeWord.extractId === item.id}
                  <section
                    class="listening__lookup"
                    id="listening-word-panel"
                    data-word-panel
                    aria-labelledby="listening-word-panel-title"
                    tabindex="-1"
                  >
                    <div class="listening__lookup-head">
                      <h3 class="listening__h3" id="listening-word-panel-title">
                        {c.wordPanelTitle}
                      </h3>
                      <Button
                        id="listening-word-close"
                        type="button"
                        variant="ghost"
                        onclick={closeWord}
                      >
                        {c.closeWord}
                      </Button>
                    </div>
                    <p class="listening__lookup-word" id="listening-word-selection">
                      {activeWord.word}
                    </p>
                    <p class="listening__lookup-label">{c.glossLabel}</p>
                    {#if lookupState === 'loading'}
                      <p class="listening__lookup-gloss" id="listening-word-gloss" role="status">
                        {c.lookupLoading}
                      </p>
                    {:else if lookupState === 'error'}
                      <p class="listening__lookup-gloss" id="listening-word-gloss" role="alert">
                        {c.wordError}
                      </p>
                    {:else}
                      <p class="listening__lookup-gloss" id="listening-word-gloss">
                        {lookupGloss ?? c.glossUnavailable}
                      </p>
                    {/if}
                    <p class="listening__lookup-label">{c.contextLabel}</p>
                    <p class="listening__lookup-context" id="listening-word-context">
                      {activeWord.sentence.slice(0, activeWord.start)}<strong
                        >{activeWord.sentence.slice(activeWord.start, activeWord.end)}</strong
                      >{activeWord.sentence.slice(activeWord.end)}
                    </p>
                    {#if wordError}
                      <div id="listening-word-error" role="alert" tabindex="-1">
                        <Alert tone="error">{wordError}</Alert>
                      </div>
                    {/if}
                    <div class="listening__lookup-actions">
                      <Button
                        id="listening-word-save"
                        type="button"
                        loading={wordSaving}
                        disabled={wordSaving}
                        onclick={() => void saveWord()}
                      >
                        {wordSaving ? c.savingWord : c.saveWord}
                      </Button>
                    </div>
                  </section>
                {/if}
              </div>

              <div class="listening__aside" data-listening-aside>
                <ReviewPlayer
                  src={item.audioUrl ?? null}
                  extractId={item.id}
                  index={index + 1}
                  activeId={activeReviewId}
                  idPrefix="listening-review"
                  speedIdPrefix="listening-review-speed"
                  storageKey="c1.h401.listening.reviewSpeeds"
                  retryToken={reviewRetryTokens[item.id] ?? 0}
                  labels={{
                    play: c.play,
                    pause: c.pause,
                    startAgain: c.startAgain,
                    playbackSpeed: c.playbackSpeed,
                    speed075: c.speed075,
                    speed1: c.speed1,
                    speed125: c.speed125,
                    seekThrough: c.seekThrough,
                    reviewPlayer: c.reviewPlayer
                  }}
                  onActivate={handleReviewActivate}
                  onStateChange={handleReviewState}
                  onError={handleReviewError}
                />

                {#if index === 0}
                  <div
                    class="listening__saved-words"
                    id="listening-saved"
                    aria-labelledby="listening-saved-title"
                  >
                    <div class="listening__saved-head">
                      <h3 class="listening__h3" id="listening-saved-title">
                        {c.savedWordsTitle}
                      </h3>
                      <p
                        class="listening__saved-status"
                        id="listening-word-status"
                        role="status"
                        aria-live="polite"
                      >
                        {wordStatus ?? ''}
                      </p>
                    </div>
                    {#if view.savedWords.length === 0}
                      <p class="listening__saved-empty">{c.savedWordsHint}</p>
                    {:else}
                      {#each view.savedWords as word (word.id)}
                        <article
                          class="listening__saved-word"
                          data-saved-word
                          data-capture-id={word.id}
                          data-capture-status={word.status}
                          data-triage-final={word.triageFinal ?? ''}
                        >
                          <p class="listening-saved__word">{word.selection}</p>
                          <p class="listening-saved__gloss">{word.gloss ?? c.glossUnavailable}</p>
                          <ReaderCaptureTriage
                            capture={word}
                            overload={word.overloadWarning}
                            saving={triageSavingId === word.id}
                            error={triageErrorId === word.id ? c.triageError : null}
                            onSend={(fields: TriageUpdateFields) =>
                              void triageSavedWord(word.id, fields)}
                          />
                        </article>
                      {/each}
                    {/if}
                  </div>
                {/if}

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
              </div>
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
              <fieldset
                class={`listening__question${missingSet.has(q.id) ? ' listening__question--missing' : ''}`}
                data-item-id={q.id}
                data-missing={missingSet.has(q.id) ? 'true' : undefined}
                role="radiogroup"
                aria-invalid={missingSet.has(q.id) ? 'true' : undefined}
                aria-describedby={missingSet.has(q.id) ? `listening-missing-${q.id}` : undefined}
              >
                <legend class="listening__prompt">{q.prompt}</legend>
                {#if missingSet.has(q.id)}
                  <p class="listening__missing" id={`listening-missing-${q.id}`}>
                    {c.answerNeeded}
                  </p>
                {/if}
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
                          aria-describedby={missingSet.has(q.id)
                            ? `listening-missing-${q.id}`
                            : undefined}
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

  /* H-313 · cabecera con el color de la destreza (tokens tone-listening). */
  .listening--review .listening__header {
    padding: var(--space-3);
    border-inline-start: var(--border-width-accent) solid var(--skill-accent-strong);
    border-radius: var(--radius-md);
    background: var(--skill-soft);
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

  .listening__question--missing {
    border-color: var(--color-danger);
    border-width: var(--border-width-strong);
  }

  .listening__missing {
    margin: 0 0 var(--space-2);
    color: var(--color-danger);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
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

  .listening__columns {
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

  .listening__aside {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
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
    overflow-wrap: anywhere;
  }

  .listening__turn {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .listening__turn + .listening__turn {
    margin-block-start: var(--space-3);
  }

  .listening__speaker {
    font-weight: 700;
    color: var(--color-text);
  }

  /* H-314 · palabras tocables de la transcripción (objetivo inline, como en el
     lector: la excepción de objetivos en una frase de WCAG 2.5.8). */
  .listening__turn-text {
    overflow-wrap: anywhere;
  }

  .listening__word {
    display: inline;
    margin: 0;
    padding: 0 0.04em;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: inherit;
    font: inherit;
    line-height: inherit;
    text-align: inherit;
    cursor: pointer;
  }

  .listening__word:hover {
    background: var(--color-primary-soft);
  }

  .listening__word--active {
    background: var(--color-primary-soft);
  }

  .listening__word:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: 2px;
  }

  .listening__lookup {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .listening__lookup:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .listening__lookup-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .listening__lookup-word {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: 700;
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .listening__lookup-label {
    margin: var(--space-2) 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: 600;
    line-height: var(--leading-snug);
  }

  .listening__lookup-gloss,
  .listening__lookup-context {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .listening__lookup-actions {
    display: flex;
    gap: var(--space-2);
    margin-block-start: var(--space-2);
  }

  .listening__saved-words {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .listening__saved-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .listening__saved-status,
  .listening__saved-empty {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .listening__saved-word {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }

  .listening-saved__word {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: 700;
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .listening-saved__gloss {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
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

  /* H-313 · desde 64 rem: transcripción a la izquierda; audio y respuestas
     (y, en H-314, palabras guardadas) a la derecha, fijos al hacer scroll. */
  @media (min-width: 64rem) {
    .listening__columns {
      display: grid;
      grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
      gap: var(--space-4);
      align-items: start;
    }

    .listening__aside {
      position: sticky;
      inset-block-start: var(--space-4);
    }
  }
</style>

<script lang="ts">
  import { resolve } from '$app/paths';
  import { onMount, tick, untrack } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import TextField from '$lib/components/ui/TextField.svelte';
  import { validateCaptureDraft } from '$lib/client/captures-core';
  import {
    createOfflineCapture,
    listChapterCaptures,
    listOutbox,
    updateCaptureOffline
  } from '$lib/client/db';
  import { buildReaderItems, sentenceForSelection } from '$lib/client/reader';
  import {
    overloadVisible,
    triageDataAttributes,
    type TriageUpdateFields
  } from '$lib/client/triage';
  import { countWords } from '$lib/client/reading';
  import { getSyncRejectedAnswers, requestSync, syncStatus } from '$lib/client/sync';
  import {
    normalizeFinishResult,
    type SpotItFrame
  } from '$lib/client/spot-it';
  import type { SyncCaptureRecord } from '$lib/client/captures-core';
  import { copy, formatMessage } from '$lib/i18n';
  import ReaderCaptureTriage from './ReaderCaptureTriage.svelte';
  import ReaderSpotIt from './ReaderSpotIt.svelte';
  import { formatPhaveDefinition } from '$lib/shared/phave-definition';
  import type {
    ReaderChapterView,
    ReaderChunkView,
    ReaderGlossMeaning,
    ReaderGlossView
  } from './types';

  // H-302 · Reader: pasaje privado del capítulo, chunks PHaVE/C-07 resaltados
  // (server-side, sin LLM) con toggle, tocar palabra/chunk → glosa C-11 y
  // captura en un toque más; captura manual CU-07a; offline → Dexie/outbox sin
  // glosa (se completa al sincronizar); atribución wordfreq/WordNet visible.
  // H-303 · Triage determinista, propuesta de chunk, acepción PHaVE y aviso
  // RN-14 se muestran en la tarjeta de cada captura del rail (ReaderCaptureTriage).
  // H-305 · Al terminar el capítulo (botón real, solo online) se pide la
  // detección al servidor y se muestra “Spot it” en main: frase con el marco
  // resaltado, etiqueta de función y aviso de nuevo mañana (RN-01). Si el
  // capítulo ya estaba terminado, el load del dueño trae `chapterFinished`/
  // `spotIt` y no se vuelve a detectar.
  let {
    chapter,
    passage,
    chunks = [],
    chapterFinished = false,
    spotIt = []
  }: {
    chapter: ReaderChapterView;
    passage: string;
    chunks?: ReaderChunkView[];
    chapterFinished?: boolean;
    spotIt?: SpotItFrame[];
  } = $props();

  const readerCopy = copy.reader;
  const items = $derived(buildReaderItems(passage, chunks));
  const hasChunks = $derived(chunks.length > 0);
  const chapterLabel = $derived(
    formatMessage(copy.reading.chapterLabel, { number: chapter.number })
  );
  // API de glosa C-11 (content-dev); solo POST, sin sentence, sin URL.
  const GLOSS_ENDPOINT = '/api/v1/reading/gloss';

  interface ReaderSelection {
    text: string;
    kind: 'word' | 'chunk';
    start: number;
    end: number;
  }

  let highlights = $state(true);
  let online = $state(typeof navigator !== 'undefined' ? navigator.onLine !== false : true);

  let selected = $state<ReaderSelection | null>(null);
  const panelOpen = $derived(selected !== null);
  let selectedSentence = $state<string | null>(null);
  let gloss = $state<ReaderGlossView | null>(null);
  let glossState = $state<'idle' | 'loading' | 'ready' | 'offline' | 'error'>('idle');
  let glossSeq = 0;
  // Encargo tanda 2 · significado elegido en la glosa; null = aún no elegido.
  let chosenMeaning = $state<number | null>(null);
  let lastFocusOffset: number | null = null;

  let saving = $state(false);
  let captureError = $state<string | null>(null);
  let captureStatus = $state<string | null>(null);

  let manualOpen = $state(false);
  let manualWord = $state('');
  let manualSentence = $state('');
  let manualError = $state<string | null>(null);
  let manualSaving = $state(false);

  let captures = $state<SyncCaptureRecord[]>([]);
  let capturesLoaded = $state(false);
  let rejectedCount = $state(0);
  // H-303 · Triage en el rail: solo la captura recién confirmada high puede
  // mostrar el aviso RN-14; saving/error son por captura.
  let justConfirmedId = $state<string | null>(null);
  let triageSavingId = $state<string | null>(null);
  let triageErrorId = $state<string | null>(null);

  // H-305 · Fin de capítulo + Spot it (persistido; tras terminar, solo lectura).
  // El load del dueño es la foto inicial; el fin de capítulo actualiza el
  // estado local al recibir la respuesta (no se re-detecta al recargar).
  let finished = $state(untrack(() => chapterFinished));
  let spotFrames = $state<SpotItFrame[]>(untrack(() => spotIt));
  let finishing = $state(false);
  let finishError = $state<string | null>(null);
  let finishStatus = $state(
    untrack(() => (chapterFinished ? readerCopy.finish.finishedStatus : ''))
  );

  function meaningsFor(view: ReaderGlossView | null): ReaderGlossMeaning[] {
    if (!view) return [];
    const list = Array.isArray(view.meanings)
      ? view.meanings
          .filter((meaning) => meaning && typeof meaning.gloss === 'string' && meaning.gloss.trim().length > 0)
          .map((meaning) => ({
            gloss: meaning.gloss,
            source: meaning.source ?? null,
            senseId: meaning.senseId ?? null
          }))
      : [];
    if (list.length === 0 && typeof view.gloss === 'string' && view.gloss.trim().length > 0) {
      return [{ gloss: view.gloss, source: view.source ?? null, senseId: null }];
    }
    return list;
  }

  const glossMeanings = $derived(meaningsFor(gloss));
  // Con varios significados el estudiante debe elegir antes de guardar.
  const needsMeaningChoice = $derived(glossMeanings.length > 1 && chosenMeaning === null);

  const captureCountLabel = $derived(
    captures.length === 1
      ? readerCopy.captureCountOne
      : formatMessage(readerCopy.captureCountMany, { count: captures.length })
  );
  const manualSentenceWords = $derived(countWords(manualSentence));

  onMount(() => {
    void loadCaptures();
    const onOnline = () => {
      online = true;
      void loadCaptures();
    };
    const onOffline = () => {
      online = false;
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  });

  // La glosa/pending se completa con el pull al sincronizar; refrescamos la
  // lista cuando el motor pasa a `synced` (y contamos rechazados).
  $effect(() => {
    const snapshot = $syncStatus;
    if (snapshot.state === 'synced') void loadCaptures();
  });

  async function focusId(id: string): Promise<void> {
    await tick();
    document.getElementById(id)?.focus();
  }

  async function loadCaptures(): Promise<void> {
    try {
      captures = await listChapterCaptures(chapter.id);
    } catch {
      captures = [];
    }
    try {
      // Solo avisamos de capturas rechazadas (no de intentos de práctica).
      const rejected = await getSyncRejectedAnswers();
      rejectedCount = rejected.filter(
        (entry) => entry.type === 'capture.created' || entry.type === 'capture.updated'
      ).length;
    } catch {
      rejectedCount = 0;
    }
    capturesLoaded = true;
  }

  /** ¿Sigue en la outbox el `capture.updated` de esta captura? */
  async function hasPendingCaptureUpdate(captureId: string): Promise<boolean> {
    try {
      const outbox = await listOutbox();
      return outbox.some((mutation) => {
        if (mutation.type !== 'capture.updated') return false;
        const payload = mutation.payload as { capture_id?: unknown } | null;
        return payload?.capture_id === captureId;
      });
    } catch {
      return false;
    }
  }

  /**
   * Fuerza a que el `capture.updated` de esta captura salga de la outbox antes
   * de releer. `requestSync()` devuelve el run en curso si ya hay uno (p. ej.
   * el pull del cambio anterior): si tras esperarlo nuestra mutación sigue en
   * la outbox, pedimos otro run. Así el estado del servidor (triaged/resolved)
   * y el pull llegan aunque se confirmen dos cambios seguidos (QA A).
   */
  async function flushCaptureUpdate(captureId: string): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await requestSync();
      if (!(await hasPendingCaptureUpdate(captureId))) return;
    }
  }

  /**
   * H-303 · Confirma/cambia el triage (o acepta/rechaza la propuesta de chunk)
   * vía outbox: actualización optimista local + capture.updated; si hay red
   * pide sync y el pull completa status/senseId/learnerItemId/overloadWarning.
   * No toca selection local: al aceptar un chunk, content la actualiza y el
   * pull la trae.
   */
  async function sendTriage(captureId: string, fields: TriageUpdateFields): Promise<void> {
    if (triageSavingId) return;
    triageSavingId = captureId;
    triageErrorId = null;
    if (fields.triageFinal === 'high_value') {
      justConfirmedId = captureId;
    } else if (fields.triageFinal && justConfirmedId === captureId) {
      justConfirmedId = null;
    }
    try {
      await updateCaptureOffline({ captureId, fields });
      if (online && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        await flushCaptureUpdate(captureId);
      }
      await loadCaptures();
    } catch {
      triageErrorId = captureId;
    } finally {
      triageSavingId = null;
    }
  }

  const finishCopy = copy.reader.finish;

  /**
   * H-305 · Termina el capítulo: pide la detección (sin LLM) y el noticing al
   * servidor; `noticed` entra mañana dentro de RN-01. Offline no se detecta:
   * el botón está deshabilitado y se avisa. Error → alerta, botón re-habilitado
   * y nada de Spot it falso. Tras éxito, el foco va al título de Spot it y el
   * estado se anuncia en `#reader-finish-status`.
   */
  async function finishChapter(): Promise<void> {
    if (finishing || finished) return;
    if (!online || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      return;
    }
    finishing = true;
    finishError = null;
    try {
      const response = await fetch(`/api/v1/reading/chapters/${chapter.id}/finish`, {
        method: 'POST',
        headers: { accept: 'application/json' },
        credentials: 'same-origin'
      });
      if (!response.ok) throw new Error('finish_failed');
      const payload: unknown = await response.json();
      const result = normalizeFinishResult(payload);
      const payloadRecord =
        typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
      const hasFramesField =
        Array.isArray(payloadRecord.frames) || Array.isArray(payloadRecord.spotIt);
      // Un 2xx del finish confirma el capítulo aunque no haya marcos; si la
      // respuesta no trae ni bandera ni lista, no damos por terminado.
      if (!result.chapterFinished && !hasFramesField) throw new Error('finish_not_confirmed');
      finished = true;
      spotFrames = result.frames;
      finishStatus = finishCopy.finishedStatus;
      await tick();
      document.getElementById('reader-spot-it-title')?.focus();
    } catch {
      finishError = finishCopy.error;
      await tick();
      document.getElementById('reader-finish-error')?.focus();
    } finally {
      finishing = false;
    }
  }

  async function lookupGloss(selection: string, seq: number): Promise<void> {
    if (seq !== glossSeq) return;
    if (!online || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      glossState = 'offline';
      return;
    }
    try {
      const response = await fetch(GLOSS_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ selection })
      });
      if (seq !== glossSeq) return;
      if (!response.ok) {
        glossState = 'error';
        return;
      }
      const data = (await response.json()) as ReaderGlossView;
      if (seq !== glossSeq) return;
      gloss = data;
      chosenMeaning = meaningsFor(data).length === 1 ? 0 : null;
      glossState = 'ready';
    } catch {
      if (seq === glossSeq) glossState = 'offline';
    }
  }

  function selectToken(
    start: number,
    end: number,
    text: string,
    kind: 'word' | 'chunk'
  ): void {
    glossSeq += 1;
    const seq = glossSeq;
    lastFocusOffset = start;
    selected = { text, kind, start, end };
    selectedSentence = sentenceForSelection(passage, start, end);
    gloss = null;
    chosenMeaning = null;
    glossState = 'loading';
    saving = false;
    captureError = null;
    captureStatus = null;
    void focusId('reader-capture-panel');
    void lookupGloss(text, seq);
  }

  function closePanel(returnFocus = true): void {
    glossSeq += 1;
    selected = null;
    selectedSentence = null;
    gloss = null;
    chosenMeaning = null;
    glossState = 'idle';
    saving = false;
    captureError = null;
    if (returnFocus && lastFocusOffset !== null) {
      const offset = lastFocusOffset;
      void tick().then(() => {
        document.getElementById(`reader-token-${offset}`)?.focus();
      });
    }
  }

  async function saveSelection(): Promise<void> {
    if (!selected || saving) return;
    if (needsMeaningChoice) return;
    const chosen =
      chosenMeaning !== null
        ? glossMeanings[chosenMeaning]
        : glossMeanings.length === 1
          ? glossMeanings[0]
          : null;
    const wasOnline = online && (typeof navigator === 'undefined' || navigator.onLine !== false);
    saving = true;
    captureError = null;
    try {
      await createOfflineCapture({
        chapterId: chapter.id,
        selection: selected.text,
        sentence: selectedSentence,
        channel: 'manual',
        gloss: chosen?.gloss ?? null,
        senseId: chosen?.senseId ?? null
      });
      if (wasOnline) void requestSync();
      await loadCaptures();
      captureStatus = wasOnline ? readerCopy.saved : readerCopy.savedOffline;
      glossSeq += 1;
      selected = null;
      selectedSentence = null;
      gloss = null;
      chosenMeaning = null;
      glossState = 'idle';
      await focusId('reader-capture-status');
    } catch {
      captureError = readerCopy.saveError;
      await focusId('reader-capture-error');
    } finally {
      saving = false;
    }
  }

  function manualErrorMessage(code: string): string {
    switch (code) {
      case 'capture_selection_required':
        return readerCopy.errors.selectionRequired;
      case 'capture_selection_too_long':
        return readerCopy.errors.selectionTooLong;
      case 'capture_sentence_too_long':
        return readerCopy.errors.sentenceTooLong;
      default:
        return readerCopy.saveError;
    }
  }

  function openManual(): void {
    if (panelOpen) closePanel(false);
    manualOpen = true;
    manualWord = '';
    manualSentence = '';
    manualError = null;
    captureStatus = null;
    captureError = null;
    void focusId('reader-manual-word');
  }

  function closeManual(returnFocus = true): void {
    manualOpen = false;
    manualError = null;
    if (returnFocus) void focusId('reader-manual-toggle');
  }

  async function submitManual(): Promise<void> {
    if (manualSaving) return;
    const draft = {
      chapterId: chapter.id,
      selection: manualWord,
      sentence: manualSentence,
      channel: 'manual' as const
    };
    const validation = validateCaptureDraft(draft);
    if (!validation.ok) {
      manualError = manualErrorMessage(validation.error);
      await focusId(
        validation.error === 'capture_sentence_too_long'
          ? 'reader-manual-sentence'
          : 'reader-manual-word'
      );
      return;
    }
    const wasOnline = online && (typeof navigator === 'undefined' || navigator.onLine !== false);
    manualSaving = true;
    manualError = null;
    try {
      await createOfflineCapture({
        chapterId: validation.value.chapterId,
        selection: validation.value.selection,
        sentence: validation.value.sentence,
        channel: validation.value.channel
      });
      if (wasOnline) void requestSync();
      await loadCaptures();
      captureStatus = wasOnline ? readerCopy.saved : readerCopy.savedOffline;
      manualOpen = false;
      await focusId('reader-capture-status');
    } catch {
      manualError = readerCopy.saveError;
      await focusId('reader-manual-error');
    } finally {
      manualSaving = false;
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    if (panelOpen) {
      event.preventDefault();
      closePanel();
    } else if (manualOpen) {
      event.preventDefault();
      closeManual();
    }
  }

  function isSynced(capture: SyncCaptureRecord): boolean {
    return capture.serverSeq !== null && capture.serverSeq !== undefined;
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<svelte:head>
  <title>{chapterLabel}{chapter.title ? ` · ${chapter.title}` : ''} · C1 Advanced</title>
  <meta name="robots" content="noindex" />
</svelte:head>

{#snippet readerSidebar()}
  <LearnerSidebar />
{/snippet}

{#snippet readerRail()}
  <div class="reader-rail" id="reader-rail">
      <section class="reader__captures" aria-labelledby="reader-captures-title">
        <header class="reader__captures-head">
          <h2 class="reader__h2" id="reader-captures-title">{readerCopy.capturesTitle}</h2>
          {#if hasChunks}
            <span class="reader__count">{captureCountLabel}</span>
          {/if}
        </header>
        {#if captures.length > 0}
          <ul class="reader__capture-list" id="reader-captures">
            {#each captures as capture (capture.id)}
              <li
                class="reader-capture"
                id={`reader-capture-${capture.id}`}
                {...triageDataAttributes(capture)}
                data-capture-id={capture.id}
                data-status={isSynced(capture) ? 'synced' : 'pending'}
                data-capture-status={capture.status}
              >
                <div class="reader-capture__row">
                  <span class="reader-capture__word">{capture.selection}</span>
                  <span class="reader-capture__badge">
                    {isSynced(capture) ? readerCopy.statusSynced : readerCopy.statusPending}
                  </span>
                </div>
                {#if capture.gloss}
                  <p class="reader-capture__gloss">{formatPhaveDefinition(capture.gloss)}</p>
                {:else}
                  <p class="reader-capture__pending">{readerCopy.pendingGloss}</p>
                {/if}
                <ReaderCaptureTriage
                  {capture}
                  overload={overloadVisible(capture, justConfirmedId)}
                  saving={triageSavingId === capture.id}
                  error={triageErrorId === capture.id ? readerCopy.triage.error : null}
                  onSend={(fields: TriageUpdateFields) => void sendTriage(capture.id, fields)}
                />
              </li>
            {/each}
          </ul>
        {:else if capturesLoaded}
          <p class="reader__empty" id="reader-captures-empty">{readerCopy.capturesEmpty}</p>
        {/if}
      </section>
  </div>
{/snippet}

<AppShell
  variant="learner"
  wide="dashboard"
  sidebar={readerSidebar}
  rail={readerRail}
  railAfter
  railLabel={readerCopy.capturesTitle}
>
  <div class="reader" id="reader" data-finished={finished ? 'true' : 'false'}>
    <header class="reader__intro">
      <a class="reader__back" id="reader-back" href={resolve('/app/read')} aria-label={readerCopy.backAria}>
        <span aria-hidden="true">←</span> {readerCopy.back}
      </a>
      <h1 class="reader__title" id="reader-title" tabindex="-1">{chapterLabel}</h1>
      {#if chapter.title}
        <p class="reader__chapter-title" id="reader-chapter-title">{chapter.title}</p>
      {/if}
      {#if chapter.bookTitle}
        <p class="reader__book" id="reader-book">
          {chapter.bookTitle}{#if chapter.author}<span class="reader__book-author">{` · ${chapter.author}`}</span>{/if}
        </p>
      {/if}
      <p class="reader__count" id="reader-capture-count">
        {captureCountLabel}
      </p>
    </header>

    {#if hasChunks}
      <div class="reader__toolbar">
        <Button
          id="reader-highlight-toggle"
          type="button"
          variant="secondary"
          aria-pressed={highlights ? 'true' : 'false'}
          aria-controls="reader-passage"
          onclick={() => (highlights = !highlights)}
        >
          {highlights ? readerCopy.highlightHide : readerCopy.highlightShow}
        </Button>
        <p class="reader__hint" id="reader-highlight-hint">{readerCopy.highlightHint}</p>
      </div>
    {/if}

    <!-- Texto exacto: los items (chunks/palabras/texto) reproducen el pasaje. -->
    <div class="reader__passage" id="reader-passage">{#each items as item (item.start)}{#if item.kind === 'chunk'}<span class="reader__unit"><button type="button" class="reader__chunk" id={`reader-token-${item.start}`} data-start={item.start} data-end={item.end} data-kind={item.chunkKind} data-highlighted={highlights ? 'true' : 'false'} onclick={() => selectToken(item.start, item.end, item.text, 'chunk')}>{item.text}</button>{item.suffix ?? ''}</span>{:else if item.kind === 'word'}<span class="reader__unit"><button type="button" class="reader__word" id={`reader-token-${item.start}`} data-start={item.start} data-end={item.end} onclick={() => selectToken(item.start, item.end, item.text, 'word')}>{item.text}</button>{item.suffix ?? ''}</span>{:else}{item.text}{/if}{/each}</div>

    {#if selected}
      <section
        class="reader__panel"
        id="reader-capture-panel"
        aria-labelledby="reader-capture-panel-title"
        tabindex="-1"
      >
        <div class="reader__panel-head">
          <div class="reader__panel-selected">
            <h2 class="reader__panel-title" id="reader-capture-panel-title">
              {readerCopy.panelTitle}
            </h2>
            <p class="reader__selected">
              <strong id="reader-selected-text">{selected.text}</strong>
              <span class="reader__kind" id="reader-selected-kind">
                {selected.kind === 'chunk' ? readerCopy.selectedChunk : readerCopy.selectedWord}
              </span>
            </p>
          </div>
          <Button
            id="reader-capture-close"
            type="button"
            variant="ghost"
            onclick={() => closePanel()}
          >
            {readerCopy.close}
          </Button>
        </div>

        {#if captureError}
          <div class="reader__error" id="reader-capture-error" tabindex="-1">
            <Alert tone="error">{captureError}</Alert>
          </div>
        {/if}

        {#if glossState === 'loading'}
          <p class="reader__status" id="reader-gloss-loading">{readerCopy.glossLoading}</p>
        {:else if glossState === 'offline'}
          <div class="reader__notice" id="reader-gloss-offline">
            <Alert tone="info">{readerCopy.glossOffline}</Alert>
          </div>
        {:else if glossState === 'error'}
          <div class="reader__notice" id="reader-gloss-error">
            <Alert tone="error">{readerCopy.glossError}</Alert>
          </div>
        {:else if glossState === 'ready'}
          <div class="reader__gloss">
            {#if gloss?.lemma}
              <p class="reader__lemma" id="reader-lemma">
                {formatMessage(readerCopy.lemmaLabel, { lemma: gloss.lemma })}
              </p>
            {/if}
            {#if glossMeanings.length > 1}
              <fieldset class="reader__meanings" id="reader-gloss-meanings">
                <legend class="reader__meanings-legend" id="reader-gloss-choose">
                  {readerCopy.glossChoose}
                </legend>
                {#each glossMeanings as meaning, index (index)}
                  <label class="reader__meaning" for={`reader-gloss-meaning-${index}`}>
                    <input
                      type="radio"
                      id={`reader-gloss-meaning-${index}`}
                      name="reader-gloss-meaning"
                      value={index}
                      bind:group={chosenMeaning}
                      data-gloss-source={meaning.source ?? ''}
                      data-sense-id={meaning.senseId ?? ''}
                    />
                    <span class="reader__meaning-text">{meaning.gloss}</span>
                  </label>
                {/each}
              </fieldset>
            {/if}
            <p class="reader__gloss-text" id="reader-gloss">
              {#if glossMeanings.length > 1}
                {chosenMeaning !== null ? (glossMeanings[chosenMeaning]?.gloss ?? '') : readerCopy.glossChoose}
              {:else}
                {glossMeanings[0]?.gloss ?? gloss?.gloss ?? readerCopy.noGloss}
              {/if}
            </p>
            {#if typeof gloss?.zipf === 'number'}
              <p class="reader__zipf" id="reader-zipf">
                {formatMessage(readerCopy.zipfLabel, { zipf: gloss.zipf })}
              </p>
            {/if}
            <p class="reader__attr" id="reader-gloss-attribution">{readerCopy.glossAttribution}</p>
            {#if typeof gloss?.zipf === 'number'}
              <p class="reader__attr" id="reader-zipf-attribution">{readerCopy.zipfAttribution}</p>
            {/if}
          </div>
        {/if}

        {#if saving}
          <p class="reader__status" id="reader-save-pending" role="status">{readerCopy.saving}</p>
        {/if}

        <div class="reader__panel-actions">
          <Button
            id="reader-save"
            type="button"
            loading={saving}
            disabled={saving || needsMeaningChoice}
            aria-describedby={needsMeaningChoice ? 'reader-gloss-choose' : undefined}
            onclick={() => void saveSelection()}
          >
            {selected.kind === 'chunk' ? readerCopy.saveChunk : readerCopy.saveWord}
          </Button>
        </div>
      </section>
    {/if}

    {#if captureStatus}
      <p class="reader__saved" id="reader-capture-status" role="status" tabindex="-1">
        {captureStatus}
      </p>
    {/if}

    {#if rejectedCount > 0}
      <div class="reader__notice" id="reader-rejected-notice">
        <Alert tone="info">{readerCopy.rejectedNotice}</Alert>
      </div>
    {/if}
    {#if manualOpen}
      <form
        class="reader__manual"
        id="reader-manual-form"
        aria-labelledby="reader-manual-title"
        novalidate
        onsubmit={(event) => {
          event.preventDefault();
          void submitManual();
        }}
      >
        <h2 class="reader__h2" id="reader-manual-title">{readerCopy.manualTitle}</h2>
        {#if manualError}
          <div class="reader__error" id="reader-manual-error" tabindex="-1">
            <Alert tone="error">{manualError}</Alert>
          </div>
        {/if}
        <TextField
          id="reader-manual-word"
          name="word"
          label={readerCopy.manualWordLabel}
          bind:value={manualWord}
          autocomplete="off"
          disabled={manualSaving}
          oninput={() => {
            if (manualError) manualError = null;
          }}
        />
        <div class="reader__field">
          <label class="reader__label" for="reader-manual-sentence">
            {readerCopy.manualSentenceLabel}
          </label>
          <p class="reader__hint" id="reader-manual-sentence-hint">
            {readerCopy.manualSentenceHint}
          </p>
          <textarea
            class="reader__textarea"
            id="reader-manual-sentence"
            name="sentence"
            rows="3"
            bind:value={manualSentence}
            disabled={manualSaving}
            aria-describedby="reader-manual-sentence-hint reader-manual-sentence-count"
            oninput={() => {
              if (manualError) manualError = null;
            }}
          ></textarea>
          <p class="reader__count" id="reader-manual-sentence-count">
            {formatMessage(readerCopy.manualSentenceCount, { count: manualSentenceWords })}
          </p>
        </div>
        <div class="reader__actions">
          <Button
            id="reader-manual-submit"
            type="submit"
            loading={manualSaving}
            disabled={manualSaving}
          >
            {readerCopy.manualSubmit}
          </Button>
          <Button
            id="reader-manual-cancel"
            type="button"
            variant="ghost"
            disabled={manualSaving}
            onclick={() => closeManual()}
          >
            {readerCopy.manualCancel}
          </Button>
        </div>
      </form>
    {:else}
      <div class="reader__actions">
        <Button
          id="reader-manual-toggle"
          type="button"
          variant="secondary"
          onclick={openManual}
        >
          {readerCopy.manualToggle}
        </Button>
      </div>
    {/if}

    <section
      class="reader__finish"
      id="reader-finish"
      data-finished={finished ? 'true' : 'false'}
      aria-labelledby="reader-finish-title"
    >
      <h2 class="reader__h2" id="reader-finish-title">{finishCopy.action}</h2>
      {#if !finished}
        <p class="reader__finish-lead">{finishCopy.lead}</p>
      {/if}
      <div class="reader__finish-actions">
        <Button
          id="reader-finish-chapter"
          type="button"
          disabled={finished || finishing || !online}
          aria-busy={finishing ? 'true' : undefined}
          data-finished={finished ? 'true' : 'false'}
          onclick={() => void finishChapter()}
        >
          {finished
            ? finishCopy.finished
            : finishing
              ? finishCopy.finishing
              : finishCopy.action}
        </Button>
      </div>
      {#if !online && !finished}
        <p class="reader__finish-hint" id="reader-finish-hint">{finishCopy.hintOffline}</p>
      {/if}
      {#if finished}
        <p class="reader__finish-status" id="reader-finish-status" role="status">
          {finishStatus}
        </p>
        <p class="reader__finish-questions">
          <a
            id="reader-questions"
            href={resolve('/app/read/[bookId]/[chapterId]/questions', {
              bookId: chapter.bookId,
              chapterId: chapter.id
            })}
          >
            {finishCopy.questions}
          </a>
        </p>
      {/if}
      {#if finishError}
        <div
          class="reader__error"
          id="reader-finish-error"
          role="alert"
          tabindex="-1"
        >
          <Alert tone="error">{finishError}</Alert>
        </div>
      {/if}
    </section>

    <ReaderSpotIt chapterFinished={finished} frames={spotFrames} />

    <footer class="reader__attribution" id="reader-attribution">
      <h2 class="reader__h2" id="reader-attribution-title">{readerCopy.attributionTitle}</h2>
      <p class="reader__attr-intro">{readerCopy.attributionIntro}</p>
      <ul class="reader__attr-list">
        <li>
          <!-- Enlace externo a la fuente de datos (atribución obligatoria). -->
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
          <a
            id="reader-attr-wordfreq"
            class="reader__attr-link"
            href="https://github.com/rspeer/wordfreq"
            target="_blank"
            rel="noopener noreferrer"
          >
            {readerCopy.attrWordfreq}
          </a>
        </li>
        <li>
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
          <a
            id="reader-attr-wordnet"
            class="reader__attr-link"
            href="https://github.com/globalwordnet/english-wordnet"
            target="_blank"
            rel="noopener noreferrer"
          >
            {readerCopy.attrWordnet}
          </a>
        </li>
      </ul>
    </footer>
  </div>
</AppShell>

<style>
  .reader {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .reader__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .reader__back {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    align-self: flex-start;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    text-decoration: none;
  }

  .reader__back:hover {
    text-decoration: underline;
  }

  .reader__title {
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .reader__chapter-title {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader__book {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader__count {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .reader__toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-3);
    min-inline-size: 0;
  }

  .reader__hint {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader__passage {
    font-family: var(--font-serif);
    font-size: var(--text-lg);
    line-height: 1.7;
    color: var(--color-text);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    min-inline-size: 0;
  }

  .reader__unit {
    white-space: nowrap;
  }

  .reader__word,
  .reader__chunk {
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
    white-space: inherit;
    cursor: pointer;
    -webkit-appearance: none;
    appearance: none;
  }

  .reader__word:hover {
    background: var(--color-primary-soft);
  }

  .reader__chunk[data-highlighted='true'] {
    background: var(--color-primary-soft);
    box-shadow: inset 0 -0.12em 0 var(--color-primary);
  }

  .reader__chunk[data-highlighted='false'] {
    background: transparent;
    box-shadow: none;
  }

  .reader__chunk:hover {
    background: var(--color-primary-soft);
  }

  .reader__panel,
  .reader__manual {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .reader__panel-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .reader__panel-selected {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .reader__panel-title {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-transform: uppercase;
  }

  .reader__selected {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    font-size: var(--text-lg);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader__kind {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
  }

  .reader__gloss {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .reader__lemma,
  .reader__zipf,
  .reader__attr {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader__gloss-text {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .reader__meanings {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    border: 0;
    min-inline-size: 0;
  }

  .reader__meanings-legend {
    padding: 0;
    margin-block-end: var(--space-1);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .reader__meaning {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    cursor: pointer;
  }

  .reader__meaning input {
    inline-size: 1.25rem;
    block-size: 1.25rem;
    margin-block-start: 0.15rem;
    flex: 0 0 auto;
    accent-color: var(--color-primary-strong);
  }

  .reader__meaning-text {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader__status,
  .reader__saved {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader__saved {
    color: var(--color-text);
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-success);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .reader__panel-actions,
  .reader__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .reader__captures {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .reader-rail {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .reader__captures-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .reader__h2 {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader__capture-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .reader-capture {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding-block: var(--space-3);
    padding-inline: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }

  .reader-capture__row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .reader-capture__word {
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader-capture__badge {
    flex: 0 0 auto;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
  }

  .reader-capture__gloss {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader-capture__pending {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader__empty {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader__field {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .reader__label {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .reader__textarea {
    inline-size: 100%;
    min-inline-size: 0;
    min-block-size: 5rem;
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    resize: vertical;
  }

  .reader__textarea:disabled {
    background: var(--color-surface-alt);
    cursor: not-allowed;
  }

  .reader__attribution {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin-block-start: var(--space-2);
    padding-block-start: var(--space-4);
    border-block-start: var(--border-width) solid var(--color-border);
    min-inline-size: 0;
  }

  .reader__attr-intro {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .reader__attr-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .reader__attr-link {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-decoration: underline;
    overflow-wrap: anywhere;
  }

  .reader__notice,
  .reader__error {
    min-inline-size: 0;
  }

  /* H-305 · Fin de capítulo (main; Spot it va justo después). */
  .reader__finish {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding-block-start: var(--space-5);
    border-block-start: var(--border-width) solid var(--color-border);
    min-inline-size: 0;
  }

  .reader__finish-lead {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .reader__finish-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
  }

  .reader__finish-hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader__finish-status {
    margin: 0;
    color: var(--color-success);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .reader__finish-questions {
    margin: 0;
  }

  #reader-questions {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-decoration: underline;
    overflow-wrap: anywhere;
  }

  #reader-questions:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  #reader-finish-error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }
</style>

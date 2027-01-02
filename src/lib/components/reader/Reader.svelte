<script lang="ts">
  import { resolve } from '$app/paths';
  import { onMount, tick, untrack } from 'svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import { createOfflineCapture, listChapterCaptures } from '$lib/client/db';
  import { validateCaptureDraft } from '$lib/client/captures-core';
  import { manualErrorKey, manualReviewReason } from '$lib/client/reader-manual';
  import { sentenceForSelection } from '$lib/client/reader';
  import { countWords } from '$lib/client/reading';
  import { requestSync, syncStatus } from '$lib/client/sync';
  import { normalizeFinishResult, type SpotItFrame } from '$lib/client/spot-it';
  import type { SyncCaptureRecord } from '$lib/client/captures-core';
  import { copy, formatMessage } from '$lib/i18n';
  import ReaderSpotIt from './ReaderSpotIt.svelte';
  import {
    blockAnchorOffset,
    buildPageBlocks,
    pageForAnchor,
    pagePercent,
    packPagesByHeight,
    type ReaderPageBlock
  } from '$lib/client/reader-pages';
  import {
    captureReviewDecision,
    checkStateFromOutcome,
    isSameMeaning,
    isUnverifiedState,
    isVerifiedState,
    shouldSaveCorrectMeaning,
    type MeaningCheckUiState,
    type ReviewChoice,
    type ReviewReason
  } from '$lib/client/reader-meaning';
  import {
    changeCaptureMeaning,
    checkReaderMeaning,
    createCaptureOnline,
    fetchReaderMeanings,
    reportCaptureProblem,
    finishReaderPart,
    saveReadingPosition,
    setCaptureReviewChoice,
    type CaptureExtendedFields,
    type MeaningRef,
    type ReaderMeaningsResponse
  } from './reader-api';
  import type {
    ReaderChapterView,
    ReaderChunkView,
    ReaderFontScale,
    ReaderPart,
    ReaderPosition
  } from './types';

  let {
    chapter,
    passage,
    chunks = [],
    chapterFinished = false,
    spotIt = [],
    parts = [],
    position = null,
    lastReadChapterId = null,
    nextPartId = null,
    previousPartId = null
  }: {
    chapter: ReaderChapterView;
    passage: string;
    chunks?: ReaderChunkView[];
    chapterFinished?: boolean;
    spotIt?: SpotItFrame[];
    parts?: ReaderPart[];
    position?: ReaderPosition | null;
    lastReadChapterId?: string | null;
    nextPartId?: string | null;
    previousPartId?: string | null;
  } = $props();

  type ReaderCapture = SyncCaptureRecord &
    CaptureExtendedFields & {
      pendingLocal?: boolean;
      fallbackOffline?: boolean;
      localOptimistic?: boolean;
    };
  interface Selection {
    text: string;
    kind: 'word' | 'chunk';
    start: number;
    end: number;
    sentence: string | null;
  }

  const readerCopy = copy.reader;
  const finishCopy = copy.reader.finish;
  const hasChunks = $derived(chunks.length > 0);
  const chapterLabel = $derived(formatMessage(copy.reading.chapterLabel, { number: chapter.number }));

  // --- lectura / paginado ----------------------------------------------------
  let pageTextEl: HTMLDivElement | undefined;
  let pageEl: HTMLElement | undefined;
  let partsButtonEl: HTMLButtonElement | undefined;
  let creditsButtonEl: HTMLButtonElement | undefined;
  let backgroundMeasureRun = 0;
  let fontScale = $state<ReaderFontScale>(untrack(() => position?.fontScale ?? 'm'));
  let pages = $state<ReaderPageBlock[][]>([]);
  let pageIndex = $state(0);
  let lastReadVisible = $state(
    untrack(
      () =>
        lastReadChapterId === chapter.id ||
        parts.some((p) => p.isLastRead && p.id === chapter.id) ||
        Boolean(position && (position.pageIndex > 0 || position.anchorOffset > 0))
    )
  );
  let widthMode = $state<'wide' | 'normal'>('normal');
  let isPanelMode = $state(true);
  let pageMeasuring = $state(true);
  const currentBlocks = $derived(pages[pageIndex] ?? []);
  const totalPages = $derived(Math.max(1, pages.length));
  const percent = $derived(pagePercent(pageIndex, totalPages));
  const pageLabel = $derived(
    formatMessage(readerCopy.pageProgress, { page: pageIndex + 1, total: totalPages, percent })
  );

  // --- general ---------------------------------------------------------------
  let online = $state(typeof navigator !== 'undefined' ? navigator.onLine !== false : true);
  let highlights = $state(true);

  // --- captura ---------------------------------------------------------------
  let selected = $state<Selection | null>(null);
  let savedCaptureId = $state<string | null>(null);
  let manualOpen = $state(false);
  let manualWord = $state('');
  let manualSentence = $state('');
  let manualError = $state<string | null>(null);
  let manualSaving = $state(false);
  let lastFocusStart = $state<number | null>(null);
  let meanings = $state<ReaderMeaningsResponse | null>(null);
  let meaningsLoading = $state(false);
  let meaningsError = $state(false);
  let chosenIndex = $state<number | null>(null);
  let checkState = $state<MeaningCheckUiState>('idle');
  let attempt = $state<1 | 2>(1);
  let checkBusy = $state(false);
  let feedbackHint = $state<string | null>(null);
  let feedbackWhy = $state<string | null>(null);
  let correctMeaning = $state<MeaningRef | null>(null);
  let checkError = $state<string | null>(null);
  let reviewChoice = $state<ReviewChoice>('review');
  let reviewReason = $state<ReviewReason>('looked_up');
  let reviewDirty = $state(false);
  let phraseDismissed = $state(false);
  let pendingChange = $state<{
    meaning: MeaningRef;
    status: 'verified' | 'unverified';
    checkedAt: string | null;
  } | null>(null);
  let saving = $state(false);
  let saveError = $state<string | null>(null);
  let captureStatus = $state<string | null>(null);
  let offlineNotice = $state<string | null>(null);
  let seq = 0;

  let captures = $state<ReaderCapture[]>([]);
  let capturesLoaded = $state(false);
  let captureBusyId = $state<string | null>(null);
  let captureErrorId = $state<string | null>(null);
  let captureError = $state<string | null>(null);
  let reportOpenId = $state<string | null>(null);
  let reportReason = $state<'fit' | 'definition' | 'other'>('fit');
  let reportText = $state('');
  let reportBusy = $state(false);
  let reportError = $state<string | null>(null);
  let lastEditedId = $state<string | null>(null);

  const captureOpen = $derived(manualOpen || selected !== null || savedCaptureId !== null);
  const selectedSaved = $derived(
    savedCaptureId ? (captures.find((c) => c.id === savedCaptureId) ?? null) : null
  );
  const currentMeaning = $derived(
    chosenIndex !== null && meanings ? (meanings.candidates[chosenIndex] ?? null) : null
  );
  // La oferta de frase completa es solo para una captura nueva: al cambiar el
  // significado de una captura guardada no se cambia la selección por la frase.
  const phraseOffer = $derived(
    meanings?.phraseOffer && !phraseDismissed && !savedCaptureId ? meanings.phraseOffer : null
  );
  const posWarningText = $derived(
    meanings && meanings.posAmbiguous ? (meanings.posWarning ?? readerCopy.posWarning) : null
  );
  const chosenForSave = $derived.by((): MeaningRef | null => {
    if (shouldSaveCorrectMeaning(checkState) && correctMeaning) return correctMeaning;
    return currentMeaning
      ? { senseId: currentMeaning.senseId, gloss: currentMeaning.gloss, pos: currentMeaning.pos }
      : null;
  });
  const verifiedReady = $derived(isVerifiedState(checkState) && chosenForSave !== null);
  const unverifiedReady = $derived(
    isUnverifiedState(checkState) && (currentMeaning !== null || meaningsError)
  );
  // Aviso de sync solo si la captura quedó en fallback local / pendiente de
  // (fix e2e): tras el fallback offline, `loadCaptures` relee la captura de
  // Dexie sin las marcas `fallbackOffline/pendingLocal`; cualquier captura sin
  // `serverSeq` es una captura pendiente de sync y debe avisar.
  const syncWarningCount = $derived(captures.filter((c) => c.serverSeq == null).length);
  const capturesCountLabel = $derived(
    captures.length === 1
      ? readerCopy.captureCountOne
      : formatMessage(readerCopy.captureCountMany, { count: captures.length })
  );
  const wordsCountLabel = $derived(
    captures.length === 1
      ? readerCopy.wordsCountOne
      : formatMessage(readerCopy.wordsCountMany, { count: captures.length })
  );

  // --- partes / fin ----------------------------------------------------------
  let myParts = $state<ReaderPart[]>(untrack(() => [...parts]));
  let finished = $state(untrack(() => chapterFinished));
  let spotFrames = $state<SpotItFrame[]>(untrack(() => [...spotIt]));
  let finishing = $state(false);
  let finishError = $state<string | null>(null);
  let finishStatus = $state<string | null>(null);
  let partsOpen = $state(false);
  let creditsOpen = $state(false);
  let partsDialog: HTMLDialogElement | undefined;
  let creditsDialog: HTMLDialogElement | undefined;
  let activePartBusy = $state<string | null>(null);
  let partError = $state<string | null>(null);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let savedPosition = $state<ReaderPosition | null>(untrack(() => position));
  let saveWarned = $state(false);

  const partRows = $derived<ReaderPart[]>(
    myParts.length > 0
      ? myParts
      : [
          {
            id: chapter.id,
            number: chapter.number,
            title: chapter.title,
            wordCount: countWords(passage),
            finished,
            isLastRead: false
          }
        ]
  );
  const currentPartTitle = $derived(
    chapter.title
      ? formatMessage(readerCopy.partTitle, { number: chapter.number, title: chapter.title })
      : formatMessage(readerCopy.partFallback, { number: chapter.number })
  );
  const continuePartId = $derived(lastReadChapterId ?? partRows[0]?.id ?? chapter.id);
  const continueHref = $derived(partHref(continuePartId));
  const nextPartHref = $derived(nextPartId ? partHref(nextPartId) : null);
  const previousPartHref = $derived(previousPartId ? partHref(previousPartId) : null);

  function partHref(partId: string, questions = false): string {
    return questions
      ? resolve('/app/read/[bookId]/[chapterId]/questions', {
          bookId: chapter.bookId,
          chapterId: partId
        })
      : resolve('/app/read/[bookId]/[chapterId]', { bookId: chapter.bookId, chapterId: partId });
  }

  function partLabel(part: ReaderPart): string {
    return part.title
      ? formatMessage(readerCopy.partTitle, { number: part.number, title: part.title })
      : formatMessage(readerCopy.partFallback, { number: part.number });
  }

  function reviewLine(choice: ReviewChoice, reason: ReviewReason): string {
    if (reason === 'user') return choice === 'review' ? readerCopy.reviewUserReview : readerCopy.reviewUserSkip;
    if (reason === 'book_specific') return readerCopy.reviewBookSpecific;
    if (reason === 'rare_word') return readerCopy.reviewRare;
    return readerCopy.reviewLookedUp;
  }

  // --- lifecycle -------------------------------------------------------------
  onMount(() => {
    const updateViewport = (): void => {
      const width = window.innerWidth;
      widthMode = width >= 1600 ? 'wide' : 'normal';
      isPanelMode = width >= 1024;
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    const onOnline = (): void => {
      online = true;
      void loadCaptures();
    };
    const onOffline = (): void => {
      online = false;
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const onPageHide = (): void => {
      saveCurrentPosition(true);
    };
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') saveCurrentPosition(true);
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    void loadCaptures();
    void startReading();
    return () => {
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      clearSaveTimer();
    };
  });

  $effect(() => {
    const snapshot = $syncStatus;
    if (snapshot.state === 'synced') void loadCaptures();
  });

  async function startReading(): Promise<void> {
    await tick();
    try {
      if (typeof document !== 'undefined' && document.fonts) await document.fonts.ready;
    } catch {
      /* fuentes no disponibles: seguimos con la métrica actual */
    }
    const initialAnchor = position?.anchorOffset ?? 0;
    await repaginate(initialAnchor > 0 ? initialAnchor : null, position?.pageIndex ?? 0);
    pageMeasuring = false;
  }

  // --- paginado --------------------------------------------------------------
  function measureItems(
    root: HTMLDivElement,
    items: ReaderPageBlock['items'],
    capacity: number
  ): Array<{ start: number; end: number; items: ReaderPageBlock['items']; height: number }> {
    const node = document.createElement('div');
    node.className = 'reader__measure-block';
    for (const item of items) {
      if (item.kind === 'text') {
        node.appendChild(document.createTextNode(item.text));
      } else {
        const span = document.createElement('span');
        span.className = `reader__token reader__token--${item.kind}`;
        span.textContent = item.text;
        if (item.suffix) span.appendChild(document.createTextNode(item.suffix));
        node.appendChild(span);
      }
    }
    root.appendChild(node);
    const height = node.getBoundingClientRect().height;
    node.remove();
    const measured = { start: items[0].start, end: items[items.length - 1].end, items, height };
    if (height > capacity && items.length > 1) {
      const mid = Math.ceil(items.length / 2);
      return [
        ...measureItems(root, items.slice(0, mid), capacity),
        ...measureItems(root, items.slice(mid), capacity)
      ];
    }
    return [measured];
  }

  async function repaginate(anchor: number | null, targetPage = pageIndex): Promise<void> {
    if (!pageTextEl) return;
    const run = ++backgroundMeasureRun;
    const width = Math.max(120, pageTextEl.clientWidth);
    const capacity = Math.max(120, pageTextEl.clientHeight - 2);
    const root = document.createElement('div');
    root.className = 'reader__measure';
    root.setAttribute('aria-hidden', 'true');
    root.style.inlineSize = `${width}px`;
    // Medición real con la fuente/ancho de la página: nodo oculto fuera del
    // árbol accesible y retirado al terminar. La UI visible la pinta Svelte.
    // eslint-disable-next-line svelte/no-dom-manipulating
    pageTextEl.appendChild(root);
    try {
      const blocks = buildPageBlocks(passage, chunks);
      const measured: Array<{ start: number; end: number; items: ReaderPageBlock['items']; height: number }> = [];
      for (const block of blocks) measured.push(...measureItems(root, block.items, capacity));
      if (run !== backgroundMeasureRun) return;
      const nextPages = packPagesByHeight(measured, capacity).map((pageBlocks) =>
        pageBlocks.map((b) => ({ start: b.start, end: b.end, items: b.items }))
      );
      pages = nextPages;
      pageIndex =
        anchor !== null
          ? pageForAnchor(nextPages, anchor)
          : Math.max(0, Math.min(nextPages.length - 1, targetPage));
    } finally {
      root.remove();
    }
  }

  function clearSaveTimer(): void {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
  }

  function scheduleSave(): void {
    clearSaveTimer();
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveCurrentPosition(false);
    }, 600);
  }

  function saveCurrentPosition(keepalive: boolean): void {
    const payload = {
      pageIndex,
      anchorOffset: currentBlocks.length > 0 ? blockAnchorOffset(currentBlocks) : 0,
      fontScale
    };
    const previous = savedPosition;
    if (
      previous &&
      previous.pageIndex === payload.pageIndex &&
      previous.anchorOffset === payload.anchorOffset &&
      previous.fontScale === payload.fontScale
    ) {
      return;
    }
    void saveReadingPosition({
      bookId: chapter.bookId,
      chapterId: chapter.id,
      ...payload,
      keepalive
    }).then((saved) => {
      if (saved) {
        savedPosition = saved;
        saveWarned = false;
      } else if (keepalive) {
        saveWarned = true;
      }
    });
  }

  async function goToPage(next: number): Promise<void> {
    const target = Math.max(0, Math.min(totalPages - 1, next));
    if (target === pageIndex) return;
    if (captureOpen) closeCapture(false);
    pageIndex = target;
    lastReadVisible = false;
    scheduleSave();
    await tick();
    pageEl?.focus({ preventScroll: true });
  }

  async function setFontScale(next: ReaderFontScale): Promise<void> {
    if (next === fontScale) return;
    const anchor = currentBlocks.length > 0 ? blockAnchorOffset(currentBlocks) : (position?.anchorOffset ?? 0);
    fontScale = next;
    lastReadVisible = false;
    await tick();
    if (captureOpen) closeCapture(false);
    await repaginate(anchor > 0 ? anchor : null, pageIndex);
    scheduleSave();
  }

  function onWindowKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (creditsOpen) {
        event.preventDefault();
        closeCredits();
        return;
      }
      if (partsOpen) {
        event.preventDefault();
        closeParts();
        return;
      }
      if (reportOpenId) {
        event.preventDefault();
        reportOpenId = null;
        return;
      }
      if (captureOpen) {
        event.preventDefault();
        closeCapture(true);
      }
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const target = event.target as HTMLElement | null;
    if (target) {
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
      if (target.closest('dialog, [role="dialog"]')) return;
    }
    if (captureOpen || partsOpen || creditsOpen) return;
    event.preventDefault();
    void goToPage(event.key === 'ArrowRight' ? pageIndex + 1 : pageIndex - 1);
  }

  // --- swipe -----------------------------------------------------------------
  let touchStartX: number | null = null;
  let touchStartY: number | null = null;
  function onTouchStart(event: TouchEvent): void {
    if (captureOpen || event.touches.length !== 1) return;
    touchStartX = event.touches[0].clientX;
    touchStartY = event.touches[0].clientY;
  }
  function onTouchEnd(event: TouchEvent): void {
    if (touchStartX === null || touchStartY === null || captureOpen) return;
    const dx = event.changedTouches[0].clientX - touchStartX;
    const dy = event.changedTouches[0].clientY - touchStartY;
    touchStartX = null;
    touchStartY = null;
    if (Math.abs(dx) < 48 || Math.abs(dx) <= Math.abs(dy)) return;
    void goToPage(dx < 0 ? pageIndex + 1 : pageIndex - 1);
  }

  // --- foco ------------------------------------------------------------------
  async function focusEl(el: HTMLElement | null | undefined): Promise<void> {
    await tick();
    el?.focus({ preventScroll: true });
  }

  function focusToken(start: number | null): void {
    if (start === null) return;
    const el =
      document.getElementById(`reader-token-${start}`) ??
      document.getElementById('reader-capture-return') ??
      document.querySelector<HTMLElement>(`[data-capture-term][data-offset="${start}"]`);
    el?.focus({ preventScroll: true });
  }

  // --- capturas --------------------------------------------------------------
  async function loadCaptures(): Promise<void> {
    try {
      const loaded = (await listChapterCaptures(chapter.id)) as ReaderCapture[];
      const localOnly = captures.filter(
        (c) =>
          (c.pendingLocal || c.localOptimistic) && !loaded.some((entry) => entry.id === c.id)
      );
      captures = [...localOnly, ...loaded];
    } catch {
      captures = captures.filter((c) => c.pendingLocal || c.localOptimistic);
    }
    capturesLoaded = true;
  }

  function applyServerCapture(
    body: { capture?: Record<string, unknown> & CaptureExtendedFields },
    fallbackId?: string
  ): ReaderCapture | null {
    const raw = body.capture;
    if (!raw) return null;
    const id = typeof raw.id === 'string' ? raw.id : fallbackId;
    if (!id) return null;
    const existing = captures.find((c) => c.id === id || c.id === fallbackId);
    const merged: ReaderCapture = {
      ...(existing ?? {
        id,
        chapterId: chapter.id,
        selection: selected?.text ?? '',
        sentence: selected?.sentence ?? null,
        channel: 'manual',
        lemma: null,
        zipf: null,
        triageSuggested: null,
        triageFinal: null,
        triageRulesVersion: null,
        proposedChunk: null,
        chunkAccepted: null,
        senseId: null,
        learnerItemId: null,
        gloss: null,
        status: 'new',
        createdAt: new Date().toISOString(),
        serverSeq: null
      }),
      ...(raw as unknown as Partial<ReaderCapture>),
      id,
      // El POST online no escribe Dexie: se conserva en la lista hasta que el
      // pull traiga la misma captura (mismo id); así no desaparece al recargar
      // la lista antes de que el pull termine.
      localOptimistic: true
    };
    captures = existing
      ? captures.map((c) => (c.id === existing.id ? merged : c))
      : [merged, ...captures];
    return merged;
  }

  function addLocalCapture(input: {
    id: string;
    selection: string;
    sentence: string | null;
    gloss: string | null;
    senseId: string | null;
    reviewChoice: ReviewChoice;
    reviewReason: ReviewReason;
  }): ReaderCapture {
    const record: ReaderCapture = {
      id: input.id,
      chapterId: chapter.id,
      selection: input.selection,
      sentence: input.sentence,
      channel: 'manual',
      lemma: meanings?.lemma ?? null,
      zipf: null,
      triageSuggested: null,
      triageFinal: null,
      triageRulesVersion: null,
      proposedChunk: null,
      chunkAccepted: null,
      senseId: input.senseId,
      learnerItemId: null,
      gloss: input.gloss,
      status: 'new',
      createdAt: new Date().toISOString(),
      serverSeq: null,
      reviewChoice: input.reviewChoice,
      reviewReason: input.reviewReason,
      meaningStatus: 'unverified',
      meaningCheckedAt: null,
      reportedAt: null,
      pendingLocal: true,
      fallbackOffline: true
    };
    captures = [record, ...captures];
    return record;
  }

  async function openToken(start: number, end: number, text: string, kind: 'word' | 'chunk'): Promise<void> {
    seq += 1;
    const currentSeq = seq;
    selected = { text, kind, start, end, sentence: sentenceForSelection(passage, start, end) };
    savedCaptureId = null;
    lastFocusStart = start;
    resetCaptureState();
    await focusEl(document.getElementById('reader-capture-panel'));
    void loadMeaningsFor(selected, currentSeq, null);
  }

  async function openSavedCapture(capture: ReaderCapture): Promise<void> {
    seq += 1;
    const currentSeq = seq;
    const at = passage.indexOf(capture.selection);
    const start = at >= 0 ? at : 0;
    const nextSelection: Selection = {
      text: capture.selection,
      kind: 'chunk',
      start,
      end: at >= 0 ? at + capture.selection.length : 0,
      sentence: capture.sentence ?? null
    };
    selected = nextSelection;
    savedCaptureId = capture.id;
    lastFocusStart = at >= 0 ? start : null;
    resetCaptureState();
    const decision = captureReviewDecision(capture);
    reviewChoice = decision.choice;
    reviewReason = decision.reason;
    await focusEl(document.getElementById('reader-capture-panel'));
    void loadMeaningsFor(nextSelection, currentSeq, {
      senseId: capture.senseId ?? null,
      gloss: capture.gloss ?? ''
    });
  }

  function resetCaptureState(): void {
    meanings = null;
    meaningsLoading = false;
    meaningsError = false;
    chosenIndex = null;
    checkState = 'idle';
    attempt = 1;
    checkBusy = false;
    feedbackHint = null;
    feedbackWhy = null;
    correctMeaning = null;
    checkError = null;
    reviewChoice = 'review';
    reviewReason = 'looked_up';
    reviewDirty = false;
    phraseDismissed = false;
    pendingChange = null;
    saving = false;
    saveError = null;
  }

  async function loadMeaningsFor(
    selection: Selection,
    currentSeq: number,
    current: { senseId: string | null; gloss: string } | null
  ): Promise<void> {
    meaningsLoading = true;
    try {
      const result = await fetchReaderMeanings({
        selection: selection.text,
        sentence: selection.sentence ?? null,
        chapterId: chapter.id
      });
      if (currentSeq !== seq) return;
      meanings = result;
      meaningsError = false;
      if (!savedCaptureId) {
        reviewChoice = result.review.choice;
        reviewReason = result.review.reason;
        reviewDirty = false;
      }
      if (current) {
        const idx = result.candidates.findIndex((candidate) =>
          isSameMeaning(
            { senseId: candidate.senseId, gloss: candidate.gloss },
            { senseId: current.senseId, gloss: current.gloss }
          )
        );
        chosenIndex = idx >= 0 ? idx : null;
      } else {
        chosenIndex = null;
      }
    } catch {
      if (currentSeq !== seq) return;
      meanings = null;
      meaningsError = true;
    } finally {
      if (currentSeq === seq) meaningsLoading = false;
    }
  }

  function closeCapture(returnFocus = true): void {
    seq += 1;
    if (manualOpen) {
      manualOpen = false;
      manualWord = '';
      manualSentence = '';
      manualError = null;
      manualSaving = false;
      lastFocusStart = null;
      resetCaptureState();
      if (returnFocus) {
        void tick().then(() => focusEl(document.getElementById('reader-manual-toggle')));
      }
      return;
    }
    selected = null;
    savedCaptureId = null;
    resetCaptureState();
    if (returnFocus) {
      const start = lastFocusStart;
      lastFocusStart = null;
      void tick().then(() => focusToken(start));
    }
  }

  async function openManual(): Promise<void> {
    if (manualSaving) return;
    if (captureOpen) closeCapture(false);
    seq += 1;
    resetCaptureState();
    manualOpen = true;
    manualWord = '';
    manualSentence = '';
    manualError = null;
    manualSaving = false;
    reviewChoice = 'review';
    reviewReason = 'user';
    lastFocusStart = null;
    await tick();
    await focusEl(document.getElementById('reader-manual-word'));
  }

  /** CU-07a · guardar una palabra/frase escrita a mano, con la misma
   * validación y el mismo camino de guardado que la captura por toque. */
  async function submitManual(): Promise<void> {
    if (manualSaving) return;
    const validation = validateCaptureDraft({
      chapterId: chapter.id,
      selection: manualWord,
      sentence: manualSentence,
      channel: 'manual'
    });
    if (!validation.ok) {
      const key = manualErrorKey(validation.error);
      manualError = key === 'saveError' ? readerCopy.saveError : readerCopy.errors[key];
      await tick();
      await focusEl(
        document.getElementById(key === 'sentenceTooLong' ? 'reader-manual-sentence' : 'reader-manual-word')
      );
      return;
    }
    const value = validation.value;
    const id = crypto.randomUUID();
    const chosenReview: ReviewChoice = reviewChoice;
    const reason: ReviewReason = manualReviewReason();
    manualSaving = true;
    manualError = null;
    saving = true;
    saveError = null;
    offlineNotice = null;
    try {
      // Manual online (content-dev 297b732): el servidor acepta
      // `channel:'manual'` sin gloss/senseId/pos con `meaningStatus:'unverified'`
      // y la decisión Review/Don't review; no requiere `/meanings` ni ítem SRS.
      const result = await createCaptureOnline({
        captureId: id,
        chapterId: value.chapterId,
        selection: value.selection,
        sentence: value.sentence,
        channel: 'manual',
        gloss: null,
        senseId: null,
        meaningStatus: 'unverified',
        meaningCheckedAt: null,
        reviewChoice: chosenReview,
        reviewReason: reason
      });
      if (result.kind === 'ok') {
        const merged = applyServerCapture(result.body, id);
        captureStatus = readerCopy.saved;
        if (merged) lastEditedId = merged.id;
        closeCapture(true);
        void requestSync().then(() => loadCaptures());
        return;
      }
      if (result.kind === 'error') {
        manualError = readerCopy.errorSave;
        await tick();
        await focusEl(document.getElementById('reader-manual-error'));
        return;
      }
      try {
        const offline = await createOfflineCapture({
          chapterId: value.chapterId,
          selection: value.selection,
          sentence: value.sentence,
          channel: 'manual',
          gloss: null,
          senseId: null
        });
        const localId = offline.capture.id;
        addLocalCapture({
          id: localId,
          selection: value.selection,
          sentence: value.sentence,
          gloss: null,
          senseId: null,
          reviewChoice: chosenReview,
          reviewReason: reason
        });
        if (online) void requestSync();
        await loadCaptures();
        captureStatus = readerCopy.savedOffline;
        offlineNotice = readerCopy.errorOfflineOnly;
        lastEditedId = localId;
        closeCapture(true);
      } catch {
        manualError = readerCopy.errorSave;
        await tick();
        await focusEl(document.getElementById('reader-manual-error'));
      }
    } catch {
      manualError = readerCopy.errorSave;
      await tick();
      await focusEl(document.getElementById('reader-manual-error'));
    } finally {
      manualSaving = false;
      saving = false;
    }
  }

  function chooseMeaning(index: number): void {
    if (checkBusy || checkState === 'fit' || checkState === 'not_fit_final') return;
    chosenIndex = index;
    if (checkState === 'not_fit' || checkState === 'error') {
      checkState = 'idle';
      correctMeaning = null;
      feedbackHint = null;
      feedbackWhy = null;
      checkError = null;
    }
  }

  async function runCheck(): Promise<void> {
    if (!selected || !meanings || currentMeaning === null || chosenIndex === null || checkBusy) return;
    if (checkState === 'fit' || checkState === 'not_fit_final') return;
    checkBusy = true;
    checkError = null;
    const chosen = currentMeaning;
    try {
      const response = await checkReaderMeaning({
        selection: selected.text,
        sentence: selected.sentence,
        chapterId: chapter.id,
        pos: meanings.pos,
        selected: { senseId: chosen.senseId, gloss: chosen.gloss },
        attempt
      });
      checkState = checkStateFromOutcome(response.outcome);
      if (response.outcome === 'fit') {
        correctMeaning = { senseId: chosen.senseId, gloss: chosen.gloss, pos: chosen.pos };
        feedbackHint = null;
        feedbackWhy = null;
      } else if (response.outcome === 'not_fit') {
        attempt = 2;
        feedbackHint = response.hint;
        feedbackWhy = null;
        correctMeaning = null;
      } else if (response.outcome === 'not_fit_final') {
        correctMeaning = response.correct;
        feedbackWhy = response.why;
        feedbackHint = response.hint;
      } else {
        correctMeaning = null;
        feedbackHint = null;
        feedbackWhy = null;
      }
    } catch {
      checkState = 'error';
      checkError = readerCopy.checkError;
    } finally {
      checkBusy = false;
    }
  }

  function selectPhrase(): void {
    if (!phraseOffer || !selected || savedCaptureId) return;
    // La frase es otra selección: se piden SUS significados (nueva secuencia),
    // se limpia elección/check y no se reutiliza el sentido de la palabra.
    seq += 1;
    const currentSeq = seq;
    const next: Selection = { ...selected, text: phraseOffer.phrase, kind: 'chunk' };
    selected = next;
    resetCaptureState();
    void loadMeaningsFor(next, currentSeq, null);
  }

  function keepSelection(): void {
    phraseDismissed = true;
  }

  function toggleReview(choice: ReviewChoice): void {
    if (saving || checkBusy) return;
    reviewChoice = choice;
    // Un toque del alumno cambia la razón a `user`: así la línea de decisión
    // dice «you chose…» y el payload lleva reviewReason:'user'.
    reviewReason = 'user';
    reviewDirty = true;
  }

  function togglePanelReview(choice: ReviewChoice): void {
    if (savedCaptureId) {
      const capture = selectedSaved;
      if (capture) void toggleSavedReview(capture, choice);
      return;
    }
    toggleReview(choice);
  }

  async function saveNewCapture(): Promise<void> {
    if (!selected || saving || checkBusy || checkState === 'not_fit') return;
    if (!verifiedReady && !unverifiedReady) return;
    const verified = verifiedReady;
    const meaning = chosenForSave;
    const status = verified ? 'verified' : 'unverified';
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const chosenReview: ReviewChoice = reviewChoice;
    const reason: ReviewReason = reviewDirty ? 'user' : (meanings?.review.reason ?? 'looked_up');
    saving = true;
    saveError = null;
    captureError = null;
    offlineNotice = null;
    const current = selected;
    try {
      const result = await createCaptureOnline({
        captureId: id,
        chapterId: chapter.id,
        selection: current.text,
        sentence: current.sentence,
        channel: 'manual',
        gloss: meaning?.gloss ?? null,
        senseId: meaning?.senseId ?? null,
        meaningStatus: status,
        meaningCheckedAt: verified ? now : null,
        reviewChoice: chosenReview,
        reviewReason: reason
      });
      if (result.kind === 'ok') {
        const merged = applyServerCapture(result.body, id);
        captureStatus = readerCopy.saved;
        if (merged) lastEditedId = merged.id;
        closeCapture(true);
        void requestSync().then(() => loadCaptures());
        return;
      }
      if (result.kind === 'error') {
        saveError = readerCopy.errorSave;
        return;
      }
      try {
        const offline = await createOfflineCapture({
          chapterId: chapter.id,
          selection: current.text,
          sentence: current.sentence,
          channel: 'manual',
          gloss: meaning?.gloss ?? null,
          senseId: meaning?.senseId ?? null
        });
        // El outbox genera su propio captureId (uuidv7): usamos ESE id para
        // la entrada local y para el foco; si usáramos otro, al sincronizar
        // quedarían dos capturas (la del outbox y la local).
        const localId = offline.capture.id;
        addLocalCapture({
          id: localId,
          selection: current.text,
          sentence: current.sentence,
          gloss: meaning?.gloss ?? null,
          senseId: meaning?.senseId ?? null,
          reviewChoice: chosenReview,
          reviewReason: reason
        });
        if (online) void requestSync();
        await loadCaptures();
        captureStatus = readerCopy.savedOffline;
        offlineNotice = readerCopy.errorOfflineOnly;
        lastEditedId = localId;
        closeCapture(true);
      } catch {
        saveError = readerCopy.errorSave;
      }
    } catch {
      saveError = readerCopy.errorSave;
    } finally {
      saving = false;
    }
  }

  async function saveSavedCapture(): Promise<void> {
    if (!savedCaptureId || !selectedSaved || saving || checkBusy || checkState === 'not_fit') return;
    if (!verifiedReady && !unverifiedReady) return;
    const verified = verifiedReady;
    const next = chosenForSave;
    if (!next) return;
    const current = selectedSaved;
    if (isSameMeaning({ senseId: current.senseId ?? null, gloss: current.gloss ?? '' }, next)) {
      pendingChange = null;
      captureStatus = readerCopy.sameMeaning;
      return;
    }
    pendingChange = {
      meaning: next,
      status: verified ? 'verified' : 'unverified',
      checkedAt: verified ? new Date().toISOString() : null
    };
    await tick();
    document.getElementById('reader-capture-change-warning')?.focus({ preventScroll: true });
  }

  async function confirmChangeMeaning(): Promise<void> {
    if (!savedCaptureId || !pendingChange || saving) return;
    const capture = selectedSaved;
    if (!capture) return;
    saving = true;
    saveError = null;
    try {
      const change = pendingChange;
      const body = await changeCaptureMeaning(capture.id, {
        senseId: change.meaning.senseId,
        gloss: change.meaning.gloss,
        pos: change.meaning.pos,
        meaningStatus: change.status,
        meaningCheckedAt: change.checkedAt
      });
      const merged = applyServerCapture(body, capture.id);
      if (merged) {
        merged.gloss = change.meaning.gloss;
        merged.senseId = change.meaning.senseId;
        merged.meaningStatus = change.status;
        merged.meaningCheckedAt = change.checkedAt;
        captures = captures.map((c) => (c.id === merged.id ? { ...merged } : c));
        lastEditedId = merged.id;
      }
      pendingChange = null;
      captureStatus = readerCopy.changedMeaning;
      closeCapture(true);
    } catch {
      saveError = readerCopy.errorMeaning;
      pendingChange = null;
    } finally {
      saving = false;
    }
  }

  function keepCurrentMeaning(): void {
    pendingChange = null;
    void tick().then(() => focusEl(document.getElementById('reader-capture-panel')));
  }

  async function toggleSavedReview(capture: ReaderCapture, choice: ReviewChoice): Promise<void> {
    if (captureBusyId) return;
    if (captureReviewDecision(capture).choice === choice) return;
    captureBusyId = capture.id;
    captureErrorId = null;
    captureError = null;
    try {
      const body = await setCaptureReviewChoice(capture.id, choice);
      const merged = applyServerCapture(body, capture.id);
      if (merged) {
        captures = captures.map((c) =>
          c.id === merged.id
            ? {
                ...c,
                ...merged,
                reviewChoice: body.review?.choice ?? merged.reviewChoice ?? choice,
                reviewReason: (body.review?.reason as ReviewReason | undefined) ?? merged.reviewReason ?? 'user',
                pendingLocal: false,
                fallbackOffline: false
              }
            : c
        );
        lastEditedId = merged.id;
        if (savedCaptureId === capture.id) {
          reviewChoice = body.review?.choice ?? merged.reviewChoice ?? choice;
          reviewReason = (body.review?.reason as ReviewReason | undefined) ?? merged.reviewReason ?? 'user';
          reviewDirty = false;
        }
      }
    } catch {
      captureErrorId = capture.id;
      captureError = readerCopy.errorReview;
    } finally {
      captureBusyId = null;
    }
  }

  async function submitReport(capture: ReaderCapture): Promise<void> {
    if (reportBusy || !capture.id) return;
    reportBusy = true;
    reportError = null;
    try {
      const reasonText = [
        reportReason === 'fit'
          ? readerCopy.reportReasonFit
          : reportReason === 'definition'
            ? readerCopy.reportReasonDefinition
            : readerCopy.reportReasonOther,
        reportText.trim()
      ]
        .filter(Boolean)
        .join(' — ')
        .slice(0, 300);
      const body = await reportCaptureProblem(capture.id, reasonText);
      const merged = applyServerCapture(body, capture.id);
      if (merged) {
        merged.meaningStatus = 'reported';
        merged.reportedAt = merged.reportedAt ?? new Date().toISOString();
        captures = captures.map((c) => (c.id === merged.id ? { ...merged } : c));
      }
      captureStatus = readerCopy.reported;
      lastEditedId = capture.id;
      reportOpenId = null;
      reportText = '';
      reportReason = 'fit';
    } catch {
      reportError = readerCopy.reportError;
    } finally {
      reportBusy = false;
    }
  }

  // --- partes / fin ----------------------------------------------------------
  async function finishPart(partId: string, focusSpot = false): Promise<void> {
    if (finishing || activePartBusy) return;
    const isCurrent = partId === chapter.id;
    if (!online || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      if (isCurrent) finishError = finishCopy.hintOffline;
      return;
    }
    finishing = true;
    activePartBusy = partId;
    finishError = null;
    partError = null;
    try {
      const payload = await finishReaderPart(partId);
      const result = normalizeFinishResult(payload);
      const record =
        typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
      const hasFrames = Array.isArray(record.frames) || Array.isArray(record.spotIt);
      if (!result.chapterFinished && !hasFrames) throw new Error('finish_not_confirmed');
      myParts = myParts.map((p) => (p.id === partId ? { ...p, finished: true } : p));
      if (isCurrent) {
        finished = true;
        spotFrames = result.frames;
        finishStatus = finishCopy.finishedStatus;
        if (focusSpot) {
          closeParts();
          await tick();
          document.getElementById('reader-spot-it-title')?.focus({ preventScroll: true });
        }
      }
    } catch {
      if (isCurrent) finishError = finishCopy.error;
      else partError = readerCopy.errorFinish;
      await tick();
      if (isCurrent) document.getElementById('reader-finish-error')?.focus({ preventScroll: true });
    } finally {
      finishing = false;
      activePartBusy = null;
    }
  }

  async function spotItForPart(part: ReaderPart): Promise<void> {
    if (part.id === chapter.id) {
      closeParts();
      if (finished) {
        await tick();
        document.getElementById('reader-spot-it-title')?.focus({ preventScroll: true });
      } else {
        await finishPart(part.id, true);
      }
      return;
    }
    if (!part.finished) await finishPart(part.id, false);
    if (part.finished || myParts.find((p) => p.id === part.id)?.finished) {
      window.location.href = partHref(part.id);
    }
  }

  function openParts(): void {
    partsOpen = true;
    partsDialog?.showModal();
  }
  function closeParts(): void {
    partsOpen = false;
    partsDialog?.close();
    void focusEl(partsButtonEl);
  }
  function openCredits(): void {
    creditsOpen = true;
    creditsDialog?.showModal();
  }
  function closeCredits(): void {
    creditsOpen = false;
    creditsDialog?.close();
    void focusEl(creditsButtonEl);
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

<svelte:head>
  <title>{chapterLabel}{chapter.title ? ` · ${chapter.title}` : ''} · C1 Advanced</title>
  <meta name="robots" content="noindex" />
</svelte:head>

{#snippet readerSidebar()}
  <LearnerSidebar />
{/snippet}

<AppShell variant="learner" wide="reader" sidebar={readerSidebar}>
  <div
    class="reader"
    id="reader"
    data-width={widthMode}
    data-capture-open={captureOpen ? 'true' : 'false'}
    data-finished={finished ? 'true' : 'false'}
    data-font={fontScale}
  >
    <div class="reader__layout">
      <div class="reader__main" id="reader-main">
        <header class="reader__intro">
          <div class="reader__topline">
            <a class="reader__back" id="reader-back" href={resolve('/app/read')} aria-label={readerCopy.backAria}>
              <span aria-hidden="true">←</span> {readerCopy.back}
            </a>
            <div class="reader__tools">
              <button type="button" class="reader__tool" id="reader-parts-toggle" bind:this={partsButtonEl} onclick={openParts}>
                {readerCopy.parts}
              </button>
              <button type="button" class="reader__tool" id="reader-credits-toggle" bind:this={creditsButtonEl} onclick={openCredits}>
                {readerCopy.credits}
              </button>
            </div>
          </div>
          <div class="reader__heading">
            <h1 class="reader__title" id="reader-title" tabindex="-1">{chapterLabel}</h1>
            {#if chapter.title}
              <p class="reader__chapter-title" id="reader-chapter-title">{chapter.title}</p>
            {/if}
            {#if chapter.bookTitle}
              <p class="reader__book" id="reader-book">
                {chapter.bookTitle}{#if chapter.author}<span class="reader__book-author">{` · ${chapter.author}`}</span>{/if}
              </p>
            {/if}
          </div>
          <div class="reader__meta">
            <p class="reader__part-title" id="reader-part-title">{currentPartTitle}</p>
            {#if lastReadVisible}
              <span class="reader__badge" id="reader-last-read">{readerCopy.lastRead}</span>
            {/if}
            <p class="reader__count" id="reader-capture-count">{capturesCountLabel}</p>
          </div>
          <div class="reader__toolbar">
            {#if hasChunks}
              <button
                type="button"
                class="reader__tool"
                id="reader-highlight-toggle"
                aria-pressed={highlights ? 'true' : 'false'}
                aria-controls="reader-page"
                onclick={() => (highlights = !highlights)}
              >
                {highlights ? readerCopy.highlightHide : readerCopy.highlightShow}
              </button>
            {/if}
            <div class="reader__font" role="group" aria-label={readerCopy.fontControls}>
              <button type="button" class="reader__tool" id="reader-font-smaller" aria-label={readerCopy.fontSmaller} aria-pressed={fontScale === 's'} onclick={() => void setFontScale('s')}>{readerCopy.fontSmaller}</button>
              <button type="button" class="reader__tool" id="reader-font-reset" aria-label={readerCopy.fontReset} aria-pressed={fontScale === 'm'} onclick={() => void setFontScale('m')}>{readerCopy.fontReset}</button>
              <button type="button" class="reader__tool" id="reader-font-larger" aria-label={readerCopy.fontLarger} aria-pressed={fontScale === 'l'} onclick={() => void setFontScale('l')}>{readerCopy.fontLarger}</button>
            </div>
          </div>
        </header>

        {#if finishStatus || finished}
          <p class="reader__status" id="reader-finish-status" role="status">{finishStatus ?? finishCopy.finishedStatus}</p>
        {/if}
        {#if captureStatus}
          <p class="reader__status" id="reader-capture-status" role="status" tabindex="-1">{captureStatus}</p>
        {/if}
        {#if offlineNotice && !captureOpen}
          <p class="reader__warning" id="reader-capture-offline-notice" role="status">{offlineNotice}</p>
        {/if}
        {#if saveWarned}
          <p class="reader__warning" id="reader-position-warning" role="status">
            We couldn't save your place. Reading still works.
          </p>
        {/if}
        {#if pageMeasuring && pages.length === 0}
          <p class="reader__loading" role="status">Loading page…</p>
        {/if}

        <article
          class="reader__page"
          id="reader-page"
          data-page={pageIndex}
          tabindex="-1"
          aria-label={`${readerCopy.pageNav}: ${pageLabel}`}
          bind:this={pageEl}
          ontouchstart={onTouchStart}
          ontouchend={onTouchEnd}
        >
          <div
            class={`reader__page-text${!highlights ? ' reader__page-text--plain' : ''}`}
            id="reader-page-text"
            bind:this={pageTextEl}
          >
            {#each currentBlocks as block, blockIndex (blockIndex)}
              {#each block.items as item, itemIndex (itemIndex)}
                {#if item.kind === 'text'}
                  {item.text}
                {:else}
                  <button
                    type="button"
                    class={`reader__token${item.kind === 'chunk' ? ' reader__token--chunk' : ''}${!highlights && item.kind === 'chunk' ? ' reader__token--plain' : ''}${selected && selected.start === item.start && !savedCaptureId ? ' reader__token--selected' : ''}`}
                    id={selected && selected.start === item.start ? 'reader-capture-return' : `reader-token-${item.start}`}
                    tabindex={selected && selected.start === item.start ? -1 : undefined}
                    data-capture-term={lastFocusStart === item.start ? 'true' : undefined}
                    data-kind={item.kind}
                    data-offset={item.start}
                    onclick={() => void openToken(item.start, item.end, item.text, item.kind === 'chunk' ? 'chunk' : 'word')}
                  >{item.text}{#if item.suffix}<span class="reader__token-suffix">{item.suffix}</span>{/if}</button>
                {/if}
              {/each}
            {/each}
          </div>
        </article>

        <nav class="reader__pager" aria-label={readerCopy.pageNav}>
          <button type="button" class="reader__pager-btn" id="reader-prev" disabled={pageIndex <= 0} onclick={() => void goToPage(pageIndex - 1)}>← {readerCopy.pagePrev}</button>
          <p class="reader__progress" id="reader-progress" role="status" aria-live="polite">{pageLabel}</p>
          <button type="button" class="reader__pager-btn" id="reader-next" disabled={pageIndex >= totalPages - 1} onclick={() => void goToPage(pageIndex + 1)}>{readerCopy.pageNext} →</button>
        </nav>
        <p class="reader__page-hint" id="reader-page-hint">{readerCopy.pageHint}</p>

        <section class="reader__finish" id="reader-finish" aria-labelledby="reader-finish-title">
          <h2 class="reader__h2" id="reader-finish-title">{currentPartTitle}</h2>
          <div class="reader__actions" id="reader-part-actions">
            <button
              type="button"
              class="reader__action reader__action--primary"
              id="reader-finish-chapter"
              data-finished={finished ? 'true' : 'false'}
              disabled={finished || finishing || !online}
              onclick={() => void finishPart(chapter.id, true)}
            >{finished ? finishCopy.finished : finishing ? finishCopy.finishing : finishCopy.action}</button>
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
            <a class="reader__action" id="reader-questions" href={partHref(chapter.id, true)}>{readerCopy.questions}</a>
            <button
              type="button"
              class="reader__action"
              id="reader-spot-it-action"
              disabled={!finished}
              onclick={() => {
                const current = partRows.find((p) => p.id === chapter.id) ?? partRows[0];
                if (current) void spotItForPart(current);
              }}
            >{readerCopy.spotIt}</button>
            {#if nextPartHref}
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
              <a class="reader__action" id="reader-next-part" href={nextPartHref}>{readerCopy.partsNext} →</a>
            {/if}
          </div>
          {#if !online}
            <p class="reader__hint" id="reader-finish-hint">{finishCopy.hintOffline}</p>
          {/if}
          {#if finishError}
            <p class="reader__error" id="reader-finish-error" role="alert" tabindex="-1">{finishError}</p>
          {/if}
        </section>

        <ReaderSpotIt chapterFinished={finished} frames={spotFrames} />

        <footer class="reader__attribution" id="reader-attribution">
          <h2 class="reader__h2" id="reader-attribution-title">{readerCopy.attributionTitle}</h2>
          <p class="reader__attr-intro">{readerCopy.attributionIntro}</p>
          <ul class="reader__attr-list">
            <li>
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
              <a id="reader-attr-wordfreq" class="reader__attr-link" href="https://github.com/rspeer/wordfreq" target="_blank" rel="noopener noreferrer">{readerCopy.attrWordfreq}</a>
            </li>
            <li>
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
              <a id="reader-attr-wordnet" class="reader__attr-link" href="https://github.com/globalwordnet/english-wordnet" target="_blank" rel="noopener noreferrer">{readerCopy.attrWordnet}</a>
            </li>
          </ul>
        </footer>
      </div>

      <div class="reader__side" id="reader-rail">
        <section
          class="reader__panel"
          id="reader-capture-panel"
          data-mode={isPanelMode ? 'panel' : 'sheet'}
          data-state={manualOpen ? 'manual' : savedCaptureId ? 'saved' : selected ? 'selection' : 'idle'}
          tabindex="-1"
          aria-label={captureOpen ? readerCopy.capturePanelEyebrow : readerCopy.wordsTitle}
        >
          <div class="reader__capture-content" id="reader-capture">
          {#if manualOpen}
            <header class="reader__panel-head">
              <div>
                <p class="reader__eyebrow">{readerCopy.capturePanelEyebrow}</p>
                <h2 class="reader__panel-title" id="reader-manual-title">{readerCopy.manualTitle}</h2>
              </div>
              <button type="button" class="reader__icon-btn" id="reader-capture-close" aria-label={readerCopy.close} onclick={() => closeCapture(true)}>×</button>
            </header>
            <form
              class="reader__manual"
              id="reader-manual-form"
              onsubmit={(event) => {
                event.preventDefault();
                void submitManual();
              }}
            >
              <label class="reader__field">
                <span>{readerCopy.manualWordLabel}</span>
                <input
                  id="reader-manual-word"
                  name="reader-manual-word"
                  type="text"
                  maxlength="250"
                  autocomplete="off"
                  bind:value={manualWord}
                  aria-invalid={manualError ? 'true' : undefined}
                />
              </label>
              <label class="reader__field">
                <span>{readerCopy.manualSentenceLabel}</span>
                <textarea
                  id="reader-manual-sentence"
                  name="reader-manual-sentence"
                  rows="2"
                  maxlength="600"
                  bind:value={manualSentence}
                  aria-invalid={manualError ? 'true' : undefined}
                ></textarea>
                <span class="reader__field-hint">
                  {readerCopy.manualSentenceHint} ·
                  <span id="reader-manual-sentence-count">{formatMessage(readerCopy.manualSentenceCount, { count: countWords(manualSentence) })}</span>
                </span>
              </label>
              {#if manualError}
                <p class="reader__error" id="reader-manual-error" role="alert" tabindex="-1">{manualError}</p>
              {/if}
              <div class="reader__decision" id="reader-capture-decision" data-review={reviewChoice === 'review' ? 'true' : 'false'} data-review-choice={reviewChoice}>
                <p class="reader__decision-line" id="reader-capture-review-reason">{reviewChoice === 'review' ? readerCopy.reviewManualReview : readerCopy.reviewManualSkip}</p>
                <div class="reader__review-toggle" role="group" aria-label={formatMessage(readerCopy.reviewGroup, { word: manualWord.trim() || readerCopy.manualToggle })}>
                  <button type="button" id="reader-capture-review" aria-pressed={reviewChoice === 'review' ? 'true' : 'false'} onclick={() => toggleReview('review')}>{readerCopy.review}</button>
                  <button type="button" id="reader-capture-dont-review" aria-pressed={reviewChoice === 'skip' ? 'true' : 'false'} onclick={() => toggleReview('skip')}>{readerCopy.dontReview}</button>
                </div>
              </div>
              <div class="reader__actions">
                <!-- El botón es #reader-manual-submit (H-302/CU-07a); el span
                     interior #reader-manual-save comparte el click (burbujea) para
                     el selector nuevo de la spec sin duplicar el control. -->
                <button type="submit" class="reader__action reader__action--primary" id="reader-manual-submit" disabled={manualSaving}><span id="reader-manual-save">{manualSaving ? readerCopy.saving : readerCopy.manualSubmit}</span></button>
                <button type="button" class="reader__action" id="reader-manual-cancel" onclick={() => closeCapture(true)}>{readerCopy.manualCancel}</button>
              </div>
            </form>
          {:else if captureOpen && selected}
            <header class="reader__panel-head">
              <div>
                <p class="reader__eyebrow">{savedCaptureId ? readerCopy.changeMeaning : readerCopy.capturePanelEyebrow}</p>
                <h2 class="reader__panel-title" id="reader-capture-word">{selected.text}</h2>
              </div>
              <button type="button" class="reader__icon-btn" id="reader-capture-close" aria-label={readerCopy.close} onclick={() => closeCapture(true)}>×</button>
            </header>
            {#if selected.sentence}
              <p class="reader__sentence" id="reader-capture-sentence">{selected.sentence}</p>
            {/if}

            {#if meanings?.pos}
              <p class="reader__pos" id="reader-capture-pos">{formatMessage(readerCopy.posLabel, { pos: meanings.pos })}</p>
            {/if}
            {#if posWarningText}
              <p class="reader__warning" id="reader-capture-pos-warning">{posWarningText}</p>
            {/if}

            {#if meaningsLoading}
              <p class="reader__loading" id="reader-capture-meanings-loading" role="status">{readerCopy.glossLoading}</p>
            {:else if meaningsError}
              <p class="reader__warning" id="reader-capture-meanings-error" role="status">{readerCopy.noMeanings}</p>
            {:else if meanings}
              <fieldset class="reader__meanings" id="reader-capture-meanings">
                <legend>{readerCopy.chooseMeaning}</legend>
                {#each meanings.candidates as candidate, index (candidate.senseId ?? `${candidate.gloss}-${index}`)}
                  <label class={`reader__meaning${chosenIndex === index ? ' reader__meaning--chosen' : ''}${checkState === 'fit' && chosenIndex === index ? ' reader__meaning--correct' : ''}`} data-sense-id={candidate.senseId ?? undefined}>
                    <input
                      type="radio"
                      name="reader-capture-meaning"
                      value={index}
                      checked={chosenIndex === index}
                      disabled={checkBusy || checkState === 'fit' || checkState === 'not_fit_final'}
                      onchange={() => chooseMeaning(index)}
                    />
                    <span>{candidate.gloss}</span>
                    {#if (meanings.posAmbiguous || !meanings.pos) && candidate.pos}
                      <span class="reader__meaning-pos">{candidate.pos}</span>
                    {/if}
                  </label>
                {/each}
              </fieldset>
            {/if}

            {#if checkState === 'fit'}
              <p class="reader__feedback reader__feedback--ok" id="reader-capture-feedback" role="status">{readerCopy.correct}</p>
              <p class="reader__correct" id="reader-capture-correct">{correctMeaning?.gloss ?? currentMeaning?.gloss}</p>
            {:else if checkState === 'not_fit'}
              <p class="reader__feedback reader__feedback--hint" id="reader-capture-feedback" role="status">{readerCopy.notQuite}</p>
              {#if feedbackHint}
                <p class="reader__hint" id="reader-capture-hint">{feedbackHint}</p>
              {/if}
            {:else if checkState === 'not_fit_final'}
              <p class="reader__feedback reader__feedback--hint" id="reader-capture-feedback" role="status">{readerCopy.finalMeaning}</p>
              {#if correctMeaning}
                <p class="reader__correct" id="reader-capture-correct">{correctMeaning.gloss}</p>
              {/if}
              {#if feedbackWhy}
                <p class="reader__why" id="reader-capture-why"><strong>{readerCopy.whyLabel}:</strong> {feedbackWhy}</p>
              {/if}
            {:else if checkState === 'not_authorized'}
              <p class="reader__warning" id="reader-capture-feedback" role="status">{readerCopy.notAuthorized}</p>
              <p class="reader__hint"><a href={resolve('/consent/llm')}>Turn on AI feedback</a></p>
            {:else if checkState === 'unavailable'}
              <p class="reader__warning" id="reader-capture-feedback" role="status">{readerCopy.unavailable}</p>
            {:else if checkState === 'error'}
              <p class="reader__error" id="reader-capture-feedback" role="alert">{checkError ?? readerCopy.checkError}</p>
            {/if}

            {#if phraseOffer && checkState !== 'fit' && checkState !== 'not_fit_final'}
              <div class="reader__phrase" id="reader-capture-phrase">
                <p>{formatMessage(readerCopy.phraseText, { selection: phraseOffer.selection, phrase: phraseOffer.phrase })}</p>
                <div class="reader__actions">
                  <button type="button" class="reader__action" id="reader-capture-phrase-save" onclick={selectPhrase}>{formatMessage(readerCopy.phraseSave, { phrase: phraseOffer.phrase })}</button>
                  <button type="button" class="reader__action" id="reader-capture-phrase-keep" onclick={keepSelection}>{formatMessage(readerCopy.phraseKeep, { selection: phraseOffer.selection })}</button>
                </div>
              </div>
            {/if}

            {#if pendingChange}
              <div class="reader__warning reader__change" id="reader-capture-change-warning" role="alert" tabindex="-1">
                <p>{readerCopy.changeWarning}</p>
                <div class="reader__actions">
                  <button type="button" class="reader__action reader__action--primary" id="reader-capture-change-confirm" disabled={saving} onclick={() => void confirmChangeMeaning()}>{readerCopy.changeMeaning}</button>
                  <button type="button" class="reader__action" id="reader-capture-keep" onclick={keepCurrentMeaning}>{readerCopy.keepCurrentMeaning}</button>
                </div>
              </div>
            {/if}

            {#if !pendingChange}
              <div class="reader__decision" id="reader-capture-decision" data-review={reviewChoice === 'review' ? 'true' : 'false'} data-review-choice={reviewChoice}>
                <p class="reader__decision-line" id="reader-capture-review-reason">{reviewLine(reviewChoice, reviewReason)}</p>
                <div class="reader__review-toggle" role="group" aria-label={formatMessage(readerCopy.reviewGroup, { word: selected.text })}>
                  <button type="button" id="reader-capture-review" aria-pressed={reviewChoice === 'review' ? 'true' : 'false'} onclick={() => togglePanelReview('review')}>{readerCopy.review}</button>
                  <button type="button" id="reader-capture-dont-review" aria-pressed={reviewChoice === 'skip' ? 'true' : 'false'} onclick={() => togglePanelReview('skip')}>{readerCopy.dontReview}</button>
                </div>
              </div>

              <div class="reader__actions reader__actions--capture">
                {#if checkState !== 'fit' && checkState !== 'not_fit_final' && checkState !== 'not_fit'}
                  <button
                    type="button"
                    class="reader__action reader__action--primary"
                    id="reader-capture-check"
                    disabled={chosenIndex === null || checkBusy || meaningsLoading || !meanings}
                    onclick={() => void runCheck()}
                  >{checkBusy ? readerCopy.checkingMeaning : readerCopy.checkMeaning}</button>
                {:else if checkState === 'not_fit'}
                  <button
                    type="button"
                    class="reader__action reader__action--primary"
                    id="reader-capture-retry"
                    disabled={chosenIndex === null || checkBusy}
                    onclick={() => void runCheck()}
                  >{readerCopy.checkAgain}</button>
                {/if}
                {#if verifiedReady}
                  <button type="button" class="reader__action reader__action--primary" id="reader-capture-save" disabled={saving} onclick={() => void (savedCaptureId ? saveSavedCapture() : saveNewCapture())}>{saving ? readerCopy.saving : readerCopy.save}</button>
                {:else if unverifiedReady}
                  <button type="button" class="reader__action reader__action--primary" id="reader-capture-save-anyway" disabled={saving} onclick={() => void (savedCaptureId ? saveSavedCapture() : saveNewCapture())}>{saving ? readerCopy.saving : readerCopy.saveWithoutChecking}</button>
                {/if}
              </div>
            {/if}

            {#if unverifiedReady && checkState !== 'idle'}
              <p class="reader__hint" id="reader-capture-unverified">{readerCopy.unverifiedNote}</p>
            {/if}
            {#if saveError}
              <p class="reader__error" id="reader-capture-error" role="alert">{saveError}</p>
            {/if}
            {#if captureError}
              <p class="reader__error" id="reader-capture-capture-error" role="alert">{captureError}</p>
            {/if}
          {:else}
            <header class="reader__panel-head">
              <div>
                <p class="reader__eyebrow">{readerCopy.capturePanelEyebrow}</p>
                <h2 class="reader__panel-title" id="reader-captures-title">{readerCopy.wordsTitle}</h2>
              </div>
              <span class="reader__panel-count">{wordsCountLabel}</span>
            </header>
            {#if syncWarningCount > 0}
              <p class="reader__warning" id="reader-capture-sync-warning" role="status">
                {syncWarningCount === 1
                  ? readerCopy.syncWarningOne
                  : formatMessage(readerCopy.syncWarningMany, { count: syncWarningCount })}
                <button type="button" class="reader__link-btn" id="reader-capture-sync-retry" onclick={() => void requestSync().then(() => loadCaptures())}>{readerCopy.syncRetry}</button>
              </p>
            {/if}
            {#if captures.length > 0}
              <ul class="reader__capture-list" id="reader-captures">
                {#each captures as capture (capture.id)}
                  <li
                    class="reader__capture"
                    id={`reader-capture-${capture.id}`}
                    data-capture-id={capture.id}
                    data-status={capture.serverSeq == null ? 'pending' : 'synced'}
                    data-capture-status={capture.status}
                    data-last-edited={lastEditedId === capture.id ? 'true' : undefined}
                  >
                    <div class="reader__capture-head">
                      <button type="button" class="reader__word-btn" onclick={() => void openSavedCapture(capture)}>{capture.selection}</button>
                      <button type="button" class="reader__link-btn" id={captures.length === 1 ? 'reader-capture-change-meaning' : `reader-capture-change-${capture.id}`} onclick={() => void openSavedCapture(capture)}>{readerCopy.changeMeaning}</button>
                    </div>
                    {#if capture.gloss}
                      <p class="reader__capture-gloss">{capture.gloss}</p>
                    {/if}
                    {#if capture.meaningStatus === 'reported'}
                      <p class="reader__capture-flag" id={`reader-capture-reported-${capture.id}`}>{readerCopy.reported}</p>
                    {:else if capture.meaningStatus === 'unverified'}
                      <p class="reader__capture-flag" id={captures.length === 1 ? 'reader-capture-unverified' : `reader-capture-unverified-${capture.id}`}>{readerCopy.unverifiedStatus}</p>
                    {/if}
                    <p class="reader__decision-line" data-review={captureReviewDecision(capture).choice === 'review' ? 'true' : 'false'} data-review-choice={captureReviewDecision(capture).choice}>{reviewLine(captureReviewDecision(capture).choice, captureReviewDecision(capture).reason)}</p>
                    <div class="reader__review-toggle" role="group" aria-label={formatMessage(readerCopy.reviewGroup, { word: capture.selection })}>
                      <button type="button" id={`reader-capture-review-${capture.id}`} aria-pressed={captureReviewDecision(capture).choice === 'review' ? 'true' : 'false'} disabled={captureBusyId === capture.id || capture.serverSeq == null} onclick={() => void toggleSavedReview(capture, 'review')}>{readerCopy.review}</button>
                      <button type="button" id={`reader-capture-dont-review-${capture.id}`} aria-pressed={captureReviewDecision(capture).choice === 'skip' ? 'true' : 'false'} disabled={captureBusyId === capture.id || capture.serverSeq == null} onclick={() => void toggleSavedReview(capture, 'skip')}>{readerCopy.dontReview}</button>
                    </div>
                    {#if capture.fallbackOffline || capture.pendingLocal}
                      <p class="reader__capture-flag" id={`reader-capture-offline-${capture.id}`}>{readerCopy.errorOfflineOnly}</p>
                    {/if}
                    {#if captureErrorId === capture.id}
                      <p class="reader__error" id={`reader-capture-error-${capture.id}`} role="alert">{captureError}</p>
                    {/if}
                    {#if reportOpenId === capture.id}
                      <div class="reader__report" id={captures.length === 1 ? 'reader-capture-report-form' : `reader-capture-report-form-${capture.id}`}>
                        <fieldset>
                          <legend>{readerCopy.reportTitle}</legend>
                          <label><input type="radio" name={`report-${capture.id}`} checked={reportReason === 'fit'} onchange={() => (reportReason = 'fit')} /> {readerCopy.reportReasonFit}</label>
                          <label><input type="radio" name={`report-${capture.id}`} checked={reportReason === 'definition'} onchange={() => (reportReason = 'definition')} /> {readerCopy.reportReasonDefinition}</label>
                          <label><input type="radio" name={`report-${capture.id}`} checked={reportReason === 'other'} onchange={() => (reportReason = 'other')} /> {readerCopy.reportReasonOther}</label>
                        </fieldset>
                        <label class="reader__report-note">
                          <span>{readerCopy.reportNoteLabel}</span>
                          <textarea maxlength="300" rows="2" bind:value={reportText}></textarea>
                        </label>
                        {#if reportError}
                          <p class="reader__error" role="alert">{reportError}</p>
                        {/if}
                        <div class="reader__actions">
                          <button type="button" class="reader__action reader__action--primary" disabled={reportBusy} onclick={() => void submitReport(capture)}>{reportBusy ? readerCopy.saving : readerCopy.reportSubmit}</button>
                          <button type="button" class="reader__action" onclick={() => { reportOpenId = null; reportError = null; }}>{readerCopy.reportCancel}</button>
                        </div>
                      </div>
                    {:else}
                      <div class="reader__capture-actions">
                        <button type="button" class="reader__link-btn" id={captures.length === 1 ? 'reader-capture-report' : `reader-capture-report-${capture.id}`} disabled={capture.meaningStatus === 'reported' || capture.serverSeq == null} onclick={() => { reportOpenId = capture.id; reportError = null; reportReason = 'fit'; reportText = ''; }}>{readerCopy.report}</button>
                      </div>
                    {/if}
                  </li>
                {/each}
              </ul>
            {:else if capturesLoaded}
              <p class="reader__empty" id="reader-captures-empty">{readerCopy.capturesEmpty}</p>
            {/if}
            <button type="button" class="reader__action reader__action--block" id="reader-manual-toggle" onclick={() => void openManual()}>{readerCopy.manualToggle}</button>
            <p class="reader__hint">Your captures are private to you. They stay on this device until they sync.</p>
          {/if}
          {#if !captureOpen && captureError}
            <p class="reader__error" id="reader-capture-error" role="alert">{captureError}</p>
          {/if}
          </div>
        </section>
      </div>
    </div>

    <dialog class="reader__dialog" id="reader-parts" bind:this={partsDialog} aria-labelledby="reader-parts-title" onclose={() => (partsOpen = false)}>
      <div class="reader__dialog-body">
        <header class="reader__dialog-head">
          <h2 id="reader-parts-title">{readerCopy.partsTitle}</h2>
          <button type="button" class="reader__icon-btn" id="reader-parts-close" aria-label={readerCopy.partsClose} onclick={closeParts}>×</button>
        </header>
        {#if myParts.length === 0}
          <p class="reader__hint" id="reader-parts-single">This book has one part here. Parts from a PDF appear once the book has more than one.</p>
        {/if}
        <div class="reader__parts-top">
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
          <a class="reader__action reader__action--primary" id="reader-parts-continue" href={continueHref}>{readerCopy.partsContinue}</a>
          {#if previousPartHref}
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
            <a class="reader__action" id="reader-parts-previous" href={previousPartHref}>{readerCopy.partsPrevious}</a>
          {/if}
          {#if nextPartHref}
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
            <a class="reader__action" id="reader-parts-next" href={nextPartHref}>{readerCopy.partsNext}</a>
          {/if}
        </div>
        <ul class="reader__parts-list" id="reader-parts-list">
          {#each partRows as part (part.id)}
            <li class="reader__part" data-part-id={part.id} data-finished={part.finished ? 'true' : 'false'} data-current={part.id === chapter.id ? 'true' : undefined}>
              <div class="reader__part-head">
                <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
                <a class="reader__part-link" href={partHref(part.id)}>{partLabel(part)}</a>
                {#if part.id === chapter.id}
                  <span class="reader__tag" id={`reader-part-current-${part.id}`}>{readerCopy.partsCurrent}</span>
                {/if}
                {#if part.isLastRead}
                  <span class="reader__badge" id={`reader-part-lastread-${part.id}`}>{readerCopy.lastRead}</span>
                {/if}
                {#if part.finished}
                  <span class="reader__tag" id={`reader-part-read-${part.id}`}>{readerCopy.partsFinished}</span>
                {:else}
                  <span class="reader__tag reader__tag--muted" id={`reader-part-unread-${part.id}`}>{readerCopy.partsUnread}</span>
                {/if}
              </div>
              <p class="reader__part-count">
                {#if part.id === nextPartId}
                  <span class="reader__tag">{readerCopy.partsUpNext}</span>
                {/if}
                {part.wordCount} words
              </p>
              <div class="reader__part-actions">
                <button type="button" class="reader__action" id={`reader-part-finish-${part.id}`} disabled={part.finished || activePartBusy === part.id || !online} onclick={() => void finishPart(part.id, false)}>{part.finished ? readerCopy.partsFinished : finishing && activePartBusy === part.id ? finishCopy.finishing : finishCopy.action}</button>
                <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
                <a class="reader__action" id={`reader-part-questions-${part.id}`} href={partHref(part.id, true)}>{readerCopy.questions}</a>
                <button type="button" class="reader__action" id={`reader-part-spot-it-${part.id}`} disabled={activePartBusy === part.id || (!part.finished && !online)} onclick={() => void spotItForPart(part)}>{readerCopy.spotIt}</button>
              </div>
            </li>
          {/each}
        </ul>
        {#if partError}
          <p class="reader__error" id="reader-part-error" role="alert">{partError}</p>
        {/if}
      </div>
    </dialog>

    <dialog class="reader__dialog" id="reader-credits" bind:this={creditsDialog} aria-labelledby="reader-credits-title" onclose={() => (creditsOpen = false)}>
      <div class="reader__dialog-body">
        <header class="reader__dialog-head">
          <h2 id="reader-credits-title">{readerCopy.creditsTitle}</h2>
          <button type="button" class="reader__icon-btn" id="reader-credits-close" aria-label={readerCopy.creditsClose} onclick={closeCredits}>×</button>
        </header>
        <ul class="reader__credits-list">
          <li>
            <strong>Open English WordNet 2026</strong>
            <span>Definitions · CC BY 4.0</span>
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
            <a href="https://github.com/globalwordnet/english-wordnet" target="_blank" rel="noopener noreferrer">Open English WordNet</a>
          </li>
          <li>
            <strong>wordfreq 3.1.1 (Robyn Speer)</strong>
            <span>Frequency data · CC BY-SA 4.0</span>
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
            <a href="https://github.com/rspeer/wordfreq" target="_blank" rel="noopener noreferrer">wordfreq</a>
          </li>
        </ul>
      </div>
    </dialog>
  </div>
</AppShell>

<style>
  .reader {
    --reader-page-block: clamp(16rem, calc(100dvh - 22rem), 44rem);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-normal);
  }
  .reader[data-font='s'] {
    --reader-page-font: 1rem;
    --reader-page-line: 1.65;
  }
  .reader[data-font='m'] {
    --reader-page-font: 1.1875rem;
    --reader-page-line: 1.7;
  }
  .reader[data-font='l'] {
    --reader-page-font: 1.375rem;
    --reader-page-line: 1.75;
  }
  .reader__layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-5);
    align-items: start;
  }
  @media (min-width: 64rem) {
    .reader__layout {
      grid-template-columns: minmax(0, 1fr) var(--reader-panel-width);
      gap: var(--space-6);
    }
    .reader[data-width='wide'] .reader__layout {
      grid-template-columns: minmax(0, var(--reader-page-measure)) minmax(0, var(--reader-panel-width));
      justify-content: space-between;
    }
  }
  .reader__main {
    min-inline-size: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .reader__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .reader__topline {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    flex-wrap: wrap;
  }
  .reader__back {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-block-size: 2.75rem;
    color: var(--color-primary);
    font-weight: var(--font-weight-semibold);
    text-decoration: none;
  }
  .reader__back:hover {
    text-decoration: underline;
  }
  .reader__tools {
    display: flex;
    gap: var(--space-2);
    align-items: center;
  }
  .reader__tool {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-block-size: 2.75rem;
    min-inline-size: 2.75rem;
    padding: var(--space-1) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .reader__tool:hover {
    background: var(--color-surface-alt);
  }
  .reader__tool[aria-pressed='true'] {
    background: var(--color-primary-soft);
    border-color: var(--color-primary);
    color: var(--color-primary-strong);
    font-weight: var(--font-weight-semibold);
  }
  .reader__heading {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .reader__title {
    margin: 0;
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
  }
  .reader__chapter-title {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
  }
  .reader__book {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }
  .reader__meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-2);
    font-size: var(--text-sm);
  }
  .reader__part-title {
    margin: 0;
    font-weight: var(--font-weight-semibold);
  }
  .reader__badge {
    display: inline-flex;
    align-items: center;
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-exam-soft);
    color: var(--color-exam);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
  }
  .reader__count {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }
  .reader__toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .reader__font {
    display: flex;
    gap: var(--space-1);
  }
  .reader__status {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
    font-size: var(--text-sm);
  }
  .reader__warning {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-warning, var(--color-border));
    border-radius: var(--radius-sm);
    background: var(--color-warning-soft, var(--color-surface-alt));
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
  .reader__loading,
  .reader__hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }
  .reader__error {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background: var(--color-danger-soft, var(--color-surface-alt));
    color: var(--color-danger, var(--color-text));
    font-size: var(--text-sm);
  }
  .reader__page {
    margin: 0;
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    box-shadow: var(--shadow-card);
    min-inline-size: 0;
    outline: none;
  }
  @media (min-width: 64rem) {
    .reader__page {
      padding: var(--space-6);
    }
  }
  .reader__page:focus-visible {
    outline: 2px solid var(--color-focus, var(--color-primary));
    outline-offset: 2px;
  }
  .reader__page-text {
    position: relative;
    block-size: var(--reader-page-block);
    overflow: hidden;
    font-family: 'Source Serif 4', Georgia, serif;
    font-size: var(--reader-page-font);
    line-height: var(--reader-page-line);
    white-space: pre-wrap;
    overflow-wrap: break-word;
    color: var(--color-text);
  }
  .reader__token {
    display: inline;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 2px;
    background: transparent;
    color: inherit;
    font: inherit;
    line-height: inherit;
    cursor: pointer;
    text-align: start;
  }
  .reader__token:hover {
    background: var(--color-primary-soft);
  }
  .reader__token--chunk {
    background: var(--color-primary-soft);
    box-shadow: inset 0 -1px 0 var(--color-primary);
  }
  .reader__token--chunk.reader__token--plain,
  .reader__page-text--plain .reader__token--chunk {
    background: transparent;
    box-shadow: none;
  }
  .reader__token--selected {
    background: var(--color-exam-soft);
    box-shadow: inset 0 0 0 2px var(--color-exam);
  }
  .reader__token:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 1px;
  }
  :global(.reader__measure) {
    position: absolute;
    inset-block-start: 0;
    inset-inline-start: 0;
    visibility: hidden;
    pointer-events: none;
    font-family: 'Source Serif 4', Georgia, serif;
    white-space: pre-wrap;
    overflow-wrap: break-word;
  }
  :global(.reader__measure-block) {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: break-word;
  }
  .reader__pager {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    flex-wrap: wrap;
  }
  .reader__pager-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-block-size: 2.75rem;
    padding: var(--space-2) var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }
  .reader__pager-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .reader__progress {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    text-align: center;
  }
  .reader__page-hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    text-align: center;
  }
  .reader__finish {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }
  .reader__h2 {
    margin: 0;
    font-size: var(--text-lg);
  }
  .reader__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-items: center;
  }
  .reader__action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-block-size: 2.75rem;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    text-decoration: none;
    cursor: pointer;
  }
  .reader__action:hover {
    background: var(--color-surface-alt);
  }
  .reader__action:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .reader__action--primary {
    border-color: var(--color-primary);
    background: var(--color-primary);
    color: var(--color-on-primary, #fff);
  }
  .reader__action--primary:hover {
    background: var(--color-primary-strong);
  }
  .reader__attribution {
    padding-block: var(--space-3);
    border-top: var(--border-width) solid var(--color-border);
    font-size: var(--text-xs);
    color: var(--color-text-muted);
  }
  .reader__attr-intro {
    margin: var(--space-1) 0;
  }
  .reader__attr-list {
    margin: 0;
    padding-inline-start: var(--space-4);
  }
  .reader__attr-link {
    display: inline-flex;
    align-items: center;
    min-block-size: 1.5rem;
    min-inline-size: 1.5rem;
    padding-block: var(--space-1);
    color: var(--color-primary);
  }
  .reader__attr-list li + li {
    margin-block-start: var(--space-1);
  }
  .reader__side {
    min-inline-size: 0;
  }
  @media (min-width: 64rem) {
    .reader__side {
      position: sticky;
      top: var(--space-5);
    }
  }
  .reader__panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }
  .reader__panel[data-state='selection'],
  .reader__panel[data-state='saved'],
  .reader__panel[data-state='manual'] {
    box-shadow: var(--shadow-card);
  }
  .reader__manual {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .reader__field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }
  .reader__field input,
  .reader__field textarea {
    font: inherit;
    font-weight: var(--font-weight-regular, 400);
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-bg);
    color: var(--color-text);
    min-block-size: 2.75rem;
  }
  .reader__field textarea {
    resize: vertical;
  }
  .reader__field input:focus-visible,
  .reader__field textarea:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 1px;
  }
  .reader__field-hint {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: 400;
  }
  .reader__action--block {
    inline-size: 100%;
  }
  @media (max-width: 63.99rem) {
    .reader__panel[data-mode='sheet'][data-state='selection'],
    .reader__panel[data-mode='sheet'][data-state='saved'],
    .reader__panel[data-mode='sheet'][data-state='manual'] {
      position: fixed;
      inset-inline: 0;
      inset-block-end: 0;
      z-index: var(--z-overlay);
      max-block-size: 72dvh;
      overflow: auto;
      border-radius: var(--radius-lg) var(--radius-lg) 0 0;
      padding: var(--space-4) var(--space-4) var(--space-6);
    }
  }
  .reader__capture-content {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }
  .reader__panel-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-3);
  }
  .reader__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .reader__panel-title {
    margin: 0;
    font-size: var(--text-xl);
    overflow-wrap: anywhere;
  }
  .reader__panel-count {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    white-space: nowrap;
  }
  .reader__icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-block-size: 2.75rem;
    min-inline-size: 2.75rem;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-xl);
    cursor: pointer;
  }
  .reader__sentence {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border-inline-start: 3px solid var(--color-primary);
    background: var(--color-surface-alt);
    font-family: 'Source Serif 4', Georgia, serif;
    font-size: var(--text-sm);
    line-height: var(--leading-normal);
    overflow-wrap: anywhere;
  }
  .reader__pos {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    text-transform: uppercase;
  }
  .reader__meanings {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    border: 0;
    min-inline-size: 0;
  }
  .reader__meanings legend {
    margin-block-end: var(--space-2);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }
  .reader__meaning {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    min-block-size: 2.75rem;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    cursor: pointer;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
  .reader__meaning--chosen {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
  }
  .reader__meaning--correct {
    border-color: var(--color-success, var(--color-primary));
    background: var(--color-success-soft, var(--color-primary-soft));
  }
  .reader__meaning input {
    margin-block-start: 0.25rem;
    accent-color: var(--color-primary);
  }
  .reader__meaning-pos {
    margin-inline-start: auto;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    white-space: nowrap;
  }
  .reader__feedback {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }
  .reader__feedback--ok {
    color: var(--color-success, var(--color-primary-strong));
  }
  .reader__feedback--hint {
    color: var(--color-text);
  }
  .reader__correct {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
  }
  .reader__why {
    margin: 0;
    font-size: var(--text-sm);
  }
  .reader__phrase {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
    font-size: var(--text-sm);
  }
  .reader__phrase p {
    margin: 0;
  }
  .reader__change {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .reader__change p {
    margin: 0;
  }
  .reader__decision {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-block: var(--space-2);
    border-top: var(--border-width) solid var(--color-border);
  }
  .reader__decision-line {
    margin: 0;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
  .reader__review-toggle {
    display: inline-flex;
    gap: var(--space-1);
    flex-wrap: wrap;
  }
  .reader__review-toggle button {
    min-block-size: 2.5rem;
    padding: var(--space-1) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .reader__review-toggle button[aria-pressed='true'] {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-weight: var(--font-weight-semibold);
  }
  .reader__review-toggle button:disabled {
    opacity: 0.55;
    cursor: default;
  }
  .reader__actions--capture {
    padding-block-start: var(--space-2);
    border-top: var(--border-width) solid var(--color-border);
  }
  .reader__capture-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .reader__capture {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .reader__capture-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .reader__word-btn {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-primary);
    font: inherit;
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    text-align: start;
    cursor: pointer;
  }
  .reader__word-btn:hover {
    text-decoration: underline;
  }
  .reader__capture-gloss {
    margin: 0;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
  .reader__capture-flag {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
  }
  .reader__capture-actions {
    display: flex;
    gap: var(--space-2);
  }
  .reader__link-btn {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-primary);
    font: inherit;
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    text-decoration: underline;
    cursor: pointer;
  }
  .reader__link-btn:disabled {
    color: var(--color-text-muted);
    cursor: default;
    text-decoration: none;
  }
  .reader__report {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
    font-size: var(--text-sm);
  }
  .reader__report fieldset {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    border: 0;
  }
  .reader__report legend {
    margin-block-end: var(--space-1);
    font-weight: var(--font-weight-semibold);
  }
  .reader__report-note {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .reader__report textarea {
    font: inherit;
    padding: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }
  .reader__empty {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }
  dialog.reader__dialog {
    inline-size: min(32rem, calc(100vw - 2rem));
    max-block-size: 85dvh;
    padding: 0;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    color: var(--color-text);
  }
  dialog.reader__dialog::backdrop {
    background: rgb(15 23 42 / 0.45);
  }
  .reader__dialog-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-5);
    overflow: auto;
    max-block-size: 85dvh;
  }
  .reader__dialog-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }
  .reader__dialog-head h2 {
    margin: 0;
    font-size: var(--text-xl);
  }
  .reader__parts-top {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .reader__parts-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .reader__part {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .reader__part[data-current='true'] {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
  }
  .reader__part-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .reader__part-link {
    color: var(--color-primary);
    font-weight: var(--font-weight-semibold);
    text-decoration: none;
  }
  .reader__part-link:hover {
    text-decoration: underline;
  }
  .reader__tag {
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-exam-soft);
    color: var(--color-exam);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
  }
  .reader__tag--muted {
    background: var(--color-surface-alt);
    color: var(--color-text-muted);
  }
  .reader__part-count {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
  }
  .reader__part-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }
  .reader__credits-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .reader__credits-list li {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    font-size: var(--text-sm);
  }
  .reader__credits-list span {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
  }
  .reader__credits-list a {
    color: var(--color-primary);
    font-weight: var(--font-weight-semibold);
  }
  @media (max-width: 47.99rem) {
    .reader__page {
      padding: var(--space-4);
    }
    .reader__title {
      font-size: var(--text-xl);
    }
  }
</style>

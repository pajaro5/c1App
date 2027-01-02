<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { goto, invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import WritingGuide from './WritingGuide.svelte';
  import WriteSteps from './WriteSteps.svelte';
  import WriteExpressions from './WriteExpressions.svelte';
  import {
    CREATIVE_CRITERIA,
    type CreativeState,
    type CreativeView
  } from '$lib/client/creative';
  import {
    WRITE_MAX_PARAGRAPHS,
    WRITE_MIN_PARAGRAPHS,
    activeTemplate,
    buildParagraphs,
    extraParagraphFor,
    insertStarterText,
    layoutStorageKey,
    paragraphFunctions,
    parseStoredFunctions,
    serializeParagraphs,
    type WriteParagraph
  } from '$lib/client/write-paragraphs';

  // H-503 · producción creativa semanal (CU-33/CU-15; lectura-escritura.md
  // §4.2–4.3). Pantalla propia `/app/writing/creative`: consigna semanal,
  // 3–5 marcos C-07 obligatorios (plan H-502 + due), borrador con autosave,
  // envío a H-411 semanal (4 bandas, sin autoevaluación/Result H-411) y
  // feedback por chunk (Good/Easy/Hard/Again). El pasaje del libro nunca se
  // muestra ni entra en URLs/logs; el texto del alumno no se reescribe.
  let { view }: { view: CreativeView } = $props();

  const c = copy.creative;
  const criteriaLabels = c.criteria as Record<string, string>;
  const ratingLabels = c.ratings as Record<string, string>;
  const err = c.errors as Record<string, string>;

  const minWords = $derived(view.task?.wordCount.min ?? 180);
  const maxWords = $derived(view.task?.wordCount.max ?? 220);
  const submitted = $derived(
    Boolean(
      view.draft.submittedAt ||
        view.draft.evaluationId ||
        view.evaluation ||
        view.state === 'evaluating' ||
        view.state === 'feedback'
    )
  );

  // Valores iniciales del load; el componente se monta de nuevo tras cada
  // navegación/recarga (H-503 no edita el intento ya enviado).
  // 56 · el editor muestra un bloque por párrafo; `text` sigue siendo el único
  // borrador serializado (`drafts.text`), igual que antes para H-503.
  const cw = copy.write;
  const templateInfo = $derived(activeTemplate(view));
  let paragraphs = $state<WriteParagraph[]>(untrack(() => buildParagraphs(view)));
  let hydrated = $state(false);
  let confirmRemove = $state<number | null>(null);
  let guideOpen = $state(true);
  const text = $derived(serializeParagraphs(paragraphs));
  const step = $derived<1 | 2 | 3>(view.task ? 3 : 1);
  let attemptId = $state(untrack(() => view.draft.attemptId));
  let localGenerating = $state(false);
  let localSubmitting = $state(false);
  let taskError = $state(untrack(() => view.taskPending || view.state === 'error'));
  let formError = $state<string | null>(null);
  let saveState = $state<'idle' | 'saving' | 'saved' | 'error'>(
    untrack(() => (view.draft.savedAt ? 'saved' : 'idle'))
  );

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSaved = untrack(() => view.draft.text);

  const wordCount = $derived(countWords(text));
  const hint = $derived(
    wordCount < minWords
      ? c.hintUnder
      : wordCount <= maxWords
        ? c.hintWithin
        : c.hintOver
  );
  const errorText = $derived(formError ?? (taskError ? c.taskError : null));
  const savingText = $derived(
    saveState === 'saving'
      ? c.saving
      : saveState === 'error'
        ? c.saveError
        : saveState === 'saved' || view.draft.savedAt
          ? c.saved
          : ''
  );

  const normalizedText = $derived(normalizeLoose(text));
  const recordingRows = $derived(
    view.requiredChunks.map((chunk) => ({
      chunk,
      used: normalizedText.includes(normalizeLoose(chunk.lemma || chunk.frame)),
      sourceLabel:
        chunk.source === 'plan'
          ? c.planSource
          : chunk.source === 'new'
            ? c.newSource
            : c.dueSource
    }))
  );

  const chunkFeedbackRows = $derived(
    view.chunkFeedback.chunks.map((entry) => {
      const required = view.requiredChunks.find((chunk) => chunk.id === entry.chunkId);
      const dataRating = entry.rating === 'absent' ? 'again' : entry.rating;
      return {
        ...entry,
        label: required?.frame || entry.chunkId,
        source: required?.source ?? null,
        // El load usa `absent` como rating interno; el contrato muestra `Again`.
        ratingLabel: ratingLabels[dataRating] ?? entry.rating,
        dataRating
      };
    })
  );

  // H-311 · phrasal verbs: requisito visible (verbo + significado) y feedback
  // de uso. `absent` no es `Again`: no usarlos no penaliza.
  const phrasalRows = $derived(
    view.requiredPhrasalVerbs.map((pv) => ({
      ...pv,
      used: normalizedText.includes(normalizeLoose(pv.verb))
    }))
  );
  const expressionUsedCount = $derived(
    recordingRows.filter((row) => row.used).length + phrasalRows.filter((row) => row.used).length
  );
  const expressionTotal = $derived(recordingRows.length + phrasalRows.length);
  const phrasalFeedbackRows = $derived(
    view.phrasalFeedback.chunks.map((entry) => ({
      ...entry,
      verb: entry.verb || entry.chunkId,
      meaning: entry.meaning || '',
      ratingLabel:
        entry.rating === 'absent'
          ? c.phrasalNotUsed
          : (ratingLabels[entry.rating] ?? entry.rating)
    }))
  );

  const evalBands = $derived(view.evaluation?.bands ?? null);
  const bandRows = $derived(
    CREATIVE_CRITERIA.map((criterion) => ({
      criterion,
      label: criteriaLabels[criterion] ?? criterion,
      band: evalBands ? evalBands[criterion] : null
    }))
  );
  // H-317 · estado real de la corrección: en curso (queued/running), fallida
  // (pending, con Try again) o lista (completed/partial). El aviso de espera
  // larga aparece a los 2 minutos; nunca se queda en "on its way" sin fin.
  const evaluationStatus = $derived(view.evaluation?.status ?? null);
  const evalInProgress = $derived(
    submitted &&
      (evaluationStatus === 'queued' ||
        evaluationStatus === 'running' ||
        (evaluationStatus === null && view.state === 'evaluating'))
  );
  const evalFailed = $derived(submitted && evaluationStatus === 'pending');
  const evalNotAuthorized = $derived(submitted && evaluationStatus === 'not_authorized');
  const evalPending = $derived(
    submitted &&
      (view.evaluation === null ||
        ['queued', 'running', 'pending', 'not_authorized'].includes(view.evaluation.status) ||
        view.state === 'evaluating')
  );
  const evalFeedback = $derived(
    submitted &&
      view.evaluation !== null &&
      ['completed', 'partial'].includes(view.evaluation.status)
  );
  const evalStatus = $derived(
    evalFailed
      ? 'failed'
      : evalNotAuthorized
        ? 'unauthorized'
        : evalInProgress
          ? 'in_progress'
          : evalFeedback
            ? 'ready'
            : 'none'
  );
  let slow = $state(false);
  const chunkPending = $derived(
    submitted &&
      view.chunkFeedback.state !== 'ready' &&
      (view.chunkFeedback.state === 'pending' || view.chunkFeedback.state === 'error')
  );
  const chunkReady = $derived(
    submitted && view.chunkFeedback.state === 'ready' && chunkFeedbackRows.length > 0
  );

  // H-317 · mientras la evaluación está en cola/en marcha, refresca la vista
  // (load sin LLM) cada 3 s; se detiene al llegar a feedback/pending.
  $effect(() => {
    if (!evalInProgress) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (stopped) return;
      try {
        await invalidateAll();
      } catch {
        // Un fallo de red no corta la espera; el siguiente intento reevalúa.
      }
      if (!stopped) timer = setTimeout(() => void poll(), 3000);
    };
    timer = setTimeout(() => void poll(), 3000);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  });

  // H-317 · a los 2 minutos desde el inicio de la corrección se avisa de que
  // está tardando y de que puede volver luego; no se queda en "on its way".
  $effect(() => {
    const startedAt = view.evaluation?.createdAt ?? view.draft.submittedAt;
    if (!evalInProgress || !startedAt) {
      slow = false;
      return;
    }
    const started = Date.parse(startedAt);
    if (!Number.isFinite(started)) {
      slow = false;
      return;
    }
    const update = () => {
      slow = Date.now() - started >= 2 * 60 * 1000;
    };
    update();
    const timer = setInterval(update, 5000);
    return () => clearInterval(timer);
  });

  const rootState = $derived.by<CreativeState>(() => {
    if (
      view.state === 'no_chapter' ||
      view.state === 'not_authorized' ||
      view.state === 'chunks_unavailable'
    ) {
      return view.state;
    }
    if (localGenerating) return 'generating';
    if (localSubmitting) return 'submitting';
    if (taskError) return 'error';
    if (submitted) {
      if (evalPending) return 'evaluating';
      if (evalFeedback) return 'feedback';
    }
    return 'writing';
  });

  function countWords(value: string): number {
    const trimmed = value.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }

  function normalizeLoose(value: string): string {
    return value
      .toLowerCase()
      .replace(/[’]/g, "'")
      .replace(/[^a-z0-9']+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function newId(): string {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
    } catch {
      // Sin Web Crypto: se usa un id local suficiente para idempotencia básica.
    }
    const a = new Uint8Array(16);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(a);
    }
    return Array.from(a, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  function storageKey(): string {
    return `c1.creative.draft.${view.weekStart || 'current'}`;
  }

  function readLocal(): string {
    try {
      return window.localStorage.getItem(storageKey()) ?? '';
    } catch {
      return '';
    }
  }

  function writeLocal(value: string): void {
    try {
      if (value) window.localStorage.setItem(storageKey(), value);
      else window.localStorage.removeItem(storageKey());
    } catch {
      // Sin almacenamiento local: el borrador sigue en memoria y en servidor.
    }
  }

  function readLayout(): string[] | null {
    try {
      return parseStoredFunctions(window.localStorage.getItem(layoutStorageKey(view)));
    } catch {
      return null;
    }
  }

  function writeLayout(): void {
    try {
      window.localStorage.setItem(
        layoutStorageKey(view),
        JSON.stringify(paragraphFunctions(paragraphs))
      );
    } catch {
      // Sin almacenamiento local: los párrafos siguen en memoria/servidor.
    }
  }

  function clearLayout(): void {
    try {
      window.localStorage.removeItem(layoutStorageKey(view));
    } catch {
      // nada
    }
  }

  function clearLocal(): void {
    try {
      window.localStorage.removeItem(storageKey());
    } catch {
      // nada
    }
    clearLayout();
  }

  function humanizeFunction(value: string): string {
    const labels = (copy.writingGuide.functions ?? {}) as Record<string, string>;
    if (labels[value]) return labels[value];
    const cleaned = value.replace(/[_-]+/g, ' ').trim();
    if (!cleaned) return '';
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }

  function paragraphId(index: number): string {
    return `write-paragraph-${index + 1}`;
  }

  function focusParagraph(index: number): void {
    void tick().then(() => {
      const target = document.getElementById(paragraphId(index)) as HTMLTextAreaElement | null;
      target?.focus({ preventScroll: true });
    });
  }

  function markChanged(): void {
    formError = null;
    if (submitted || !hydrated) return;
    writeLocal(text);
    writeLayout();
    saveState = 'saving';
    clearTimer();
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void saveDraft();
    }, 900);
  }

  function onParagraphInput(index: number, value: string): void {
    if (submitted) return;
    const current = paragraphs[index];
    if (!current) return;
    paragraphs[index] = { ...current, text: value };
    markChanged();
  }

  function addParagraph(): void {
    if (submitted || paragraphs.length >= WRITE_MAX_PARAGRAPHS) return;
    confirmRemove = null;
    paragraphs = [...paragraphs, { ...extraParagraphFor(view), text: '' }];
    markChanged();
    focusParagraph(paragraphs.length - 1);
  }

  function removeParagraph(index: number): void {
    if (submitted || paragraphs.length <= WRITE_MIN_PARAGRAPHS) return;
    const current = paragraphs[index];
    if (!current) return;
    if (current.text.trim().length > 0 && confirmRemove !== index) {
      confirmRemove = index;
      void tick().then(() => {
        document.getElementById(`write-remove-confirm-${index + 1}`)?.focus();
      });
      return;
    }
    confirmRemove = null;
    paragraphs = paragraphs.filter((_, position) => position !== index);
    markChanged();
    focusParagraph(Math.min(index, paragraphs.length - 1));
  }

  function cancelRemove(): void {
    const index = confirmRemove;
    confirmRemove = null;
    if (index !== null) focusParagraph(Math.min(index, paragraphs.length - 1));
  }

  function insertStarter(index: number): void {
    if (submitted) return;
    const current = paragraphs[index];
    if (!current || !current.starter) return;
    const next = insertStarterText(current.text, current.starter);
    if (next === current.text) {
      focusParagraph(index);
      return;
    }
    paragraphs[index] = { ...current, text: next };
    markChanged();
    const prefix = current.starter.trim();
    void tick().then(() => {
      const target = document.getElementById(paragraphId(index)) as HTMLTextAreaElement | null;
      if (!target) return;
      target.focus({ preventScroll: true });
      const position = Math.min(prefix.length, target.value.length);
      target.setSelectionRange(position, position);
    });
  }

  function handleWriteKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && confirmRemove !== null) {
      event.preventDefault();
      cancelRemove();
    }
  }

  function clearTimer(): void {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
  }

  function focusError(): void {
    void tick().then(() => document.getElementById('creative-error')?.focus());
  }


  async function saveDraft(force = false): Promise<void> {
    if (submitted || !view.task || localSubmitting || localGenerating || !hydrated) return;
    const value = text;
    if (!force && value === lastSaved) {
      saveState = 'saved';
      return;
    }
    if (!navigator.onLine) {
      saveState = 'error';
      return;
    }
    saveState = 'saving';
    try {
      const body = new FormData();
      body.set('text', value);
      const response = await fetch('?/save', {
        method: 'POST',
        body,
        headers: { 'x-sveltekit-action': 'true', accept: 'application/json' }
      });
      const json = (await response.json().catch(() => null)) as
        | { type?: string; data?: { saved?: boolean; wordCount?: number } | null; saved?: boolean }
        | null;
      if (!response.ok || json?.type === 'failure') {
        throw new Error('save failed');
      }
      const payload = json?.type === 'success' ? json.data : json;
      if (payload && payload.saved === false) throw new Error('save failed');
      lastSaved = value;
      if (text === value) saveState = 'saved';
      else {
        saveState = 'saving';
        scheduleSave();
      }
    } catch {
      if (text === value) saveState = 'error';
    }
  }

  function scheduleSave(): void {
    if (submitted || !view.task || !hydrated) return;
    clearTimer();
    saveState = 'saving';
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void saveDraft();
    }, 900);
  }

  function flushSave(): void {
    if (submitted || !view.task || !hydrated) return;
    clearTimer();
    void saveDraft(true);
  }

  onMount(() => {
    if (!attemptId) attemptId = newId();
    // 56 · la guía del género se abre en escritorio y se pliega en 390.
    guideOpen = window.matchMedia('(min-width: 64rem)').matches;
    const local = readLocal();
    let nextText = view.draft.text;
    let restoreLocal = false;
    if (local && !submitted) {
      if (!navigator.onLine && local !== view.draft.text) {
        // Offline: se conserva y restaura el texto del dispositivo; al volver
        // la conexión se envía a `?/save`.
        nextText = local;
        saveState = 'error';
      } else if (!view.draft.text) {
        nextText = local;
        restoreLocal = navigator.onLine;
      }
    }
    // Layout local (solo funciones) validado contra la lista actual; si no
    // encaja, buildParagraphs cae al fallback sin perder texto.
    paragraphs = buildParagraphs(
      { ...view, draft: { ...view.draft, text: nextText } },
      readLayout()
    );
    hydrated = true;
    if (restoreLocal) scheduleSave();
    const onOnline = () => flushSave();
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      clearTimer();
    };
  });

  const submitGenerate: SubmitFunction = ({ cancel }) => {
    if (localGenerating || localSubmitting || submitted) {
      cancel();
      return;
    }
    formError = null;
    taskError = false;
    localGenerating = true;
    return async ({ result }) => {
      try {
        if (result.type === 'failure' || result.type === 'error') {
          taskError = true;
          focusError();
        } else {
          taskError = false;
          await goto(resolve('/app/writing/plan'), {
            invalidateAll: true,
            replaceState: true,
            noScroll: true
          });
        }
      } finally {
        localGenerating = false;
      }
    };
  };
  const generateForm = enhancedForm(submitGenerate);

  function submitErrorFor(code: string | null): string {
    if (code && err[code]) return err[code];
    return c.submitError;
  }

  const submitWriting: SubmitFunction = ({ cancel, formData }) => {
    if (localSubmitting || localGenerating || submitted || !view.task) {
      cancel();
      return;
    }
    if (wordCount < minWords) {
      cancel();
      formError = c.tooShort;
      focusError();
      return;
    }
    formError = null;
    clearTimer();
    localSubmitting = true;
    formData.set('attemptId', attemptId || newId());
    formData.set('text', text);
    return async ({ result }) => {
      try {
        if (result.type === 'failure') {
          const data = (result.data ?? {}) as { error?: unknown };
          formError = submitErrorFor(typeof data.error === 'string' ? data.error : null);
          focusError();
        } else if (result.type === 'error') {
          formError = c.submitError;
          focusError();
        } else {
          formError = null;
          clearLocal();
          await goto(resolve('/app/writing/creative'), {
            invalidateAll: true,
            replaceState: true,
            noScroll: true
          });
        }
      } finally {
        localSubmitting = false;
      }
    };
  };
  const submitForm = enhancedForm(submitWriting);

  const submitRetryEvaluation: SubmitFunction = ({ cancel, formData }) => {
    if (localSubmitting || localGenerating) {
      cancel();
      return;
    }
    formError = null;
    if (!formData.get('evaluationId')) {
      const id = view.evaluation?.evaluationId || view.draft.evaluationId;
      if (id) formData.set('evaluationId', id);
    }
    return async ({ result }) => {
      if (result.type === 'failure') {
        const data = (result.data ?? {}) as { error?: unknown };
        formError = submitErrorFor(typeof data.error === 'string' ? data.error : null);
        focusError();
      } else if (result.type === 'error') {
        formError = c.submitError;
        focusError();
      } else {
        formError = null;
        await goto(resolve('/app/writing/creative'), {
          invalidateAll: true,
          replaceState: true,
          noScroll: true
        });
      }
    };
  };
  const retryEvaluationForm = enhancedForm(submitRetryEvaluation);

  const submitRetryChunks: SubmitFunction = ({ cancel }) => {
    if (localSubmitting || localGenerating) {
      cancel();
      return;
    }
    formError = null;
    return async ({ result }) => {
      if (result.type === 'failure') {
        const data = (result.data ?? {}) as { error?: unknown };
        formError = submitErrorFor(typeof data.error === 'string' ? data.error : null);
        focusError();
      } else if (result.type === 'error') {
        formError = c.submitError;
        focusError();
      } else {
        formError = null;
        await goto(resolve('/app/writing/creative'), {
          invalidateAll: true,
          replaceState: true,
          noScroll: true
        });
      }
    };
  };
  const retryChunksForm = enhancedForm(submitRetryChunks);

</script>

<svelte:head>
  <title>{c.pageTitle}</title>
</svelte:head>

<svelte:window onkeydown={handleWriteKeydown} />

<AppShell variant="learner" wide="full">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbar()}
    <Link href={resolve(view.todayHref as '/app')} standalone id="creative-back">
      {c.back}
    </Link>
  {/snippet}

  <div
    id="write"
    data-step={step}
    data-has-plan={view.plan ? 'true' : 'false'}
    data-plan-skipped={view.planSkipped ? 'true' : 'false'}
    data-paragraph-count={paragraphs.length}
    data-guide-open={guideOpen ? 'true' : 'false'}
  >
  <div class="creative" id="creative" data-state={rootState} data-genre={view.genre}>
    <header class="creative__intro">
      <p class="write-eyebrow" id="write-eyebrow">{cw.eyebrow}</p>
      <h1 id="creative-title" tabindex="-1">{cw.title}</h1>
      <p class="write-lede" id="write-lede">{cw.lede}</p>
      {#if view.genreLabel}
        <p class="creative__genre" id="creative-genre">
          {formatMessage(c.genre, { genre: view.genreLabel })}
        </p>
      {/if}
    </header>

    {#if step !== 2}
      <WriteSteps {step} />
    {/if}

    {#if errorText}
      <div id={step === 1 ? 'write-step-1-error' : 'write-error'} role={step === 1 ? 'alert' : undefined}>
        <div
          class="creative__error"
          id="creative-error"
          role={step === 1 ? undefined : 'alert'}
          tabindex="-1"
        >
          <p>{errorText}</p>
        </div>
      </div>
    {/if}

    {#if rootState === 'no_chapter'}
      <div class="write-step-1" id="write-step-1">
        <section class="creative__state" id="creative-no-chapter">
          <p id="write-step-1-no-chapter">{c.noChapter}</p>
        </section>
      </div>
    {:else if rootState === 'not_authorized'}
      <div class="write-step-1" id="write-step-1">
        <section class="creative__state" id="creative-not-authorized">
          <p>{c.notAuthorized}</p>
          <p id="write-step-1-consent"><Link href="/account" standalone>{c.accountLink}</Link></p>
        </section>
      </div>
    {:else if rootState === 'chunks_unavailable'}
      <div class="write-step-1" id="write-step-1">
        <section class="creative__state" id="creative-chunks-unavailable">
          <div id="write-step-1-chunks">
            <p>{c.chunksUnavailable}</p>
            <p>{c.chunksUnavailableHint}</p>
            <p>
              <Link href={resolve('/app/writing/plan')} standalone>{c.planLink}</Link>
            </p>
          </div>
        </section>
      </div>
    {:else}
      {#if view.planGenreMismatch}
        <p class="creative__note" id="creative-plan-note">{c.planMismatch}</p>
      {/if}

      {#if !view.task}
        <section class="write-step-1" id="write-step-1" aria-labelledby="write-step-1-title">
          <div class="creative__section">
            <h2 class="creative__h2" id="write-step-1-title">{cw.step1.title}</h2>
            <p class="write-step-1__text" id="write-step-1-text">{cw.step1.text}</p>
            <div id="write-ask-task">
              <form method="POST" action="?/generate" {@attach generateForm} novalidate>
                <Button
                  id="creative-generate"
                  type="submit"
                  loading={localGenerating}
                  disabled={localSubmitting}
                >
                  {cw.step1.ask}
                </Button>
              </form>
            </div>
          </div>
          <section class="creative__section write-next" id="write-what-next" aria-labelledby="write-what-next-title">
            <h2 class="creative__h2" id="write-what-next-title">{cw.step1.nextTitle}</h2>
            <ol class="write-next__list">
              <li>{cw.step1.next1}</li>
              <li>{cw.step1.next2}</li>
              <li>{cw.step1.next3}</li>
            </ol>
          </section>
        </section>
      {:else}
        <div id="write-step-3" class="write-step-3">
          {#if view.planSkipped}
            <p class="creative__note" id="write-plan-skipped">{cw.step2.skipped}</p>
          {/if}

          <section class="creative__section" id="creative-task" aria-labelledby="creative-task-title">
            <h2 class="creative__h2" id="creative-task-title">{c.taskLabel}</h2>
            <p class="creative__task-text">{view.task.taskText}</p>
            <dl class="creative__task-meta">
              {#if view.task.reader}
                <div>
                  <dt>{c.reader}</dt>
                  <dd>{view.task.reader}</dd>
                </div>
              {/if}
              {#if view.task.purpose}
                <div>
                  <dt>{c.purpose}</dt>
                  <dd>{view.task.purpose}</dd>
                </div>
              {/if}
              {#if view.task.points.length > 0}
                <div>
                  <dt>{c.points}</dt>
                  <dd>
                    <ul class="creative__points">
                      {#each view.task.points as point, index (index)}
                        <li>{point}</li>
                      {/each}
                    </ul>
                  </dd>
                </div>
              {/if}
            </dl>
          </section>

          <div class="write-layout">
            <div class="write-layout__main">
              <form
                class="creative__form"
                id="creative-writing-form"
                method="POST"
                action="?/submit"
                {@attach submitForm}
                novalidate
              >
                <input type="hidden" name="attemptId" value={attemptId} />
                <input type="hidden" name="text" value={text} />
                <section class="creative__section write-editor" id="write-paragraphs" aria-labelledby="write-paragraphs-title">
                  <div class="write-editor__head">
                    <h2 class="creative__h2" id="write-paragraphs-title">{c.draftLabel}</h2>
                    {#if !submitted}
                      <Link href={resolve('/app/writing/plan')} standalone id="write-edit-plan">
                        {cw.step3.editPlan}
                      </Link>
                    {/if}
                  </div>
                  {#each paragraphs as paragraph, index (index)}
                    <div
                      class="write-paragraph"
                      data-paragraph-index={index + 1}
                      data-function={paragraph.function}
                      id={`write-paragraph-block-${index + 1}`}
                    >
                      <div class="write-paragraph__head">
                        <label class="write-paragraph__label" for={paragraphId(index)}>
                          {formatMessage(cw.step3.paragraphLabel, {
                            i: index + 1,
                            function: humanizeFunction(paragraph.function)
                          })}
                        </label>
                        {#if !submitted}
                          <Button
                            id={`write-remove-paragraph-${index + 1}`}
                            type="button"
                            variant="ghost"
                            class="write-paragraph__remove"
                            disabled={paragraphs.length <= WRITE_MIN_PARAGRAPHS}
                            onclick={() => removeParagraph(index)}
                          >
                            {cw.step3.remove}
                          </Button>
                        {/if}
                      </div>
                      {#if paragraph.starter}
                        <div class="write-starter" id={`write-paragraph-starter-${index + 1}`}>
                          <p class="write-starter__text">
                            <strong>{cw.step3.starter}:</strong> {paragraph.starter}
                          </p>
                          {#if !submitted}
                            <Button
                              id={`write-insert-starter-${index + 1}`}
                              type="button"
                              variant="secondary"
                              onclick={() => insertStarter(index)}
                            >
                              {cw.step3.insertStarter}
                            </Button>
                          {/if}
                        </div>
                      {/if}
                      <textarea
                        id={paragraphId(index)}
                        class="creative__textarea write-textarea"
                        rows="4"
                        spellcheck="true"
                        aria-describedby={`${paragraph.starter ? `write-paragraph-starter-${index + 1} ` : ''}write-paragraph-guide-${index + 1} creative-wordcount`}
                        readonly={submitted || localSubmitting}
                        value={paragraph.text}
                        oninput={(event) => onParagraphInput(index, event.currentTarget.value)}
                      ></textarea>
                      <details class="write-paragraph__guide" id={`write-paragraph-guide-${index + 1}`}>
                        <summary>{cw.step3.guideFor}</summary>
                        <p>{paragraph.guide || cw.step3.guidePerParagraph}</p>
                      </details>
                      {#if confirmRemove === index && !submitted}
                        <div class="write-remove-confirm" id={`write-remove-confirm-block-${index + 1}`} role="group" aria-label={cw.step3.remove}>
                          <p>{cw.step3.removeConfirm}?</p>
                          <Button
                            id={`write-remove-confirm-${index + 1}`}
                            type="button"
                            variant="secondary"
                            class="write-remove-confirm__danger"
                            onclick={() => removeParagraph(index)}
                          >
                            {cw.step3.removeConfirm}
                          </Button>
                          <Button
                            id={`write-remove-cancel-${index + 1}`}
                            type="button"
                            variant="ghost"
                            onclick={cancelRemove}
                          >
                            {cw.step3.cancel}
                          </Button>
                        </div>
                      {/if}
                    </div>
                  {/each}

                  {#if !submitted}
                    <div class="write-paragraphs__actions">
                      <Button
                        id="write-add-paragraph"
                        type="button"
                        variant="secondary"
                        disabled={paragraphs.length >= WRITE_MAX_PARAGRAPHS}
                        onclick={addParagraph}
                      >
                        {cw.step3.add}
                      </Button>
                      <p class="write-paragraphs__limit" id="write-paragraph-limit">
                        {paragraphs.length >= WRITE_MAX_PARAGRAPHS
                          ? cw.step3.limitMax
                          : paragraphs.length <= WRITE_MIN_PARAGRAPHS
                            ? cw.step3.limitMin
                            : ''}
                      </p>
                    </div>
                  {/if}

                  <div class="creative__meta">
                    <p class="creative__wordcount" id="creative-wordcount" aria-live="polite">
                      {formatMessage(c.wordCount, { n: wordCount })}
                    </p>
                    <p class="creative__hint" id="creative-hint">{hint}</p>
                    {#if !submitted}
                      <p
                        class="creative__saving"
                        id="creative-saving"
                        role="status"
                        aria-live="polite"
                        data-save-state={saveState}
                      >
                        {savingText}
                      </p>
                      {#if saveState === 'error'}
                        <p class="creative__saving write-save-error" id="write-save-error" role="status">
                          {c.saveError}
                        </p>
                      {/if}
                    {/if}
                  </div>

                  {#if !submitted}
                    <div class="creative__actions">
                      <Button id="creative-submit" type="submit" loading={localSubmitting}>
                        {c.submit}
                      </Button>
                      {#if saveState === 'error'}
                        <Button
                          id="creative-retry-save"
                          type="button"
                          variant="ghost"
                          disabled={localSubmitting}
                          onclick={() => {
                            saveState = 'saving';
                            flushSave();
                          }}
                        >
                          {c.retry}
                        </Button>
                      {/if}
                    </div>
                  {/if}
                </section>
              </form>
            </div>

            <aside class="write-layout__side" aria-label={cw.step3.expressionsTitle}>
              <WriteExpressions
                chunks={recordingRows}
                phrasal={phrasalRows}
                usedCount={expressionUsedCount}
                total={expressionTotal}
              />

              {#if view.scaffolding}
                <WritingGuide
                  guide={view.scaffolding}
                  templateId={templateInfo?.id ?? ''}
                  idPrefix="write"
                  open={guideOpen}
                  onToggle={(value: boolean) => {
                    guideOpen = value;
                  }}
                />
              {/if}
            </aside>
          </div>
        </div>
      {/if}

      {#if submitted}
        <section class="creative__section" id="creative-evaluation" aria-labelledby="creative-evaluation-title">
          <h2 class="creative__h2" id="creative-evaluation-title">{c.bandsTitle}</h2>

          {#if evalPending}
            <div
              class="creative__pending"
              id="creative-pending"
              role="status"
              data-status={evalStatus}
              data-slow={slow ? 'true' : 'false'}
            >
              {#if evalFailed}
                <p>{c.failed}</p>
              {:else if evalNotAuthorized}
                <p>{c.checkingOff}</p>
              {:else}
                <p>{c.pending}</p>
              {/if}
              {#if evalInProgress && slow}
                <p class="creative__taking-long" id="creative-taking-long">{c.takingLong}</p>
              {/if}
            </div>
            {#if view.evaluation?.status === 'not_authorized'}
              <p>
                <Link href="/account" standalone>{c.accountLink}</Link>
              </p>
            {/if}
            {#if view.evaluation?.canRetry}
              <form method="POST" action="?/retry-evaluation" {@attach retryEvaluationForm} novalidate>
                <input
                  type="hidden"
                  name="evaluationId"
                  value={view.evaluation?.evaluationId || view.draft.evaluationId || ''}
                />
                <Button id="creative-retry-evaluation" type="submit" variant="secondary">
                  {c.retry}
                </Button>
              </form>
            {/if}
          {/if}

          {#if evalFeedback}
            {#if view.evaluation?.lowConfidence}
              <p class="creative__low" id="creative-low-confidence">{c.lowConfidence}</p>
            {/if}
            <p class="creative__ai-label" id="creative-ai-label">{c.aiLabel}</p>
            <ul class="creative__bands" id="creative-bands">
              {#each bandRows as row (row.criterion)}
                <li
                  class="creative__band"
                  data-criterion={row.criterion}
                  data-band={row.band !== null ? String(row.band) : undefined}
                  id={`creative-band-${row.criterion}`}
                >
                  <span class="creative__band-name">{row.label}</span>
                  <strong class="creative__band-value">
                    {row.band !== null ? row.band : '—'}
                  </strong>
                </li>
              {/each}
            </ul>
          {/if}

          {#if phrasalFeedbackRows.length > 0}
            <div class="creative__chunk-feedback" id="creative-phrasal-feedback">
              <h3 class="creative__h3">{c.phrasalFeedbackTitle}</h3>
              <ul class="creative__chunk-feedback-list">
                {#each phrasalFeedbackRows as row (row.chunkId)}
                  <li
                    class="creative__chunk-feedback-item"
                    data-phrasal-verb-id={row.chunkId}
                    data-rating={row.rating}
                    data-rating-source={row.rating}
                  >
                    <div class="creative__chunk-feedback-head">
                      <span class="creative__chunk-feedback-frame">
                        {row.verb}{#if row.meaning} · {row.meaning}{/if}
                      </span>
                      <span class="creative__rating" data-rating-label={row.rating}>
                        {row.ratingLabel}
                      </span>
                    </div>
                    {#if row.feedback}
                      <p class="creative__chunk-feedback-text">{row.feedback}</p>
                    {/if}
                    {#if row.example}
                      <p class="creative__chunk-feedback-example">
                        {c.examplePrefix}{row.example}
                      </p>
                    {/if}
                  </li>
                {/each}
              </ul>
            </div>
          {/if}

          {#if chunkPending || chunkReady}
            <div class="creative__chunk-feedback" id="creative-chunk-feedback">
              <h3 class="creative__h3">{c.chunkTitle}</h3>
              {#if chunkPending}
                <div class="creative__chunk-pending" id="creative-chunk-pending" role="status">
                  <p>{c.chunkPending}</p>
                </div>
                <form method="POST" action="?/retry-chunks" {@attach retryChunksForm} novalidate>
                  <Button id="creative-retry-chunks" type="submit" variant="secondary">
                    {c.retry}
                  </Button>
                </form>
              {:else}
                <ul class="creative__chunk-feedback-list">
                  {#each chunkFeedbackRows as row (row.chunkId)}
                    <li
                      class="creative__chunk-feedback-item"
                      data-chunk-id={row.chunkId}
                      data-chunk-source={row.source ?? undefined}
                      data-rating={row.dataRating}
                      data-rating-source={row.rating}
                    >
                      <div class="creative__chunk-feedback-head">
                        <span class="creative__chunk-feedback-frame">{row.label}</span>
                        {#if row.source === 'new'}
                          <span class="creative__chunk-source">{c.newSource}</span>
                        {/if}
                        <span class="creative__rating" data-rating-label={row.rating}>
                          {row.ratingLabel}
                        </span>
                      </div>
                      {#if row.feedback}
                        <p class="creative__chunk-feedback-text">{row.feedback}</p>
                      {/if}
                      {#if row.example}
                        <p class="creative__chunk-feedback-example">
                          {c.examplePrefix}{row.example}
                        </p>
                      {/if}
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          {/if}
        </section>

        <div class="creative__actions">
          <LinkButton id="creative-upgrade" href={resolve(view.upgradeHref as '/app')} fullWidth>
            {c.upgrade}
          </LinkButton>
        </div>
      {/if}
    {/if}
  </div>
  </div>
</AppShell>

<style>
  .creative {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .creative__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  @media (min-width: 64rem) {
    /* 56 · la guía vive junto al texto en el paso 3; el contenedor ya no
       reserva una segunda columna fija (eso era una columna estrecha larga). */
    .creative {
      display: flex;
      flex-direction: column;
      gap: var(--space-5);
      min-inline-size: 0;
    }
  }

  .creative h1 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .creative h1:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .creative__genre {
    margin: 0;
    align-self: flex-start;
    padding-block: var(--space-1);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .creative__note {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .creative__error,
  .creative__state {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    margin: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .creative__error {
    border-color: var(--color-danger);
    background: var(--color-bg);
    color: var(--color-danger);
  }

  .creative__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .creative__error p,
  .creative__state p {
    margin: 0;
  }

  .creative__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .creative__h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .creative__h3 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .creative__bands,
  .creative__chunk-feedback-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }



  .creative__chunk-source {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  /* Encargo tanda 3: ejemplo de otro tema del catálogo C-07 para un marco New. */

  .creative__task-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .creative__task-meta {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .creative__task-meta > div {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-inline-size: 0;
  }

  .creative__task-meta dt {
    color: var(--color-text-muted);
    font-weight: var(--font-weight-semibold);
  }

  .creative__task-meta dd {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .creative__points {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding-inline-start: 1.25rem;
  }

  .creative__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }



  .creative__textarea {
    inline-size: 100%;
    min-block-size: 16rem;
    padding: var(--space-3);
    border: var(--border-width-strong) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    resize: vertical;
  }

  .creative__textarea:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .creative__textarea[readonly] {
    background: var(--color-surface-alt);
  }

  .creative__meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    align-items: baseline;
    min-inline-size: 0;
  }

  .creative__wordcount,
  .creative__hint,
  .creative__saving {
    margin: 0;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .creative__wordcount {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
    font-variant-numeric: tabular-nums;
  }

  .creative__hint,
  .creative__saving {
    color: var(--color-text-muted);
  }

  .creative__saving[data-save-state='error'] {
    color: var(--color-danger);
  }

  .creative__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .creative__pending,
  .creative__chunk-pending {
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .creative__pending p,
  .creative__chunk-pending p {
    margin: 0;
  }

  .creative__low {
    margin: 0;
    align-self: flex-start;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .creative__ai-label {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .creative__band {
    display: flex;
    gap: var(--space-2);
    align-items: baseline;
    justify-content: space-between;
    min-inline-size: 0;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    line-height: var(--leading-snug);
  }

  .creative__band-name {
    color: var(--color-text);
    font-size: var(--text-md);
    overflow-wrap: anywhere;
  }

  .creative__band-value {
    color: var(--color-text);
    font-size: var(--text-lg);
    font-variant-numeric: tabular-nums;
  }

  .creative__chunk-feedback {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding-block-start: var(--space-2);
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .creative__chunk-feedback-item {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .creative__chunk-feedback-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-2);
    align-items: baseline;
    justify-content: space-between;
  }

  .creative__chunk-feedback-frame {
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    overflow-wrap: anywhere;
  }

  .creative__rating {
    align-self: flex-start;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .creative__chunk-feedback-text,
  .creative__chunk-feedback-example {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .creative__chunk-feedback-example {
    color: var(--color-text-muted);
  }

  /* 56 · pasos, editor por párrafos y layout ancho de Write. */
  .write-eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .write-lede {
    margin: 0;
    max-inline-size: 52rem;
    color: var(--color-text-muted);
    font-size: var(--text-base);
    line-height: var(--leading-normal);
  }

  .write-step-1,
  .write-step-3 {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-inline-size: 0;
  }

  .write-next__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding-inline-start: 1.25rem;
    color: var(--color-text);
    line-height: var(--leading-normal);
  }

  .write-layout {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-inline-size: 0;
  }

  .write-layout__main,
  .write-layout__side {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .write-layout__side {
    order: -1;
  }

  .write-editor__head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .write-paragraph {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }

  .write-paragraph__head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .write-paragraph__label {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .write-textarea {
    inline-size: 100%;
    min-block-size: 7rem;
    resize: vertical;
  }

  .write-starter {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-3);
    border-inline-start: 3px solid var(--color-primary);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
  }

  .write-starter__text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .write-paragraph__guide {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .write-paragraph__guide > summary {
    min-block-size: 2.75rem;
    display: flex;
    align-items: center;
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }

  .write-paragraph__guide > p {
    margin: var(--space-1) 0 0;
    color: var(--color-text-muted);
  }

  .write-remove-confirm {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--color-danger, var(--color-border));
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
  }

  .write-remove-confirm > p {
    flex: 1 1 14rem;
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
  }

  .write-paragraphs__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
  }

  .write-paragraphs__limit {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }









  @media (min-width: 64rem) {
    .write-layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 22rem;
      gap: var(--space-5);
      align-items: start;
    }

    .write-layout__side {
      order: initial;
      position: sticky;
      top: var(--space-8);
    }
  }

  @media (min-width: 100rem) {
    .write-layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 26.25rem;
      gap: var(--space-6);
      align-items: start;
    }

    .write-layout__side {
      order: initial;
      position: sticky;
      top: var(--space-8);
    }

    .write-paragraph {
      padding: var(--space-5);
    }
  }
</style>

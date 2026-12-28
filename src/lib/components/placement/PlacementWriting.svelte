<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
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
    WRITING_CRITERIA,
    type PlacementWritingState,
    type PlacementWritingView,
    type WritingBand
  } from '$lib/client/placement-writing';

  // H-402 · PlacementWriting (bloque 3, PW-1): escribir y ver el resultado en
  // la misma ruta. Reutiliza el motor de evaluación de H-411, no su pantalla ni
  // su autoevaluación. Timer 25 min del servidor, borrador local/autosave,
  // bandas 0–5 sin score/evidencia/σ y estructuras C1 deterministas.
  let { view, errorCode = null }: { view: PlacementWritingView; errorCode?: string | null } = $props();

  const w = copy.placement.writing;
  const criteriaLabels = copy.feedback.criteria as Record<string, string>;
  const isWriting = $derived(
    view.state === 'writing' ||
      (view.state === 'error' && (view.instructions.length > 0 || view.draft.length > 0 || view.attemptId.length > 0))
  );
  const evalu = $derived(view.evaluation);
  const resultState = $derived<PlacementWritingState>(view.state);
  const showBands = $derived(
    (resultState === 'completed' || resultState === 'partial') && evalu !== null
  );
  const showMore = $derived(!isWriting && view.state !== 'error');
  const showFeedbackLink = $derived(
    Boolean(view.feedbackHref) &&
      (resultState === 'completed' || resultState === 'partial')
  );
  const showRetry = $derived(
    resultState === 'pending' ||
      (resultState === 'not_authorized' && (evalu?.canRetry ?? view.consent))
  );
  const showContinue = $derived(
    resultState === 'pending' ||
      resultState === 'not_authorized' ||
      resultState === 'completed' ||
      resultState === 'partial'
  );
  const bandRows = $derived<Array<{ criterion: string; value: number | null; noEvidence: boolean }>>(
    WRITING_CRITERIA.map((criterion) => {
      const band: WritingBand | null = evalu?.bands.find((entry) => entry.criterion === criterion) ?? null;
      return {
        criterion,
        value: band?.band ?? null,
        noEvidence: band ? band.noEvidence : true
      };
    })
  );

  const attemptId = untrack(() => view.attemptId || (typeof crypto !== 'undefined' ? crypto.randomUUID() : 'attempt'));

  function localKey(): string {
    return `c1.h402.placement-writing.draft.${attemptId}`;
  }
  function readLocalDraft(): string {
    try {
      return localStorage.getItem(localKey()) ?? '';
    } catch {
      return '';
    }
  }
  function writeLocalDraft(value: string): void {
    try {
      localStorage.setItem(localKey(), value);
    } catch {
      // Sin localStorage (modo privado) el borrador sigue en memoria.
    }
  }
  function clearLocalDraft(): void {
    try {
      localStorage.removeItem(localKey());
    } catch {
      // Nada que limpiar.
    }
  }

  let draft = $state<string>(
    untrack(() => {
      if (!isWriting) return '';
      const local = readLocalDraft();
      return local.length > 0 ? local : view.draft;
    })
  );
  let remainingMs = $state<number>(untrack(() => view.remainingMs));
  let timeUp = $state<boolean>(untrack(() => view.remainingMs <= 0));
  let timerNonce = $state(0);
  let localError = $state<string | null>(null);
  let submitting = $state(false);
  let savingDraft = $state(false);
  let pausing = $state(false);
  let retrying = $state(false);
  let saveFormEl = $state<HTMLFormElement | null>(null);
  let timerId: ReturnType<typeof setInterval> | undefined;

  const words = $derived(draft.trim().length === 0 ? 0 : draft.trim().split(/\s+/).length);
  const hint = $derived.by(() => {
    if (words === 0) return 'below';
    if (words < view.minWords) return 'below';
    if (words > view.maxWords) return 'above';
    return 'within';
  });
  const hintText = $derived(
    hint === 'within' ? w.hintWithin : hint === 'above' ? w.hintAbove : w.hintBelow
  );
  const errorText = $derived.by(() => {
    if (localError) return localError;
    if (!errorCode) {
      return view.state === 'error' && !isWriting ? w.errors.load : null;
    }
    const code = errorCode.toLowerCase();
    if (code.includes('too_short')) return w.errors.tooShort;
    if (code.includes('consent')) return w.errors.consent;
    return w.errors.generic;
  });
  const rootState = $derived.by<PlacementWritingState>(() => {
    if (localError && isWriting) return 'error';
    if (view.state === 'error' && !isWriting) return 'error';
    return view.state;
  });
  const timerText = $derived(formatTime(remainingMs));
  // QA: aria-label con minutos/segundos (“Time left: 24 minutes 59 seconds”),
  // sin aria-live; el texto visible usa `mm:ss`.
  const timerAria = $derived.by(() => {
    const total = Math.max(0, Math.ceil(remainingMs / 1000));
    return w.timerLabel
      .replace('{minutes}', String(Math.floor(total / 60)))
      .replace('{seconds}', String(total % 60));
  });

  function formatTime(ms: number): string {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  function focusById(id: string) {
    void tick().then(() => document.getElementById(id)?.focus());
  }

  // Reloj local: pinta el restante que da el servidor; al llegar a 0 se para y
  // se muestra el aviso (sin autoenvío). No usa aria-live por segundo.
  $effect(() => {
    const nonce = timerNonce;
    if (!isWriting || timeUp) return;
    void nonce;
    const startRemaining = untrack(() => remainingMs);
    if (startRemaining <= 0) {
      timeUp = true;
      return;
    }
    const base = performance.now();
    timerId = setInterval(() => {
      const next = Math.max(0, startRemaining - (performance.now() - base));
      remainingMs = next;
      if (next <= 0) {
        timeUp = true;
        if (timerId) clearInterval(timerId);
      }
    }, 250);
    return () => {
      if (timerId) clearInterval(timerId);
    };
  });

  // El borrador local se conserva al escribir; al salir de `writing` (enviado)
  // se limpia para no resucitar una entrega anterior.
  $effect(() => {
    if (!isWriting) clearLocalDraft();
  });

  // Polling suave en queued/running (el load nunca llama al LLM).
  $effect(() => {
    if (!view.polling || (view.state !== 'queued' && view.state !== 'running')) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (stopped) return;
      try {
        await invalidateAll();
      } catch {
        // Se reintenta en el siguiente ciclo.
      }
      if (!stopped) timer = setTimeout(() => void poll(), 2000);
    };
    timer = setTimeout(() => void poll(), 2000);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  });

  function handleInput(value: string) {
    draft = value;
    localError = null;
    timeUp = remainingMs <= 0;
    writeLocalDraft(draft);
  }

  function requestSave(): void {
    if (!isWriting || savingDraft || submitting || pausing) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    saveFormEl?.requestSubmit();
  }

  // Autosave con `?/save` (opcional; el contrato también permite guardar con
  // el botón `#writing-save`). Offline se guarda solo en el dispositivo.
  $effect(() => {
    if (!isWriting) return;
    const id = setInterval(() => requestSave(), 15_000);
    return () => clearInterval(id);
  });

  onMount(() => {
    const onOnline = () => {
      if (isWriting && draft.trim().length > 0) requestSave();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  });

  function errorFor(code: string | null): string {
    const value = (code ?? '').toLowerCase();
    if (value.includes('too_short')) return w.errors.tooShort;
    if (value.includes('consent')) return w.errors.consent;
    return w.errors.generic;
  }

  // `?/save` (manual y autosave): `draft` → objeto plano
  // `{ok:true,saved:true,remainingMs,timer}`; no navega ni recarga.
  const submitSave: SubmitFunction = ({ cancel, formData }) => {
    if (savingDraft || submitting || pausing) {
      cancel();
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      cancel();
      return;
    }
    localError = null;
    savingDraft = true;
    formData.set('draft', draft);
    return async ({ result }) => {
      try {
        if (result.type === 'success') {
          const data = (result.data ?? {}) as { remainingMs?: unknown };
          const next = typeof data.remainingMs === 'number' && Number.isFinite(data.remainingMs)
            ? Math.max(0, Math.trunc(data.remainingMs))
            : null;
          if (next !== null && isWriting) {
            remainingMs = next;
            timeUp = next <= 0;
            timerNonce += 1;
          }
        } else {
          localError = w.errors.save;
          focusById('writing-error');
        }
      } finally {
        savingDraft = false;
      }
    };
  };
  const saveForm = enhancedForm(submitSave);

  // `?/pause` (solo topbar): guarda el borrador y detiene el reloj; 303 `/app`.
  const submitPause: SubmitFunction = ({ cancel, formData }) => {
    if (submitting || pausing) {
      cancel();
      return;
    }
    localError = null;
    pausing = true;
    formData.set('draft', draft);
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          localError = w.errors.save;
          await update({ reset: false });
          focusById('writing-error');
        } else if (result.type === 'error') {
          localError = w.errors.save;
          focusById('writing-error');
        } else {
          // 303 `/app`: el servidor guarda `pausedAt` y el restante.
          await update();
        }
      } finally {
        pausing = false;
      }
    };
  };
  const pauseForm = enhancedForm(submitPause);

  // `?/submit`: ≥150 palabras; >180 permitido; 303 a la misma ruta.
  const submitWriting: SubmitFunction = ({ cancel, formData }) => {
    if (submitting || pausing) {
      cancel();
      return;
    }
    const count = draft.trim().length === 0 ? 0 : draft.trim().split(/\s+/).length;
    if (count < view.minWords) {
      cancel();
      localError = w.errors.tooShort;
      focusById('writing-error');
      return;
    }
    localError = null;
    submitting = true;
    formData.set('attemptId', attemptId);
    formData.set('text', draft.trim());
    formData.set('draft', draft.trim());
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          const data = (result.data ?? {}) as { error?: unknown };
          localError = errorFor(typeof data.error === 'string' ? data.error : null);
          await update({ reset: false });
          focusById('writing-error');
        } else if (result.type === 'error') {
          localError = w.errors.save;
          focusById('writing-error');
        } else {
          // 303 a la MISMA ruta: `update()` solo no recarga el load; se invalida.
          clearLocalDraft();
          await update();
          await invalidateAll();
        }
      } finally {
        submitting = false;
      }
    };
  };
  const writingForm = enhancedForm(submitWriting);

  const submitRetry: SubmitFunction = ({ cancel, formData }) => {
    if (retrying) {
      cancel();
      return;
    }
    localError = null;
    retrying = true;
    if (evalu?.id) formData.set('evaluationId', evalu.id);
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          const data = (result.data ?? {}) as { error?: unknown };
          localError = errorFor(typeof data.error === 'string' ? data.error : null);
          await update({ reset: false });
          focusById('writing-error');
        } else if (result.type === 'error') {
          localError = w.errors.save;
          focusById('writing-error');
        } else {
          await update();
          await invalidateAll();
        }
      } finally {
        retrying = false;
      }
    };
  };
  const retryForm = enhancedForm(submitRetry);

</script>

<AppShell variant="focus" wide="reading">
  {#snippet topbar()}
    <Link href={resolve('/app')} standalone id="writing-back">{w.back}</Link>
    {#if isWriting}
      <form class="writing__pause-form" method="POST" action="?/pause" {@attach pauseForm} novalidate>
        <input type="hidden" name="draft" value={draft} />
        <Button id="writing-pause" type="submit" variant="ghost" loading={pausing}>
          {w.pause}
        </Button>
      </form>
    {/if}
  {/snippet}

  <div
    class="placement-writing"
    id="placement-writing"
    data-state={rootState}
    data-attempt-id={attemptId}
    data-time-up={timeUp ? 'true' : 'false'}
  >
    {#if isWriting}
      <header class="writing__header">
        <div class="writing__title-row">
          <ExamTag label={w.eyebrow} />
          <span
            class="writing__timer"
            id="writing-timer"
            role="timer"
            aria-label={timerAria}
            data-remaining-ms={remainingMs}
            data-deadline-at={view.deadlineAt ?? ''}
            data-state={timeUp ? 'expired' : 'running'}
          >
            {w.timer.replace('{time}', timerText)}
          </span>
        </div>
        <h1 id="placement-writing-title" tabindex="-1">{view.title || w.title}</h1>
        <p class="writing__intro">{w.intro}</p>
      </header>

      {#if timeUp}
        <p class="writing__time-up" id="writing-time-up" role="status">
          {w.timeUp}
        </p>
      {/if}

      <div class="writing__prompt" id="writing-prompt">
        <h2 class="writing__h2">{w.promptTitle}</h2>
        {#if view.instructions}
          <p class="writing__instructions">{view.instructions}</p>
        {/if}
        {#if view.notesTitle || view.notesMethods.length > 0 || view.notesOpinions.length > 0}
          <div class="writing__notes">
            {#if view.notesTitle}
              <h3 class="writing__h3">{view.notesTitle}</h3>
            {/if}
            {#if view.notesMethods.length > 0}
              <ul class="writing__note-list">
                {#each view.notesMethods as note, index (index)}
                  <li>{note}</li>
                {/each}
              </ul>
            {/if}
            {#if view.notesOpinions.length > 0}
              <ul class="writing__note-list">
                {#each view.notesOpinions as note, index (index)}
                  <li>{note}</li>
                {/each}
              </ul>
            {/if}
          </div>
        {/if}
      </div>

      {#if errorText}
        <div id="writing-error" role="alert" tabindex="-1" class="writing__error">
          <Alert tone="error">{errorText}</Alert>
        </div>
      {/if}

      <form
        class="writing__form"
        id="writing-form"
        method="POST"
        action="?/submit"
        {@attach writingForm}
        novalidate
      >
        <input type="hidden" name="attemptId" value={attemptId} />
        <label class="writing__label" for="writing-draft">{w.draftLabel}</label>
        <textarea
          id="writing-draft"
          class="writing__textarea"
          name="draft"
          rows="14"
          maxlength="12000"
          value={draft}
          aria-describedby="writing-wordcount writing-hint"
          aria-invalid={errorText ? 'true' : undefined}
          autocomplete="off"
          autocapitalize="sentences"
          spellcheck="true"
          oninput={(event) => handleInput(event.currentTarget.value)}
        ></textarea>

        <div class="writing__counter-row">
          <p class="writing__count" id="writing-wordcount" aria-live="polite">
            {formatMessage(w.wordCount, { count: words })}
          </p>
          <p class="writing__hint" id="writing-hint">{hintText}</p>
        </div>

        <div class="writing__actions">
          <Button id="writing-submit" type="submit" fullWidth loading={submitting}>
            {w.submit}
          </Button>
        </div>
      </form>

      <form
        class="writing__save-form"
        id="writing-save-form"
        method="POST"
        action="?/save"
        bind:this={saveFormEl}
        {@attach saveForm}
        novalidate
      >
        <input type="hidden" name="draft" value={draft} />
        <input type="hidden" name="attemptId" value={attemptId} />
        <Button
          id="writing-save"
          type="submit"
          variant="secondary"
          loading={savingDraft}
          disabled={savingDraft || submitting || pausing}
        >
          {w.save}
        </Button>
      </form>

      <p class="writing__saving" id="writing-saving" role="status" aria-live="polite">
        {#if submitting || savingDraft || pausing}
          {w.saving}
        {/if}
      </p>
    {:else}
      <header class="writing__header">
        <ExamTag label={w.eyebrow} />
        <h1 id="placement-writing-title" tabindex="-1">{w.title}</h1>
      </header>

      {#if errorText}
        <div id="writing-error" role="alert" tabindex="-1" class="writing__error">
          <Alert tone="error">{errorText}</Alert>
        </div>
      {/if}

      <div class="writing__result" id="placement-writing-result" data-status={resultState}>
        <p class="writing__status" id="placement-writing-status" role="status" aria-live="polite">
          {#if resultState === 'queued' || resultState === 'running'}
            {w.queued}
          {:else if resultState === 'pending'}
            {w.pending}
          {:else if resultState === 'not_authorized'}
            {w.notAuthorized}
          {:else if resultState === 'completed' || resultState === 'partial'}
            {w.statusReady}
          {:else if resultState === 'error'}
            {w.errors.load}
          {/if}
        </p>

        {#if resultState === 'not_authorized'}
          <div class="writing__not-authorized" id="writing-not-authorized">
            <Alert tone="info" title={w.notAuthorized}>
              <p>
                <Link href={resolve('/consent/llm')}>{w.consentLink}</Link>
              </p>
            </Alert>
          </div>
        {/if}

        {#if showBands && evalu}
          <div class="writing__bands-head">
            <p class="writing__ai-label" id="writing-ai-label">{w.aiLabel}</p>
            {#if evalu.lowConfidence}
              <p class="writing__low" id="writing-low-confidence">{w.lowConfidence}</p>
            {/if}
          </div>

          {#if evalu.partial}
            <p class="writing__partial" id="writing-partial" role="status">{w.partial}</p>
          {/if}

          <ul class="writing__bands" id="placement-bands">
            {#each bandRows as row (row.criterion)}
              <li
                class="writing__band"
                data-criterion={row.criterion}
                data-band={row.value !== null ? String(row.value) : undefined}
                data-no-evidence={row.value === null ? 'true' : 'false'}
              >
                <span class="writing__band-name">{criteriaLabels[row.criterion] ?? row.criterion}</span>
                {#if row.value !== null}
                  <strong class="writing__band-value" data-band={row.value}>{row.value}</strong>
                {:else}
                  <span class="writing__band-none">{w.noEvidence}</span>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}

        {#if evalu && evalu.priorities.length > 0}
          <section class="writing__priorities" id="placement-priorities" aria-labelledby="placement-priorities-title">
            <h2 class="writing__h2" id="placement-priorities-title">{w.prioritiesTitle}</h2>
            <ol class="writing__priority-list">
              {#each evalu.priorities as priority, index (priority.criterion)}
                <li
                  class="writing__priority"
                  data-criterion={priority.criterion}
                  id={`placement-priority-${index + 1}`}
                >
                  <h3 class="writing__priority-criterion">
                    {criteriaLabels[priority.criterion] ?? priority.criterion}
                  </h3>
                  <p class="writing__priority-line">
                    <strong>{w.priorityWhat}:</strong> {priority.what}
                  </p>
                  <blockquote class="writing__priority-quote">{priority.quote}</blockquote>
                  <p class="writing__priority-line">
                    <strong>{w.priorityHow}:</strong> {priority.how}
                  </p>
                  {#if priority.example}
                    <p class="writing__priority-line">
                      <strong>{w.priorityExample}:</strong> {priority.example}
                    </p>
                  {/if}
                </li>
              {/each}
            </ol>
          </section>
        {/if}

        {#if showMore}
          <details class="writing__more" id="placement-more">
            <summary class="writing__more-summary">{w.more}</summary>
            <section id="placement-structures-used" aria-labelledby="placement-structures-used-title">
              <h2 class="writing__h2" id="placement-structures-used-title">{w.usedTitle}</h2>
              {#if view.structuresUsed.length > 0}
                <ul class="writing__structure-list">
                  {#each view.structuresUsed as structure (structure.code)}
                    <li data-structure-code={structure.code}>
                      <span class="writing__structure-name">{structure.name}</span>
                    </li>
                  {/each}
                </ul>
              {:else}
                <p class="writing__none">{w.noneDetected}</p>
              {/if}
            </section>
          </details>
        {/if}

        {#if showRetry}
          <form
            class="writing__retry-form"
            id="writing-retry-form"
            method="POST"
            action="?/retry-evaluation"
            {@attach retryForm}
            novalidate
          >
            {#if evalu?.id}
              <input type="hidden" name="evaluationId" value={evalu.id} />
            {/if}
            <Button id="writing-retry" type="submit" variant="secondary" loading={retrying}>
              {w.retry}
            </Button>
          </form>
        {/if}

        <div class="writing__result-actions">
          {#if showFeedbackLink}
            <Link
              id="placement-feedback-link"
              href={resolve(view.feedbackHref as '/app')}
              standalone
            >
              {w.feedbackLink}
            </Link>
          {/if}
          {#if showContinue && view.continueHref}
            <Link
              id="placement-continue-speaking"
              href={resolve(view.continueHref as '/app')}
              standalone
            >
              {w.continueSpeaking}
            </Link>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</AppShell>

<style>
  .placement-writing {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .writing__pause-form {
    display: inline-flex;
  }

  .writing__header {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .writing__title-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2) var(--space-3);
    align-items: center;
    justify-content: space-between;
  }

  .writing__timer {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-large, 2.75rem);
    padding-inline: var(--space-3);
    border-radius: var(--radius-md);
    background: var(--color-exam-soft, var(--color-surface-alt));
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: 600;
    line-height: var(--leading-snug);
    font-variant-numeric: tabular-nums;
  }

  .placement-writing h1 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .placement-writing h1:focus-visible,
  .writing__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .writing__intro {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .writing__time-up {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .writing__prompt,
  .writing__result {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .writing__h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    line-height: var(--leading-snug);
  }

  .writing__h3 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .writing__instructions {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .writing__notes {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .writing__note-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding-inline-start: 1.25rem;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .writing__error :global(.alert) {
    margin: 0;
  }

  .writing__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .writing__label {
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: 600;
  }

  .writing__textarea {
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

  .writing__textarea:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .writing__counter-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2) var(--space-4);
    align-items: baseline;
    justify-content: space-between;
  }

  .writing__count,
  .writing__hint {
    margin: 0;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .writing__count {
    color: var(--color-text);
    font-weight: 600;
  }

  .writing__hint {
    color: var(--color-text-muted);
  }

  .writing__actions,
  .writing__save-form {
    display: flex;
  }

  .writing__saving {
    margin: 0;
    min-block-size: 1.25rem;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .writing__status {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .writing__not-authorized :global(.alert) {
    margin: 0;
  }

  .writing__bands-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2) var(--space-3);
    align-items: baseline;
  }

  .writing__ai-label {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .writing__low {
    margin: 0;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: 600;
    line-height: var(--leading-snug);
  }

  .writing__partial {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .writing__bands {
    display: grid;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .writing__band {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    align-items: baseline;
    justify-content: space-between;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .writing__band-name {
    font-weight: 600;
  }

  .writing__band-value {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 2rem;
    min-block-size: 2rem;
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    font-size: var(--text-md);
  }

  .writing__band-none {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-style: italic;
  }

  .writing__priorities {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .writing__priority-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .writing__priority {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .writing__priority-criterion {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .writing__priority-line,
  .writing__priority-quote {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .writing__priority-quote {
    padding-inline-start: var(--space-3);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    color: var(--color-text-muted);
    font-style: italic;
  }

  .writing__more {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .writing__more-summary {
    min-block-size: var(--target-min);
    display: flex;
    align-items: center;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }

  .writing__more section {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .writing__structure-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .writing__structure-list li {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-2);
    align-items: baseline;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .writing__none {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .writing__retry-form,
  .writing__result-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  @media (min-width: 48rem) {
    .writing__bands {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

  }
</style>

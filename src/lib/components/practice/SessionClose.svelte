<script lang="ts">
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { notifySessionEnded } from '$lib/client/sync';
  import { closeErrorText, copy, formatMessage } from '$lib/i18n';
  import type { SessionCloseData, SessionQuickRoundItem } from './types';

  // H-204 · SessionClose: fase `close` de /app/practice. Ítems que subieron de
  // estado hoy + "one chunk for tomorrow" (obligatorio solo si hay opciones).
  interface Props {
    close: SessionCloseData;
    /** Error de ?/close (chunk_required | invalid_chunk | unknown). */
    errorCode?: string | null;
    formValues?: { chunkId?: string | null } | null;
    /** H-205 PR3: cierre offline; encola session.completed sin llamar al servidor. */
    offline?: {
      onSubmit: (
        chunkId: string | null
      ) => Promise<{ ok: true } | { ok: false; error: 'chunk_required' | 'invalid_chunk' | 'unknown' }>;
    } | null;
  }

  let { close, errorCode = null, formValues = null, offline = null }: Props = $props();

  const closeCopy = copy.practice.close;
  const stateLabels = copy.practice.states as Record<string, string>;

  const movedUp = $derived(close.movedUp ?? []);
  // H-312 · Words you practised today: etiquetas con nivel en color y texto.
  const practised = $derived(close.practised ?? []);
  const practisedLevels = $derived.by(() => {
    const levels: string[] = [];
    for (const item of practised) {
      const state = item.state ?? '';
      if (!state || levels.includes(state)) continue;
      levels.push(state);
    }
    return levels;
  });
  const choices = $derived(close.chunkChoices ?? []);
  const minutes = $derived(close.minutes ?? null);

  // svelte-ignore state_referenced_locally
  let selected = $state(formValues?.chunkId ?? close.chosenChunkId ?? '');
  let pending = $state(false);
  let clientError = $state<string | null>(null);

  // H-311 · ronda rápida al cierre: un recuerdo por ítem nuevo del día. El
  // Attempt se guarda sin FSRS; "Skip quick round" solo oculta la ronda y no
  // impide cerrar la sesión.
  const quickItems = $derived(close.quickRound ?? []);
  let quickSkipped = $state(false);
  let quickAnswers = $state<Record<string, string>>({});
  let quickResults = $state<Record<string, { correct: boolean; expected: string }>>({});
  let quickPending = $state<string | null>(null);
  let quickError = $state<string | null>(null);
  const quickAttempts: Record<string, string> = {};
  function quickAttemptId(learnerItemId: string): string {
    let id = quickAttempts[learnerItemId];
    if (!id) {
      id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `qr-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      quickAttempts[learnerItemId] = id;
    }
    return id;
  }
  function quickSentenceParts(item: SessionQuickRoundItem): string[] {
    return (item.sentence ?? '').split('[[gap]]');
  }
  const submitQuick: SubmitFunction = ({ cancel, formData }) => {
    if (quickPending) {
      cancel();
      return;
    }
    const rawItem = formData.get('learnerItemId');
    const rawAnswer = formData.get('answer');
    const learnerItemId = typeof rawItem === 'string' ? rawItem : '';
    const answer = typeof rawAnswer === 'string' ? rawAnswer.trim() : '';
    if (!learnerItemId || answer.length === 0) {
      cancel();
      quickError = closeCopy.errors.generic;
      return;
    }
    quickError = null;
    quickPending = learnerItemId;
    return async ({ result }) => {
      try {
        if (result.type !== 'success') {
          quickError = closeCopy.quickError;
          return;
        }
        const data = result.data as
          | { quickResult?: { learnerItemId?: string; correct?: boolean; expected?: string } }
          | undefined;
        const quick = data?.quickResult;
        const id = quick?.learnerItemId || learnerItemId;
        if (quick) {
          quickResults = {
            ...quickResults,
            [id]: { correct: quick.correct === true, expected: quick.expected ?? '' }
          };
        }
      } finally {
        quickPending = null;
      }
    };
  };
  const quickForm = enhancedForm(submitQuick);

  const errorMessage = $derived(
    pending ? null : (clientError ?? closeErrorText(errorCode) ?? null)
  );

  const meta = $derived(
    minutes === null ? '' : formatMessage(closeCopy.meta, { minutes })
  );

  const movedUpTitle = $derived(
    movedUp.length === 0
      ? closeCopy.movedUpTitleNone
      : movedUp.length === 1
        ? closeCopy.movedUpTitleOne
        : formatMessage(closeCopy.movedUpTitleMany, { count: movedUp.length })
  );

  const tomorrowText = $derived.by(() => {
    const tomorrow = close.tomorrow;
    if (!tomorrow) return '';
    const reviews = tomorrow.reviews ?? 0;
    const newItems = tomorrow.newItems ?? 0;
    const total = tomorrow.minutes ?? 0;
    return formatMessage(closeCopy.tomorrow, {
      reviews:
        reviews === 1 ? closeCopy.reviewOne : formatMessage(closeCopy.reviewMany, { count: reviews }),
      newItems:
        newItems === 1
          ? closeCopy.newOne
          : formatMessage(closeCopy.newMany, { count: newItems }),
      minutes: total
    });
  });

  function stateLabel(code: string | undefined): string {
    if (!code) return '';
    return stateLabels[code] ?? code;
  }

  function markEdited() {
    if (clientError) clientError = null;
  }

  function validate(): string | null {
    if (choices.length === 0) return null;
    if (selected === '' || !choices.some((choice) => (choice.id ?? '') === selected)) {
      return closeCopy.errors.chunkRequired;
    }
    return null;
  }

  function focusFirstInvalid() {
    void tick().then(() => {
      document.querySelector<HTMLInputElement>('input[name="chunkId"]')?.focus();
    });
  }

  const submitClose: SubmitFunction = ({ cancel, formData }) => {
    if (pending) {
      cancel();
      return;
    }
    const problem = validate();
    if (problem) {
      clientError = problem;
      focusFirstInvalid();
      cancel();
      return;
    }
    clientError = null;
    pending = true;
    const chunkId = choices.length > 0 && selected ? selected : null;
    if (offline) {
      cancel();
      void (async () => {
        try {
          const outcome = await offline.onSubmit(chunkId);
          if (!outcome.ok) {
            clientError = closeErrorText(outcome.error) ?? closeCopy.errors.chunkRequired;
            focusFirstInvalid();
          }
        } catch {
          clientError = closeErrorText('unknown') ?? closeCopy.errors.chunkRequired;
        } finally {
          pending = false;
        }
      })();
      return;
    }
    if (chunkId) formData.set('chunkId', chunkId);
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
          // H-205 PR2: al terminar la sesión, push de la cola y pull del estado.
          void notifySessionEnded();
        }
      } finally {
        pending = false;
      }
    };
  };

  const closeForm = enhancedForm(submitClose);
</script>

<div class="session-close">
  <header class="session-close__intro">
    {#if meta}
      <p class="session-close__meta">{meta}</p>
    {/if}
    <h1 id="session-close-title" tabindex="-1">{closeCopy.title}</h1>
  </header>

  {#if !offline && !quickSkipped && quickItems.some((item) => !quickResults[item.learnerItemId])}
    <section class="quick-round" id="quick-round" aria-labelledby="quick-round-title">
      <h2 class="quick-round__title" id="quick-round-title">{closeCopy.quickTitle}</h2>
      <p class="quick-round__caption" id="quick-round-intro">{closeCopy.quickIntro}</p>
      {#if quickError}
        <div id="quick-round-error" role="alert" tabindex="-1">
          <Alert tone="error">{quickError}</Alert>
        </div>
      {/if}
      {#each quickItems as item (item.learnerItemId)}
        <div
          class="quick-round__item"
          id={`quick-round-item-${item.learnerItemId}`}
          data-quick-item={item.learnerItemId}
          data-sense-id={item.senseId ?? ''}
        >
          {#if quickResults[item.learnerItemId]}
            <p
              class="quick-round__result"
              id={`quick-round-result-${item.learnerItemId}`}
              role="status"
              data-correct={quickResults[item.learnerItemId]?.correct ? 'true' : 'false'}
            >
              {#if quickResults[item.learnerItemId]?.correct}
                {closeCopy.quickCorrect}
              {:else}
                {formatMessage(closeCopy.quickIncorrect, {
                  answer: quickResults[item.learnerItemId]?.expected ?? ''
                })}
              {/if}
            </p>
          {:else}
            <form
              class="quick-round__form"
              method="POST"
              action="?/quick-round"
              {@attach quickForm}
              novalidate
            >
              <input type="hidden" name="attemptId" value={quickAttemptId(item.learnerItemId)} />
              <input type="hidden" name="learnerItemId" value={item.learnerItemId} />
              <p class="quick-round__hint" id={`quick-round-hint-${item.learnerItemId}`}>
                <strong>{closeCopy.quickPromptHint}:</strong> {item.hint}
              </p>
              <p class="quick-round__sentence" id={`quick-round-sentence-${item.learnerItemId}`}>
                {#each quickSentenceParts(item) as part, index (index)}
                  {part}{#if index < quickSentenceParts(item).length - 1}<span
                      class="quick-round__gap">_____</span
                    >{/if}
                {/each}
              </p>
              <label class="quick-round__label" for={`quick-round-answer-${item.learnerItemId}`}>
                {closeCopy.quickAnswerLabel}
              </label>
              <input
                class="quick-round__answer"
                id={`quick-round-answer-${item.learnerItemId}`}
                name="answer"
                type="text"
                autocomplete="off"
                spellcheck="false"
                value={quickAnswers[item.learnerItemId] ?? ''}
                oninput={(event) => {
                  quickAnswers = {
                    ...quickAnswers,
                    [item.learnerItemId]: event.currentTarget.value
                  };
                }}
              />
              <Button
                id={`quick-round-submit-${item.learnerItemId}`}
                type="submit"
                loading={quickPending === item.learnerItemId}
              >
                {closeCopy.quickSubmit}
              </Button>
            </form>
          {/if}
        </div>
      {/each}
      <Button
        id="quick-round-skip"
        type="button"
        variant="secondary"
        onclick={() => {
          quickSkipped = true;
        }}
      >
        {closeCopy.quickSkip}
      </Button>
    </section>
  {/if}

  <section class="session-close__practised" id="practised-words" aria-labelledby="practised-title">
    <h2 class="practised-words__title" id="practised-title">{closeCopy.practisedTitle}</h2>
    {#if practised.length > 0}
      <p class="session-close__caption" id="practised-caption">{closeCopy.practisedCaption}</p>
      <ul class="practised" id="practised-list">
        {#each practised as item, index (item.itemId ?? index)}
          <li
            class="practised__item"
            data-practised-item
            data-level={item.state ?? undefined}
            data-item-id={item.itemId ?? undefined}
          >
            <span class={['practised__tag', `practised__tag--${item.state ?? 'noticed'}`].join(' ')}>
              <span class="practised__word">{item.label ?? ''}</span>
              <span class="practised__level" data-practised-level>{stateLabel(item.state)}</span>
            </span>
          </li>
        {/each}
      </ul>
      {#if practisedLevels.length > 0}
        <ul class="practised__legend" id="practised-legend" aria-label={closeCopy.practisedLegend}>
          {#each practisedLevels as level (level)}
            <li class="practised__legend-item">
              <span
                class={['practised__swatch', `practised__swatch--${level}`].join(' ')}
                aria-hidden="true"
              ></span>
              <span>{stateLabel(level)}</span>
            </li>
          {/each}
        </ul>
      {/if}
    {:else}
      <p class="session-close__caption" id="practised-empty">{closeCopy.practisedEmpty}</p>
    {/if}
  </section>

  <section class="session-close__moved" aria-labelledby="moved-up-title">
    <h2 class="session-close__h2" id="moved-up-title">{movedUpTitle}</h2>
    {#if movedUp.length > 0}
      <p class="session-close__caption">{closeCopy.movedUpCaption}</p>
      <ul class="moved-up">
        {#each movedUp as item, index (item.itemId ?? index)}
          <li class="moved-up__item">
            <span class="moved-up__label">{item.label ?? ''}</span>
            <span class="moved-up__change">
              {formatMessage(closeCopy.fromTo, {
                from: stateLabel(item.from),
                to: stateLabel(item.to)
              })}
            </span>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="session-close__caption">{closeCopy.movedUpNone}</p>
    {/if}
    {#if (close.pendingEvaluation ?? 0) > 0}
      <p class="session-close__pending">{closeCopy.pendingEvaluation}</p>
    {/if}
  </section>

  {#if close.capReached}
    <Alert tone="info">{closeCopy.capReached}</Alert>
  {/if}

  <form class="session-close__form" method="POST" action="?/close" novalidate {@attach closeForm}>
    {#if choices.length > 0}
      <fieldset class="chunk-choice" aria-describedby="chunk-choice-question">
        <legend class="chunk-choice__legend">{closeCopy.chunkLegend}</legend>
        <p class="chunk-choice__question" id="chunk-choice-question">{closeCopy.chunkQuestion}</p>
        <div class="chunk-choice__options">
          {#each choices as choice, index (choice.id ?? index)}
            <label class="option">
              <input
                type="radio"
                name="chunkId"
                value={choice.id ?? ''}
                bind:group={selected}
                onchange={markEdited}
                disabled={pending}
                required
              />
              <span class="option__text">{choice.label ?? ''}</span>
            </label>
          {/each}
        </div>
      </fieldset>
    {/if}

    {#if errorMessage}
      <Alert tone="error">{errorMessage}</Alert>
    {/if}

    {#if tomorrowText}
      <p class="session-close__tomorrow">{tomorrowText}</p>
    {/if}

    <Button type="submit" fullWidth loading={pending}>{closeCopy.finish}</Button>
  </form>
</div>

<style>
  .session-close {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .session-close__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .session-close__meta {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .session-close__moved {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  /* H-312: título propio; el cierre H-204 conserva `.session-close__h2` solo
     para «moved up» (session.e2e exige un único .session-close__h2). */
  .session-close__h2,
  .practised-words__title {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
  }

  .session-close__caption {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .session-close__pending {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .practised {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .practised__item {
    display: flex;
    max-inline-size: 100%;
    min-inline-size: 0;
  }

  /* Todas las etiquetas miden lo mismo (mismo texto, padding y borde): no es
     una nube de palabras. El color y el nivel en texto son la señal (H-312). */
  .practised__tag {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    max-inline-size: 100%;
    min-inline-size: 0;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    color: var(--color-text);
    background: var(--color-bg);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .practised__word {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .practised__level {
    flex: none;
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    opacity: 0.86;
  }

  .practised__legend {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2) var(--space-4);
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .practised__legend-item {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }

  .practised__swatch {
    inline-size: var(--space-4);
    block-size: var(--space-3);
    flex: none;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
  }

  .practised__tag--captured,
  .practised__swatch--captured {
    color: var(--color-text-muted);
    background: var(--color-bg);
    border-color: var(--color-border);
  }

  .practised__tag--noticed,
  .practised__swatch--noticed {
    color: var(--color-text-muted);
    background: var(--color-surface-alt);
    border-color: var(--color-border-control);
  }

  .practised__tag--recognized,
  .practised__swatch--recognized {
    color: var(--color-primary-strong);
    background: var(--color-primary-soft);
    border-color: var(--color-primary);
  }

  .practised__tag--produced_cued,
  .practised__swatch--produced_cued {
    color: var(--color-exam);
    background: var(--color-exam-soft);
    border-color: var(--color-exam);
  }

  .practised__tag--produced_free,
  .practised__swatch--produced_free {
    color: var(--color-success);
    background: var(--color-bg);
    border-color: var(--color-success);
  }

  .practised__tag--transferred,
  .practised__swatch--transferred {
    color: var(--color-bg);
    background: var(--color-success);
    border-color: var(--color-success);
  }

  .moved-up {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .moved-up__item {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-1) var(--space-3);
    padding-block: var(--space-2);
    border-block-end: var(--border-width) solid var(--color-border);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .moved-up__item:last-child {
    border-block-end: 0;
  }

  .moved-up__label {
    color: var(--color-text);
    font-weight: var(--font-weight-medium);
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .moved-up__change {
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .session-close__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .chunk-choice {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    margin: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .chunk-choice__legend {
    padding: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
  }

  .chunk-choice__question {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .chunk-choice__options {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-block-start: var(--space-1);
  }

  .option {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    cursor: pointer;
    transition:
      background-color var(--duration-fast) var(--ease-standard),
      border-color var(--duration-fast) var(--ease-standard);
  }

  .option:hover {
    background: var(--color-surface-alt);
  }

  .option input {
    flex: 0 0 auto;
    inline-size: var(--text-md);
    block-size: var(--text-md);
    margin: 0;
    accent-color: var(--color-primary);
  }

  .option input:focus-visible {
    outline: none;
  }

  .option:has(input:focus-visible) {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
  }

  .option:has(input:checked) {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
  }

  .option:has(input:disabled) {
    cursor: default;
    opacity: var(--opacity-disabled);
  }

  .option__text {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .session-close__tomorrow {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
  .quick-round {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
  }

  .quick-round__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
  }

  .quick-round__caption {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .quick-round__item {
    min-inline-size: 0;
  }

  .quick-round__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .quick-round__hint,
  .quick-round__sentence {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .quick-round__sentence {
    font-weight: var(--font-weight-semibold);
  }

  .quick-round__gap {
    display: inline-block;
    min-inline-size: 5ch;
    border-block-end: var(--border-width) solid var(--color-border-control);
    color: var(--color-text-muted);
    text-align: center;
  }

  .quick-round__label {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .quick-round__answer {
    inline-size: 100%;
    min-block-size: var(--target-min);
    padding: var(--space-2) var(--space-3);
    border: var(--border-width-strong) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-md);
  }

  .quick-round__answer:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .quick-round__result {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }
</style>

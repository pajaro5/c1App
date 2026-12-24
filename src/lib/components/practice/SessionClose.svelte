<script lang="ts">
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { notifySessionEnded } from '$lib/client/sync';
  import { closeErrorText, copy, formatMessage } from '$lib/i18n';
  import type { SessionCloseData } from './types';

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
  const choices = $derived(close.chunkChoices ?? []);
  const minutes = $derived(close.minutes ?? null);

  // svelte-ignore state_referenced_locally
  let selected = $state(formValues?.chunkId ?? close.chosenChunkId ?? '');
  let pending = $state(false);
  let clientError = $state<string | null>(null);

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

  .session-close__h2 {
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
</style>

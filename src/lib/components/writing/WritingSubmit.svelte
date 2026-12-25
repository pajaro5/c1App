<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { SubmitFunction } from '@sveltejs/kit';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { resolve } from '$app/paths';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy } from '$lib/i18n';
  import { writingWordCount, wordCountHint } from '$lib/client/writing';
  import type { WritingSubmitView } from './types';

  // H-411 · WritingSubmit (PW-1): consigna + textarea + contador 150–180.
  // Sin timer. `?/submit` (attemptId, text) → 303 /app/result/[evaluationId].
  // Sin consentimiento se guarda el Attempt/evaluación not_authorized (0 LLM);
  // el aviso enlaza a /consent/llm. El texto solo viaja en el POST al dueño.
  let { writing, errorCode = null }: { writing: WritingSubmitView; errorCode?: string | null } = $props();

  const w = copy.writing;
  const fe = w.errors;

  let text = $state(untrack(() => writing.text));
  let submitting = $state(false);
  let clientError = $state<string | null>(null);
  let acknowledged = $state<string | null>(null);

  const hint = $derived(wordCountHint(text, writing.minWords, writing.maxWords));
  const words = $derived(writingWordCount(text));
  const writingState = $derived(
    submitting ? 'submitting' : clientError ? 'error' : writing.consent ? writing.state : 'idle'
  );
  const serverError = $derived.by(() => {
    if (!errorCode || submitting || acknowledged === errorCode) return null;
    return errorFor(errorCode);
  });
  const errorText = $derived(clientError ?? serverError);

  function errorFor(code: string | null): string {
    const value = (code ?? '').toLowerCase();
    if (value.includes('invalid_attempt')) return fe.invalidAttempt;
    if (value.includes('invalid_text')) return fe.invalidText;
    return fe.unknown;
  }

  function focusError() {
    void tick().then(() => {
      document.getElementById('writing-error')?.focus();
    });
  }

  // Error del servidor (`?/submit` 400 invalid_attempt/invalid_text/unknown):
  // se anuncia y se enfoca al aparecer.
  $effect(() => {
    if (errorCode && errorCode !== acknowledged) focusError();
  });

  const submitWriting: SubmitFunction = ({ cancel, formData }) => {
    if (submitting) {
      cancel();
      return;
    }
    clientError = null;
    acknowledged = null;
    const trimmed = text.trim();
    const count = writingWordCount(trimmed);
    if (count < writing.minWords || count > writing.maxWords) {
      cancel();
      clientError = fe.invalidText;
      focusError();
      return;
    }
    submitting = true;
    formData.set('attemptId', writing.attemptId);
    formData.set('text', trimmed);
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          await update({ reset: false });
        } else {
          // 303 a /app/result/[evaluationId]: sin update() el enhanced form se
          // queda en /app/writing (la acción ya creó Attempt/evaluation).
          await update();
        }
      } finally {
        submitting = false;
      }
    };
  };

  const writingForm = enhancedForm(submitWriting);
</script>

<section
  id="writing"
  class="writing"
  data-writing-state={writingState}
  data-consent={writing.consent ? 'granted' : 'missing'}
  aria-labelledby="writing-title"
>
  <header class="writing__header">
    <p class="writing__eyebrow">{w.eyebrow}</p>
    <h1 id="writing-title" tabindex="-1">{writing.taskTitle}</h1>
  </header>

  <section class="writing__task" aria-labelledby="writing-task-title">
    <h2 class="writing__h2" id="writing-task-title">{w.taskTitle}</h2>
    <p class="writing__prompt" id="writing-task">{writing.taskPrompt}</p>
    <p class="writing__meta">{w.wordTarget}</p>
  </section>

  {#if !writing.consent}
    <div class="writing__consent" id="writing-consent">
      <Alert tone="info" title={w.consentTitle}>
        <p>{w.consentText}</p>
        <p>
          <Link href={resolve('/consent/llm')}>{w.consentLink}</Link>
        </p>
      </Alert>
    </div>
  {/if}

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
    <input type="hidden" name="attemptId" value={writing.attemptId} />

    <label class="writing__label" for="writing-text">{w.answerLabel}</label>
    <textarea
      id="writing-text"
      class="writing__textarea"
      name="text"
      rows="14"
      bind:value={text}
      maxlength={12000}
      autocomplete="off"
      autocapitalize="sentences"
      spellcheck="true"
      aria-describedby="writing-word-count writing-hint"
      oninput={() => {
        clientError = null;
        acknowledged = errorCode;
      }}
    ></textarea>

    <div class="writing__counter-row">
      <p
        class="writing__count"
        id="writing-word-count"
        data-words={words}
        data-min-words={writing.minWords}
        data-max-words={writing.maxWords}
        aria-live="polite"
      >
        {w.wordCount.replace('{count}', String(words))
          .replace('{min}', String(writing.minWords))
          .replace('{max}', String(writing.maxWords))}
      </p>
      <p class="writing__hint" id="writing-hint">
        {#if hint.hint === 'below'}
          {w.hintBelow.replace('{min}', String(writing.minWords))}
        {:else if hint.hint === 'within'}
          {w.hintWithin}
        {:else if hint.hint === 'above'}
          {w.hintAbove.replace('{min}', String(writing.minWords)).replace('{max}', String(writing.maxWords))}
        {:else}
          {w.hintEmpty}
        {/if}
      </p>
    </div>

    <div class="writing__actions">
      <Button id="writing-submit" type="submit" fullWidth loading={submitting}>
        {submitting ? w.submitting : w.submit}
      </Button>
    </div>

    <p class="writing__status" id="writing-status" role="status" aria-live="polite">
      {#if submitting}
        {w.submitting}
      {:else}
        {w.statusIdle}
      {/if}
    </p>
  </form>
</section>

<style>
  .writing {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .writing__header {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .writing__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
  }

  .writing h1 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .writing__task {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
  }

  .writing__h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    line-height: var(--leading-snug);
  }

  .writing__prompt {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .writing__meta {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .writing__consent :global(.alert) {
    margin: 0;
  }

  .writing__error :global(.alert) {
    margin: 0;
  }

  .writing__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-md);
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

  .writing__actions {
    margin-block-start: var(--space-2);
  }

  .writing__status {
    margin: 0;
    min-block-size: 1.25rem;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  @media (min-width: 48rem) {
    .writing__counter-row {
      align-items: center;
    }
  }
</style>

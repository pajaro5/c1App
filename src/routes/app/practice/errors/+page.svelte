<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  let turn = $state<Record<string, unknown> | null>(null);
  let answer = $state('');
  let feedback = $state<string | null>(null);
  let busy = $state(false);
  let message = $state<string | null>(null);
  const turnView = $derived((turn ?? data.turn) as {
    id: string;
    mode: string;
    type: string;
    original: string;
    correction: string;
    pattern: string;
    context: string | null;
    options?: string[];
  } | null);

  async function post(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    busy = true;
    try {
      const response = await fetch('/api/v1/error-review', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
      const result = (await response.json()) as Record<string, unknown>;
      return response.ok ? result : { error: typeof result.error === 'string' ? result.error : 'error' };
    } catch {
      return { error: 'network' };
    } finally {
      busy = false;
    }
  }

  async function continueFirst(): Promise<void> {
    if (!turnView) return;
    const result = await post({ id: turnView.id, action: 'answer', mode: 'first' });
    if (result && !result.error) {
      turn = result.turn as Record<string, unknown>;
      feedback = null;
      answer = '';
    }
  }

  async function submitChoice(choice: string): Promise<void> {
    if (!turnView) return;
    const result = await post({ id: turnView.id, action: 'answer', mode: 'choice', choice });
    if (result && !result.error) {
      feedback = result.correct ? 'Correct.' : `Not quite. The correction is “${turnView.correction}”.`;
      turn = result.turn as Record<string, unknown>;
      await invalidateAll();
    }
  }

  async function submitFix(): Promise<void> {
    if (!turnView || busy) return;
    const result = await post({ id: turnView.id, action: 'answer', mode: 'fix', answer });
    if (result && !result.error) {
      feedback = result.correct ? 'Correct.' : `Not quite. The correction is “${turnView.correction}”.`;
      answer = '';
      if (result.correct) turn = null;
      await invalidateAll();
    }
  }

  async function report(id: string): Promise<void> {
    const result = await post({ id, action: 'report', reason: '' });
    message = result && !result.error ? 'Reported. This error will not be shown again.' : 'We could not report it. Try again.';
    await invalidateAll();
  }
</script>

<svelte:head>
  <title>Errors to review · C1 Advanced</title>
</svelte:head>

{#snippet sidebar()}<LearnerSidebar />{/snippet}

<AppShell variant="learner" wide="dashboard" sidebar={sidebar}>
  <div class="errors-page" id="errors-page">
    <a class="errors-page__back" href={resolve('/app/practice')}>← Practice</a>
    <h1>Errors to review</h1>
    <p class="errors-page__counts">
      <span id="errors-due">{data.due} ready</span> · <span id="errors-pending">{data.pending} waiting for tomorrow</span>
    </p>
    {#if message}<p class="errors-page__message" role="status">{message}</p>{/if}

    {#if turnView}
      <section class="errors-page__turn" id="error-review-turn" data-mode={turnView.mode}>
        {#if turnView.mode === 'first_encounter'}
          <div id="error-first-encounter">
            <p class="errors-page__eyebrow">Error to review</p>
            <h2>Your sentence</h2>
            <p class="errors-page__sentence">{turnView.original}</p>
            <p class="errors-page__meta">Type: {turnView.type} · Pattern: {turnView.pattern}</p>
            <button type="button" class="errors-page__btn errors-page__btn--primary" id="error-first-encounter-continue" disabled={busy} onclick={() => void continueFirst()}>Continue</button>
          </div>
        {:else if turnView.mode === 'error_choice'}
          <p class="errors-page__eyebrow">Which version is correct?</p>
          <h2>{turnView.original}</h2>
          <div class="errors-page__options" id="error-choice-options">
            {#each turnView.options ?? [turnView.original, turnView.correction] as option, index (index)}
              <button type="button" class="errors-page__btn" data-choice={option === turnView.correction ? 'correction' : 'original'} id={`error-choice-${index}`} disabled={busy} onclick={() => void submitChoice(option === turnView.correction ? 'correction' : 'original')}>{option}</button>
            {/each}
          </div>
        {:else}
          <p class="errors-page__eyebrow">Fix your sentence</p>
          <h2>{turnView.original}</h2>
          {#if turnView.context}<p class="errors-page__sentence">{turnView.context}</p>{/if}
          <form class="errors-page__form" onsubmit={(event) => { event.preventDefault(); void submitFix(); }}>
            <label for="error-fix-input">Write the correction</label>
            <input id="error-fix-input" bind:value={answer} autocomplete="off" disabled={busy} />
            <button type="submit" class="errors-page__btn errors-page__btn--primary" id="error-fix-submit" disabled={busy || !answer.trim()}>Check</button>
          </form>
        {/if}
        {#if feedback}<p class="errors-page__feedback" id="error-review-feedback" role="status">{feedback}</p>{/if}
      </section>
    {/if}

    {#if data.items.length === 0}
      <p id="errors-empty">No errors to review yet.</p>
    {:else}
      <ul class="errors-page__list" id="errors-list">
        {#each data.items as item (item.id)}
          <li class="errors-page__item" data-error-id={item.id} id={`error-${item.id}`}>
            <p class="errors-page__type" id={`error-type-${item.id}`}>{item.type}{#if item.correctionSource === 'ai'} · <span id={`error-ai-${item.id}`}>AI suggestion</span>{/if}</p>
            <p class="errors-page__meta" id={`error-original-${item.id}`}>Your answer: {item.original}</p>
            <p class="errors-page__meta" id={`error-correction-${item.id}`}>Correction: {item.correction}</p>
            <p class="errors-page__meta" id={`error-pattern-${item.id}`}>Pattern: {item.pattern}</p>
            {#if item.status === 'pending_cap'}<p class="errors-page__meta">Waiting for tomorrow.</p>{/if}
            <div class="errors-page__actions">
              {#if item.status === 'confirmed'}
                <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
                <a class="errors-page__btn errors-page__btn--primary" href={`${resolve('/app/practice/errors')}?review=${item.id}`} id={`error-review-${item.id}`}>Review</a>
              {/if}
              <button type="button" class="errors-page__btn" id={`error-report-${item.id}`} onclick={() => void report(item.id)}>Report</button>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</AppShell>

<style>
  .errors-page { display: flex; flex-direction: column; gap: var(--space-4); max-inline-size: 48rem; }
  .errors-page__back { color: var(--color-primary); font-weight: var(--font-weight-semibold); text-decoration: none; }
  .errors-page h1 { margin: 0; font-size: var(--text-2xl); }
  .errors-page__counts, .errors-page__meta, .errors-page__eyebrow { margin: 0; color: var(--color-text-muted); font-size: var(--text-sm); }
  .errors-page__turn, .errors-page__item { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-md); background: var(--color-bg); }
  .errors-page__turn h2 { margin: 0; font-size: var(--text-lg); }
  .errors-page__sentence { margin: 0; font-size: var(--text-md); }
  .errors-page__options, .errors-page__actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .errors-page__form { display: flex; flex-direction: column; gap: var(--space-2); }
  .errors-page__form input { min-block-size: 2.75rem; padding: var(--space-2) var(--space-3); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-sm); font: inherit; }
  .errors-page__btn { display: inline-flex; align-items: center; justify-content: center; min-block-size: 2.75rem; padding: var(--space-2) var(--space-3); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-bg); color: var(--color-text); font: inherit; font-size: var(--text-sm); font-weight: var(--font-weight-semibold); text-decoration: none; cursor: pointer; }
  .errors-page__btn--primary { border-color: var(--color-primary); background: var(--color-primary); color: var(--color-on-primary, #fff); }
  .errors-page__btn:disabled { opacity: 0.5; cursor: default; }
  .errors-page__list { display: flex; flex-direction: column; gap: var(--space-3); margin: 0; padding: 0; list-style: none; }
  .errors-page__feedback, .errors-page__message { margin: 0; font-size: var(--text-sm); font-weight: var(--font-weight-semibold); }
</style>

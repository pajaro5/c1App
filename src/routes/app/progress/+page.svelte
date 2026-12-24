<script lang="ts">
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { copy, formatMessage } from '$lib/i18n';

  // H-206 · Repertoire: solo el conteo por estado del aprendiz. Orden de la
  // escala de dominio (srs.md §1); los seis estados se muestran siempre que
  // haya algún ítem, con 0 donde corresponda y `data-state` estable para QA.
  const states = [
    'captured',
    'noticed',
    'recognized',
    'produced_cued',
    'produced_free',
    'transferred'
  ] as const;

  let { data }: { data: { counts: Record<(typeof states)[number], number> } } = $props();

  const total = $derived(states.reduce((sum, state) => sum + (data.counts[state] ?? 0), 0));
</script>

<svelte:head>
  <title>{copy.progress.title} · C1 Advanced</title>
</svelte:head>

<AppShell variant="learner" wide="reading">
  {#snippet topbarEnd()}
    <Link href={resolve('/account')} standalone>{copy.progress.accountLink}</Link>
  {/snippet}

  <div class="progress">
    <header class="progress__intro">
      <h1>{copy.progress.title}</h1>
    </header>

    <section class="progress__repertoire" aria-labelledby="repertoire-title">
      <h2 id="repertoire-title">{copy.progress.repertoireTitle}</h2>
      {#if total === 0}
        <div class="progress__empty" data-empty="true">
          <p class="progress__empty-title">{copy.progress.emptyTitle}</p>
          <p class="progress__empty-text">{copy.progress.emptyText}</p>
        </div>
      {:else}
        <ul class="progress__list">
          {#each states as state (state)}
            <li class="progress__row" data-state={state} data-count={data.counts[state]}>
              {formatMessage(copy.progress.count, {
                count: data.counts[state],
                state: copy.practice.states[state]
              })}
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  </div>
</AppShell>

<style>
  .progress {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .progress__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .progress__repertoire {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .progress__list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .progress__row {
    display: flex;
    align-items: center;
    min-block-size: 44px;
    padding: var(--space-3) var(--space-4);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .progress__row + .progress__row {
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .progress__empty {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
  }

  .progress__empty-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .progress__empty-text {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
</style>

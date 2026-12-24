<script lang="ts">
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import { getOfflineRepertoireCounts, type OfflineBoot } from '$lib/client/offline';
  import OfflineReconnect from './OfflineReconnect.svelte';

  // H-205 PR3 · Repertoire offline: los conteos salen de `learnerItems` de
  // Dexie (los que trajo el pull); sin servidor ni `/api`.
  let { boot }: { boot: OfflineBoot } = $props();

  const states = [
    'captured',
    'noticed',
    'recognized',
    'produced_cued',
    'produced_free',
    'transferred'
  ] as const;

  let counts = $state<Record<string, number>>({});
  let loaded = $state(false);

  $effect(() => {
    const id = boot.userId ?? '';
    if (!id) {
      loaded = true;
      return;
    }
    let alive = true;
    void getOfflineRepertoireCounts(id).then((result) => {
      if (!alive) return;
      counts = result;
      loaded = true;
    });
    return () => {
      alive = false;
    };
  });

  const total = $derived(states.reduce((sum, state) => sum + (counts[state] ?? 0), 0));
  const countFor = (state: (typeof states)[number]): number => counts[state] ?? 0;
</script>

<svelte:head>
  <title>{copy.offline.local.progressTitle} · C1 Advanced</title>
</svelte:head>

<AppShell variant="learner" wide="reading">
  {#snippet topbarEnd()}
    <nav class="offline-nav" aria-label="Offline navigation">
      <a class="offline-nav__link" href={resolve('/app/today')} data-sveltekit-reload>
        {copy.offline.local.todayLink}
      </a>
      <a class="offline-nav__link" href={resolve('/app/progress')} data-sveltekit-reload aria-current="page">
        {copy.offline.local.progressLink}
      </a>
      <a class="offline-nav__link" href={resolve('/account')} data-sveltekit-reload>
        {copy.offline.local.accountLink}
      </a>
    </nav>
  {/snippet}

  <div class="offline-progress" id="offline-progress">
    <OfflineReconnect />
    <header class="offline-progress__intro">
      <h1>{copy.progress.title}</h1>
    </header>

    <section class="offline-progress__repertoire" aria-labelledby="offline-repertoire-title">
      <h2 id="offline-repertoire-title">{copy.progress.repertoireTitle}</h2>
      {#if loaded && total === 0}
        <div class="offline-progress__empty" data-empty="true">
          <p class="offline-progress__empty-title">{copy.progress.emptyTitle}</p>
          <p class="offline-progress__empty-text">{copy.progress.emptyText}</p>
        </div>
      {:else if loaded}
        <ul class="offline-progress__list">
          {#each states as state (state)}
            <li class="offline-progress__row" data-state={state} data-count={countFor(state)}>
              {formatMessage(copy.progress.count, {
                count: countFor(state),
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
  .offline-nav {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1) var(--space-3);
  }

  .offline-nav__link {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-medium);
  }

  .offline-nav__link[aria-current='page'] {
    font-weight: var(--font-weight-semibold);
    text-decoration: underline;
  }

  .offline-progress {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-inline-size: 0;
  }

  .offline-progress__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .offline-progress__repertoire {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .offline-progress__list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .offline-progress__row {
    display: flex;
    align-items: center;
    min-block-size: var(--target-min);
    padding: var(--space-3) var(--space-4);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .offline-progress__row + .offline-progress__row {
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .offline-progress__empty {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .offline-progress__empty-title {
    font-weight: var(--font-weight-semibold);
  }

  .offline-progress__empty-text {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
</style>

<script lang="ts">
  import { resolve } from '$app/paths';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import type { PageData } from './$types';

  // H-801 · índice de Listening auténtico. La entrada dice qué extractos no ha
  // hecho el aprendiz (`done`/`nextId` salen de Attempt `listening_practice`);
  // el contenido real llega con C-12 (PR #130) o con R5_CONTENT_DIR.
  let { data }: { data: PageData } = $props();
  const c = copy.listeningBank;
  const items = $derived(data.index.items ?? []);
  const nextId = $derived(data.index.nextId ?? null);
</script>

<svelte:head>
  <title>{c.pageTitle}</title>
</svelte:head>

<AppShell variant="learner" wide="reading">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbar()}
    <Link id="listening-bank-back-today" href={resolve('/app/today')} standalone>
      {c.backToday}
    </Link>
  {/snippet}

  <div class="lb-index tone-listening" id="listening-bank-index">
    <header class="lb-index__head">
      <p class="lb-index__eyebrow">{c.indexEyebrow}</p>
      <h1 class="lb-index__title" id="listening-bank-title" tabindex="-1">{c.indexTitle}</h1>
      <p class="lb-index__lede">{c.indexLede}</p>
    </header>

    {#if items.length === 0}
      <Alert tone="info">{c.empty}</Alert>
    {:else}
      {#if nextId}
        <section class="lb-index__next" aria-labelledby="listening-bank-next-title">
          <div>
            <p class="lb-index__next-label" id="listening-bank-next-title">{c.nextHint}</p>
            <p class="lb-index__next-count">{c.indexLimit}</p>
          </div>
          <LinkButton
            id="listening-bank-next"
            href={resolve('/app/practice/listening/[extractId]', { extractId: nextId })}
          >
            {c.startNext}
          </LinkButton>
        </section>
      {:else}
        <p class="lb-index__all-done" id="listening-bank-all-done" role="status">{c.allDone}</p>
      {/if}

      <ul class="lb-index__list" aria-label={c.indexTitle}>
        {#each items as item (item.id)}
          <li
            class="lb-index__item"
            data-extract={item.id}
            data-part={item.part}
            data-done={item.done ? 'true' : 'false'}
          >
            <div class="lb-index__item-copy">
              <div class="lb-index__item-head">
                <ExamTag label={formatMessage(c.partLabel, { part: item.part })} />
                {#if item.done}
                  <span class="lb-index__done" data-done-badge>{c.doneBadge}</span>
                {/if}
              </div>
              <p class="lb-index__context">{item.context}</p>
            </div>
            <LinkButton
              id={`listening-bank-open-${item.id}`}
              href={resolve('/app/practice/listening/[extractId]', { extractId: item.id })}
              variant={item.done ? 'secondary' : 'primary'}
            >
              {item.done ? c.practiseAgain : c.practise}
            </LinkButton>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</AppShell>

<style>
  .lb-index {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    padding-block: var(--space-4) var(--space-8);
    min-inline-size: 0;
  }
  .lb-index__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .lb-index__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.02em;
    text-transform: uppercase;
  }
  .lb-index__title {
    margin: 0;
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
  }
  .lb-index__lede {
    margin: 0;
    color: var(--color-text-muted);
    line-height: var(--leading-relaxed);
  }
  .lb-index__next {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: 4px solid var(--color-listening, var(--color-primary));
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }
  .lb-index__next-label {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    color: var(--color-text-muted);
    text-transform: uppercase;
    letter-spacing: 0.02em;
  }
  .lb-index__next-count {
    margin: 4px 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }
  .lb-index__all-done {
    margin: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
  }
  .lb-index__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .lb-index__item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }
  .lb-index__item-copy {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    flex: 1 1 16rem;
  }
  .lb-index__item-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .lb-index__done {
    display: inline-flex;
    align-items: center;
    min-block-size: 1.75rem;
    padding: 0 var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-success-soft, var(--color-primary-soft));
    color: var(--color-success, var(--color-primary-strong));
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
  }
  .lb-index__context {
    margin: 0;
    color: var(--color-text-muted);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }
  @media (max-width: 30rem) {
    .lb-index__item {
      align-items: stretch;
      flex-direction: column;
    }
    .lb-index__next {
      align-items: stretch;
      flex-direction: column;
    }
  }
</style>

<script lang="ts">
  import { resolve } from '$app/paths';
  import Link from '$lib/components/ui/Link.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import type { NotebookEntryView } from '$lib/server/notebook';

  // H-811 · vista imprimible de la Libreta: solo entradas activas; sin nav
  // interactiva; solo dueño; no-store en el load.
  let { data }: { data: { entries: NotebookEntryView[]; generatedAt: string } } = $props();
  const c = copy.notebook;
  const skillLabels = c.skillLabels as Record<string, string>;
  const entries = $derived(data.entries ?? []);
  const displayEntries = $derived(entries.map((entry) => ({ entry, latest: entry.occurrences[0] })));
  const generated = $derived(
    new Date(data.generatedAt).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    })
  );

  function skillLabel(value: string): string {
    return skillLabels[value] ?? value;
  }

  function youLabel(kind: string): string {
    if (kind === 'said') return c.youSaid;
    if (kind === 'chose') return c.youChose;
    return c.youWrote;
  }

  function printPage(): void {
    window.print();
  }
</script>

<svelte:head>
  <title>{c.title} · C1 Advanced</title>
</svelte:head>

<div class="notebook-print" id="notebook-print" data-state={entries.length === 0 ? 'empty' : 'ready'}>
  <header class="notebook-print__head">
    <div>
      <h1 id="notebook-print-title">{c.printTitle}</h1>
      <p id="notebook-print-date">{formatMessage(c.printDate, { date: generated })}</p>
    </div>
    <div class="notebook-print__actions">
      <button class="notebook-print__button" id="notebook-print-button" type="button" onclick={printPage}>
        {c.print}
      </button>
      <Link href={resolve('/app/notebook')} standalone id="notebook-print-back">
        {c.printBack}
      </Link>
    </div>
  </header>

  {#if entries.length === 0}
    <p class="notebook-print__empty" id="notebook-print-empty">{c.empty}</p>
  {:else}
    <ol class="notebook-print__list" id="notebook-print-list">
      {#each displayEntries as { entry, latest } (entry.id)}
        <li class="notebook-print__entry" id={`notebook-print-entry-${entry.id}`} data-entry-id={entry.id}>
          <p class="notebook-print__meta">
            <span>{new Date(entry.updatedAt).toLocaleDateString('en-GB')}</span>
            <span>·</span>
            <span>{skillLabel(entry.skill)}</span>
            {#if entry.lowConfidence}<span>· {c.lowConfidence}</span>{/if}
          </p>
          {#if latest?.youText}
            <p class="notebook-print__you">
              <strong>{youLabel(latest.youKind)}:</strong> {latest.youText}
            </p>
          {/if}
          <p class="notebook-print__recommendation">{entry.recommendation}</p>
          {#if entry.example}
            <p class="notebook-print__example"><strong>{c.example}:</strong> {entry.example}</p>
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
</div>

<style>
  :global(body) {
    background: #fff;
  }

  .notebook-print {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    max-inline-size: 52rem;
    margin: 0 auto;
    padding: 2rem 1.25rem;
    color: #111;
    font-family: var(--font-body, sans-serif);
  }

  .notebook-print__head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    border-block-end: 1px solid #bbb;
    padding-block-end: 0.75rem;
  }

  .notebook-print__head h1 {
    margin: 0 0 0.25rem;
    font-size: 1.75rem;
  }

  .notebook-print__head p {
    margin: 0;
    font-size: 0.875rem;
    color: #444;
  }

  .notebook-print__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }

  .notebook-print__button {
    min-block-size: 2.75rem;
    padding: 0.5rem 1rem;
    border: 1px solid #111;
    border-radius: 0.375rem;
    background: #111;
    color: #fff;
    font: inherit;
    cursor: pointer;
  }

  .notebook-print__list {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    margin: 0;
    padding-inline-start: 1.25rem;
  }

  .notebook-print__entry {
    break-inside: avoid;
    padding-block-end: 0.75rem;
    border-block-end: 1px solid #ddd;
  }

  .notebook-print__meta {
    margin: 0 0 0.35rem;
    color: #555;
    font-size: 0.8125rem;
  }

  .notebook-print__you,
  .notebook-print__recommendation,
  .notebook-print__example {
    margin: 0 0 0.35rem;
    line-height: 1.45;
  }

  .notebook-print__you,
  .notebook-print__example {
    font-size: 0.9rem;
  }

  .notebook-print__empty {
    margin: 0;
    padding: 2rem 0;
    text-align: center;
  }

  @media print {
    .notebook-print__actions {
      display: none;
    }

    .notebook-print {
      max-inline-size: none;
      padding: 0;
    }
  }
</style>

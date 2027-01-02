<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import type { NotebookEntryView } from '$lib/server/notebook';

  // H-811 / CU-66 · Libreta privada de recomendaciones. La búsqueda y los
  // filtros son locales (nunca se ponen en URL/logs); las acciones son POST y
  // se deshabilitan sin conexión (no hay sync H-205).
  let { data, form }: { data: { entries: NotebookEntryView[] }; form: { error?: string } | null } =
    $props();
  const c = copy.notebook;
  const entries = $derived(data.entries ?? []);

  let query = $state('');
  let skill = $state('all');
  let dateRange = $state('all');
  let offline = $state(false);
  let deleteOpen = $state<string | null>(null);
  let reviewOpen = $state<string | null>(null);

  const skillLabels = c.skillLabels as Record<string, string>;
  const now = Date.now();
  const filtered = $derived.by(() => {
    const needle = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (skill !== 'all' && entry.skill !== skill) return false;
      if (dateRange !== 'all') {
        const days = dateRange === 'last30' ? 30 : 7;
        const last = Math.max(
          Date.parse(entry.updatedAt),
          ...entry.occurrences.map((occ) => Date.parse(occ.occurredAt))
        );
        if (!Number.isFinite(last) || now - last > days * 24 * 60 * 60 * 1000) return false;
      }
      if (!needle) return true;
      const haystack = [
        entry.recommendation,
        entry.example ?? '',
        ...entry.occurrences.flatMap((occ) => [occ.youText ?? '', occ.sourceLabel])
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  });
  const viewState = $derived(offline ? 'offline' : entries.length === 0 ? 'empty' : 'ready');
  const displayEntries = $derived(filtered.map((entry) => ({ entry, latest: entry.occurrences[0] })));

  const errorMessage = $derived.by(() => {
    const code = form?.error;
    if (!code) return null;
    if (code === 'not_available') return c.addUnavailable;
    if (code === 'not_found') return 'This recommendation is no longer available.';
    return c.error;
  });

  function entryDate(entry: NotebookEntryView): string {
    return new Date(entry.updatedAt).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  }

  function youLabel(kind: string): string {
    if (kind === 'said') return c.youSaid;
    if (kind === 'chose') return c.youChose;
    return c.youWrote;
  }

  function skillLabel(value: string): string {
    return skillLabels[value] ?? value;
  }

  function openDelete(entry: NotebookEntryView): void {
    deleteOpen = entry.id;
    void tick().then(() => document.getElementById(`notebook-entry-delete-confirm-${entry.id}`)?.focus());
  }

  function closeDelete(entry: NotebookEntryView): void {
    deleteOpen = null;
    void tick().then(() => document.getElementById(`notebook-entry-delete-${entry.id}`)?.focus());
  }


  function handleKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    if (deleteOpen) {
      event.preventDefault();
      const entry = entries.find((item) => item.id === deleteOpen);
      if (entry) closeDelete(entry);
      else deleteOpen = null;
    } else if (reviewOpen) {
      const id = reviewOpen;
      reviewOpen = null;
      void tick().then(() => document.getElementById(`notebook-entry-add-review-${id}`)?.focus());
    }
  }

  onMount(() => {
    offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const update = () => {
      offline = navigator.onLine === false;
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  });
</script>

<svelte:head>
  <title>{c.title} · C1 Advanced</title>
</svelte:head>

<svelte:window onkeydown={handleKeydown} />

<AppShell variant="learner" wide="full">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbar()}
    <Link href={resolve('/app/today')} standalone id="notebook-back">{c.back}</Link>
  {/snippet}

  <div class="notebook" id="notebook" data-state={viewState}>
    <header class="notebook__intro">
      <h1 id="notebook-title" tabindex="-1">{c.title}</h1>
      <p class="notebook__intro-text" id="notebook-intro">{c.intro}</p>
      <p class="notebook__ai-note" id="notebook-ai-note">{c.aiNote}</p>
      <p class="notebook__privacy" id="notebook-privacy">{c.privacy}</p>
      <div class="notebook__intro-actions">
        <Link href={resolve('/app/notebook/print')} standalone id="notebook-export-print">
          {c.exportPrint}
        </Link>
      </div>
    </header>

    {#if errorMessage}
      <div class="notebook__error" id="notebook-error" role="alert" tabindex="-1">
        {errorMessage}
      </div>
    {/if}

    {#if offline}
      <div class="notebook__notice" id="notebook-offline" role="status">
        {c.offline}
      </div>
    {/if}

    <div class="notebook__filters" role="search" aria-label={c.searchLabel}>
      <label class="notebook__field notebook__field--search" for="notebook-search">
        <span>{c.searchLabel}</span>
        <input
          id="notebook-search"
          type="search"
          placeholder={c.searchPlaceholder}
          autocomplete="off"
          bind:value={query}
          disabled={offline}
        />
      </label>
      <label class="notebook__field" for="notebook-skill-filter">
        <span>{c.skillFilterLabel}</span>
        <select id="notebook-skill-filter" bind:value={skill} disabled={offline}>
          <option value="all">{c.allSkills}</option>
          <option value="writing">{skillLabels.writing}</option>
          <option value="listening">{skillLabels.listening}</option>
          <option value="reading">{skillLabels.reading}</option>
          <option value="speaking">{skillLabels.speaking}</option>
          <option value="use_of_english">{skillLabels.use_of_english}</option>
        </select>
      </label>
      <label class="notebook__field" for="notebook-date-filter">
        <span>{c.dateFilterLabel}</span>
        <select id="notebook-date-filter" bind:value={dateRange} disabled={offline}>
          <option value="all">{c.anyDate}</option>
          <option value="last7">{c.last7}</option>
          <option value="last30">{c.last30}</option>
        </select>
      </label>
      <button
        class="notebook__clear"
        id="notebook-clear-filters"
        type="button"
        disabled={offline}
        onclick={() => {
          query = '';
          skill = 'all';
          dateRange = 'all';
        }}
      >
        {c.clearFilters}
      </button>
    </div>

    <p class="notebook__count" id="notebook-count" role="status" aria-live="polite">
      {filtered.length === 1 ? c.countOne : formatMessage(c.count, { n: filtered.length })}
    </p>

    {#if entries.length === 0}
      <p class="notebook__empty" id="notebook-empty">{c.empty}</p>
    {:else if filtered.length === 0}
      <p class="notebook__empty" id="notebook-no-results">{c.noResults}</p>
    {:else}
      <ul class="notebook__list" id="notebook-list">
        {#each displayEntries as { entry, latest } (entry.id)}
          <li
            class="notebook-entry"
            id={`notebook-entry-${entry.id}`}
            data-entry-id={entry.id}
            data-skill={entry.skill}
          >
            <header class="notebook-entry__head">
              <div class="notebook-entry__meta">
                <span class="notebook-entry__date" id={`notebook-entry-date-${entry.id}`}>
                  {entryDate(entry)}
                </span>
                <span class="notebook-entry__skill" id={`notebook-entry-skill-${entry.id}`}>
                  {skillLabel(entry.skill)}
                </span>
                {#if entry.lowConfidence}
                  <span class="notebook-entry__low" id={`notebook-entry-low-confidence-${entry.id}`}>
                    {c.lowConfidence}
                  </span>
                {/if}
              </div>
              <div class="notebook-entry__source-wrap">
                {#if latest}
                  <!-- eslint-disable svelte/no-navigation-without-resolve -->
                  <a
                    class="notebook-entry__source"
                    id={`notebook-entry-source-${entry.id}`}
                    href={latest.sourceHref}
                    data-source-kind={latest.sourceKind}
                  >
                    {c.openActivity}
                  </a>
                  <!-- eslint-enable svelte/no-navigation-without-resolve -->
                  <span class="notebook-entry__source-label">{latest.sourceLabel}</span>
                {/if}
              </div>
            </header>

            {#if latest?.youText}
              <div class="notebook-entry__you">
                <span class="notebook-entry__label" id={`notebook-entry-you-label-${entry.id}`}>
                  {youLabel(latest.youKind)}
                </span>
                <p class="notebook-entry__quote" id={`notebook-entry-you-text-${entry.id}`}>
                  {latest.youText}
                </p>
              </div>
            {/if}

            <p class="notebook-entry__recommendation" id={`notebook-entry-recommendation-${entry.id}`}>
              {entry.recommendation}
            </p>
            {#if entry.example}
              <p class="notebook-entry__example" id={`notebook-entry-example-${entry.id}`}>
                <strong>{c.example}:</strong> {entry.example}
              </p>
            {/if}

            <div class="notebook-entry__meta-row">
              <span class="notebook-entry__ai" id={`notebook-entry-ai-${entry.id}`}>{c.aiLabel}</span>
              <span class="notebook-entry__count" id={`notebook-entry-count-${entry.id}`}>
                {entry.count === 1 ? c.appearedOnce : formatMessage(c.appearedTimes, { n: entry.count })}
              </span>
              {#if entry.learnedAt}
                <span class="notebook-entry__learned" id={`notebook-entry-learned-badge-${entry.id}`}>
                  {c.learned}
                </span>
              {/if}
              {#if entry.reportedAt}
                <span class="notebook-entry__reported" id={`notebook-entry-reported-badge-${entry.id}`}>
                  {c.reported}
                </span>
              {/if}
            </div>

            {#if entry.count > 1}
              <details class="notebook-entry__occurrences" id={`notebook-entry-occurrences-${entry.id}`}>
                <summary>{c.alsoAppeared}</summary>
                <ul>
                  {#each entry.occurrences.slice(1) as occurrence (occurrence.id)}
                    <li>
                      <span>{new Date(occurrence.occurredAt).toLocaleDateString('en-GB')}</span>
                      <span>{occurrence.sourceLabel}</span>
                      {#if occurrence.youText}
                        <span>{youLabel(occurrence.youKind)}: {occurrence.youText}</span>
                      {/if}
                    </li>
                  {/each}
                </ul>
              </details>
            {/if}

            {#if deleteOpen === entry.id}
              <div
                class="notebook-entry__confirm"
                id={`notebook-entry-delete-confirm-box-${entry.id}`}
                role="group"
                aria-label={c.deleteQuestion}
              >
                <p>{c.deleteQuestion}</p>
                {#if entry.inReview}
                  <p class="notebook-entry__confirm-note">{c.deleteInReview}</p>
                {/if}
                <div class="notebook-entry__confirm-actions">
                  <form method="POST" action="?/delete">
                    <input type="hidden" name="entryId" value={entry.id} />
                    <button
                      class="notebook__btn notebook__btn--danger"
                      id={`notebook-entry-delete-confirm-${entry.id}`}
                      type="submit"
                      disabled={offline}
                    >
                      {c.deleteConfirm}
                    </button>
                  </form>
                  <button
                    class="notebook__btn notebook__btn--secondary"
                    id={`notebook-entry-delete-cancel-${entry.id}`}
                    type="button"
                    onclick={() => closeDelete(entry)}
                  >
                    {c.cancel}
                  </button>
                </div>
              </div>
            {/if}

            {#if reviewOpen === entry.id}
              <div
                class="notebook-entry__confirm"
                id={`notebook-entry-add-review-confirm-box-${entry.id}`}
                role="group"
                aria-label={c.addToReview}
              >
                <p>{c.addToReview}?</p>
                <div class="notebook-entry__confirm-actions">
                  <form method="POST" action="?/add-to-review">
                    <input type="hidden" name="entryId" value={entry.id} />
                    <button
                      class="notebook__btn notebook__btn--primary"
                      id={`notebook-entry-add-review-confirm-${entry.id}`}
                      type="submit"
                      disabled={offline}
                    >
                      {c.addToReview}
                    </button>
                  </form>
                  <button
                    class="notebook__btn notebook__btn--secondary"
                    id={`notebook-entry-add-review-cancel-${entry.id}`}
                    type="button"
                    onclick={() => {
                      reviewOpen = null;
                      void tick().then(() =>
                        document.getElementById(`notebook-entry-add-review-${entry.id}`)?.focus()
                      );
                    }}
                  >
                    {c.cancel}
                  </button>
                </div>
              </div>
            {/if}

            <footer class="notebook-entry__actions">
              <form method="POST" action={entry.learnedAt ? '?/unlearn' : '?/learn'}>
                <input type="hidden" name="entryId" value={entry.id} />
                <button
                  class="notebook__btn notebook__btn--secondary"
                  id={`notebook-entry-learned-${entry.id}`}
                  type="submit"
                  disabled={offline}
                  aria-pressed={entry.learnedAt ? 'true' : 'false'}
                >
                  {entry.learnedAt ? c.learned : c.learn}
                </button>
              </form>
              <form method="POST" action="?/report">
                <input type="hidden" name="entryId" value={entry.id} />
                <button
                  class="notebook__btn notebook__btn--ghost"
                  id={`notebook-entry-report-${entry.id}`}
                  type="submit"
                  disabled={offline || Boolean(entry.reportedAt)}
                >
                  {entry.reportedAt ? c.reported : c.report}
                </button>
              </form>
              <button
                class="notebook__btn notebook__btn--ghost"
                id={`notebook-entry-delete-${entry.id}`}
                type="button"
                disabled={offline}
                onclick={() => openDelete(entry)}
              >
                {c.delete}
              </button>

              {#if entry.inReview}
                <span class="notebook-entry__in-review" id={`notebook-entry-add-review-${entry.id}`}>
                  {c.inReview}
                </span>
              {:else if entry.canAddReview}
                <button
                  class="notebook__btn notebook__btn--primary"
                  id={`notebook-entry-add-review-${entry.id}`}
                  type="button"
                  disabled={offline}
                  onclick={() => {
                    reviewOpen = entry.id;
                    void tick().then(() =>
                      document
                        .getElementById(`notebook-entry-add-review-confirm-${entry.id}`)
                        ?.focus()
                    );
                  }}
                >
                  {c.addToReview}
                </button>
              {:else if entry.reviewKind === 'error'}
                <button
                  class="notebook__btn notebook__btn--ghost"
                  id={`notebook-entry-add-review-${entry.id}`}
                  type="button"
                  disabled
                  title={c.addUnavailable}
                >
                  {c.addUnavailable}
                </button>
              {/if}
            </footer>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</AppShell>

<style>
  .notebook {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
    max-inline-size: var(--reader-main-max);
  }

  .notebook__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .notebook__intro h1 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
  }

  .notebook__intro-text {
    margin: 0;
    max-inline-size: 62rem;
    color: var(--color-text);
    line-height: var(--leading-normal);
  }

  .notebook__ai-note,
  .notebook__privacy {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .notebook__intro-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
    margin-block-start: var(--space-1);
  }

  .notebook__error,
  .notebook__notice {
    padding: var(--space-3) var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
  }

  .notebook__error {
    border-color: var(--color-danger, var(--color-border));
  }

  .notebook__filters {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--space-3);
    padding: var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
  }

  .notebook__field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .notebook__field--search {
    flex: 1 1 18rem;
  }

  .notebook__field input,
  .notebook__field select {
    min-block-size: var(--target-min);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-weight: var(--font-weight-regular);
  }

  .notebook__clear {
    min-block-size: var(--target-min);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .notebook__count {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .notebook__empty {
    margin: 0;
    padding: var(--space-6) var(--space-4);
    border: 1px dashed var(--color-border);
    border-radius: var(--radius-lg);
    color: var(--color-text);
    text-align: center;
  }

  .notebook__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .notebook-entry {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
  }

  .notebook-entry__head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .notebook-entry__meta,
  .notebook-entry__source-wrap,
  .notebook-entry__meta-row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .notebook-entry__date,
  .notebook-entry__source-label {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .notebook-entry__skill,
  .notebook-entry__low,
  .notebook-entry__ai,
  .notebook-entry__count,
  .notebook-entry__learned,
  .notebook-entry__reported,
  .notebook-entry__in-review {
    display: inline-flex;
    align-items: center;
    min-block-size: 1.75rem;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: 999px;
    color: var(--color-text);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
  }

  .notebook-entry__source {
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .notebook-entry__you {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-inline-start: var(--space-3);
    border-inline-start: 3px solid var(--color-border);
  }

  .notebook-entry__label {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .notebook-entry__quote {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .notebook-entry__recommendation {
    margin: 0;
    color: var(--color-text);
    line-height: var(--leading-normal);
  }

  .notebook-entry__example {
    margin: 0;
    padding: var(--space-3);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .notebook-entry__occurrences {
    color: var(--color-text);
    font-size: var(--text-sm);
  }

  .notebook-entry__occurrences summary {
    min-block-size: var(--target-min);
    display: flex;
    align-items: center;
    cursor: pointer;
    font-weight: var(--font-weight-semibold);
  }

  .notebook-entry__occurrences ul {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: var(--space-1) 0 0;
    padding-inline-start: 1.25rem;
    color: var(--color-text-muted);
  }

  .notebook-entry__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .notebook-entry__actions form {
    display: inline-flex;
  }

  .notebook__btn {
    min-block-size: var(--target-min);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }

  .notebook__btn:disabled {
    opacity: 0.65;
    cursor: not-allowed;
  }

  .notebook__btn--primary {
    border-color: var(--color-primary);
    background: var(--color-primary);
    color: var(--color-on-primary);
  }

  .notebook__btn--secondary {
    background: var(--color-surface-alt);
  }

  .notebook__btn--ghost {
    background: transparent;
  }

  .notebook__btn--danger {
    border-color: var(--color-danger, var(--color-border));
    background: var(--color-surface-alt);
  }

  .notebook-entry__confirm {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .notebook-entry__confirm p {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
  }

  .notebook-entry__confirm-note {
    color: var(--color-text-muted) !important;
  }

  .notebook-entry__confirm-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  @media (min-width: 100rem) {
    .notebook {
      gap: var(--space-5);
    }

    .notebook-entry {
      padding: var(--space-5);
    }
  }
</style>

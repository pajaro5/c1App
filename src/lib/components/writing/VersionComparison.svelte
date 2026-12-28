<script lang="ts">
  import { copy } from '$lib/i18n';
  import { WRITING_CRITERIA } from './types';

  // H-316 · comparación de bandas v1→v2 compartida por H-504 Upgrade y el
  // Rewrite de H-411/H-402. Mismo formato y mismos data-*; sin media/score.
  let {
    bands,
    bandsId
  }: {
    bands: {
      v1: Record<string, number | null> | null;
      v2: Record<string, number | null> | null;
    };
    bandsId: string;
  } = $props();

  const c = copy.upgrade;
  const labels = c.criteria as Record<string, string>;

  function bandOf(side: 'v1' | 'v2', criterion: string): number | null {
    const set = bands[side];
    if (!set) return null;
    const value = set[criterion];
    return typeof value === 'number' ? value : null;
  }

  const rows = $derived(
    WRITING_CRITERIA.map((criterion) => ({
      criterion,
      label: labels[criterion] ?? criterion,
      v1: bandOf('v1', criterion),
      v2: bandOf('v2', criterion)
    }))
  );
</script>

<ul class="version-compare" id={bandsId}>
  {#each rows as row (row.criterion)}
    <li
      class="version-compare__row"
      data-criterion={row.criterion}
      data-v1-band={row.v1 !== null ? String(row.v1) : undefined}
      data-v2-band={row.v2 !== null ? String(row.v2) : undefined}
      id={`${bandsId}-${row.criterion}`}
    >
      <span class="version-compare__name">{row.label}</span>
      <span class="version-compare__values">
        {c.version1}: <strong>{row.v1 ?? '—'}</strong>
        · {c.version2}: <strong>{row.v2 ?? '—'}</strong>
      </span>
    </li>
  {/each}
</ul>

<style>
  .version-compare {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .version-compare__row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-2);
    align-items: baseline;
    justify-content: space-between;
    min-inline-size: 0;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .version-compare__name {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
    overflow-wrap: anywhere;
  }

  .version-compare__values {
    color: var(--color-text-muted);
    overflow-wrap: anywhere;
  }

  .version-compare__values strong {
    color: var(--color-text);
    font-variant-numeric: tabular-nums;
  }
</style>

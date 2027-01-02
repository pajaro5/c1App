<script lang="ts">
  import { ERROR_TYPES, ERROR_TYPE_COPY, type ErrorType } from '$lib/shared/error-review';

  interface Candidate {
    id: string;
    type: string;
    original: string;
    correction: string;
    pattern: string;
    correctionSource: string;
    status: string;
    context?: string | null;
  }
  let { initial = [], source = 'uoe_practice' }: { initial?: Candidate[]; source?: string } = $props();
  // svelte-ignore state_referenced_locally
  let rows = $state<Candidate[]>(initial.filter((row) => row.status === 'proposed'));
  let editing = $state<string | null>(null);
  let corrections = $state<Record<string, string>>({});
  let patterns = $state<Record<string, string>>({});
  let types = $state<Record<string, string>>({});
  let messages = $state<Record<string, string>>({});
  let busy = $state<string | null>(null);

  async function act(id: string, body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    busy = id;
    try {
      const response = await fetch('/api/v1/error-review', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, ...body })
      });
      const data = (await response.json()) as Record<string, unknown>;
      return response.ok ? data : { error: typeof data.error === 'string' ? data.error : 'error' };
    } catch {
      return { error: 'network' };
    } finally {
      busy = null;
    }
  }

  async function confirm(row: Candidate): Promise<void> {
    const edits = {
      type: types[row.id] ?? row.type,
      correction: corrections[row.id] ?? row.correction,
      pattern: patterns[row.id] ?? row.pattern
    };
    const data = await act(row.id, { action: 'confirm', ...edits });
    if (!data || data.error) {
      messages[row.id] = data?.error === 'not_reusable' ? 'This suggestion can no longer be added.' : 'We could not add it. Try again.';
      return;
    }
    if (data.alreadyInReview) messages[row.id] = 'Already in your review';
    else if (data.pendingCap) messages[row.id] = "Added — we'll start it tomorrow.";
    else messages[row.id] = 'Added to your review.';
    rows = rows.filter((item) => item.id !== row.id);
  }

  async function discard(row: Candidate): Promise<void> {
    await act(row.id, { action: 'discard' });
    rows = rows.filter((item) => item.id !== row.id);
  }

  async function report(row: Candidate): Promise<void> {
    const data = await act(row.id, { action: 'report', reason: '' });
    if (data && !data.error) {
      messages[row.id] = 'Reported. This suggestion will not be shown again.';
      rows = rows.filter((item) => item.id !== row.id);
    }
  }
</script>

{#if rows.length > 0}
  <section class="error-review" id="error-review" data-source={source} data-state="proposed" aria-labelledby="error-review-title">
    <h2 id="error-review-title">Errors worth reviewing</h2>
    <p class="error-review__intro">
      Nothing is added until you choose. You can edit the correction or pattern, or leave it for now.
    </p>
    <ol class="error-review__list">
      {#each rows as row (row.id)}
        <li class="error-review__item" data-error-review-id={row.id} id={`error-review-${row.id}`}>
          <div class="error-review__head">
            {#if editing === row.id}
              <label class="error-review__field">
                <span>Type</span>
                <select id={`error-review-type-${row.id}`} bind:value={types[row.id]}>
                  {#each ERROR_TYPES as type (type)}
                    <option value={type} selected={(types[row.id] ?? row.type) === type}>{ERROR_TYPE_COPY[type]}</option>
                  {/each}
                </select>
              </label>
            {:else}
              <p class="error-review__type" id={`error-review-type-${row.id}`}>{ERROR_TYPE_COPY[((types[row.id] ?? row.type) as ErrorType)] ?? row.type}</p>
            {/if}
            {#if row.correctionSource === 'ai'}
              <span class="error-review__ai" id={`error-review-ai-${row.id}`}>AI suggestion</span>
            {/if}
          </div>
          <p class="error-review__original" id={`error-review-original-${row.id}`}><span>Your answer:</span> {row.original}</p>
          {#if editing === row.id}
            <label class="error-review__field">
              <span>Correction</span>
              <input id={`error-review-correction-${row.id}`} bind:value={corrections[row.id]} />
            </label>
            <label class="error-review__field">
              <span>Pattern</span>
              <input id={`error-review-pattern-${row.id}`} bind:value={patterns[row.id]} />
            </label>
            <button type="button" class="error-review__btn" id={`error-review-save-${row.id}`} disabled={busy === row.id} onclick={() => { rows = rows.map((item) => (item.id === row.id ? { ...item, type: types[row.id] ?? item.type, correction: corrections[row.id] ?? item.correction, pattern: patterns[row.id] ?? item.pattern } : item)); editing = null; messages[row.id] = 'Edited. Add it to review when you are ready.'; }}>Save edit</button>
          {:else}
            <p class="error-review__correction" id={`error-review-correction-${row.id}`}><span>Correction:</span> {row.correction}</p>
            <p class="error-review__pattern" id={`error-review-pattern-${row.id}`}><span>Pattern:</span> {row.pattern}</p>
          {/if}
          {#if messages[row.id]}<p class="error-review__message" role="status">{messages[row.id]}</p>{/if}
          <div class="error-review__actions">
            <button type="button" class="error-review__btn error-review__btn--primary" id={`error-review-add-${row.id}`} disabled={busy === row.id} onclick={() => void confirm(row)}>Add to review</button>
            <button type="button" class="error-review__btn" id={`error-review-edit-${row.id}`} disabled={busy === row.id} onclick={() => { editing = editing === row.id ? null : row.id; corrections[row.id] = corrections[row.id] ?? row.correction; patterns[row.id] = patterns[row.id] ?? row.pattern; types[row.id] = types[row.id] ?? row.type; }}>Edit</button>
            <button type="button" class="error-review__btn" id={`error-review-discard-${row.id}`} disabled={busy === row.id} onclick={() => void discard(row)}>Not now</button>
            <button type="button" class="error-review__btn" id={`error-review-report-${row.id}`} disabled={busy === row.id} onclick={() => void report(row)}>Report</button>
          </div>
        </li>
      {/each}
    </ol>
  </section>
{/if}

<style>
  .error-review { display: flex; flex-direction: column; gap: var(--space-3); margin-block-start: var(--space-5); padding: var(--space-4); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-md); background: var(--color-bg); }
  .error-review__intro { margin: 0; color: var(--color-text-muted); font-size: var(--text-sm); }
  .error-review__list { display: flex; flex-direction: column; gap: var(--space-3); margin: 0; padding: 0; list-style: none; }
  .error-review__item { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-sm); }
  .error-review__head { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
  .error-review__type { margin: 0; padding: var(--space-1) var(--space-2); border-radius: var(--radius-sm); background: var(--color-exam-soft); color: var(--color-exam); font-size: var(--text-xs); font-weight: var(--font-weight-semibold); }
  .error-review__ai { padding: var(--space-1) var(--space-2); border-radius: var(--radius-sm); background: var(--color-surface-alt); color: var(--color-text-muted); font-size: var(--text-xs); font-weight: var(--font-weight-semibold); }
  .error-review__original, .error-review__correction, .error-review__pattern { margin: 0; font-size: var(--text-sm); line-height: var(--leading-snug); overflow-wrap: anywhere; }
  .error-review__original span, .error-review__correction span, .error-review__pattern span { font-weight: var(--font-weight-semibold); }
  .error-review__field { display: flex; flex-direction: column; gap: var(--space-1); font-size: var(--text-sm); font-weight: var(--font-weight-semibold); }
  .error-review__field input, .error-review__field select { min-block-size: 2.75rem; padding: var(--space-2) var(--space-3); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-sm); font: inherit; font-weight: 400; }
  .error-review__actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  .error-review__btn { min-block-size: 2.75rem; padding: var(--space-2) var(--space-3); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-bg); color: var(--color-text); font: inherit; font-size: var(--text-sm); font-weight: var(--font-weight-semibold); cursor: pointer; }
  .error-review__btn--primary { border-color: var(--color-primary); background: var(--color-primary); color: var(--color-on-primary, #fff); }
  .error-review__btn:disabled { opacity: 0.5; cursor: default; }
  .error-review__message { margin: 0; font-size: var(--text-sm); font-weight: var(--font-weight-semibold); }
</style>

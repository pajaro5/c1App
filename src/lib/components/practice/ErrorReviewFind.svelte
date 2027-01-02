<script lang="ts">
  import { resolve } from '$app/paths';
  import ErrorReviewPanel from './ErrorReviewPanel.svelte';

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
  let { evaluationId }: { evaluationId: string } = $props();
  type Phase = 'idle' | 'loading' | 'done' | 'consent' | 'empty' | 'unavailable' | 'error';
  let phase: Phase = $state('idle');
  let candidates: Candidate[] = $state([]);

  async function find(): Promise<void> {
    if (phase === 'loading') return;
    phase = 'loading';
    try {
      const response = await fetch('/api/v1/error-review', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'writing_extract', evaluationId })
      });
      const data = (await response.json()) as { status?: string; candidates?: Candidate[]; error?: string };
      if (!response.ok) {
        phase = data.error === 'not_found' ? 'unavailable' : 'error';
        return;
      }
      if (data.status === 'ok' && (data.candidates?.length ?? 0) > 0) {
        candidates = (data.candidates ?? []).filter((row) => row.status === 'proposed');
        phase = candidates.length ? 'done' : 'empty';
      } else if (data.status === 'not_authorized') phase = 'consent';
      else if (data.status === 'empty') phase = 'empty';
      else if (data.status === 'not_eligible') phase = 'unavailable';
      else phase = 'unavailable';
    } catch {
      phase = 'error';
    }
  }
</script>

<section class="error-find" id="error-review-find-section" aria-labelledby="error-review-find-title">
  <h3 class="error-find__title" id="error-review-find-title">Turn errors into review</h3>
  <p class="error-find__text">
    We can suggest up to two error patterns from this feedback. Nothing is added until you confirm it.
  </p>
  {#if phase === 'idle' || phase === 'loading'}
    <button type="button" class="error-find__btn" id="error-review-find" disabled={phase === 'loading'} onclick={() => void find()}>
      {phase === 'loading' ? 'Looking for errors…' : 'Find errors to review'}
    </button>
  {:else if phase === 'consent'}
    <p class="error-find__message" id="error-review-consent" role="status">
      Turn on AI feedback in your account to find errors in your writing. <a href={resolve('/account')}>Account settings</a>
    </p>
  {:else if phase === 'empty'}
    <p class="error-find__message" id="error-review-empty" role="status">No error patterns worth reviewing were found in this feedback.</p>
  {:else if phase === 'unavailable'}
    <p class="error-find__message" id="error-review-unavailable" role="status">This feedback cannot be turned into error review.</p>
  {:else if phase === 'error'}
    <p class="error-find__message" id="error-review-error" role="alert">We could not look for errors right now.</p>
    <button type="button" class="error-find__btn" id="error-review-retry" onclick={() => void find()}>Try again</button>
  {:else}
    <ErrorReviewPanel initial={candidates} source="writing" />
  {/if}
</section>

<style>
  .error-find { margin-block-start: var(--space-5); padding: var(--space-4); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-md); background: var(--color-bg); }
  .error-find__title { margin: 0 0 var(--space-2); font-size: var(--text-lg); }
  .error-find__text { margin: 0 0 var(--space-3); color: var(--color-text-muted); font-size: var(--text-sm); }
  .error-find__btn { min-block-size: 2.75rem; padding: var(--space-2) var(--space-4); border: var(--border-width) solid var(--color-primary); border-radius: var(--radius-sm); background: var(--color-primary); color: var(--color-on-primary, #fff); font: inherit; font-weight: var(--font-weight-semibold); cursor: pointer; }
  .error-find__btn:disabled { opacity: 0.5; cursor: default; }
  .error-find__message { margin: 0; font-size: var(--text-sm); }
</style>

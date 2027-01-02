<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import type { PageData } from './$types';

  interface TargetView {
    targetId: string;
    kind: 'sense' | 'frame';
    label: string;
    status: 'used' | 'paraphrased' | 'missing' | 'unconfirmed';
    inRepertoire: boolean;
    newStatus: 'none' | 'pending' | 'confirmed' | 'declined';
    learnerItemId: string | null;
    confirmedAt: string | null;
  }
  interface AttemptView {
    attemptId: string;
    textId: string;
    comparisonStatus: 'unchecked' | 'pending' | 'ready' | 'failed';
    targets: TargetView[];
    consentLlm: boolean;
  }
  interface ActionData {
    attempt?: AttemptView | null;
    error?: string | null;
    pendingCap?: boolean;
    confirmedTarget?: string;
    declinedTarget?: string;
  }

  let { data, form = null }: { data: PageData; form?: ActionData | null } = $props();
  const practice = $derived(data.practice);
  const attempt = $derived(form?.attempt ?? null);
  const actionError = $derived(form?.error ?? null);
  const pendingCap = $derived(form?.pendingCap === true);
  let attemptId = $state('');
  let audioEl = $state<HTMLAudioElement | null>(null);
  let reconstruction = $state('');
  let notes = $state('');
  let plays = $state(0);
  let playFromButton = $state(false);
  let submitting = $state(false);
  let localError = $state<string | null>(null);

  onMount(() => {
    attemptId = crypto.randomUUID();
  });

  const failed = $derived(
    attempt?.comparisonStatus === 'failed' || actionError !== null || localError !== null
  );
  const compared = $derived(
    attempt !== null && (attempt.comparisonStatus === 'ready' || attempt.comparisonStatus === 'unchecked')
  );
  const viewState = $derived(
    failed
      ? 'error'
      : compared
        ? 'comparing'
        : submitting
          ? 'submitting'
          : reconstruction.trim().length > 0
            ? 'writing'
            : plays > 0
              ? 'listening'
              : 'ready'
  );
  const errorText = $derived(
    failed
      ? actionError === 'compare_failed'
        ? "We couldn't compare your version this time. Try again."
        : actionError === 'invalid_reconstruction'
          ? 'Write your reconstruction before checking it.'
          : actionError
            ? 'We could not check your reconstruction. Try again.'
            : localError ?? "We couldn't compare your version this time. Try again."
      : null
  );
  const usedText = $derived(plays === 1 ? '1 of 3 plays used' : `${plays} of 3 plays used`);
  const consentHref = $derived(
    `${resolve('/consent/llm')}?returnTo=${encodeURIComponent(`/app/practice/dictogloss/${practice.textId}`)}`
  );

  $effect(() => {
    if (compared) {
      void tick().then(() => {
        document.getElementById('dictogloss-compare')?.focus({ preventScroll: true });
      });
    } else if (failed) {
      void tick().then(() => {
        document.getElementById('dictogloss-error')?.focus({ preventScroll: true });
      });
    }
  });

  // RN-07 · las 3 escuchas cuentan tanto el botón como los controles nativos
  // del <audio>: se cuenta en el evento play y la 4.ª reproducción se pausa.
  function onAudioPlay(): void {
    if (!audioEl) return;
    // El botón ya contó su propia reproducción; los controles nativos del
    // <audio> también cuentan (y la 4.ª se pausa).
    if (playFromButton) {
      playFromButton = false;
      return;
    }
    if (plays >= 3) {
      audioEl.pause();
      return;
    }
    plays += 1;
    localError = null;
  }

  function play(): void {
    if (!audioEl || plays >= 3) return;
    localError = null;
    plays += 1;
    playFromButton = true;
    window.setTimeout(() => {
      playFromButton = false;
    }, 1500);
    const playing = audioEl.play();
    void playing.catch(() => {
      localError = 'The audio could not be played. You can still write your reconstruction.';
    });
  }

  function onAudioEnded(): void {
    if (viewState === 'listening') submitting = false;
  }

  function onCompareSubmit(event: SubmitEvent): void {
    if (!attemptId || reconstruction.trim().length === 0) {
      event.preventDefault();
      localError = 'Write your reconstruction before checking it.';
      return;
    }
    localError = null;
    submitting = true;
  }

  function statusLabel(target: TargetView): string {
    switch (target.status) {
      case 'used':
        return 'Used';
      case 'paraphrased':
        return 'Paraphrased';
      case 'missing':
        return 'Missing';
      default:
        return 'Not checked for paraphrase';
    }
  }
</script>

<svelte:head>
  <title>Dictogloss · {practice.title} · C1 Advanced</title>
</svelte:head>

<AppShell variant="focus" wide="reading">
  {#snippet topbar()}
    <Link href={resolve('/app/practice')} standalone>Dictogloss</Link>
    <Link href={resolve('/app/practice/dictogloss')} standalone>All texts</Link>
  {/snippet}

  <div class="dictogloss" id="dictogloss" data-state={viewState}>
    <div class="dictogloss__head">
      <p class="dictogloss__eyebrow">Dictogloss</p>
      <h1 class="dictogloss__title" id="dictogloss-title">{practice.title}</h1>
      <p class="dictogloss__lead">Listen, reconstruct and compare.</p>
    </div>

    {#if errorText}
      <div class="dictogloss__error" id="dictogloss-error" role="alert" tabindex="-1">
        <p>{errorText}</p>
        {#if failed}
          <Button id="dictogloss-retry" type="submit" form="dictogloss-form" variant="secondary">
            Try again
          </Button>
        {/if}
      </div>
    {/if}

    {#if !compared}
      <section class="dictogloss__listen" aria-labelledby="dictogloss-listen-title">
        <h2 class="dictogloss__section-title" id="dictogloss-listen-title">Listen</h2>
        {#if practice.audioDataUrl}
          <audio id="dictogloss-audio" bind:this={audioEl} src={practice.audioDataUrl} controls preload="metadata" onplay={onAudioPlay} onended={onAudioEnded}></audio>
        {:else}
          <p class="dictogloss__hint">The audio is not available for this text.</p>
        {/if}
        <div class="dictogloss__listen-row">
          <Button id="dictogloss-play" type="button" disabled={plays >= 3} onclick={play}>
            {plays > 0 ? 'Start again' : 'Play'}
          </Button>
          <span class="dictogloss__hint" id="dictogloss-play-count" role="status" aria-live="polite">{usedText}</span>
        </div>
        {#if plays >= 3}
          <p class="dictogloss__hint" id="dictogloss-plays-exhausted">You've used all three plays.</p>
        {/if}
      </section>

      <form id="dictogloss-form" class="dictogloss__form" method="POST" action="?/compare" onsubmit={onCompareSubmit}>
        <input type="hidden" name="attemptId" value={attemptId} />
        <input type="hidden" name="listens" value={Math.max(1, plays)} />
        <label class="dictogloss__field" for="dictogloss-notes">
          <span>Your notes (optional)</span>
          <textarea id="dictogloss-notes" name="notes" rows="3" bind:value={notes} readonly={submitting}></textarea>
        </label>
        <label class="dictogloss__field" for="dictogloss-text">
          <span>Your reconstruction</span>
          <textarea id="dictogloss-text" name="reconstruction" rows="8" bind:value={reconstruction} readonly={submitting}></textarea>
        </label>
        <p class="dictogloss__hint">Write your version from memory. Your notes are not sent to the AI.</p>
        {#if submitting}
          <p class="dictogloss__status" id="dictogloss-submitting" role="status">Comparing your version…</p>
        {/if}
        <Button id="dictogloss-submit" type="submit" fullWidth loading={submitting} disabled={submitting || reconstruction.trim().length === 0}>
          Check my reconstruction
        </Button>
      </form>
    {:else if attempt}
      <section class="dictogloss__compare" id="dictogloss-compare" tabindex="-1" aria-labelledby="dictogloss-compare-title">
        <h2 class="dictogloss__section-title" id="dictogloss-compare-title">Your comparison</h2>
        {#if attempt.comparisonStatus === 'unchecked'}
          <div class="dictogloss__consent" id="dictogloss-consent-llm">
            <p>Turn on AI feedback to compare paraphrases.</p>
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- ruta resuelta + returnTo -->
            <a class="dictogloss__link" href={consentHref}>Turn on AI feedback</a>
          </div>
        {/if}
        {#if pendingCap}
          <p class="dictogloss__status" id="dictogloss-pending-cap" role="status">Added — we'll start it tomorrow.</p>
        {/if}
        <ul class="dictogloss__targets">
          {#each attempt.targets as target (target.targetId)}
            <li class="dictogloss__target" id={`dictogloss-result-${target.targetId}`} data-target-id={target.targetId} data-status={target.status}>
              <div class="dictogloss__target-head">
                <p class="dictogloss__target-label">{target.label}</p>
                <span class={`dictogloss__badge dictogloss__badge--${target.status}`} id={`dictogloss-status-${target.targetId}`}>{statusLabel(target)}</span>
              </div>
              {#if !target.inRepertoire && target.status !== 'unconfirmed'}
                <p class="dictogloss__new" id={`dictogloss-new-${target.targetId}`}>New</p>
              {/if}
              {#if target.status === 'unconfirmed'}
                <p class="dictogloss__hint">Not checked for paraphrase.</p>
              {:else if !target.inRepertoire}
                {#if target.newStatus === 'pending'}
                  <form class="dictogloss__new-actions" method="POST" action="?/confirm-new">
                    <input type="hidden" name="attemptId" value={attempt.attemptId} />
                    <input type="hidden" name="targetId" value={target.targetId} />
                    <Button id={`dictogloss-add-${target.targetId}`} type="submit" variant="secondary">Add to review</Button>
                  </form>
                  <form class="dictogloss__new-actions" method="POST" action="?/decline-new">
                    <input type="hidden" name="attemptId" value={attempt.attemptId} />
                    <input type="hidden" name="targetId" value={target.targetId} />
                    <Button id={`dictogloss-dismiss-${target.targetId}`} type="submit" variant="ghost">Not now</Button>
                  </form>
                {:else if target.newStatus === 'confirmed'}
                  <p class="dictogloss__hint" id={`dictogloss-added-${target.targetId}`} role="status">Added to your review.</p>
                {:else if target.newStatus === 'declined'}
                  <p class="dictogloss__hint" id={`dictogloss-dismissed-${target.targetId}`} role="status">Not added.</p>
                {/if}
              {/if}
              {#if target.newStatus === 'confirmed' && pendingCap}
                <p class="dictogloss__hint" role="status">Waiting for tomorrow.</p>
              {/if}
            </li>
          {/each}
        </ul>
        <p class="dictogloss__hint">Nothing is added to your review unless you choose Add to review.</p>
      </section>
    {/if}

    <div class="dictogloss__footer">
      <Link id="dictogloss-done" href={resolve('/app/practice')}>Done</Link>
      <Link id="dictogloss-back" href={resolve('/app/practice/dictogloss')}>Back to Practice</Link>
    </div>
  </div>
</AppShell>

<style>
  .dictogloss { display: flex; flex-direction: column; gap: var(--space-4); min-inline-size: 0; }
  .dictogloss__head { display: flex; flex-direction: column; gap: var(--space-2); }
  .dictogloss__eyebrow { margin: 0; color: var(--color-text-muted); font-size: var(--text-xs); font-weight: var(--font-weight-semibold); letter-spacing: 0.04em; text-transform: uppercase; }
  .dictogloss__title { margin: 0; font-size: var(--text-2xl); line-height: var(--leading-tight); }
  .dictogloss__lead, .dictogloss__hint { margin: 0; color: var(--color-text-muted); line-height: var(--leading-relaxed); }
  .dictogloss__section-title { margin: 0; font-size: var(--text-lg); line-height: var(--leading-snug); }
  .dictogloss__listen, .dictogloss__form, .dictogloss__compare { display: flex; flex-direction: column; gap: var(--space-3); min-inline-size: 0; }
  .dictogloss__listen audio { inline-size: 100%; max-inline-size: 100%; }
  .dictogloss__listen-row { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
  .dictogloss__field { display: flex; flex-direction: column; gap: var(--space-1); font-size: var(--text-sm); font-weight: var(--font-weight-semibold); }
  .dictogloss__field textarea { inline-size: 100%; padding: var(--space-3); border: var(--border-width) solid var(--color-border-control); border-radius: var(--radius-md); background: var(--color-bg); color: var(--color-text); font: inherit; line-height: var(--leading-relaxed); resize: vertical; }
  .dictogloss__status { margin: 0; color: var(--color-text); font-weight: var(--font-weight-semibold); }
  .dictogloss__error { display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-2); padding: var(--space-3); border: var(--border-width) solid var(--color-danger, var(--color-border)); border-radius: var(--radius-md); }
  .dictogloss__error p { margin: 0; }
  .dictogloss__consent { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-md); }
  .dictogloss__consent p { margin: 0; }
  .dictogloss__link { color: var(--color-primary); font-weight: var(--font-weight-semibold); }
  .dictogloss__targets { display: flex; flex-direction: column; gap: var(--space-3); margin: 0; padding: 0; list-style: none; }
  .dictogloss__target { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-md); }
  .dictogloss__target-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; }
  .dictogloss__target-label { margin: 0; font-size: var(--text-lg); font-weight: var(--font-weight-semibold); overflow-wrap: anywhere; }
  .dictogloss__badge { padding: var(--space-1) var(--space-2); border-radius: var(--radius-sm); background: var(--color-surface-alt); color: var(--color-text); font-size: var(--text-xs); font-weight: var(--font-weight-semibold); }
  .dictogloss__badge--used { background: var(--color-success-soft, var(--color-surface-alt)); }
  .dictogloss__badge--missing { background: var(--color-surface-alt); }
  .dictogloss__new { margin: 0; color: var(--color-primary); font-size: var(--text-sm); font-weight: var(--font-weight-semibold); }
  .dictogloss__new-actions { display: inline-flex; }
  .dictogloss__footer { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; padding-block-start: var(--space-2); }
</style>
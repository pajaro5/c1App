<script lang="ts">
  import { tick } from 'svelte';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import type { CriterionChallengeView, ChallengeStatus } from '$lib/client/challenge';
  import type { WritingCriterionCode, WritingQuote } from './types';

  // H-613 · "I disagree" por criterio en el resultado H-411 (solo Writing).
  // El formulario se abre en la misma página, no es modal; la cita debe ser una
  // subcadena literal del texto del alumno (3–200); la banda pedida es
  // actual+1..5; el motivo es opcional (≤240). Tras la reevaluación (challenge-v1)
  // el resultado es kept/changed; si se mantiene se ofrece el panel IA (3
  // corridas, mediana). El texto del alumno nunca se modifica ni se reescribe.
  let {
    criterion,
    label,
    challenge,
    essayText,
    evidenceQuotes,
    evaluationId,
    active = false,
    anyFormOpen = false,
    formOpen = false,
    challengeOpen = false,
    onOpenForm,
    onCloseForm,
    onActivate
  }: {
    criterion: WritingCriterionCode;
    label: string;
    challenge: CriterionChallengeView;
    essayText: string;
    evidenceQuotes: readonly WritingQuote[];
    evaluationId: string;
    active?: boolean;
    anyFormOpen?: boolean;
    formOpen?: boolean;
    challengeOpen?: boolean;
    onOpenForm: () => void;
    onCloseForm: () => void;
    onActivate: () => void;
  } = $props();

  const c = copy.challenge;

  let quote = $state('');
  let requestedBand = $state(0);
  let reason = $state('');
  let localError = $state<string | null>(null);
  let actionError = $state<string | null>(null);
  let submitting = $state(false);
  let escalating = $state(false);
  let retrying = $state(false);

  const originalBand = $derived(challenge.originalBand);
  const bandOptions = $derived.by(() => {
    const options: number[] = [];
    for (let band = originalBand + 1; band <= 5; band += 1) options.push(band);
    return options;
  });
  const errorText = $derived(localError ?? actionError);
  const isFinal = $derived(
    challenge.status === 'kept' ||
      challenge.status === 'changed' ||
      challenge.status === 'panel_kept' ||
      challenge.status === 'panel_changed'
  );
  const supportsRetry = $derived(
    challenge.status === 'pending' || challenge.status === 'not_authorized'
  );

  $effect(() => {
    if (formOpen) {
      if (requestedBand < originalBand + 1 || requestedBand > 5) {
        requestedBand = Math.min(5, originalBand + 1);
      }
      void tick().then(() => document.getElementById('challenge-quote')?.focus());
    }
  });

  function closeForm(): void {
    localError = null;
    actionError = null;
    onCloseForm();
    void tick().then(() => {
      document.getElementById(`result-challenge-${criterion}`)?.focus();
    });
  }

  function focusError(): void {
    void tick().then(() => document.getElementById('challenge-error')?.focus());
  }

  function openForm(): void {
    localError = null;
    actionError = null;
    if (requestedBand < originalBand + 1 || requestedBand > 5) {
      requestedBand = Math.min(5, originalBand + 1);
    }
    onActivate();
    onOpenForm();
  }

  function useEvidenceQuote(value: string): void {
    quote = value;
    localError = null;
    void tick().then(() => document.getElementById('challenge-quote')?.focus());
  }

  function errorFor(code: string | null): string {
    const errors = c.errors as Record<string, string>;
    if (code && errors[code]) return errors[code];
    return c.error;
  }

  function validate(): string | null {
    const value = quote.trim();
    if (value.length < 3 || value.length > 200) {
      return c.quoteError;
    }
    if (!essayText.includes(value)) {
      return c.quoteNotFound;
    }
    const band = Number(requestedBand);
    if (
      !Number.isInteger(band) ||
      band <= originalBand ||
      band < 0 ||
      band > 5
    ) {
      return c.bandError;
    }
    if (reason.trim().length > 240) {
      return c.reasonError;
    }
    return null;
  }

  async function refresh(): Promise<void> {
    await goto(resolve('/app/result/[evaluationId]', { evaluationId }), {
      invalidateAll: true,
      replaceState: true,
      noScroll: true
    });
  }

  const submitChallenge: SubmitFunction = ({ cancel, formData }) => {
    if (submitting || escalating || retrying) {
      cancel();
      return;
    }
    localError = null;
    actionError = null;
    const validation = validate();
    if (validation) {
      cancel();
      localError = validation;
      focusError();
      return;
    }
    submitting = true;
    formData.set('criterion', criterion);
    formData.set('quote', quote.trim());
    formData.set('requestedBand', String(requestedBand));
    const reasonText = reason.trim();
    if (reasonText) formData.set('reason', reasonText);
    else formData.delete('reason');
    return async ({ result }) => {
      try {
        if (result.type === 'failure') {
          const data = (result.data ?? {}) as { error?: unknown };
          localError = errorFor(typeof data.error === 'string' ? data.error : null);
          focusError();
        } else if (result.type === 'error') {
          localError = c.error;
          focusError();
        } else {
          onCloseForm();
          await refresh();
        }
      } finally {
        submitting = false;
      }
    };
  };
  const challengeForm = enhancedForm(submitChallenge);

  const submitEscalate: SubmitFunction = ({ cancel, formData }) => {
    if (escalating || submitting || retrying) {
      cancel();
      return;
    }
    actionError = null;
    escalating = true;
    if (challenge.challengeId) formData.set('challengeId', challenge.challengeId);
    return async ({ result }) => {
      try {
        if (result.type === 'failure') {
          const data = (result.data ?? {}) as { error?: unknown };
          actionError = errorFor(typeof data.error === 'string' ? data.error : null);
          focusError();
        } else if (result.type === 'error') {
          actionError = c.escalateError;
          focusError();
        } else {
          await refresh();
        }
      } finally {
        escalating = false;
      }
    };
  };
  const escalateForm = enhancedForm(submitEscalate);

  const submitRetry: SubmitFunction = ({ cancel, formData }) => {
    if (retrying || submitting || escalating) {
      cancel();
      return;
    }
    actionError = null;
    retrying = true;
    if (challenge.challengeId) formData.set('challengeId', challenge.challengeId);
    return async ({ result }) => {
      try {
        if (result.type === 'failure') {
          const data = (result.data ?? {}) as { error?: unknown };
          actionError = errorFor(typeof data.error === 'string' ? data.error : null);
          focusError();
        } else if (result.type === 'error') {
          actionError = c.retryError;
          focusError();
        } else {
          await refresh();
        }
      } finally {
        retrying = false;
      }
    };
  };
  const retryForm = enhancedForm(submitRetry);

  function outcomeText(): string {
    const status: ChallengeStatus = challenge.status;
    if (status === 'kept') {
      return formatMessage(c.kept, { band: challenge.originalBand });
    }
    if (status === 'changed') {
      return formatMessage(c.changed, {
        old: challenge.originalBand,
        new: challenge.newBand ?? challenge.originalBand
      });
    }
    if (status === 'panel_kept') {
      return formatMessage(c.panelKept, {
        band: challenge.panel?.finalBand ?? challenge.newBand ?? challenge.originalBand
      });
    }
    if (status === 'panel_changed') {
      return formatMessage(c.panelChanged, {
        old: challenge.originalBand,
        new: challenge.panel?.finalBand ?? challenge.newBand ?? challenge.originalBand
      });
    }
    return '';
  }

  function statusLead(): string {
    switch (challenge.status) {
      case 'queued':
      case 'running':
        return c.checking;
      case 'pending':
        return c.onWay;
      case 'not_authorized':
        return c.notAuthorized;
      case 'panel_queued':
      case 'panel_running':
        return c.checking;
      default:
        return '';
    }
  }

  function hasOpenElsewhere(): boolean {
    return challengeOpen && challenge.status === 'none' && !challenge.canChallenge;
  }
</script>

{#if challenge.status === 'none'}
  {#if challenge.canChallenge && !anyFormOpen}
    <div class="challenge__open-row">
      <Button
        id={`result-challenge-${criterion}`}
        type="button"
        variant="ghost"
        aria-expanded={formOpen ? 'true' : 'false'}
        aria-controls="challenge-form"
        onclick={openForm}
      >
        {c.disagree}
      </Button>
    </div>
  {/if}
  {#if hasOpenElsewhere()}
    <p class="challenge__note">{c.openChallenge}</p>
  {/if}
{:else}
  <section
    class="challenge__history"
    id={`challenge-history-${criterion}`}
    data-challenge-history={challenge.status}
    data-challenge-status={active ? challenge.status : undefined}
    aria-label={`${c.history}: ${label}`}
  >
    {#if active}
      <div
        class="challenge__status"
        id="challenge-status"
        role="status"
        aria-live="polite"
        data-challenge-status={challenge.status}
      >
        {#if statusLead()}
          <p class="challenge__status-text">{statusLead()}</p>
        {/if}
        {#if isFinal}
          <p class="challenge__outcome" id="challenge-outcome">{outcomeText()}</p>
        {/if}
        {#if challenge.status === 'panel_queued' || challenge.status === 'panel_running'}
          <p class="challenge__panel" id="challenge-panel-status" role="status">
            {c.panelChecking}
          </p>
        {/if}
      </div>

      {#if challenge.status === 'not_authorized'}
        <div class="challenge__not-authorized" id="challenge-not-authorized">
          <p>{c.notAuthorized}</p>
          <p>
            <Link href="/account" standalone>{c.accountLink}</Link>
          </p>
        </div>
      {/if}

      {#if isFinal}
        <p class="challenge__already">{c.alreadyChallenged}</p>
      {/if}

      {#if errorText}
        <div class="challenge__error" id="challenge-error" role="alert" tabindex="-1">
          <p>{errorText}</p>
        </div>
      {/if}

      {#if supportsRetry}
        <form class="challenge__action-form" method="POST" action="?/retry-challenge" {@attach retryForm} novalidate>
          {#if challenge.challengeId}
            <input type="hidden" name="challengeId" value={challenge.challengeId} />
          {/if}
          <Button id="challenge-retry" type="submit" variant="secondary" loading={retrying}>
            {c.retry}
          </Button>
        </form>
      {/if}

      {#if challenge.canEscalate}
        <form class="challenge__action-form" method="POST" action="?/escalate" {@attach escalateForm} novalidate>
          {#if challenge.challengeId}
            <input type="hidden" name="challengeId" value={challenge.challengeId} />
          {/if}
          <Button id="challenge-escalate" type="submit" variant="secondary" loading={escalating}>
            {c.askPanel}
          </Button>
        </form>
      {/if}
    {:else}
      <p class="challenge__history-text" data-challenge-status={challenge.status}>
        {#if isFinal}
          {outcomeText()}
        {:else}
          {statusLead()}
          {#if challenge.status === 'panel_queued' || challenge.status === 'panel_running'}
            {c.panelChecking}
          {/if}
        {/if}
      </p>
    {/if}
  </section>
{/if}

{#if formOpen}
  <form
    class="challenge"
    id="challenge-form"
    method="POST"
    action="?/challenge"
    {@attach challengeForm}
    novalidate
    aria-labelledby={`challenge-form-title-${criterion}`}
  >
    <h4 class="challenge__title" id={`challenge-form-title-${criterion}`}>{c.challengeBand}</h4>
    <p class="challenge__criterion" id="challenge-criterion">{label}</p>
    <input type="hidden" name="criterion" value={criterion} />

    {#if errorText}
      <div class="challenge__error" id="challenge-error" role="alert" tabindex="-1">
        <p>{errorText}</p>
      </div>
    {/if}

    <div class="challenge__field">
      <label class="challenge__label" for="challenge-quote">{c.quoteLabel}</label>
      <p class="challenge__hint" id="challenge-quote-hint">{c.quoteHint}</p>
      <textarea
        id="challenge-quote"
        class="challenge__textarea"
        name="quote"
        rows="3"
        maxlength="200"
        aria-describedby="challenge-quote-hint"
        value={quote}
        oninput={(event) => {
          quote = event.currentTarget.value;
          localError = null;
          actionError = null;
        }}
      ></textarea>
      {#if evidenceQuotes.length > 0}
        <div class="challenge__evidence">
          <p class="challenge__evidence-label">{c.evidenceUse}</p>
          <ul class="challenge__evidence-list">
            {#each evidenceQuotes as evidence, index (index)}
              <li>
                <button
                  type="button"
                  class="challenge__evidence-button"
                  data-evidence-quote
                  data-quote-start={evidence.start}
                  data-quote-end={evidence.end}
                  onclick={() => useEvidenceQuote(evidence.text)}
                >
                  {evidence.text}
                </button>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    </div>

    <div class="challenge__field">
      <label class="challenge__label" for="challenge-requested-band">{c.bandLabel}</label>
      <select
        id="challenge-requested-band"
        class="challenge__select"
        name="requestedBand"
        value={String(requestedBand)}
        onchange={(event) => {
          requestedBand = Number(event.currentTarget.value);
          localError = null;
        }}
      >
        {#each bandOptions as band (band)}
          <option value={band}>{band}</option>
        {/each}
      </select>
    </div>

    <div class="challenge__field">
      <label class="challenge__label" for="challenge-reason">{c.reasonLabel}</label>
      <textarea
        id="challenge-reason"
        class="challenge__textarea"
        name="reason"
        rows="2"
        maxlength="240"
        aria-describedby="challenge-reason-hint"
        value={reason}
        oninput={(event) => {
          reason = event.currentTarget.value;
          localError = null;
        }}
      ></textarea>
      <p class="challenge__hint" id="challenge-reason-hint">{c.reasonHint}</p>
    </div>

    <div class="challenge__actions">
      <Button id="challenge-submit" type="submit" loading={submitting}>
        {c.submit}
      </Button>
      <Button id="challenge-cancel" type="button" variant="ghost" disabled={submitting} onclick={closeForm}>
        {c.cancel}
      </Button>
    </div>
  </form>
{/if}

<style>
  .challenge__open-row {
    display: flex;
    flex-wrap: wrap;
    margin-block-start: var(--space-2);
  }

  .challenge__note,
  .challenge__already,
  .challenge__history-text {
    margin: var(--space-2) 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .challenge__history {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    margin-block-start: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .challenge__status {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .challenge__status-text,
  .challenge__outcome,
  .challenge__panel {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .challenge__outcome {
    font-weight: var(--font-weight-semibold);
  }

  .challenge__not-authorized {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .challenge__not-authorized p {
    margin: 0;
  }

  .challenge__error {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-danger);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-danger);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .challenge__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .challenge__error p {
    margin: 0;
  }

  .challenge__action-form {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .challenge {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    margin-block-start: var(--space-3);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .challenge__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .challenge__criterion {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .challenge__field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .challenge__label {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .challenge__hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .challenge__textarea,
  .challenge__select {
    inline-size: 100%;
    min-block-size: var(--target-min);
    padding: var(--space-2) var(--space-3);
    border: var(--border-width-strong) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .challenge__textarea {
    min-block-size: 5rem;
    resize: vertical;
  }

  .challenge__textarea:focus-visible,
  .challenge__select:focus-visible,
  .challenge__evidence-button:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .challenge__evidence {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin-block-start: var(--space-1);
  }

  .challenge__evidence-label {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .challenge__evidence-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .challenge__evidence-button {
    display: block;
    inline-size: 100%;
    min-block-size: var(--target-min);
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    text-align: start;
    cursor: pointer;
    overflow-wrap: anywhere;
  }

  .challenge__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
</style>

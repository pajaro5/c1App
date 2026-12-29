<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import type { WeeklyReviewData, WeeklyReviewView } from './types';

  // H-612 · WeeklyReview (`/app/weekly-review`; CU-56/CU-60/CU-53).
  // Muestra el mensaje/decisión y el ajuste YA aplicado (sin opción de
  // rechazarlo: la discrepancia va en la nota), la meta y la nota (≤280) del
  // estudiante; H-108 no aplica aquí. `done` y `skipped` se muestran con
  // honestidad: `done` permite actualizar meta/nota conservando `completed_at`;
  // `skipped` es solo lectura (H-611 lo marca al generar la siguiente semana).
  let { data }: { data: WeeklyReviewData } = $props();

  const c = copy.weeklyReview;
  const skillLabels = copy.placement.result.skills as Record<string, string>;
  const GOAL_MAX = 120;
  const NOTE_MAX = 280;

  let review = $state<WeeklyReviewView | null>(untrack(() => data.review));
  let goal = $state(untrack(() => data.review?.studentGoal ?? ''));
  let note = $state(untrack(() => data.review?.studentNote ?? ''));
  let error = $state<string | null>(null);
  let statusMessage = $state<string | null>(null);
  let pendingIntent = $state<'save' | 'done' | null>(null);
  let stale = $state(false);

  const loadError = $derived(data.loadError === true);
  const noteLength = $derived(note.length);
  const adjustment = $derived(review?.adjustment ?? null);
  const isDone = $derived(review?.status === 'done');
  const isSkipped = $derived(review?.status === 'skipped');
  const reason = $derived(review?.decisionReason ?? review?.adjustment?.reason ?? null);
  const decisionTitle = $derived(
    adjustment || review?.decision === 'adjust'
      ? c.changeTitle
      : review?.decision === 'assign'
        ? c.focusTitle
        : c.decisionTitle
  );
  const decisionText = $derived.by(() => {
    if (!review) return '';
    if (adjustment) return adjustmentChange(adjustment);
    if (review.decision === 'assign') return c.assignText;
    if (review.decision === 'adjust') return c.adjustTextUnknown;
    return c.keepText;
  });
  const validityText = $derived.by(() => {
    if (!adjustment) return '';
    const parts: string[] = [];
    if (adjustment.validFrom) {
      parts.push(formatMessage(c.appliedFrom, { date: formatDay(adjustment.validFrom) }));
    }
    if (adjustment.validTo) {
      parts.push(formatMessage(c.validUntil, { date: formatDay(adjustment.validTo) }));
    }
    return parts.join(' ');
  });

  function formatDay(value: string | null | undefined): string {
    if (!value) return '';
    const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
    const date = new Date(isDateOnly ? `${value}T12:00:00Z` : value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC'
    }).format(date);
  }

  function formatTimestamp(value: string | null): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    }).format(date);
  }

  function adjustmentChange(
    adjustmentView: NonNullable<WeeklyReviewView['adjustment']>
  ): string {
    const skill = adjustmentView.skill ? (skillLabels[adjustmentView.skill] ?? adjustmentView.skill) : '';
    if (
      skill &&
      adjustmentView.deltaPoints !== null &&
      adjustmentView.deltaPoints !== undefined &&
      adjustmentView.weeks !== null &&
      adjustmentView.weeks !== undefined
    ) {
      return formatMessage(c.adjust, {
        skill,
        delta: adjustmentView.deltaPoints,
        weeks: adjustmentView.weeks
      });
    }
    if (adjustmentView.weeks !== null && adjustmentView.weeks !== undefined) {
      return formatMessage(c.adjustText, { weeks: adjustmentView.weeks });
    }
    return c.adjustTextUnknown;
  }

  function applyReview(next: WeeklyReviewView): void {
    review = next;
    goal = next.studentGoal ?? '';
    note = next.studentNote ?? '';
  }

  function errorText(code: string | null): string {
    switch (code) {
      case 'review_not_found':
        return c.errors.review_not_found;
      case 'review_stale':
        return c.errors.review_stale;
      case 'review_closed':
        return c.errors.review_closed;
      case 'goal_too_long':
        return c.errors.goal_too_long;
      case 'note_too_long':
        return c.errors.note_too_long;
      default:
        return c.errors.generic;
    }
  }

  function focusById(id: string): void {
    void tick().then(() => {
      document.getElementById(id)?.focus();
    });
  }

  function reloadPage(): void {
    window.location.reload();
  }

  const submitResponse: SubmitFunction = ({ cancel, formData }) => {
    if (pendingIntent) {
      cancel();
      return;
    }
    const intent = formData.get('intent') === 'save' ? 'save' : 'done';
    pendingIntent = intent;
    error = null;
    statusMessage = null;
    stale = false;
    return async ({ result }) => {
      try {
        if (result.type === 'success') {
          const payload = result.data as
            | { review?: WeeklyReviewView }
            | null
            | undefined;
          if (payload?.review) applyReview(payload.review);
          statusMessage = intent === 'done' ? c.done : c.saved;
          focusById('weekly-review-status');
        } else if (result.type === 'failure') {
          const failure = result.data as { error?: unknown } | null | undefined;
          const code = typeof failure?.error === 'string' ? failure.error : null;
          error = errorText(code);
          stale = code === 'review_stale';
          focusById('weekly-review-error');
        } else {
          error = c.errors.generic;
          focusById('weekly-review-error');
        }
      } finally {
        pendingIntent = null;
      }
    };
  };
  const responseForm = enhancedForm(submitResponse);
</script>

<svelte:head>
  <title>{c.pageTitle}</title>
</svelte:head>

<AppShell variant="learner" wide="reading">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}

  <div
    class="weekly-review"
    id="weekly-review"
    data-status={review?.status ?? 'empty'}
    data-mode={review?.mode ?? 'none'}
    data-decision={review?.decision ?? 'none'}
    data-load-error={loadError ? 'true' : 'false'}
  >
    <header class="weekly-review__header">
      {#if review}
        <p class="weekly-review__eyebrow" id="weekly-review-eyebrow">
          {formatMessage(c.eyebrow, { week: formatDay(review.weekStart) })}
        </p>
      {/if}
      <div class="weekly-review__title-row">
        <h1 class="weekly-review__title" id="weekly-review-title" tabindex="-1">
          {c.title}
        </h1>
        {#if review && (isDone || isSkipped)}
          <span
            class="weekly-review__badge"
            id="weekly-review-badge"
            data-badge={isDone ? 'done' : 'skipped'}
          >
            {isDone ? c.doneBadge : c.skippedBadge}
          </span>
        {/if}
      </div>
      {#if isDone && review?.completedAt}
        <p class="weekly-review__meta" id="weekly-review-completed-at">
          {formatMessage(c.completedAt, { date: formatTimestamp(review.completedAt) })}
        </p>
      {/if}
    </header>

    {#if loadError}
      <div
        class="weekly-review__error"
        id="weekly-review-load-error"
        role="alert"
        tabindex="-1"
      >
        <Alert tone="error">{c.loadError}</Alert>
      </div>
      <div class="weekly-review__actions">
        <Button id="weekly-review-reload" type="button" variant="secondary" onclick={reloadPage}>
          {c.reload}
        </Button>
      </div>
    {:else if !review}
      <section
        class="weekly-review__card weekly-review__empty"
        id="weekly-review-empty"
        aria-labelledby="weekly-review-empty-title"
      >
        <h2 class="weekly-review__h2" id="weekly-review-empty-title">{c.emptyTitle}</h2>
        <p class="weekly-review__text">{c.emptyText}</p>
        <div class="weekly-review__actions">
          <LinkButton href={resolve('/app/today')} fullWidth>{c.emptyCta}</LinkButton>
        </div>
      </section>
    {:else}
      <section
        class="weekly-review__card weekly-review__summary"
        id="weekly-review-summary"
        aria-label={c.summaryLabel}
      >
        <p class="weekly-review__message" id="weekly-review-message">{review.message}</p>
      </section>

      <section
        class={`weekly-review__card weekly-review__decision${adjustment ? ' weekly-review__card--change' : ''}`}
        id={adjustment ? 'weekly-review-change' : 'weekly-review-decision'}
        data-decision={review.decision}
        aria-labelledby="weekly-review-decision-title"
      >
        <h2 class="weekly-review__h2" id="weekly-review-decision-title">{decisionTitle}</h2>
        <p class="weekly-review__decision-text" id="weekly-review-decision-text">
          {decisionText}
        </p>
        {#if reason}
          <p class="weekly-review__reason" id="weekly-review-reason">
            <strong>{c.why}</strong> {reason}
          </p>
        {/if}
        {#if adjustment}
          {#if validityText}
            <p class="weekly-review__meta" id="weekly-review-validity">{validityText}</p>
          {/if}
          <p class="weekly-review__note" id="weekly-review-applied-note">{c.noReject}</p>
        {/if}
      </section>

      {#if isSkipped}
        <section
          class="weekly-review__card weekly-review__skipped"
          id="weekly-review-skipped"
          aria-labelledby="weekly-review-skipped-title"
        >
          <h2 class="weekly-review__h2" id="weekly-review-skipped-title">{c.skippedTitle}</h2>
          <p class="weekly-review__text">{c.skippedText}</p>
        </section>
      {:else}
        <section
          class="weekly-review__card weekly-review__turn"
          id="weekly-review-turn"
          aria-labelledby="weekly-review-turn-title"
        >
          <h2 class="weekly-review__h2" id="weekly-review-turn-title">{c.turnTitle}</h2>
          <p class="weekly-review__hint">{c.turnIntro}</p>

          {#if error || stale}
            <div
              class="weekly-review__error"
              id="weekly-review-error"
              role="alert"
              tabindex="-1"
            >
              <Alert tone="error">{error ?? c.errors.review_stale}</Alert>
            </div>
            {#if stale}
              <div class="weekly-review__actions">
                <Button
                  id="weekly-review-stale-reload"
                  type="button"
                  variant="secondary"
                  onclick={reloadPage}
                >
                  {c.reload}
                </Button>
              </div>
            {/if}
          {/if}

          {#if statusMessage}
            <p
              class="weekly-review__status"
              id="weekly-review-status"
              role="status"
              tabindex="-1"
            >
              {statusMessage}
            </p>
          {/if}

          <form
            class="weekly-review__form"
            id="weekly-review-form"
            method="POST"
            action="?/respond"
            novalidate
            {@attach responseForm}
          >
            <input type="hidden" name="reviewId" value={review.id} />

            <label class="weekly-review__label" for="weekly-review-goal">{c.goalLabel}</label>
            <input
              class="weekly-review__input"
              id="weekly-review-goal"
              name="studentGoal"
              type="text"
              maxlength={GOAL_MAX}
              autocomplete="off"
              placeholder={c.goalPlaceholder}
              aria-describedby="weekly-review-goal-hint"
              bind:value={goal}
              oninput={() => {
                if (error && !stale) error = null;
              }}
            />
            <p class="weekly-review__hint" id="weekly-review-goal-hint">{c.goalHint}</p>

            <label class="weekly-review__label" for="weekly-review-note">{c.noteLabel}</label>
            <textarea
              class="weekly-review__textarea"
              id="weekly-review-note"
              name="studentNote"
              rows="4"
              maxlength={NOTE_MAX}
              aria-describedby="weekly-review-note-hint weekly-review-note-count"
              bind:value={note}
              oninput={() => {
                if (error && !stale) error = null;
              }}
            ></textarea>
            <div class="weekly-review__note-meta">
              <p class="weekly-review__hint" id="weekly-review-note-hint">{c.noteHint}</p>
              <p class="weekly-review__counter" id="weekly-review-note-count" aria-live="polite">
                {formatMessage(c.noteCount, { count: noteLength })}
              </p>
            </div>

            <div class="weekly-review__actions">
              {#if isDone}
                <Button
                  id="weekly-review-update"
                  type="submit"
                  name="intent"
                  value="done"
                  loading={pendingIntent === 'done'}
                  disabled={pendingIntent !== null}
                >
                  {c.update}
                </Button>
              {:else}
                <Button
                  id="weekly-review-save"
                  type="submit"
                  name="intent"
                  value="save"
                  variant="secondary"
                  loading={pendingIntent === 'save'}
                  disabled={pendingIntent !== null}
                >
                  {c.save}
                </Button>
                <Button
                  id="weekly-review-finish"
                  type="submit"
                  name="intent"
                  value="done"
                  loading={pendingIntent === 'done'}
                  disabled={pendingIntent !== null}
                >
                  {c.finish}
                </Button>
              {/if}
            </div>
          </form>
        </section>
      {/if}

      <p class="weekly-review__footer" id="weekly-review-ai-label">{c.footer}</p>
    {/if}
  </div>
</AppShell>

<style>
  .weekly-review {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    inline-size: 100%;
    max-inline-size: 48rem;
    min-inline-size: 0;
  }

  .weekly-review__header {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .weekly-review__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .weekly-review__title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .weekly-review__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .weekly-review__title:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
    border-radius: var(--radius-sm);
  }

  .weekly-review__badge {
    display: inline-flex;
    align-items: center;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .weekly-review__badge[data-badge='skipped'] {
    background: var(--color-surface-alt);
    color: var(--color-text-muted);
  }

  .weekly-review__meta {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .weekly-review__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-xl);
    background: var(--color-bg);
    box-shadow: var(--shadow-card);
  }

  .weekly-review__card--change {
    border-color: var(--color-primary);
  }

  .weekly-review__h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .weekly-review__message,
  .weekly-review__text,
  .weekly-review__decision-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .weekly-review__reason {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .weekly-review__note {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .weekly-review__hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .weekly-review__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .weekly-review__label {
    margin-block-start: var(--space-2);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .weekly-review__input,
  .weekly-review__textarea {
    inline-size: 100%;
    min-block-size: var(--target-min);
    padding: var(--space-2) var(--space-3);
    border: var(--border-width-strong) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
  }

  .weekly-review__textarea {
    min-block-size: 7rem;
    resize: vertical;
  }

  .weekly-review__input:focus-visible,
  .weekly-review__textarea:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
  }

  .weekly-review__note-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-1) var(--space-3);
    min-inline-size: 0;
  }

  .weekly-review__counter {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
    line-height: var(--leading-snug);
    white-space: nowrap;
  }

  .weekly-review__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin-block-start: var(--space-2);
  }

  .weekly-review__error {
    min-inline-size: 0;
  }

  .weekly-review__error:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
    border-radius: var(--radius-sm);
  }

  .weekly-review__status {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .weekly-review__status:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
  }

  .weekly-review__footer {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  @media (min-width: 64rem) {
    .weekly-review__title {
      font-size: var(--text-3xl);
    }
  }
</style>

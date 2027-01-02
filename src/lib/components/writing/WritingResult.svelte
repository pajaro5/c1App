<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { goto, invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import {
    highlightSegments,
    quoteText,
    selfDescriptorFallback
  } from '$lib/client/writing';
  import { isOpenChallenge, type ChallengesView } from '$lib/client/challenge';
  import WritingChallenge from './WritingChallenge.svelte';
  import ErrorReviewFind from '$lib/components/practice/ErrorReviewFind.svelte';
  import VersionComparison from './VersionComparison.svelte';
  import {
    WRITING_CRITERIA,
    type WritingCriterionCode,
    type WritingQuote,
    type WritingResultView
  } from './types';

  // H-411 · Result Writing (H-233): estados asíncronos, autoevaluación 0–5
  // antes de ver el feedback, lado a lado y feedback con evidencia citada.
  // El servidor no manda bandas/citas/why/lowConfidence/σ hasta que existe
  // `self_assessment`; la UI no los inventa ni los pide antes.
  let {
    result,
    errorCode = null,
    challenges = null
  }: {
    result: WritingResultView;
    errorCode?: string | null;
    /** H-613 · impugnaciones por criterio; null en la vista base H-411. */
    challenges?: ChallengesView | null;
  } = $props();

  let activeChallengeCriterion = $state<WritingCriterionCode | null>(null);
  let openChallengeForm = $state<WritingCriterionCode | null>(null);
  let now = $state(Date.now());

  const c = copy.feedback;
  const criteriaLabels = c.criteria as Record<string, string>;
  const descriptors = $derived(result.selfDescriptors ?? selfDescriptorFallback());
  const feedback = $derived(result.feedback);
  const criteria = $derived(feedback?.criteria ?? []);
  const strength = $derived(feedback?.strength ?? null);
  const improvements = $derived(feedback?.improvements ?? []);
  const showFeedback = $derived(
    (result.selfAssessed || result.autoFeedback) &&
      feedback !== null &&
      (result.status === 'completed' || result.status === 'partial' || result.status === 'changed')
  );
  const rewrite = $derived(result.rewrite);
  const rewritePending = $derived(
    rewrite !== null && (rewrite.state === 'in_progress' || rewrite.state === 'failed')
  );
  const rewriteReady = $derived(rewrite !== null && rewrite.state === 'ready');
  const rewriteFailed = $derived(rewrite?.state === 'failed');
  const rewriteLongRunning = $derived.by(() => {
    if (!rewritePending || !rewrite) return false;
    const at = Date.parse(rewrite.createdAt || '');
    return !rewriteFailed && Number.isFinite(at) && now - at >= 120_000;
  });
  const canStartRewrite = $derived(
    showFeedback && rewrite === null && result.origin !== 'weekly'
  );
  const weeklyUpgradeHref = '/app/writing/upgrade';

  // H-613 · impugnación activa: la que el estudiante abrió, si no la abierta
  // (queued/running/panel) y, si no, la primera ya resuelta. Solo una bloque
  // usa los IDs globales `#challenge-status`/`#challenge-outcome` a la vez.
  const activeChallengeKey = $derived.by<WritingCriterionCode | null>(() => {
    if (!challenges) return null;
    if (
      activeChallengeCriterion &&
      challenges.byCriterion[activeChallengeCriterion]?.status !== 'none'
    ) {
      return activeChallengeCriterion;
    }
    const open = criteria.find((criterion) =>
      isOpenChallenge(challenges.byCriterion[criterion.code]?.status ?? 'none')
    );
    if (open) return open.code;
    const resolved = criteria.find(
      (criterion) => (challenges.byCriterion[criterion.code]?.status ?? 'none') !== 'none'
    );
    return resolved?.code ?? activeChallengeCriterion ?? null;
  });

  function openChallengeFor(code: WritingCriterionCode): void {
    openChallengeForm = code;
    activeChallengeCriterion = code;
  }

  function closeChallengeForm(): void {
    openChallengeForm = null;
  }
  const showSelfForm = $derived(
    result.canSelfAssess &&
      !result.selfAssessed &&
      (result.status === 'completed' || result.status === 'partial')
  );
  const isPending = $derived(result.status === 'pending');
  const isUnauthorized = $derived(result.status === 'not_authorized');
  const isEvaluating = $derived(result.status === 'queued' || result.status === 'running');
  const isError = $derived(result.status === 'error');
  const isEmpty = $derived(result.status === 'empty');

  const allQuotes = $derived.by(() => {
    const list: WritingQuote[] = [];
    const push = (quotes: readonly WritingQuote[]) => {
      for (const quote of quotes) {
        if (!list.some((existing) => existing.start === quote.start && existing.end === quote.end)) {
          list.push(quote);
        }
      }
    };
    if (feedback) {
      if (feedback.strength) push(feedback.strength.quotes);
      for (const improvement of feedback.improvements) push(improvement.quotes);
      for (const criterion of feedback.criteria) push(criterion.quotes);
    }
    return list.sort((a, b) => a.start - b.start || a.end - b.end);
  });
  const essaySegments = $derived(highlightSegments(result.essayText, allQuotes));

  const statusText = $derived.by(() => {
    switch (result.status) {
      case 'queued':
      case 'running':
        return c.statusEvaluating;
      case 'pending':
        return c.statusPending;
      case 'not_authorized':
        return c.statusUnauthorized;
      case 'empty':
        return c.statusEmpty;
      case 'error':
        return c.statusError;
      case 'completed':
      case 'partial':
      case 'changed':
        return showFeedback ? c.statusReady : c.statusSelf;
      default:
        return '';
    }
  });

  const lowReason = $derived.by(() => {
    if (!result.lowConfidence) return '';
    switch (result.lowConfidenceSource) {
      case 'dispersion':
        return c.lowDispersion;
      case 'both':
        return c.lowBoth;
      case 'calibration':
      default:
        return c.lowCalibration;
    }
  });

  let selfValues = $state<Partial<Record<WritingCriterionCode, number>>>({});
  const bands = [0, 1, 2, 3, 4, 5] as const;
  let selfSubmitting = $state(false);
  let retrySubmitting = $state(false);
  let localSelfError = $state<string | null>(null);
  let dismissed = $state<string | null>(null);
  // H-316 · Rewrite (práctica y ensayo inicial; la semanal lleva a H-504).
  let rewriteOpen = $state(false);
  let rewriteText = $state('');
  let rewriteAttemptId = $state('');
  let rewriteSubmitting = $state(false);
  let rewriteRetrying = $state(false);
  let rewriteError = $state<string | null>(null);

  const longRunning = $derived.by(() => {
    if (!isEvaluating || !result.createdAt) return false;
    const at = Date.parse(result.createdAt);
    return Number.isFinite(at) && now - at >= 120_000;
  });

  function errorFor(code: string | null): string {
    const value = (code ?? '').toLowerCase();
    const errors = c.errors as Record<string, string>;
    for (const key of Object.keys(errors)) {
      if (value.includes(key.replace(/_/g, '_'))) return errors[key] ?? errors.unknown ?? '';
    }
    if (value.includes('self_assessment') || value.includes('self assessment')) {
      return errors.invalid_self_assessment ?? c.selfError;
    }
    if (value.includes('locked')) return errors.self_assessment_locked ?? '';
    if (value.includes('not_ready')) return errors.evaluation_not_ready ?? '';
    if (value.includes('not_found')) return errors.evaluation_not_found ?? '';
    if (value.includes('consent')) return errors.consent_required ?? '';
    return errors.unknown ?? '';
  }

  const actionError = $derived.by(() => {
    if (!errorCode || dismissed === errorCode) return null;
    return errorFor(errorCode);
  });
  const selfError = $derived(localSelfError ?? (showSelfForm ? actionError : null));
  const retryError = $derived(isPending || isUnauthorized ? actionError : null);
  const loadError = $derived(isError ? c.error : null);

  // Poll suave mientras la evaluación está en cola/en marcha; el load nunca
  // llama al LLM. Se detiene solo cuando el estado deja de ser queued/running.
  $effect(() => {
    if (!result.polling || !isEvaluating) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (stopped) return;
      try {
        await invalidateAll();
      } catch {
        // Un fallo de red no corta la espera; el siguiente intento reevalúa.
      }
      if (!stopped) timer = setTimeout(() => void poll(), 2000);
    };
    timer = setTimeout(() => void poll(), 2000);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  });

  // Foco tras cambios de estado/autoevaluación: título al entrar, aviso en
  // pending/unauthorized, feedback al desbloquearlo y error si falla.
  let mounted = false;
  let lastStatus = '';
  let lastFeedback = false;
  $effect(() => {
    const status = result.status;
    const feedbackNow = showFeedback;
    void tick().then(() => {
      if (!mounted) {
        mounted = true;
        lastStatus = status;
        lastFeedback = feedbackNow;
        const id =
          status === 'pending'
            ? 'result-pending'
            : status === 'not_authorized'
              ? 'result-unauthorized'
              : feedbackNow
                ? 'feedback-title'
                : 'result-title';
        document.getElementById(id)?.focus();
        return;
      }
      if (feedbackNow && !lastFeedback) {
        lastFeedback = true;
        document.getElementById('feedback-title')?.focus();
        return;
      }
      if (status !== lastStatus) {
        lastStatus = status;
        const id =
          status === 'pending'
            ? 'result-pending'
            : status === 'not_authorized'
              ? 'result-unauthorized'
              : status === 'error'
                ? 'result-error'
                : status === 'empty'
                  ? 'result-empty'
                  : feedbackNow
                    ? 'feedback-title'
                    : 'result-title';
        document.getElementById(id)?.focus();
      }
    });
  });

  $effect(() => {
    const code = errorCode;
    const dismissedNow = dismissed;
    if (!code || dismissedNow === code) return;
    void tick().then(() => {
      const id = showSelfForm
        ? 'self-assess-error'
        : isPending || isUnauthorized
          ? 'result-retry-error'
          : '';
      if (id) document.getElementById(id)?.focus();
    });
  });

  const submitSelf: SubmitFunction = ({ cancel, formData }) => {
    if (selfSubmitting || retrySubmitting) {
      cancel();
      return;
    }
    localSelfError = null;
    dismissed = null;
    const missing = WRITING_CRITERIA.find((code) => {
      const raw = formData.get(code);
      return typeof raw !== 'string' || !/^[0-5]$/.test(raw);
    });
    if (missing) {
      cancel();
      localSelfError = c.selfError;
      void tick().then(() => {
        (document.querySelector<HTMLInputElement>(`input[name="${missing}"]`) ?? document.getElementById('self-assess-error'))?.focus();
      });
      return;
    }
    selfSubmitting = true;
    return async ({ result: actionResult, update }) => {
      try {
        if (actionResult.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
        }
      } finally {
        selfSubmitting = false;
      }
    };
  };

  const submitRetry: SubmitFunction = ({ cancel }) => {
    if (retrySubmitting || selfSubmitting) {
      cancel();
      return;
    }
    dismissed = null;
    retrySubmitting = true;
    return async ({ result: actionResult, update }) => {
      try {
        if (actionResult.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
        }
      } finally {
        retrySubmitting = false;
      }
    };
  };

  const selfForm = enhancedForm(submitSelf);
  const retryForm = enhancedForm(submitRetry);

  // H-316 · estado real: tras 2 min en marcha se ofrece volver más tarde.
  onMount(() => {
    const clock = setInterval(() => {
      now = Date.now();
    }, 30_000);
    return () => clearInterval(clock);
  });

  function countWords(value: string): number {
    const trimmed = value.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }

  function newId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `rw-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function focusRewriteError(): void {
    void tick().then(() => document.getElementById('rewrite-error')?.focus());
  }

  function openRewrite(): void {
    rewriteError = null;
    rewriteText = result.essayText;
    rewriteAttemptId = newId();
    rewriteOpen = true;
    void tick().then(() => document.getElementById('rewrite-text')?.focus());
  }

  function closeRewrite(): void {
    rewriteOpen = false;
    rewriteError = null;
    void tick().then(() => document.getElementById('rewrite-open')?.focus());
  }

  function rewriteErrorFor(code: string | null): string {
    if (code === 'too_short') return c.rewriteTooShort;
    if (code === 'not_authorized') return c.unauthorized;
    return c.rewriteError;
  }

  const submitRewrite: SubmitFunction = ({ cancel, formData }) => {
    if (rewriteSubmitting || rewriteRetrying) {
      cancel();
      return;
    }
    if (countWords(rewriteText) < 150) {
      cancel();
      rewriteError = c.rewriteTooShort;
      focusRewriteError();
      return;
    }
    rewriteError = null;
    rewriteSubmitting = true;
    formData.set('evaluationId', result.evaluationId);
    formData.set('attemptId', rewriteAttemptId);
    formData.set('text', rewriteText);
    return async ({ result: actionResult }) => {
      try {
        if (actionResult.type === 'failure') {
          const data = (actionResult.data ?? {}) as { error?: unknown };
          rewriteError = rewriteErrorFor(typeof data.error === 'string' ? data.error : null);
          focusRewriteError();
        } else if (actionResult.type === 'error') {
          rewriteError = c.rewriteError;
          focusRewriteError();
        } else {
          rewriteOpen = false;
          await goto(resolve('/app/result/[evaluationId]', { evaluationId: result.evaluationId }), {
            invalidateAll: true,
            replaceState: true,
            noScroll: true
          });
        }
      } finally {
        rewriteSubmitting = false;
      }
    };
  };
  const rewriteForm = enhancedForm(submitRewrite);

  const submitRewriteRetry: SubmitFunction = ({ cancel, formData }) => {
    if (rewriteRetrying || rewriteSubmitting) {
      cancel();
      return;
    }
    if (!rewrite) {
      cancel();
      return;
    }
    rewriteError = null;
    rewriteRetrying = true;
    formData.set('baseEvaluationId', result.evaluationId);
    formData.set('v2EvaluationId', rewrite.v2EvaluationId);
    return async ({ result: actionResult }) => {
      try {
        if (actionResult.type === 'failure') {
          const data = (actionResult.data ?? {}) as { error?: unknown };
          rewriteError = rewriteErrorFor(typeof data.error === 'string' ? data.error : null);
          focusRewriteError();
        } else if (actionResult.type === 'error') {
          rewriteError = c.rewriteError;
          focusRewriteError();
        } else {
          await goto(resolve('/app/result/[evaluationId]', { evaluationId: result.evaluationId }), {
            invalidateAll: true,
            replaceState: true,
            noScroll: true
          });
        }
      } finally {
        rewriteRetrying = false;
      }
    };
  };
  const rewriteRetryForm = enhancedForm(submitRewriteRetry);
</script>

{#snippet quoteList(quotes: readonly WritingQuote[])}
  {#if quotes.length > 0}
    <ul class="feedback__quotes">
      {#each quotes as quote (quote.start)}
        <li>
          <blockquote class="feedback__quote">
            <mark data-quote-start={quote.start} data-quote-end={quote.end}>
              {quoteText(result.essayText, quote)}
            </mark>
          </blockquote>
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

<section
  id="result-writing"
  class="result-writing"
  data-evaluation-id={result.evaluationId}
  data-attempt-id={result.attemptId ?? ''}
  data-evaluation-status={result.status}
  data-evaluation-state={result.status}
  data-status={result.status}
  data-origin={result.origin}
  data-auto-feedback={result.autoFeedback ? 'true' : 'false'}
  data-task-ref={result.taskRef}
  data-rewrite-state={rewrite?.state ?? 'none'}
  data-low-confidence={result.lowConfidence ? 'true' : 'false'}
  data-low-confidence-source={result.lowConfidenceSource}
  data-sigma={result.sigma !== null ? String(result.sigma) : ''}
  data-self-assessed={result.selfAssessed ? 'true' : 'false'}
  data-partial={result.partial ? 'true' : 'false'}
  data-run-count={result.runCount !== null ? String(result.runCount) : ''}
  data-third-run={result.thirdRun ? 'true' : 'false'}
  data-polling={result.polling ? 'true' : 'false'}
  aria-busy={isEvaluating ? 'true' : 'false'}
  aria-labelledby="result-title"
>
  <header class="result-writing__header">
    <p class="result-writing__eyebrow">{c.eyebrow}</p>
    <h1 id="result-title" tabindex="-1">{c.title}</h1>
    <p class="result-writing__status" id="result-status" role="status" aria-live="polite">
      {statusText}
    </p>
  </header>

  {#if result.origin === 'placement'}
    <p class="result-writing__back">
      <Link id="result-back-placement" href={resolve('/app/placement/writing')} standalone>
        {c.rewriteBackWriting}
      </Link>
    </p>
  {/if}

  {#if isEvaluating}
    <div
      class="result-writing__evaluating"
      id="result-evaluating"
      role="status"
      aria-live="polite"
      data-status={result.status}
    >
      <h2 class="result-writing__h2" id="result-evaluating-title">{c.evaluatingTitle}</h2>
      <p>{c.inProgress}</p>
      {#if longRunning}
        <p id="result-long-running">{c.longRunning}</p>
      {/if}
    </div>
  {/if}

  {#if isPending}
    <div
      class="result-writing__notice"
      id="result-pending"
      role="status"
      aria-live="polite"
      tabindex="-1"
      data-status="pending"
    >
      <h2 class="result-writing__h2">{c.pendingTitle}</h2>
      <p>{c.failed}</p>
      {#if retryError}
        <div id="result-retry-error" role="alert" tabindex="-1" class="result-writing__error">
          <Alert tone="error">{retryError}</Alert>
        </div>
      {/if}
      {#if result.canRetry}
        <form method="POST" action="?/retry-evaluation" {@attach retryForm} novalidate>
          <input type="hidden" name="evaluationId" value={result.evaluationId} />
          <Button id="result-retry" type="submit" fullWidth loading={retrySubmitting}>
            {retrySubmitting ? c.retrying : c.retry}
          </Button>
        </form>
      {/if}
    </div>
  {/if}

  {#if isUnauthorized}
    <div class="result-writing__notice" id="result-unauthorized" role="status" aria-live="polite" tabindex="-1">
      <h2 class="result-writing__h2">{c.unauthorizedTitle}</h2>
      <p>{c.unauthorized}</p>
      <p>
        <Link href={resolve('/consent/llm')}>{c.consentLink}</Link>
      </p>
      {#if retryError}
        <div id="result-retry-error" role="alert" tabindex="-1" class="result-writing__error">
          <Alert tone="error">{retryError}</Alert>
        </div>
      {/if}
      {#if result.canRetry}
        <form method="POST" action="?/retry-evaluation" {@attach retryForm} novalidate>
          <input type="hidden" name="evaluationId" value={result.evaluationId} />
          <Button id="result-retry" type="submit" fullWidth loading={retrySubmitting}>
            {retrySubmitting ? c.retrying : c.retry}
          </Button>
        </form>
      {/if}
    </div>
  {/if}

  {#if isError}
    <div class="result-writing__notice" id="result-error" role="alert" tabindex="-1">
      <h2 class="result-writing__h2">{c.errorTitle}</h2>
      <p>{loadError}</p>
      <p><Link href={resolve('/app/writing')}>{c.backWriting}</Link></p>
    </div>
  {/if}

  {#if isEmpty}
    <div class="result-writing__notice" id="result-empty" role="status" tabindex="-1">
      <h2 class="result-writing__h2">{c.emptyTitle}</h2>
      <p>{c.empty}</p>
      <p><Link href={resolve('/app/writing')}>{c.backWriting}</Link></p>
    </div>
  {/if}

  {#if result.essayText && !isError}
    <section class="result-writing__essay" id="result-essay" aria-labelledby="result-essay-title">
      <h2 class="result-writing__h2" id="result-essay-title">{c.essayTitle}</h2>
      <p class="result-writing__essay-text">
        {#each essaySegments as segment, index (index)}{#if segment.quote}<mark
              data-quote-start={segment.quote.start}
              data-quote-end={segment.quote.end}>{segment.text}</mark
            >{:else}{segment.text}{/if}{/each}
      </p>
    </section>
  {/if}

  {#if showSelfForm}
    <section
      class="result-writing__self"
      id="result-self-assessment"
      aria-labelledby="self-assessment-title"
      data-can-self-assess="true"
    >
      <h2 class="result-writing__h2" id="self-assessment-title" tabindex="-1">{c.selfTitle}</h2>
      <p class="result-writing__self-intro">{c.selfIntro}</p>
      {#if selfError}
        <div id="self-assess-error" role="alert" tabindex="-1" class="result-writing__error">
          <Alert tone="error">{selfError}</Alert>
        </div>
      {/if}
      <form
        class="result-writing__self-form"
        id="self-assessment-form"
        method="POST"
        action="?/self-assessment"
        {@attach selfForm}
        novalidate
      >
        <input type="hidden" name="evaluationId" value={result.evaluationId} />
        {#each WRITING_CRITERIA as code (code)}
          <fieldset class="self__criterion" data-criterion={code}>
            <legend class="self__legend">{criteriaLabels[code] ?? code}</legend>
            <div class="self__options">
              {#each bands as band (band)}
                <label class="self__option" for={`self-${code}-${band}`}>
                  <input
                    id={`self-${code}-${band}`}
                    type="radio"
                    name={code}
                    value={band}
                    checked={selfValues[code] === band}
                    onchange={() => {
                      selfValues[code] = band;
                      localSelfError = null;
                      dismissed = errorCode;
                    }}
                  />
                  <span class="self__band">{band}</span>
                  <span class="self__descriptor">{descriptors[band] ?? ''}</span>
                </label>
              {/each}
            </div>
          </fieldset>
        {/each}
        <Button id="self-assess-submit" type="submit" fullWidth loading={selfSubmitting}>
          {selfSubmitting ? c.selfSubmitting : c.selfSubmit}
        </Button>
      </form>
    </section>
  {/if}

  {#if result.selfAssessed && !showFeedback && !isPending && !isUnauthorized && !isEvaluating && !isError && !isEmpty}
    <p class="result-writing__self-locked" id="result-self-locked" role="status">
      {c.selfLocked}
    </p>
  {/if}

  {#if showFeedback && feedback}
    <section class="feedback" id="feedback" aria-labelledby="feedback-title">
      <header class="feedback__header">
        <h2 class="feedback__title" id="feedback-title" tabindex="-1">{c.title}</h2>
        <p class="feedback__ai-label" id="feedback-ai-label" data-label="ai-evaluation">
          {c.aiLabel}
        </p>
        {#if result.lowConfidence}
          <div class="feedback__low" id="feedback-low-confidence">
            <p class="feedback__low-head">
              <strong>{c.lowConfidence}</strong>
              {#if result.sigma !== null}
                <span class="feedback__sigma" id="feedback-sigma">
                  {formatMessage(c.sigma, { sigma: result.sigma })}
                </span>
              {/if}
            </p>
            <p class="feedback__low-text">{lowReason}</p>
          </div>
        {:else if result.sigma !== null}
          <p class="feedback__sigma" id="feedback-sigma">
            {formatMessage(c.sigma, { sigma: result.sigma })}
          </p>
        {/if}
        {#if result.partial}
          <p class="feedback__partial" id="feedback-partial" role="status">
            {c.partial}
          </p>
        {/if}
        {#if result.status === 'changed'}
          <p class="feedback__changed" id="feedback-changed" role="status">{c.changed}</p>
        {/if}
      </header>

      {#if criteria.length > 0}
        <section
          class="feedback__section feedback__bands-summary"
          id="feedback-bands-section"
          aria-labelledby="feedback-bands-title"
        >
          <h3 class="feedback__h3" id="feedback-bands-title">{c.bandsTitle}</h3>
          <ul class="feedback__bands" id="feedback-bands">
            {#each criteria as criterion (criterion.code)}
              <li
                data-criterion={criterion.code}
                data-band={criterion.band !== null ? String(criterion.band) : undefined}
                id={`feedback-summary-band-${criterion.code}`}
              >
                <span class="feedback__bands-name">{criteriaLabels[criterion.code] ?? criterion.code}</span>
                <strong class="feedback__bands-value">
                  {criterion.band !== null ? criterion.band : c.noBand}
                </strong>
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if result.priorities.length > 0}
        <section
          class="feedback__section feedback__priorities"
          id="feedback-priorities"
          aria-labelledby="feedback-priorities-title"
        >
          <h3 class="feedback__h3" id="feedback-priorities-title">{c.prioritiesTitle}</h3>
          <ol class="feedback__priority-list">
            {#each result.priorities as priority, index (priority.criterion)}
              <li
                class="feedback__priority"
                data-criterion={priority.criterion}
                id={`feedback-priority-${index + 1}`}
              >
                <h4 class="feedback__priority-criterion">
                  {criteriaLabels[priority.criterion] ?? priority.criterion}
                </h4>
                <p class="feedback__priority-line" id={`feedback-priority-what-${index + 1}`}>
                  <strong>{c.priorityWhat}:</strong> {priority.what}
                </p>
                <blockquote
                  class="feedback__priority-quote"
                  id={`feedback-priority-quote-${index + 1}`}
                >
                  {priority.quote}
                </blockquote>
                <p class="feedback__priority-line" id={`feedback-priority-how-${index + 1}`}>
                  <strong>{c.priorityHow}:</strong> {priority.how}
                </p>
                {#if priority.example}
                  <p class="feedback__priority-line" id={`feedback-priority-example-${index + 1}`}>
                    <strong>{c.priorityExample}:</strong> {priority.example}
                  </p>
                {/if}
              </li>
            {/each}
          </ol>
        </section>
      {/if}

      {#if result.origin === 'weekly'}
        <div class="feedback__rewrite">
          <Link id="rewrite-open" href={resolve(weeklyUpgradeHref)} standalone>{c.rewrite}</Link>
        </div>
      {:else if canStartRewrite}
        <div class="feedback__rewrite">
          <Button id="rewrite-open" type="button" variant="secondary" onclick={openRewrite}>
            {c.rewrite}
          </Button>
        </div>
      {/if}

      {#if rewriteOpen}
        <form
          class="feedback__section feedback__rewrite-form"
          id="rewrite-form"
          method="POST"
          action="?/rewrite-submit"
          {@attach rewriteForm}
          novalidate
          aria-labelledby="rewrite-title"
        >
          <h3 class="feedback__h3" id="rewrite-title">{c.rewriteTitle}</h3>
          <p class="feedback__muted">{c.rewriteIntro}</p>
          <input type="hidden" name="evaluationId" value={result.evaluationId} />
          <input type="hidden" name="attemptId" value={rewriteAttemptId} />
          {#if rewriteError}
            <div id="rewrite-error" role="alert" tabindex="-1" class="result-writing__error">
              <Alert tone="error">{rewriteError}</Alert>
            </div>
          {/if}
          <label class="feedback__rewrite-label" for="rewrite-text">{c.rewriteLabel}</label>
          <textarea
            id="rewrite-text"
            class="feedback__rewrite-textarea"
            name="text"
            rows="10"
            spellcheck="true"
            aria-describedby="rewrite-wordcount"
            value={rewriteText}
            oninput={(event) => {
              rewriteText = event.currentTarget.value;
              rewriteError = null;
            }}
          ></textarea>
          <p class="feedback__muted" id="rewrite-wordcount" aria-live="polite">
            {formatMessage(c.rewriteWordCount, { n: countWords(rewriteText) })}
          </p>
          <div class="feedback__rewrite-actions">
            <Button id="rewrite-submit" type="submit" loading={rewriteSubmitting}>
              {c.rewriteSubmit}
            </Button>
            <Button
              id="rewrite-cancel"
              type="button"
              variant="ghost"
              disabled={rewriteSubmitting}
              onclick={closeRewrite}
            >
              {c.rewriteCancel}
            </Button>
          </div>
        </form>
      {/if}

      {#if rewrite}
        <section
          class="feedback__section feedback__rewrite-result"
          id="rewrite-result"
          aria-labelledby="rewrite-result-title"
        >
          <h3 class="feedback__h3" id="rewrite-result-title">{c.rewriteTitle}</h3>
          {#if rewritePending}
            <div
              class="feedback__rewrite-pending"
              id="rewrite-pending"
              role="status"
              data-status={rewrite.v2Status}
            >
              <p>{rewriteFailed ? c.failed : c.inProgress}</p>
              {#if rewriteLongRunning}
                <p id="rewrite-long-running">{c.longRunning}</p>
              {/if}
            </div>
            {#if rewriteError}
              <div id="rewrite-error" role="alert" tabindex="-1" class="result-writing__error">
                <Alert tone="error">{rewriteError}</Alert>
              </div>
            {/if}
            {#if rewrite.canRetry}
              <form
                method="POST"
                action="?/rewrite-retry"
                {@attach rewriteRetryForm}
                novalidate
              >
                <input type="hidden" name="baseEvaluationId" value={result.evaluationId} />
                <input type="hidden" name="v2EvaluationId" value={rewrite.v2EvaluationId} />
                <Button id="rewrite-retry" type="submit" variant="secondary" loading={rewriteRetrying}>
                  {c.retry}
                </Button>
              </form>
            {/if}
          {/if}

          {#if rewriteReady && rewrite.comparison}
            {#if rewrite.comparison.lowConfidence.v1 || rewrite.comparison.lowConfidence.v2}
              <p class="feedback__low" id="rewrite-low-confidence">{c.lowConfidence}</p>
            {/if}
            <p class="feedback__ai-label" id="rewrite-ai-label">{c.aiLabel}</p>
            <section
              class="feedback__section"
              id="rewrite-comparison"
              aria-labelledby="rewrite-comparison-title"
            >
              <h4 class="feedback__h4" id="rewrite-comparison-title">
                {c.rewriteComparisonTitle}
              </h4>
              <VersionComparison bands={rewrite.comparison.bands} bandsId="rewrite-bands" />
            </section>
            {#if rewrite.v2Text}
              <div id="rewrite-v2">
                <h4 class="feedback__h4">{c.rewriteV2}</h4>
                <p class="feedback__text">{rewrite.v2Text}</p>
              </div>
            {/if}
          {/if}
        </section>
      {/if}

      <details class="feedback__more" id="feedback-more">
        <summary class="feedback__more-summary">{c.more}</summary>

      {#if strength}
        <section class="feedback__section" id="feedback-strength" aria-labelledby="feedback-strength-title">
          <h3 class="feedback__h3" id="feedback-strength-title">{c.strengthTitle}</h3>
          <p class="feedback__text">{strength.text}</p>
          {@render quoteList(strength.quotes)}
        </section>
      {/if}

      <section class="feedback__section" id="feedback-improvements" aria-labelledby="feedback-improvements-title">
        <h3 class="feedback__h3" id="feedback-improvements-title">{c.improvementsTitle}</h3>
        {#if improvements.length > 0}
          <ol class="feedback__improvements">
            {#each improvements as improvement, index (index)}
              <li class="feedback__improvement">
                <p class="feedback__text">{improvement.text}</p>
                {#if improvement.frame}
                  <p class="feedback__frame">{improvement.frame}</p>
                {/if}
                {@render quoteList(improvement.quotes)}
              </li>
            {/each}
          </ol>
        {:else}
          <p class="feedback__muted">{c.noImprovements}</p>
        {/if}
      </section>

      {#if showFeedback && (result.origin === 'practice' || result.origin === 'weekly') && result.status === 'completed' && !result.lowConfidence && improvements.length > 0}
        <ErrorReviewFind evaluationId={result.evaluationId} />
      {/if}

      {#if result.selfAssessed}
      <section class="feedback__section" id="feedback-compare" aria-labelledby="feedback-compare-title">
        <h3 class="feedback__h3" id="feedback-compare-title">{c.compareTitle}</h3>
        <ul class="feedback__compare">
          {#each criteria as criterion (criterion.code)}
            <li
              class="feedback__compare-row"
              data-criterion={criterion.code}
              data-self-band={criterion.selfBand !== null ? String(criterion.selfBand) : ''}
              data-ai-band={criterion.band !== null ? String(criterion.band) : ''}
            >
              <span class="feedback__compare-name">{criteriaLabels[criterion.code] ?? criterion.code}</span>
              <span class="feedback__compare-value">
                {c.yourBand}:
                <strong>{criterion.selfBand !== null ? criterion.selfBand : '—'}</strong>
              </span>
              <span class="feedback__compare-value">
                {c.aiBand}:
                <strong>{criterion.band !== null ? criterion.band : c.noBand}</strong>
              </span>
            </li>
          {/each}
        </ul>
      </section>
      {/if}

      <section class="feedback__section" id="feedback-criteria" aria-labelledby="feedback-criteria-title">
        <h3 class="feedback__h3" id="feedback-criteria-title">{c.criteriaTitle}</h3>
        {#each criteria as criterion (criterion.code)}
          <article
            class="feedback__criterion"
            id={`feedback-criterion-${criterion.code}`}
            data-criterion={criterion.code}
            data-band={criterion.band !== null ? String(criterion.band) : undefined}
            data-ai-band={criterion.band !== null ? String(criterion.band) : ''}
            data-self-band={criterion.selfBand !== null ? String(criterion.selfBand) : ''}
            data-no-evidence={criterion.band === null ? 'true' : 'false'}
            aria-labelledby={`feedback-criterion-title-${criterion.code}`}
          >
            <header class="feedback__criterion-head">
              <h4 class="feedback__h4" id={`feedback-criterion-title-${criterion.code}`}>
                {criteriaLabels[criterion.code] ?? criterion.code}
              </h4>
              {#if criterion.band !== null}
                <p class="feedback__band-row">
                  <span class="feedback__band-label">{c.aiBand}</span>
                  <strong
                    class="feedback__band"
                    id={`feedback-band-${criterion.code}`}
                    data-band={criterion.band}
                  >
                    {criterion.band}
                  </strong>
                </p>
              {:else}
                <p
                  class="feedback__no-evidence"
                  id={`feedback-no-evidence-${criterion.code}`}
                  data-no-evidence="true"
                >
                  {c.noEvidence}
                </p>
              {/if}
            </header>

            {@render quoteList(criterion.quotes)}

            {#if criterion.band !== null}
              <details class="feedback__why" id={`feedback-why-${criterion.code}`}>
                <summary class="feedback__why-summary">{c.why}</summary>
                <div class="feedback__why-body">
                  {#if criterion.descriptor}
                    <p><strong>{c.descriptor}:</strong> {criterion.descriptor}</p>
                  {/if}
                  {#if criterion.reason}
                    <p><strong>{c.reason}:</strong> {criterion.reason}</p>
                  {/if}
                  {#if criterion.nextStep}
                    <p><strong>{c.nextStep}:</strong> {criterion.nextStep}</p>
                  {/if}
                  {#if criterion.nextBand !== null}
                    <p>
                      <strong>{c.nextBand}:</strong>
                      {criterion.nextBand}
                      {#if criterion.nextBandNextStep}
                        <span>· {criterion.nextBandNextStep}</span>
                      {/if}
                    </p>
                  {/if}
                </div>
              </details>
            {/if}

            {#if challenges}
              <WritingChallenge
                criterion={criterion.code}
                label={criteriaLabels[criterion.code] ?? criterion.code}
                challenge={challenges.byCriterion[criterion.code]}
                essayText={result.essayText}
                evidenceQuotes={criterion.quotes}
                evaluationId={result.evaluationId}
                active={activeChallengeKey === criterion.code}
                anyFormOpen={openChallengeForm !== null}
                formOpen={openChallengeForm === criterion.code}
                challengeOpen={challenges.open}
                onOpenForm={() => openChallengeFor(criterion.code)}
                onCloseForm={closeChallengeForm}
                onActivate={() => {
                  activeChallengeCriterion = criterion.code;
                }}
              />
            {/if}
          </article>
        {/each}
      </section>
      </details>
    </section>
  {/if}
</section>

<style>
  .result-writing {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .result-writing__header {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .result-writing__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
  }

  .result-writing h1 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .result-writing__status {
    margin: 0;
    min-block-size: 1.25rem;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .result-writing__h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .result-writing__evaluating,
  .result-writing__notice {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-lg);
    background: var(--color-primary-soft);
    overflow-wrap: anywhere;
  }

  .result-writing__notice:focus-visible,
  .result-writing__evaluating:focus-visible,
  .result-writing__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-md);
  }

  .result-writing__notice p,
  .result-writing__evaluating p {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .result-writing__essay {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .result-writing__essay-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .result-writing__essay-text :global(mark),
  .feedback__quote :global(mark) {
    padding-inline: 0.15em;
    border-radius: var(--radius-sm);
    background: var(--color-highlight, var(--color-primary-soft));
    color: inherit;
  }

  .result-writing__self {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width-strong) solid var(--color-primary);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .result-writing h2:focus-visible,
  .result-writing h1:focus-visible,
  .feedback__title:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .result-writing__self-intro {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .result-writing__self-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .self__criterion {
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .self__legend {
    margin-block-end: var(--space-2);
    padding: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: 600;
    line-height: var(--leading-snug);
  }

  .self__options {
    display: grid;
    gap: var(--space-1);
  }

  .self__option {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    min-block-size: var(--target-large, 2.75rem);
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    cursor: pointer;
    overflow-wrap: anywhere;
  }

  .self__option:has(input:checked) {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
  }

  .self__option input {
    inline-size: 1.25rem;
    block-size: 1.25rem;
    margin: 0;
    accent-color: var(--color-primary);
    flex: none;
  }

  .self__band {
    font-weight: 700;
    min-inline-size: 1rem;
    text-align: center;
  }

  .self__descriptor {
    color: var(--color-text-muted);
  }

  .feedback {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .feedback__header {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .feedback__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .feedback__ai-label {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .feedback__low {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-warning, var(--color-primary));
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .feedback__low-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-items: baseline;
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .feedback__low-text,
  .feedback__partial,
  .feedback__changed,
  .feedback__muted,
  .feedback__sigma {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .feedback__partial,
  .feedback__changed {
    color: var(--color-text);
  }

  .feedback__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding-block-start: var(--space-3);
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .feedback__h3 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    line-height: var(--leading-snug);
  }

  .feedback__h4 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .feedback__text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .feedback__frame {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .feedback__quotes {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .feedback__quote {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .feedback__improvements {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding-inline-start: 1.25rem;
  }

  .feedback__improvement {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    overflow-wrap: anywhere;
  }

  .feedback__compare {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .feedback__compare-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-4);
    align-items: baseline;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .feedback__compare-name {
    color: var(--color-text);
    font-weight: 600;
  }

  .feedback__compare-value {
    color: var(--color-text-muted);
  }

  .feedback__compare-value strong {
    color: var(--color-text);
  }

  .feedback__criterion {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .feedback__criterion-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2) var(--space-4);
    align-items: baseline;
    justify-content: space-between;
  }

  .feedback__band-row {
    display: flex;
    gap: var(--space-2);
    align-items: baseline;
    margin: 0;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .feedback__band-label {
    color: var(--color-text-muted);
  }

  .feedback__band {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 2rem;
    min-block-size: 2rem;
    padding-inline: var(--space-2);
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font-size: var(--text-md);
  }

  .feedback__no-evidence {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-style: italic;
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .feedback__why {
    border-block-start: var(--border-width) solid var(--color-border);
    padding-block-start: var(--space-2);
  }

  .feedback__why-summary {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-large, 2.75rem);
    color: var(--color-link);
    font-size: var(--text-sm);
    font-weight: 600;
    line-height: var(--leading-snug);
    cursor: pointer;
  }

  .feedback__why-summary:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .feedback__why-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-block-start: var(--space-2);
  }

  .feedback__why-body p {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  @media (min-width: 48rem) {
    .self__options {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .feedback__compare-row {
      display: grid;
      grid-template-columns: minmax(10rem, 1.4fr) minmax(0, 1fr) minmax(0, 1fr);
      align-items: center;
    }
  }

  @media (min-width: 64rem) {
    .self__options {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
  .result-writing__back {
    margin: 0;
  }

  .feedback__more {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .feedback__more-summary {
    display: flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }

  .feedback__bands {
    display: grid;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .feedback__bands li {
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

  .feedback__bands-name {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
    overflow-wrap: anywhere;
  }

  .feedback__bands-value {
    color: var(--color-text);
    font-size: var(--text-md);
    font-variant-numeric: tabular-nums;
  }

  .feedback__priority-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .feedback__priority {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .feedback__priority-criterion {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .feedback__priority-line,
  .feedback__priority-quote {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .feedback__priority-quote {
    padding-inline-start: var(--space-3);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    color: var(--color-text-muted);
    font-style: italic;
  }

  .feedback__rewrite {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .feedback__rewrite-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
  }

  .feedback__rewrite-label {
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .feedback__rewrite-textarea {
    inline-size: 100%;
    min-block-size: 12rem;
    padding: var(--space-3);
    border: var(--border-width-strong) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    resize: vertical;
  }

  .feedback__rewrite-textarea:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .feedback__rewrite-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .feedback__rewrite-result {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .feedback__rewrite-pending {
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .feedback__rewrite-pending p {
    margin: 0;
  }

  .feedback__rewrite-pending p + p {
    margin-block-start: var(--space-1);
  }
</style>

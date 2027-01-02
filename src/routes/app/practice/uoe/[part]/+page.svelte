<script lang="ts">
  import ErrorReviewPanel from '$lib/components/practice/ErrorReviewPanel.svelte';
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import type { ActionData, PageData } from './$types';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  const task = $derived(data.task);
  const strategy = $derived(data.strategy);
  const feedback = $derived(form?.feedback ?? null);
  const errorCode = $derived(form?.error ?? null);
  const errorReview = $derived((form as { errorReview?: unknown } | null)?.errorReview ?? (data as { errorReview?: unknown }).errorReview ?? []);

  let attemptId = $state('');
  let strategyOpen = $state(false);
  let secondsLeft = $state<number | null>(null);
  let timeUp = $state(false);

  const errorCopy: Record<string, string> = {
    invalid_task: 'This task is no longer available. Go back and choose a part again.',
    invalid_answers: 'Some answers could not be read. Please check them and submit again.',
    invalid_attempt: 'We could not save this attempt. Reload the page and try again.',
    attempt_conflict: 'This attempt has already been saved with different answers. Start a new task.',
    unknown: 'We could not save your answers. Try again.'
  };
  const errorMessage = $derived(errorCode ? (errorCopy[errorCode] ?? errorCopy.unknown) : '');

  const gapItems = $derived(
    task.part === 4
      ? []
      : [...(task.items ?? [])]
          .filter((item) => typeof item.gap === 'number')
          .sort((a, b) => (a.gap ?? 0) - (b.gap ?? 0))
  );
  const gapByNumber = $derived(new Map(gapItems.map((item) => [item.gap as number, item])));

  type TextToken = { kind: 'text'; value: string } | { kind: 'gap'; gap: number; id: string };
  const textTokens = $derived.by<TextToken[]>(() => {
    if (task.part === 4 || !task.text) return [];
    const tokens: TextToken[] = [];
    const regex = /\((\d+)\)\s*_{2,}/g;
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(task.text)) !== null) {
      if (match.index > last) tokens.push({ kind: 'text', value: task.text.slice(last, match.index) });
      const gap = Number(match[1]);
      const item = gapByNumber.get(gap);
      tokens.push({ kind: 'gap', gap, id: item?.id ?? `missing-${gap}` });
      last = regex.lastIndex;
    }
    if (last < task.text.length) tokens.push({ kind: 'text', value: task.text.slice(last) });
    return tokens;
  });

  function splitSecond(second: string): [string, string] {
    const index = second.indexOf('___');
    if (index < 0) return [second, ''];
    return [second.slice(0, index), second.slice(index + 3)];
  }

  function secondBefore(second: string): string {
    return splitSecond(second)[0];
  }

  function secondAfter(second: string): string {
    return splitSecond(second)[1];
  }

  function gapStem(gap: number): string | null {
    return gapByNumber.get(gap)?.stem ?? null;
  }

  function optionLetter(index: number): string {
    return String.fromCharCode(65 + index);
  }

  function formatTime(total: number): string {
    const safe = Math.max(0, Math.floor(total));
    const minutes = Math.floor(safe / 60);
    const seconds = safe % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  onMount(() => {
    attemptId = crypto.randomUUID();
    if (typeof localStorage !== 'undefined') {
      const seenKey = `uoe-strategy-seen-${data.part}`;
      const seen = localStorage.getItem(seenKey) === '1';
      strategyOpen = !seen && Boolean(strategy);
      if (strategyOpen) localStorage.setItem(seenKey, '1');
    }
    if (data.mode !== 'timed' || feedback) return;
    const startedAt = Date.now();
    const tick = () => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      const left = data.warnAtSeconds - elapsed;
      secondsLeft = left;
      if (left <= 0 && !timeUp) {
        timeUp = true;
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  });

  function toggleStrategy() {
    strategyOpen = !strategyOpen;
    if (strategyOpen && typeof localStorage !== 'undefined') {
      localStorage.setItem(`uoe-strategy-seen-${data.part}`, '1');
    }
  }
</script>

<svelte:head>
  <title>Use of English · Part {data.part} · C1 Advanced</title>
</svelte:head>

<AppShell variant="focus" wide="reading">
  {#snippet topbar()}
    <Link href={resolve('/app/practice/uoe')} standalone>Use of English</Link>
  {/snippet}

  <main class="uoe" id="uoe" data-part={data.part} data-mode={data.mode}>
    <header class="uoe__head">
      <p class="uoe__eyebrow">{data.label}</p>
      <h1>{task.title}</h1>
      <div class="uoe__meta">
        <span class="uoe__pill">{data.mode === 'timed' ? 'Timed practice' : 'Untimed practice'}</span>
        {#if data.mode === 'timed' && !feedback}
          <span class="uoe__timer" role="timer" aria-live="off" id="uoe-timer">
            {secondsLeft === null ? formatTime(data.warnAtSeconds) : formatTime(secondsLeft)}
          </span>
        {/if}
      </div>
    </header>

    {#if data.mode === 'timed' && !feedback}
      <p class="uoe__hint" role="status" id="uoe-time-hint">
        {#if timeUp}
          Time's up. You can keep working and submit when you are ready.
        {:else}
          Recommended time: {data.recommendedMinutes} min. We will tell you when time is up; we
          will not stop the task.
        {/if}
      </p>
    {/if}

    {#if strategy}
      <section class="uoe__strategy" aria-labelledby="uoe-strategy-title">
        <div class="uoe__strategy-head">
          <button
            type="button"
            class="uoe__toggle"
            id="uoe-strategy-toggle"
            aria-expanded={strategyOpen}
            aria-controls="uoe-strategy-body"
            onclick={toggleStrategy}
          >
            {strategyOpen ? 'Hide strategy' : 'Show strategy'}
          </button>
          <h2 id="uoe-strategy-title">Strategy for this part</h2>
        </div>
        {#if strategyOpen}
          <div id="uoe-strategy-body" class="uoe__strategy-body">
            <p class="uoe__strategy-task">{strategy.task}</p>
            <ol>
              {#each strategy.steps as step, index (index)}
                <li>{step}</li>
              {/each}
            </ol>
          </div>
        {/if}
      </section>
    {/if}

    {#if feedback}
      <section class="uoe__result" id="uoe-result" aria-labelledby="uoe-result-title">
        <h2 id="uoe-result-title">Your result</h2>
        <p class="uoe__score" id="uoe-score">
          <strong>{feedback.rawScore} of {feedback.maxRawScore}</strong> marks
        </p>
        <p class="uoe__result-note">
          {feedback.mode === 'timed' ? 'Timed practice' : 'Untimed practice'}
          {#if !feedback.countsForEstimate}
            Â· This task was seen recently, so this attempt counts for practice but not for your
            estimated score.
          {/if}
        </p>
        {#if feedback.mode === 'timed'}
          <p class="uoe__result-note">
            Timed practice is recorded separately. Your estimated score is not updated here yet.
          </p>
        {/if}

        <ol class="uoe__feedback-list">
          {#each feedback.items as item (item.itemId)}
            <li
              class="uoe__feedback-item"
              data-item-id={item.itemId}
              data-subskill={item.subskill}
            >
              <div class="uoe__feedback-head">
                <h3>Question {item.gap ?? ''}</h3>
                <span
                  class="uoe__verdict"
                  data-verdict={item.partial ? 'partial' : item.correct ? 'correct' : 'incorrect'}
                >
                  {#if item.partial}
                    Partly correct Â· {item.marks} of {item.maxMarks}
                  {:else if item.correct}
                    Correct Â· {item.marks} of {item.maxMarks}
                  {:else}
                    Incorrect Â· {item.marks} of {item.maxMarks}
                  {/if}
                </span>
              </div>
              <p class="uoe__answer-line">
                <span class="uoe__label">Your answer:</span>
                <span class="uoe__answer">{item.answer || 'â€”'}</span>
              </p>
              <p class="uoe__answer-line">
                <span class="uoe__label">Acceptable answer{item.accepted.length === 1 ? '' : 's'}:</span>
                <span class="uoe__answer">{item.accepted.join(' Â· ')}</span>
              </p>
              <p class="uoe__explanation">{item.explanation}</p>
              <p class="uoe__subskill">Subskill: {item.subskillName ?? item.subskill}</p>
            </li>
          {/each}
        </ol>

        <ErrorReviewPanel initial={errorReview as Array<{ id: string; type: string; original: string; correction: string; pattern: string; correctionSource: string; status: string }>} />

        <div class="uoe__after">
          <a
            class="uoe__after-link"
            href={resolve(`/app/practice/uoe/${data.part}?mode=${data.mode}`)}
          >
            Practise another task
          </a>
          <a class="uoe__after-link" href={resolve('/app/practice/uoe')}>
            All Use of English parts
          </a>
        </div>
      </section>
    {:else}
      {#if Array.isArray(errorReview) && errorReview.length > 0}
        <!-- Nota DEV 48 · propuestas UoE persistidas: siguen visibles tras recargar. -->
        <div class="uoe__pending-errors" id="uoe-pending-errors">
          <ErrorReviewPanel initial={errorReview as Array<{ id: string; type: string; original: string; correction: string; pattern: string; correctionSource: string; status: string }>} />
        </div>
      {/if}
      {#if errorMessage}
        <p class="uoe__error" role="alert" id="uoe-error">{errorMessage}</p>
      {/if}
      <form method="POST" action="?/submit" class="uoe__form" id="uoe-form">
        <input type="hidden" name="taskId" value={task.id} />
        <input type="hidden" name="attemptId" value={attemptId} />
        <input type="hidden" name="mode" value={data.mode} />
        <p class="uoe__instructions">{task.instructions}</p>

        {#if task.part === 4}
          <ol class="uoe__transform-list">
            {#each task.items as item (item.id)}
              <li class="uoe__transform" data-item-id={item.id}>
                <p class="uoe__transform-first">{item.first}</p>
                <p class="uoe__transform-key">
                  <span class="uoe__key">{item.key}</span>
                </p>
                <label class="uoe__gap-label" for={`answer-${item.id}`}>
                  Complete the second sentence
                </label>
                <p class="uoe__transform-second">
                  {secondBefore(item.second ?? '')}<input
                    class="uoe__input"
                    id={`answer-${item.id}`}
                    name={`answer_${item.id}`}
                    type="text"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    aria-label={`Question ${item.gap ?? ''}: complete the second sentence`}
                  />{secondAfter(item.second ?? '')}
                </p>
              </li>
            {/each}
          </ol>
        {:else if task.part === 1}
          <p class="uoe__text" id="uoe-text">{task.text}</p>
          <ol class="uoe__mcq-list" id="uoe-mcq-list">
            {#each gapItems as item (item.id)}
              <li class="uoe__mcq" data-item-id={item.id} data-gap={item.gap}>
                <fieldset class="uoe__mcq-set" id={`uoe-mcq-${item.gap}`}>
                  <legend class="uoe__mcq-prompt" id={`uoe-mcq-prompt-${item.gap}`}>
                    Question {item.gap}
                  </legend>
                  <div class="uoe__mcq-options">
                    {#each item.options ?? [] as option, index (index)}
                      <label class="uoe__mcq-option" for={`uoe-mcq-${item.gap}-${index}`}>
                        <input
                          id={`uoe-mcq-${item.gap}-${index}`}
                          type="radio"
                          name={`answer_${item.id}`}
                          value={optionLetter(index)}
                        />
                        <span><strong>{optionLetter(index)}</strong> · {option}</span>
                      </label>
                    {/each}
                  </div>
                </fieldset>
              </li>
            {/each}
          </ol>
        {:else}
          <p class="uoe__text" id="uoe-text">
            {#each textTokens as token, index (index)}
              {#if token.kind === 'text'}{token.value}{:else}
                <span class="uoe__inline-gap">
                  <label class="uoe__visually-hidden" for={`answer-${token.id}`}>
                    Question {token.gap}
                  </label>
                  <input
                    class="uoe__input uoe__input--inline"
                    id={`answer-${token.id}`}
                    name={`answer_${token.id}`}
                    type="text"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    aria-label={`Question ${token.gap}`}
                  />
                  {#if gapStem(token.gap)}
                    <span class="uoe__stem">({gapStem(token.gap)})</span>
                  {/if}
                </span>
              {/if}
            {/each}
          </p>
        {/if}

        <div class="uoe__submit-row">
          <button type="submit" class="uoe__submit" id="uoe-submit" disabled={!attemptId}>
            Submit answers
          </button>
          <p class="uoe__submit-hint">You will see the answers and explanations after you submit.</p>
        </div>
      </form>
    {/if}

    <p class="uoe__back">
      <Link href={resolve('/app/practice/uoe')} standalone>Back to Use of English</Link>
    </p>
  </main>
</AppShell>

<style>
  .uoe {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding-block: var(--space-4) var(--space-8);
  }
  .uoe__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .uoe__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    text-transform: uppercase;
    letter-spacing: 0.02em;
  }
  .uoe__head h1 {
    margin: 0;
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
  }
  .uoe__meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .uoe__pill {
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-full, 999px);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-xs, 0.75rem);
    font-weight: var(--font-weight-semibold);
  }
  .uoe__timer {
    font-variant-numeric: tabular-nums;
    font-weight: var(--font-weight-semibold);
  }
  .uoe__hint {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text-muted);
    line-height: var(--leading-relaxed);
  }
  .uoe__strategy {
    padding: var(--space-3) var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }
  .uoe__strategy-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .uoe__strategy-head h2 {
    margin: 0;
    font-size: var(--text-md);
  }
  .uoe__toggle {
    min-height: 44px;
    padding: 0 var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }
  .uoe__strategy-body {
    margin-top: var(--space-2);
    color: var(--color-text);
    line-height: var(--leading-relaxed);
  }
  .uoe__strategy-body ol {
    padding-left: 1.25rem;
    margin: var(--space-2) 0 0;
  }
  .uoe__strategy-body li + li {
    margin-top: var(--space-2);
  }
  .uoe__strategy-task {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }
  .uoe__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .uoe__instructions {
    margin: 0;
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-relaxed);
  }
  .uoe__text {
    display: block;
    margin: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    font-size: var(--text-lg, 1.125rem);
    line-height: 1.8;
    white-space: pre-wrap;
  }
  .uoe__inline-gap {
    display: inline-flex;
    align-items: baseline;
    gap: 0.25rem;
    vertical-align: baseline;
  }
  .uoe__input {
    min-height: 44px;
    width: 9rem;
    max-width: 100%;
    padding: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
  }
  .uoe__input--inline {
    width: 7.5rem;
    min-width: 5rem;
  }
  .uoe__input:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
  .uoe__stem {
    font-weight: var(--font-weight-semibold);
  }
  .uoe__transform-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .uoe__transform {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }
  .uoe__transform-first {
    margin: 0;
    line-height: var(--leading-relaxed);
  }
  .uoe__transform-key {
    margin: 0;
  }
  .uoe__key {
    display: inline-block;
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
    font-weight: var(--font-weight-bold, 700);
    letter-spacing: 0.04em;
  }
  .uoe__gap-label {
    font-size: var(--text-sm);
    color: var(--color-text-muted);
    font-weight: var(--font-weight-semibold);
  }
  .uoe__transform-second {
    margin: 0;
    line-height: var(--leading-relaxed);
  }
  .uoe__transform-second .uoe__input {
    margin-inline: 0.15rem;
  }
  .uoe__submit-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
  }
  .uoe__submit {
    min-height: 48px;
    padding: 0 var(--space-5);
    border: 0;
    border-radius: var(--radius-md);
    background: var(--color-primary);
    color: var(--color-bg);
    font: inherit;
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }
  .uoe__submit:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .uoe__submit-hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }
  .uoe__error {
    margin: 0;
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-danger);
    font-weight: var(--font-weight-semibold);
  }
  .uoe__result {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .uoe__result h2 {
    margin: 0;
    font-size: var(--text-xl);
  }
  .uoe__score {
    margin: 0;
    font-size: var(--text-lg);
  }
  .uoe__result-note {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }
  .uoe__feedback-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .uoe__feedback-item {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }
  .uoe__feedback-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .uoe__feedback-head h3 {
    margin: 0;
    font-size: var(--text-md);
  }
  .uoe__verdict {
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }
  .uoe__verdict[data-verdict='correct'] {
    color: var(--color-success);
  }
  .uoe__verdict[data-verdict='incorrect'] {
    color: var(--color-danger);
  }
  .uoe__verdict[data-verdict='partial'] {
    color: var(--color-exam);
  }
  .uoe__answer-line {
    margin: 0;
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }
  .uoe__label {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }
  .uoe__answer {
    font-weight: var(--font-weight-semibold);
  }
  .uoe__explanation {
    margin: 0;
    line-height: var(--leading-relaxed);
  }
  .uoe__subskill {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }
  .uoe__after {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-4);
  }
  .uoe__after-link {
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    color: var(--color-primary);
    font-weight: var(--font-weight-semibold);
  }
  .uoe__back {
    margin: var(--space-4) 0 0;
  }
  .uoe__visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  @media (max-width: 30rem) {
    .uoe__input--inline {
      width: 6rem;
    }
    .uoe__input {
      width: 100%;
    }
    .uoe__transform-second .uoe__input {
      width: 100%;
      margin-block: var(--space-2);
      margin-inline: 0;
    }
  }

  .uoe__mcq-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .uoe__mcq-set {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }

  .uoe__mcq-prompt {
    padding: 0;
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
  }

  .uoe__mcq-options {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-block-start: var(--space-2);
  }

  .uoe__mcq-option {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    padding: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    color: var(--color-text);
    cursor: pointer;
  }

  .uoe__mcq-option input {
    inline-size: 1.125rem;
    block-size: 1.125rem;
    margin-block-start: 0.2rem;
    flex: none;
  }

  .uoe__mcq-option:focus-within {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
</style>

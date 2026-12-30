<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import type { SubmitFunction } from '@sveltejs/kit';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import type {
    ComprehensionData,
    ComprehensionQuestion,
    ComprehensionQuestionType
  } from './types';

  // H-501 · Comprehension del capítulo (`/app/read/[bookId]/[chapterId]/questions`).
  // El backend entrega preguntas (literal/inference/critical/reorder) y
  // respuestas ya corregidas; aquí solo se pintan y se envían `?/generate` y
  // `?/answer`. La evidencia solo aparece tras responder (Why? en incorrectas);
  // la crítica no se puntúa (follow-up + contraargumento).
  let { data }: { data: ComprehensionData } = $props();

  const c = copy.comprehension;
  const typeLabels = c.types as Record<string, string>;
  const verdictLabels = c.verdicts as Record<string, string>;
  const strategyLabels = c.strategy as Record<string, string>;
  const typeOrder: readonly ComprehensionQuestionType[] = [
    'literal',
    'inference',
    'critical',
    'reorder'
  ];

  // Encargo tanda 2: la conexión es un hecho del cliente, no del load. Sin
  // conexión se muestra el aviso de conexión; con conexión manda el estado del
  // servidor (`needs_consent` si falta `llm_transfer`, etc.).
  let online = $state(true);
  const offline = $derived(!online);
  const viewState = $derived(offline ? 'offline' : data.state);
  const stateAttr = $derived(offline ? 'needs_connection' : data.state);
  // Volver a esta misma pantalla tras conceder `llm_transfer` (H-306).
  const consentHref = $derived(
    `${resolve('/consent/llm')}?returnTo=${encodeURIComponent(page.url.pathname + page.url.search)}`
  );
  const questions = $derived(data.questions ?? []);
  const answers = $derived(data.answers ?? []);
  const presentTypes = $derived(typeOrder.filter((type) => questions.some((q) => q.type === type)));

  let activeIndex = $state(0);
  let activeQuestion = $derived<ComprehensionQuestion | null>(questions[activeIndex] ?? null);
  let activeAnswer = $derived(
    activeQuestion ? (answers.find((answer) => answer.questionIndex === activeQuestion.index) ?? null) : null
  );
  let activeType = $derived<ComprehensionQuestionType>(activeQuestion?.type ?? 'literal');
  let activeTabId = $derived(`comprehension-tab-${activeType}`);

  let selectedOption = $state<string | null>(null);
  let draft = $state('');
  let orderByIndex = $state<Record<number, string[]>>({});
  let whyOpenIndex = $state<number | null>(null);
  let error = $state<string | null>(null);
  let generating = $state(false);
  let submitting = $state(false);

  const optionRows = $derived(
    (activeQuestion?.options ?? []).map((text, index) => ({
      letter: String.fromCharCode(65 + index),
      text
    }))
  );

  $effect(() => {
    // Si las preguntas cambian (p. ej. tras generar), mantén el índice válido.
    if (questions.length === 0) return;
    if (activeIndex < 0 || activeIndex >= questions.length) activeIndex = 0;
  });

  const counterText = $derived(
    activeQuestion
      ? formatMessage(c.counter, {
          current: activeQuestion.index + 1,
          total: questions.length
        })
      : ''
  );

  const strategy = $derived(strategyLabels[activeType] ?? '');
  const answered = $derived(activeAnswer !== null);
  const verdict = $derived(activeAnswer?.verdict ?? null);
  const isCritical = $derived(activeType === 'critical');
  const isReorder = $derived(activeType === 'reorder');
  const incorrect = $derived(verdict === 'incorrect');
  // H-501 §3: "Why?" explica las incorrectas y también las parciales (si hay
  // evidencia). En reorder incorrecto se muestra además `correctOrder` y no se
  // exige evidencia para abrir la explicación.
  const canWhy = $derived(
    activeAnswer !== null &&
      activeQuestion !== null &&
      !isCritical &&
      ((isReorder && incorrect) ||
        ((incorrect || verdict === 'partial') && activeAnswer.evidence.length > 0))
  );
  const whyOpen = $derived(
    activeQuestion !== null && whyOpenIndex === activeQuestion.index && canWhy
  );
  const activeOrder = $derived.by(() => {
    const question = activeQuestion;
    if (!question || question.type !== 'reorder') return [];
    const paragraphs = question.paragraphs ?? [];
    const valid = new Set(paragraphs.map((paragraph) => paragraph.id));
    if (activeAnswer) {
      const chosen = activeAnswer.answer
        .split(',')
        .map((id) => id.trim())
        .filter((id) => valid.has(id));
      const rest = paragraphs.map((paragraph) => paragraph.id).filter((id) => !chosen.includes(id));
      return [...chosen, ...rest];
    }
    const saved = orderByIndex[question.index];
    if (saved && saved.length === paragraphs.length && saved.every((id) => valid.has(id))) {
      return saved;
    }
    return paragraphs.map((paragraph) => paragraph.id);
  });

  function paragraphText(id: string): string {
    return activeQuestion?.paragraphs?.find((paragraph) => paragraph.id === id)?.text ?? '';
  }

  function showError(message: string): void {
    error = message;
    void tick().then(() => document.getElementById('comprehension-error')?.focus());
  }

  function resetInteraction(): void {
    selectedOption = null;
    draft = '';
    whyOpenIndex = null;
    error = null;
  }

  function goTo(index: number, focusStem = true): void {
    if (questions.length === 0) return;
    const next = Math.max(0, Math.min(questions.length - 1, index));
    if (next !== activeIndex) resetInteraction();
    activeIndex = next;
    if (focusStem) void tick().then(() => document.getElementById('comprehension-stem')?.focus());
  }

  function selectType(type: ComprehensionQuestionType): void {
    const index = questions.findIndex((question) => question.type === type);
    if (index >= 0) goTo(index);
  }

  function firstIndexForType(type: ComprehensionQuestionType): number {
    return questions.findIndex((question) => question.type === type);
  }

  function typeComplete(type: ComprehensionQuestionType): boolean {
    const list = questions.filter((question) => question.type === type);
    return (
      list.length > 0 &&
      list.every((question) =>
        answers.some((answer) => answer.questionIndex === question.index)
      )
    );
  }

  function handleTabKey(event: KeyboardEvent, type: ComprehensionQuestionType): void {
    const current = presentTypes.indexOf(type);
    if (current < 0) return;
    let target: ComprehensionQuestionType | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      target = presentTypes[(current + 1) % presentTypes.length] ?? null;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      target = presentTypes[(current - 1 + presentTypes.length) % presentTypes.length] ?? null;
    } else if (event.key === 'Home') {
      target = presentTypes[0] ?? null;
    } else if (event.key === 'End') {
      target = presentTypes[presentTypes.length - 1] ?? null;
    }
    if (!target) return;
    event.preventDefault();
    const index = firstIndexForType(target);
    if (index < 0) return;
    goTo(index, false);
    void tick().then(() => document.getElementById(`comprehension-tab-${target}`)?.focus());
  }

  function move(pos: number, direction: -1 | 1): void {
    const question = activeQuestion;
    if (!question || activeAnswer) return;
    const list = [...activeOrder];
    const target = pos + direction;
    if (target < 0 || target >= list.length) return;
    const item = list[pos];
    const swap = list[target];
    if (item === undefined || swap === undefined) return;
    list[pos] = swap;
    list[target] = item;
    orderByIndex = { ...orderByIndex, [question.index]: list };
    void tick().then(() => {
      const id = direction < 0 ? `comprehension-move-up-${target}` : `comprehension-move-down-${target}`;
      document.getElementById(id)?.focus();
    });
  }

  async function runGenerate(): Promise<void> {
    if (generating) return;
    generating = true;
    error = null;
    try {
      const response = await fetch('?/generate', {
        method: 'POST',
        body: new FormData(),
        headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
      });
      const payload = (await response.json().catch(() => null)) as
        | { type?: string }
        | null;
      if (payload?.type === 'success') {
        await invalidateAll();
        if (data.state === 'needs_generation') showError(c.generateError);
        return;
      }
      showError(c.generateError);
    } catch {
      showError(c.generateError);
    } finally {
      generating = false;
    }
  }

  onMount(() => {
    online = navigator.onLine;
    const goOnline = () => {
      online = true;
      // Si el load llegó en `needs_generation` y estábamos sin conexión, se
      // pide la generación al recuperar red; nunca antes.
      if (data.state === 'needs_generation' && !generating) void runGenerate();
    };
    const goOffline = () => {
      online = false;
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    if (online && data.state === 'needs_generation') void runGenerate();
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  });

  function currentAnswer(): string {
    const question = activeQuestion;
    if (!question) return '';
    if (question.type === 'literal' || question.type === 'critical') return draft.trim();
    if (question.type === 'inference') return selectedOption ?? '';
    return activeOrder.join(',');
  }

  const submitAnswer: SubmitFunction = ({ cancel, formData }) => {
    if (submitting || generating) {
      cancel();
      return;
    }
    const question = activeQuestion;
    if (!question) {
      cancel();
      return;
    }
    const answer = currentAnswer();
    if (!answer) {
      cancel();
      showError(question.type === 'inference' ? c.chooseError : c.writeError);
      return;
    }
    error = null;
    submitting = true;
    formData.set('questionIndex', String(question.index));
    formData.set('answer', answer);
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure' || result.type === 'error') {
          showError(c.answerError);
          return;
        }
        await update();
        await tick();
        document.getElementById('comprehension-feedback')?.focus();
      } finally {
        submitting = false;
      }
    };
  };
  const answerForm = enhancedForm(submitAnswer);

  function toggleWhy(): void {
    if (whyOpen) {
      whyOpenIndex = null;
      void tick().then(() => document.getElementById('comprehension-why')?.focus());
      return;
    }
    if (!activeQuestion) return;
    whyOpenIndex = activeQuestion.index;
    void tick().then(() => document.getElementById('comprehension-why-title')?.focus());
  }

  const chapterHref = $derived(
    resolve('/app/read/[bookId]/[chapterId]', {
      bookId: data.chapter.bookId,
      chapterId: data.chapter.id
    })
  );
  const bankHref = $derived(resolve(data.bankHref as '/app/practice/session'));
  const submitLabel = $derived(
    isCritical ? c.submitCritical : isReorder ? c.submitReorder : c.submit
  );
</script>

<svelte:head>
  <title>{c.pageTitle}</title>
</svelte:head>

<AppShell variant="learner" wide="reading">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbar()}
    <a class="comprehension__back" id="comprehension-back" href={chapterHref}>
      <span aria-hidden="true">←</span> {c.back}
    </a>
  {/snippet}

  <div class="comprehension" id="comprehension" data-state={stateAttr}>
    <header class="comprehension__header">
      <div class="comprehension__title-row">
        <h1 class="comprehension__title" id="comprehension-title" tabindex="-1">
          {formatMessage(c.title, { number: data.chapter.number })}
        </h1>
        {#if viewState === 'ready' && questions.length > 0}
          <p class="comprehension__counter" id="comprehension-counter" aria-live="polite">
            {counterText}
          </p>
        {/if}
      </div>
      {#if data.chapter.title}
        <p class="comprehension__chapter-title" id="comprehension-chapter-title">
          {data.chapter.title}
        </p>
      {/if}
    </header>

    {#if offline}
      <section
        class="comprehension__state"
        id="comprehension-connection"
        aria-labelledby="comprehension-connection-title"
      >
        <h2 class="comprehension__h2" id="comprehension-connection-title">
          {c.connectionTitle}
        </h2>
        <p class="comprehension__text">{c.connection}</p>
        <p class="comprehension__actions">
          <Link id="comprehension-bank-link" href={bankHref} standalone>{c.bankLink}</Link>
        </p>
      </section>
    {:else if viewState === 'needs_consent'}
      <section
        class="comprehension__state"
        id="comprehension-consent"
        aria-labelledby="comprehension-consent-title"
      >
        <h2 class="comprehension__h2" id="comprehension-consent-title">{c.consentTitle}</h2>
        <p class="comprehension__text">{c.consent}</p>
        <p class="comprehension__actions">
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
          <a id="comprehension-consent-link" class="comprehension__consent-link" href={consentHref}>{c.consentCta}</a>
          <Link id="comprehension-bank-link" href={bankHref} standalone>{c.bankLink}</Link>
        </p>
      </section>
    {:else if viewState === 'failed'}
      <section
        class="comprehension__state"
        id="comprehension-failed"
        aria-labelledby="comprehension-failed-title"
      >
        <h2 class="comprehension__h2" id="comprehension-failed-title">{c.failedTitle}</h2>
        <p class="comprehension__text">{c.failed}</p>
        <p class="comprehension__actions">
          <Link id="comprehension-bank-link" href={bankHref} standalone>{c.bankLink}</Link>
        </p>
      </section>
    {:else if viewState === 'needs_generation'}
      {#if !error}
        <section
          class="comprehension__state comprehension__preparing"
          id="comprehension-preparing"
          role="status"
          aria-busy="true"
          aria-live="polite"
        >
          <span class="comprehension__spinner" aria-hidden="true"></span>
          <p class="comprehension__preparing-text">{c.preparing}</p>
          <p class="comprehension__text">{c.preparingHint}</p>
        </section>
      {:else}
        <div class="comprehension__error" id="comprehension-error" role="alert" tabindex="-1">
          <Alert tone="error">{error}</Alert>
        </div>
        <div class="comprehension__retry-actions">
          <Button
            id="comprehension-retry"
            type="button"
            loading={generating}
            onclick={() => void runGenerate()}
          >
            {c.retry}
          </Button>
          <Button
            id="comprehension-reload"
            type="button"
            variant="ghost"
            onclick={() => window.location.reload()}
          >
            {c.reload}
          </Button>
        </div>
      {/if}
    {:else if viewState === 'ready' && questions.length === 0}
      <section
        class="comprehension__state"
        id="comprehension-failed"
        aria-labelledby="comprehension-empty-title"
      >
        <h2 class="comprehension__h2" id="comprehension-empty-title">{c.empty}</h2>
        <p class="comprehension__text">{c.emptyHint}</p>
        <p class="comprehension__actions">
          <Link id="comprehension-bank-link" href={bankHref} standalone>{c.bankLink}</Link>
        </p>
      </section>
    {:else if viewState === 'ready' && activeQuestion}
      <div class="comprehension__tabs" role="tablist" aria-label={c.tabsLabel}>
        {#each presentTypes as type (type)}
          <button
            class="comprehension__tab"
            type="button"
            role="tab"
            id={`comprehension-tab-${type}`}
            aria-selected={activeType === type ? 'true' : 'false'}
            aria-controls="comprehension-question"
            tabindex={activeType === type ? 0 : -1}
            data-complete={typeComplete(type) ? 'true' : 'false'}
            onclick={() => selectType(type)}
            onkeydown={(event) => handleTabKey(event, type)}
          >
            <span>{typeLabels[type] ?? type}</span>
            {#if typeComplete(type)}
              <span class="comprehension__tab-check" aria-hidden="true">✓</span>
            {/if}
          </button>
        {/each}
      </div>

      {#if error}
        <div class="comprehension__error" id="comprehension-error" role="alert" tabindex="-1">
          <Alert tone="error">{error}</Alert>
        </div>
      {/if}

      <div
        class="comprehension__question"
        id="comprehension-question"
        role="tabpanel"
        aria-labelledby={activeTabId}
        data-type={activeQuestion.type}
        data-index={activeQuestion.index}
      >
        <p class="comprehension__exam-label" id="comprehension-exam-label">
          {activeQuestion.examLabel}
        </p>
        <h2 class="comprehension__stem" id="comprehension-stem" tabindex="-1">
          {activeQuestion.stem}
        </h2>

        {#if isCritical}
          <p class="comprehension__note" id="comprehension-critical-note">{c.criticalNote}</p>
        {/if}

        {#if activeQuestion.type === 'inference'}
          <fieldset class="comprehension__options" disabled={answered}>
            <legend class="visually-hidden">{c.chooseOne}</legend>
            {#each optionRows as option (option.letter)}
              <label class="comprehension__option" for={`comprehension-option-${option.letter}`}>
                <input
                  class="comprehension__radio"
                  type="radio"
                  id={`comprehension-option-${option.letter}`}
                  name="comprehension-option"
                  value={option.letter}
                  checked={activeAnswer
                    ? activeAnswer.answer === option.letter
                    : selectedOption === option.letter}
                  onchange={() => {
                    selectedOption = option.letter;
                    error = null;
                  }}
                />
                <span class="comprehension__option-text">
                  <strong>{option.letter}</strong> · {option.text}
                </span>
              </label>
            {/each}
          </fieldset>
        {:else if activeQuestion.type === 'reorder'}
          <p class="comprehension__hint" id="comprehension-reorder-hint">{c.reorderHint}</p>
          <ol
            class="comprehension__reorder"
            id="comprehension-reorder"
            aria-describedby="comprehension-reorder-hint"
          >
            {#each activeOrder as paragraphId, pos (paragraphId)}
              <li
                class="comprehension__paragraph"
                data-paragraph-id={paragraphId}
                data-position={pos}
                id={`comprehension-paragraph-${pos}`}
              >
                <div class="comprehension__paragraph-head">
                  <span class="comprehension__paragraph-number">
                    {formatMessage(c.reorderParagraph, { position: pos + 1 })}
                  </span>
                  {#if !answered}
                    <span class="comprehension__move-actions">
                      <Button
                        id={`comprehension-move-up-${pos}`}
                        type="button"
                        variant="ghost"
                        aria-label={formatMessage(c.moveUp, { position: pos + 1 })}
                        disabled={pos === 0}
                        onclick={() => move(pos, -1)}
                      >
                        <span aria-hidden="true">↑</span>
                      </Button>
                      <Button
                        id={`comprehension-move-down-${pos}`}
                        type="button"
                        variant="ghost"
                        aria-label={formatMessage(c.moveDown, { position: pos + 1 })}
                        disabled={pos === activeOrder.length - 1}
                        onclick={() => move(pos, 1)}
                      >
                        <span aria-hidden="true">↓</span>
                      </Button>
                    </span>
                  {/if}
                </div>
                <p class="comprehension__paragraph-text">{paragraphText(paragraphId)}</p>
              </li>
            {/each}
          </ol>
        {:else}
          <label class="comprehension__label" for="comprehension-answer">{c.yourAnswer}</label>
          <textarea
            class="comprehension__textarea"
            id="comprehension-answer"
            name="answer"
            rows="4"
            disabled={answered}
            aria-describedby="comprehension-answer-hint"
            placeholder={c.answerPlaceholder}
            value={activeAnswer ? activeAnswer.answer : draft}
            oninput={(event) => {
              draft = event.currentTarget.value;
              error = null;
            }}
          ></textarea>
          <p class="comprehension__hint" id="comprehension-answer-hint">{c.answerHint}</p>
        {/if}

        {#if !answered}
          <form
            class="comprehension__answer-form"
            id="comprehension-answer-form"
            method="POST"
            action="?/answer"
            {@attach answerForm}
            novalidate
          >
            <input type="hidden" name="questionIndex" value={activeQuestion.index} />
            {#if activeQuestion.type === 'inference'}
              <input type="hidden" name="answer" value={selectedOption ?? ''} />
            {:else if activeQuestion.type === 'reorder'}
              <input type="hidden" name="answer" value={activeOrder.join(',')} />
            {/if}
            <Button
              id="comprehension-submit"
              type="submit"
              loading={submitting}
              disabled={generating}
            >
              {submitLabel}
            </Button>
          </form>
        {/if}

        {#if activeAnswer}
          <section
            class="comprehension__feedback"
            id="comprehension-feedback"
            tabindex="-1"
            data-verdict={activeAnswer.verdict}
            aria-live="polite"
          >
            <p class="comprehension__verdict" id="comprehension-verdict">
              {verdictLabels[activeAnswer.verdict] ?? activeAnswer.verdict}
            </p>

            {#if isCritical}
              {#if activeAnswer.explanation}
                <p class="comprehension__explanation" id="comprehension-explanation">
                  {activeAnswer.explanation}
                </p>
              {/if}
              {#if activeAnswer.followUp}
                <section
                  class="comprehension__critical-block"
                  id="comprehension-critical-followup"
                  aria-labelledby="comprehension-critical-followup-title"
                >
                  <h3 class="comprehension__h3" id="comprehension-critical-followup-title">
                    {c.followUp}
                  </h3>
                  <p class="comprehension__text">{activeAnswer.followUp}</p>
                </section>
              {/if}
              {#if activeAnswer.counterpoint}
                <section
                  class="comprehension__critical-block"
                  id="comprehension-critical-counterpoint"
                  aria-labelledby="comprehension-critical-counterpoint-title"
                >
                  <h3 class="comprehension__h3" id="comprehension-critical-counterpoint-title">
                    {c.counterpoint}
                  </h3>
                  <p class="comprehension__text">{activeAnswer.counterpoint}</p>
                </section>
              {/if}
            {:else}
              {#if activeAnswer.explanation && (verdict === 'correct' || !canWhy)}
                <p class="comprehension__explanation" id="comprehension-explanation">
                  {activeAnswer.explanation}
                </p>
              {/if}

              {#if incorrect && isReorder && activeAnswer.correctOrder && activeAnswer.correctOrder.length > 0}
                <section
                  class="comprehension__critical-block"
                  id="comprehension-correct-order"
                  aria-labelledby="comprehension-correct-order-title"
                >
                  <h3 class="comprehension__h3" id="comprehension-correct-order-title">
                    {c.correctOrder}
                  </h3>
                  <ol class="comprehension__correct-order">
                    {#each activeAnswer.correctOrder as text, index (index)}
                      <li>{text}</li>
                    {/each}
                  </ol>
                </section>
              {/if}

              {#if canWhy}
                <Button
                  id="comprehension-why"
                  type="button"
                  variant="secondary"
                  aria-expanded={whyOpen ? 'true' : 'false'}
                  aria-controls="comprehension-why-panel"
                  onclick={toggleWhy}
                >
                  {c.why}
                </Button>
              {/if}
            {/if}

            {#if whyOpen}
              <section
                class="comprehension__why-panel"
                id="comprehension-why-panel"
                aria-labelledby="comprehension-why-title"
              >
                <h3 class="comprehension__h3" id="comprehension-why-title" tabindex="-1">
                  {c.whyTitle}
                </h3>
                {#if activeAnswer.evidence.length > 0}
                  <div class="comprehension__evidence" id="comprehension-evidence">
                    <h4 class="comprehension__h4">{c.evidence}</h4>
                    {#each activeAnswer.evidence as quote, index (index)}
                      <p class="comprehension__evidence-item">
                        <mark>{quote}</mark>
                      </p>
                    {/each}
                  </div>
                {/if}
                {#if activeAnswer.explanation}
                  <div class="comprehension__why-explanation">
                    <h4 class="comprehension__h4">{c.explanation}</h4>
                    <p class="comprehension__text" id="comprehension-explanation">
                      {activeAnswer.explanation}
                    </p>
                  </div>
                {/if}
              </section>
            {/if}
          </section>
        {/if}
      </div>

      {#if strategy}
        <aside
          class="comprehension__strategy"
          id="comprehension-strategy"
          aria-labelledby="comprehension-strategy-title"
        >
          <h2 class="comprehension__h3" id="comprehension-strategy-title">{c.strategyTitle}</h2>
          <p class="comprehension__text">{strategy}</p>
        </aside>
      {/if}

      <nav class="comprehension__nav" aria-label="Question navigation">
        <Button
          id="comprehension-prev"
          type="button"
          variant="ghost"
          disabled={activeIndex <= 0}
          onclick={() => goTo(activeIndex - 1)}
        >
          <span aria-hidden="true">←</span> {c.prev}
        </Button>
        <Button
          id="comprehension-next"
          type="button"
          variant="secondary"
          disabled={activeIndex >= questions.length - 1}
          onclick={() => goTo(activeIndex + 1)}
        >
          {c.next} <span aria-hidden="true">→</span>
        </Button>
      </nav>
    {/if}
  </div>
</AppShell>

<style>
  .comprehension__back {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    text-decoration: underline;
    overflow-wrap: anywhere;
  }

  .comprehension {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
    max-inline-size: 48rem;
  }

  .comprehension__header {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .comprehension__title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .comprehension__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .comprehension__counter {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .comprehension__chapter-title {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .comprehension__h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .comprehension__h3 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .comprehension__h4 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .comprehension__text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .comprehension__state {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
  }

  .comprehension__preparing {
    align-items: flex-start;
  }

  .comprehension__spinner {
    display: inline-block;
    inline-size: 1.5rem;
    block-size: 1.5rem;
    border: var(--border-width-strong) solid var(--color-border-control);
    border-block-start-color: var(--color-primary);
    border-radius: var(--radius-round);
    animation: comprehension-spin 900ms linear infinite;
  }

  @keyframes comprehension-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .comprehension__spinner {
      animation: none;
    }
  }

  .comprehension__preparing-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .comprehension__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
    margin: 0;
  }

  /* Encargo tanda 2: enlace para activar AI feedback (mismo destino H-306). */
  .comprehension__consent-link {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-decoration: underline;
    text-underline-offset: var(--underline-offset);
  }

  .comprehension__retry-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
  }

  .comprehension__error {
    min-inline-size: 0;
  }

  .comprehension__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .comprehension__tabs {
    display: grid;
    grid-auto-columns: minmax(0, 1fr);
    grid-auto-flow: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-1);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .comprehension__tab {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    min-block-size: var(--target-min);
    min-inline-size: 0;
    padding: var(--space-1) var(--space-2);
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-text-muted);
    font: inherit;
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    cursor: pointer;
    overflow-wrap: anywhere;
  }

  .comprehension__tab[aria-selected='true'] {
    border-color: var(--color-border);
    background: var(--color-bg);
    color: var(--color-text);
    box-shadow: var(--shadow-card);
  }

  .comprehension__tab:hover {
    color: var(--color-text);
  }

  .comprehension__tab:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .comprehension__tab-check {
    color: var(--color-success);
    font-weight: var(--font-weight-bold);
  }

  .comprehension__question {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .comprehension__exam-label {
    align-self: flex-start;
    margin: 0;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .comprehension__stem {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .comprehension__stem:focus-visible,
  .comprehension__feedback:focus-visible,
  .comprehension__h3:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .comprehension__note {
    margin: 0;
    padding: var(--space-2) var(--space-3);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-sm);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .comprehension__options {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .comprehension__option {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-block-size: var(--target-min);
    min-inline-size: 0;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    cursor: pointer;
  }

  .comprehension__option:has(input:checked) {
    border-width: var(--border-width-strong);
    border-color: var(--color-primary);
  }

  .comprehension__option:has(input:focus-visible) {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .comprehension__options:disabled .comprehension__option {
    cursor: default;
  }

  .comprehension__radio {
    flex: none;
    inline-size: 1.25rem;
    block-size: 1.25rem;
    margin: 0;
    accent-color: var(--color-primary);
  }

  .comprehension__option-text {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .comprehension__label {
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .comprehension__textarea {
    inline-size: 100%;
    min-block-size: 7rem;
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

  .comprehension__textarea:disabled {
    background: var(--color-surface-alt);
    color: var(--color-text);
    opacity: 1;
    resize: none;
  }

  .comprehension__textarea:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .comprehension__hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .comprehension__reorder {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
    min-inline-size: 0;
  }

  .comprehension__paragraph {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .comprehension__paragraph-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .comprehension__paragraph-number {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .comprehension__move-actions {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }

  .comprehension__paragraph-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .comprehension__answer-form {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .comprehension__feedback {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .comprehension__feedback[data-verdict='correct'] {
    border-inline-start-color: var(--color-success);
  }

  .comprehension__feedback[data-verdict='incorrect'] {
    border-inline-start-color: var(--color-danger);
  }

  .comprehension__feedback[data-verdict='partial'] {
    border-inline-start-color: var(--color-primary);
  }

  .comprehension__verdict {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .comprehension__explanation {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .comprehension__critical-block {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .comprehension__correct-order {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding-inline-start: var(--space-4);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .comprehension__why-panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .comprehension__evidence,
  .comprehension__why-explanation {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .comprehension__evidence-item {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .comprehension__evidence-item :global(mark) {
    padding-inline: var(--space-1);
    border-radius: var(--radius-sm);
    background: var(--color-primary-soft);
    color: var(--color-text);
  }

  .comprehension__strategy {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .comprehension__nav {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  @media (max-width: 30rem) {
    .comprehension__tabs {
      grid-auto-flow: row;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (min-width: 48rem) {
    .comprehension__tabs {
      grid-auto-columns: minmax(0, 1fr);
    }
  }
</style>

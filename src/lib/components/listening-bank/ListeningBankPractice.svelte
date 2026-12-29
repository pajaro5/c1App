<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import ReviewPlayer from '$lib/components/audio/ReviewPlayer.svelte';
  import ReaderCaptureTriage from '$lib/components/reader/ReaderCaptureTriage.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import { listeningTokens, type ListeningToken } from '$lib/shared/listening-words';
  import type { TriageUpdateFields } from '$lib/client/triage';
  import type {
    ListeningBankExtractView,
    ListeningBankFinishView,
    ListeningBankMatchingFeedback,
    ListeningBankMatchingFeedbackSlot,
    ListeningBankMatchingTask,
    ListeningBankSavedWord,
    ListeningBankSingleFeedback,
    ListeningBankSingleQuestion
  } from '$lib/shared/listening-bank';

  // H-801 · Listening auténtico (C-12): preguntas visibles antes de escuchar;
  // audio con Play/Pause y máximo `plays` reproducciones nuevas (el contador es
  // cliente y se reinicia al recargar; no hay estado de sesión en servidor);
  // corrección, explicación si existe (Part 4 no la trae), transcripción y
  // captura de palabras tras entregar (reutiliza H-314/H-303).
  let { extract }: { extract: ListeningBankExtractView } = $props();

  const c = copy.listeningBank;
  const singleQuestions = $derived(
    extract.questions.filter((q): q is ListeningBankSingleQuestion => q.kind === 'single')
  );
  const matchingTasks = $derived(
    extract.questions.filter((q): q is ListeningBankMatchingTask => q.kind === 'matching')
  );

  let attemptId = $state('');
  let selected = $state<Record<string, string>>({});
  let submitting = $state(false);
  let error = $state<string | null>(null);
  let finishView = $state<ListeningBankFinishView | null>(null);
  let savedWords = $state<ListeningBankSavedWord[]>([]);
  let playsLeft = $state(untrack(() => extract.plays));
  let audioError = $state<string | null>(null);
  let retryToken = $state(0);
  let activeWord = $state<{
    turnIndex: number;
    word: string;
    start: number;
    end: number;
    sentence: string;
  } | null>(null);
  let lookupState = $state<'loading' | 'ready' | 'error'>('loading');
  let lookupGloss = $state<string | null>(null);
  let lookupSeq = 0;
  let wordSaving = $state(false);
  let wordError = $state<string | null>(null);
  let wordStatus = $state<string | null>(null);
  let triageSavingId = $state<string | null>(null);
  let triageErrorId = $state<string | null>(null);

  const singleFeedback = $derived.by(() => {
    const map: Record<string, ListeningBankSingleFeedback> = {};
    for (const feedback of finishView?.feedback ?? []) {
      if (feedback.kind === 'single') map[feedback.id] = feedback;
    }
    return map;
  });
  const matchingFeedback = $derived.by(() => {
    const map: Record<string, ListeningBankMatchingFeedback> = {};
    for (const feedback of finishView?.feedback ?? []) {
      if (feedback.kind === 'matching') map[feedback.id] = feedback;
    }
    return map;
  });

  const allAnswered = $derived(
    singleQuestions.every((q) => selected[q.id] !== undefined) &&
      matchingTasks.every((task) => task.slots.every((slot) => selected[slot.id] !== undefined))
  );
  const totalCount = $derived(
    singleQuestions.length + matchingTasks.reduce((total, task) => total + task.slots.length, 0)
  );
  const answeredCount = $derived(
    singleQuestions.filter((q) => selected[q.id] !== undefined).length +
      matchingTasks.reduce(
        (total, task) =>
          total + task.slots.filter((slot) => selected[slot.id] !== undefined).length,
        0
      )
  );

  function slotFeedbackFor(
    taskId: string,
    slotId: string
  ): ListeningBankMatchingFeedbackSlot | undefined {
    return matchingFeedback[taskId]?.slots.find((entry) => entry.id === slotId);
  }

  onMount(() => {
    attemptId = crypto.randomUUID();
  });

  function focusById(id: string): void {
    void tick().then(() => {
      document.getElementById(id)?.focus();
    });
  }

  function optionLetter(index: number): string {
    return String.fromCharCode(65 + index);
  }

  function setAnswer(id: string, value: string): void {
    if (finishView) return;
    selected = { ...selected, [id]: value };
    if (error) error = null;
  }

  function buildAnswers(): Record<string, string> {
    const answers: Record<string, string> = {};
    for (const question of singleQuestions) {
      answers[question.id] = selected[question.id] ?? '';
    }
    for (const task of matchingTasks) {
      for (const slot of task.slots) {
        answers[slot.id] = selected[slot.id] ?? '';
      }
    }
    return answers;
  }

  async function postAction(
    action: 'finish' | 'save-word' | 'triage',
    fields: Record<string, string>
  ): Promise<{ ok: boolean; data: Record<string, unknown>; error: string | null }> {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) body.set(key, value);
    try {
      const response = await fetch(`?/${action}`, {
        method: 'POST',
        body,
        headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
      });
      const payload = (await response.json().catch(() => null)) as
        | { type?: string; data?: Record<string, unknown> }
        | null;
      if (payload?.type === 'success') return { ok: true, data: payload.data ?? {}, error: null };
      const errorCode =
        typeof payload?.data?.error === 'string' ? payload.data.error : 'error';
      return { ok: false, data: payload?.data ?? {}, error: errorCode };
    } catch {
      return { ok: false, data: {}, error: 'network' };
    }
  }

  async function submit(): Promise<void> {
    if (submitting || finishView) return;
    if (!attemptId) return;
    if (!allAnswered) {
      error = c.mustAnswerAll;
      focusById('listening-bank-error');
      return;
    }
    submitting = true;
    error = null;
    const outcome = await postAction('finish', {
      attemptId,
      answers: JSON.stringify(buildAnswers())
    });
    submitting = false;
    if (!outcome.ok) {
      error = outcome.error === 'invalid_answers' ? c.errors.invalidAnswers : c.errors.submit;
      focusById('listening-bank-error');
      return;
    }
    finishView = outcome.data as unknown as ListeningBankFinishView;
    savedWords = finishView.savedWords;
    audioError = null;
    await tick();
    focusById('listening-bank-results-title');
  }

  function handleAudioError(): void {
    audioError = c.errors.audio;
    focusById('listening-bank-audio-error');
  }

  function retryAudio(): void {
    audioError = null;
    retryToken += 1;
  }

  async function selectWord(
    turnIndex: number,
    token: ListeningToken,
    sentence: string
  ): Promise<void> {
    const seq = ++lookupSeq;
    activeWord = {
      turnIndex,
      word: token.text,
      start: token.start,
      end: token.end,
      sentence
    };
    lookupGloss = null;
    lookupState = 'loading';
    wordError = null;
    wordStatus = null;
    focusById('listening-bank-word-panel');
    try {
      const response = await fetch('/api/v1/reading/gloss', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ selection: token.text })
      });
      if (!response.ok) throw new Error('gloss');
      const data = (await response.json()) as { gloss?: unknown };
      if (seq !== lookupSeq) return;
      lookupGloss =
        typeof data.gloss === 'string' && data.gloss.trim().length > 0 ? data.gloss.trim() : null;
      lookupState = 'ready';
    } catch {
      if (seq !== lookupSeq) return;
      lookupGloss = null;
      lookupState = 'error';
    }
  }

  function closeWord(): void {
    lookupSeq += 1;
    activeWord = null;
    lookupGloss = null;
    lookupState = 'loading';
    wordError = null;
    wordSaving = false;
  }

  async function saveWord(): Promise<void> {
    if (!activeWord || wordSaving) return;
    const current = activeWord;
    wordSaving = true;
    wordError = null;
    const outcome = await postAction('save-word', {
      turnIndex: String(current.turnIndex),
      start: String(current.start),
      end: String(current.end)
    });
    wordSaving = false;
    if (!outcome.ok) {
      wordError = c.errors.saveWord;
      focusById('listening-bank-word-error');
      return;
    }
    const capture = outcome.data.capture as ListeningBankSavedWord | undefined;
    if (capture) {
      savedWords = [...savedWords.filter((word) => word.id !== capture.id), capture];
    }
    lookupSeq += 1;
    activeWord = null;
    wordStatus = c.savedWord;
    await tick();
    focusById('listening-bank-word-status');
  }

  async function triageSavedWord(captureId: string, fields: TriageUpdateFields): Promise<void> {
    if (triageSavingId) return;
    triageSavingId = captureId;
    triageErrorId = null;
    const form: Record<string, string> = { captureId };
    if (fields.triageFinal !== undefined) form.triageFinal = fields.triageFinal;
    if (fields.senseId !== undefined) form.senseId = fields.senseId ?? '';
    if (fields.chunkAccepted !== undefined) {
      form.chunkAccepted = fields.chunkAccepted ? 'true' : 'false';
    }
    const outcome = await postAction('triage', form);
    triageSavingId = null;
    if (!outcome.ok) {
      triageErrorId = captureId;
      return;
    }
    const capture = outcome.data.capture as ListeningBankSavedWord | undefined;
    if (capture) {
      savedWords = savedWords.map((word) => (word.id === capture.id ? capture : word));
    }
  }
</script>

{#snippet singleFeedbackBlock(
  question: ListeningBankSingleQuestion,
  feedback: ListeningBankSingleFeedback
)}
  <div
    class={['lb-feedback', feedback.correct ? 'lb-feedback--correct' : 'lb-feedback--incorrect'].join(
      ' '
    )}
    role="status"
  >
    <p class="lb-feedback__verdict">{feedback.correct ? c.correct : c.incorrect}</p>
    {#if !feedback.correct}
      <p class="lb-feedback__answer">
        {formatMessage(c.correctAnswer, {
          letter: optionLetter(feedback.correctIndex),
          text: question.options[feedback.correctIndex] ?? ''
        })}
      </p>
    {/if}
    {#if feedback.explanation}
      <p class="lb-feedback__explanation">
        <strong>{c.explanation}</strong> {feedback.explanation}
      </p>
    {/if}
  </div>
{/snippet}

{#snippet matchingSlotFeedbackBlock(
  task: ListeningBankMatchingTask,
  slotFeedback: ListeningBankMatchingFeedbackSlot
)}
  <p
    class={[
      'lb-feedback__slot',
      slotFeedback.correct ? 'lb-feedback__slot--correct' : 'lb-feedback__slot--incorrect'
    ]
      .filter(Boolean)
      .join(' ')}
    role="status"
  >
    {slotFeedback.correct ? c.correct : c.incorrect}
    {#if !slotFeedback.correct}
      — {formatMessage(c.correctAnswer, {
        letter: optionLetter(slotFeedback.correctIndex),
        text: task.options[slotFeedback.correctIndex] ?? ''
      })}
    {/if}
  </p>
{/snippet}

<svelte:head>
  <title>{c.pageTitle}</title>
</svelte:head>

<AppShell variant="learner" wide="reading">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbar()}
    <Link id="listening-bank-back" href={resolve('/app/practice/listening')} standalone>
      {c.back}
    </Link>
  {/snippet}

  <div
    class="lb-practice tone-listening"
    id="listening-bank-practice"
    data-extract={extract.id}
    data-part={extract.part}
    data-state={finishView ? 'done' : 'practising'}
    data-plays-left={playsLeft}
  >
    <header class="lb-practice__header">
      <div class="lb-practice__eyebrow-row">
        <p class="lb-practice__eyebrow">{c.eyebrow}</p>
        <ExamTag label={formatMessage(c.examLabel, { part: extract.part })} />
      </div>
      <h1 class="lb-practice__title" id="listening-bank-title" tabindex="-1">{c.indexTitle}</h1>
      <p class="lb-practice__context" id="listening-bank-context">{extract.context}</p>
    </header>

    <section
      class="lb-practice__card"
      id="listening-bank-questions"
      aria-labelledby="listening-bank-questions-title"
    >
      <div class="lb-practice__section-head">
        <h2 class="lb-practice__h2" id="listening-bank-questions-title">{c.questionsTitle}</h2>
        <p class="lb-practice__hint">{c.questionsHint}</p>
      </div>

      {#each singleQuestions as question, questionIndex (question.id)}
        <fieldset
          class="lb-practice__question"
          id={`listening-bank-question-${question.id}`}
          data-question-id={question.id}
        >
          <legend class="lb-practice__legend">
            {formatMessage(c.questionLabel, { n: questionIndex + 1 })}
          </legend>
          <p class="lb-practice__prompt" id={`lb-prompt-${question.id}`}>{question.prompt}</p>
          <p class="lb-practice__answer-label">{c.singleAnswerLabel}</p>
          <div class="lb-practice__options">
            {#each question.options as option, optionIndex (optionIndex)}
              <label
                class={[
                  'lb-option',
                  selected[question.id] === String(optionIndex) ? 'lb-option--selected' : ''
                ]
                  .filter(Boolean)
                  .join(' ')}
                for={`lb-option-${question.id}-${optionIndex}`}
              >
                <input
                  id={`lb-option-${question.id}-${optionIndex}`}
                  type="radio"
                  name={`lb-question-${question.id}`}
                  value={String(optionIndex)}
                  checked={selected[question.id] === String(optionIndex)}
                  disabled={Boolean(finishView)}
                  onchange={() => setAnswer(question.id, String(optionIndex))}
                />
                <span class="lb-option__letter" aria-hidden="true">{optionLetter(optionIndex)}</span>
                <span class="lb-option__text">{option}</span>
              </label>
            {/each}
          </div>
          {#if singleFeedback[question.id]}
            {@render singleFeedbackBlock(question, singleFeedback[question.id])}
          {/if}
        </fieldset>
      {/each}

      {#each matchingTasks as task, taskIndex (task.id)}
        <fieldset
          class="lb-practice__question"
          id={`listening-bank-task-${task.id}`}
          data-task-id={task.id}
        >
          <legend class="lb-practice__legend">
            {formatMessage(c.taskLabel, { n: taskIndex + 1 })}
          </legend>
          <p class="lb-practice__prompt">{task.prompt}</p>
          <p class="lb-practice__answer-label">{c.matchingAnswerLabel}</p>
          <ul class="lb-practice__option-list">
            {#each task.options as option, optionIndex (optionIndex)}
              <li><span class="lb-option__letter" aria-hidden="true">{optionLetter(optionIndex)}</span> {option}</li>
            {/each}
          </ul>
          <div class="lb-practice__slots">
            {#each task.slots as slot, slotIndex (slot.id)}
              <div class="lb-slot" data-slot-id={slot.id}>
                <label class="lb-slot__label" for={`lb-slot-${slot.id}`}>
                  {formatMessage(c.speaker, { n: Number(slot.label) || slotIndex + 1 })}
                </label>
                <select
                  id={`lb-slot-${slot.id}`}
                  class="lb-slot__select"
                  value={selected[slot.id] ?? ''}
                  disabled={Boolean(finishView)}
                  onchange={(event) => setAnswer(slot.id, event.currentTarget.value)}
                >
                  <option value="">—</option>
                  {#each task.options as option, optionIndex (optionIndex)}
                    <option value={String(optionIndex)}>{optionLetter(optionIndex)} · {option}</option>
                  {/each}
                </select>
                {#if slotFeedbackFor(task.id, slot.id)}
                  {@render matchingSlotFeedbackBlock(task, slotFeedbackFor(task.id, slot.id)!)}
                {/if}
              </div>
            {/each}
          </div>
        </fieldset>
      {/each}
    </section>

    <section
      class="lb-practice__card"
      id="listening-bank-audio"
      aria-labelledby="listening-bank-audio-title"
    >
      <div class="lb-practice__section-head">
        <h2 class="lb-practice__h2" id="listening-bank-audio-title">{c.audioTitle}</h2>
        <p class="lb-practice__hint">{c.audioHint}</p>
      </div>
      <ReviewPlayer
        src={extract.audioUrl}
        extractId={extract.id}
        index={1}
        idPrefix="listening-bank"
        speedIdPrefix="listening-bank-speed"
        storageKey="c1.h801.listeningBankSpeeds"
        retryToken={retryToken}
        labels={c.player}
        maxPlays={extract.plays}
        onPlaysChange={(_used: number, remaining: number) => {
          playsLeft = remaining;
        }}
        onError={handleAudioError}
      />
      <p
        class={['lb-practice__plays', playsLeft === 0 ? 'lb-practice__plays--empty' : '']
          .filter(Boolean)
          .join(' ')}
        id="listening-bank-plays"
        role="status"
        aria-live="polite"
      >
        {#if playsLeft === 0}
          {c.noPlaysLeft}. {c.noPlaysHint}
        {:else if playsLeft === 1}
          {c.onePlayLeft}
        {:else}
          {formatMessage(c.playsLeft, { n: playsLeft })}
        {/if}
      </p>
      {#if audioError}
        <div class="lb-practice__error" id="listening-bank-audio-error" role="alert" tabindex="-1">
          <Alert tone="error">{audioError}</Alert>
        </div>
        <div class="lb-practice__actions">
          <Button
            id="listening-bank-audio-retry"
            type="button"
            variant="secondary"
            onclick={retryAudio}
          >
            {c.tryAgain}
          </Button>
        </div>
      {/if}
    </section>

    {#if !finishView}
      <div class="lb-practice__submit">
        {#if error}
          <div class="lb-practice__error" id="listening-bank-error" role="alert" tabindex="-1">
            <Alert tone="error">{error}</Alert>
          </div>
        {/if}
        <p class="lb-practice__progress" role="status">
          {answeredCount} / {totalCount}
        </p>
        <Button
          id="listening-bank-submit"
          type="button"
          loading={submitting}
          disabled={!attemptId || submitting}
          onclick={() => void submit()}
        >
          {submitting ? c.submitting : c.submit}
        </Button>
        <p class="lb-practice__hint">{c.submitHint}</p>
      </div>
    {:else}
      <section
        class="lb-practice__card lb-practice__results"
        id="listening-bank-results"
        aria-labelledby="listening-bank-results-title"
      >
        <header class="lb-practice__section-head">
          <h2 class="lb-practice__h2" id="listening-bank-results-title" tabindex="-1">
            {c.feedbackTitle}
          </h2>
          <p class="lb-practice__summary" role="status">
            {formatMessage(c.summary, {
              correct: finishView.correctCount,
              total: finishView.totalCount
            })}
          </p>
        </header>

        <div class="lb-practice__transcript" id="listening-bank-transcript">
          <h3 class="lb-practice__h3" id="listening-bank-transcript-title">{c.transcriptTitle}</h3>
          <p class="lb-practice__hint">{c.captureHint}</p>
          {#each finishView.transcript as turn, turnIndex (turnIndex)}
            <p class="lb-turn" data-turn data-speaker={turn.speaker}>
              <strong class="lb-turn__speaker">{turn.name ?? turn.speaker}</strong>
              <span>
                {#each listeningTokens(turn.text) as token (token.start)}
                  {#if token.word}
                    <button
                      type="button"
                      class={[
                        'lb-word',
                        activeWord?.turnIndex === turnIndex && activeWord?.start === token.start
                          ? 'lb-word--active'
                          : ''
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      data-word
                      onclick={() => void selectWord(turnIndex, token, turn.text)}
                    >{token.text}</button>
                  {:else}{token.text}{/if}
                {/each}
              </span>
            </p>
          {/each}
        </div>

        {#if activeWord}
          <section
            class="lb-word-panel"
            id="listening-bank-word-panel"
            aria-labelledby="listening-bank-word-title"
            tabindex="-1"
          >
            <div class="lb-word-panel__head">
              <h3 class="lb-practice__h3" id="listening-bank-word-title">{c.wordPanelTitle}</h3>
              <Button id="listening-bank-word-close" type="button" variant="ghost" onclick={closeWord}>
                {c.closeWord}
              </Button>
            </div>
            <p class="lb-word-panel__word" id="listening-bank-word-selection">{activeWord.word}</p>
            {#if lookupState === 'loading'}
              <p class="lb-practice__hint" role="status">{c.wordGlossLoading}</p>
            {:else if lookupGloss}
              <p class="lb-word-panel__gloss">{lookupGloss}</p>
            {:else}
              <p class="lb-practice__hint">{c.glossUnavailable}</p>
            {/if}
            <p class="lb-word-panel__context">
              {activeWord.sentence.slice(0, activeWord.start)}<strong>{activeWord.sentence.slice(
                  activeWord.start,
                  activeWord.end
                )}</strong>{activeWord.sentence.slice(activeWord.end)}
            </p>
            {#if wordError}
              <div id="listening-bank-word-error" role="alert" tabindex="-1">
                <Alert tone="error">{wordError}</Alert>
              </div>
            {/if}
            <div class="lb-practice__actions">
              <Button
                id="listening-bank-save-word"
                type="button"
                loading={wordSaving}
                disabled={wordSaving}
                onclick={() => void saveWord()}
              >
                {wordSaving ? c.savingWord : c.saveWord}
              </Button>
            </div>
          </section>
        {/if}

        <p
          class="lb-practice__hint"
          id="listening-bank-word-status"
          role="status"
          aria-live="polite"
          tabindex="-1"
        >
          {wordStatus ?? ''}
        </p>

        <section class="lb-practice__saved" aria-labelledby="listening-bank-saved-title">
          <h3 class="lb-practice__h3" id="listening-bank-saved-title">{c.savedWordsTitle}</h3>
          {#if savedWords.length === 0}
            <p class="lb-practice__hint">{c.savedWordsHint}</p>
          {:else}
            {#each savedWords as word (word.id)}
              <article
                class="lb-saved-word"
                data-saved-word
                data-capture-id={word.id}
                data-capture-status={word.status ?? ''}
              >
                <p class="lb-saved-word__selection">{word.selection}</p>
                <p class="lb-practice__hint">{word.gloss ?? c.glossUnavailable}</p>
                <ReaderCaptureTriage
                  capture={word}
                  overload={Boolean(word.overloadWarning)}
                  saving={triageSavingId === word.id}
                  error={triageErrorId === word.id ? c.triageError : null}
                  onSend={(fields: TriageUpdateFields) => void triageSavedWord(word.id, fields)}
                />
              </article>
            {/each}
          {/if}
        </section>

        <div class="lb-practice__next">
          <LinkButton id="listening-bank-back-index" href={resolve('/app/practice/listening')} variant="secondary">
            {c.backToIndex}
          </LinkButton>
          {#if finishView.nextId}
            <LinkButton
              id="listening-bank-next"
              href={resolve('/app/practice/listening/[extractId]', {
                extractId: finishView.nextId
              })}
            >
              {c.next}
            </LinkButton>
          {/if}
        </div>
      </section>
    {/if}
  </div>
</AppShell>

<style>
  .lb-practice {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    inline-size: 100%;
    max-inline-size: 48rem;
    min-inline-size: 0;
    padding-block-end: var(--space-6);
  }
  .lb-practice__header {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }
  .lb-practice__eyebrow-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .lb-practice__eyebrow {
    margin: 0;
    color: var(--skill-accent-strong, var(--color-text));
    font-size: var(--text-sm);
    font-weight: var(--font-weight-bold);
  }
  .lb-practice__title {
    margin: 0;
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }
  .lb-practice__context {
    margin: 0;
    color: var(--color-text-muted);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }
  .lb-practice__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }
  .lb-practice__section-head {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .lb-practice__h2 {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }
  .lb-practice__h3 {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }
  .lb-practice__hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }
  .lb-practice__question {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: var(--space-4) 0 0;
    border: 0;
    border-top: var(--border-width) solid var(--color-border);
    min-inline-size: 0;
  }
  .lb-practice__legend {
    padding: 0;
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    color: var(--color-text-muted);
  }
  .lb-practice__prompt {
    margin: 0;
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }
  .lb-practice__answer-label {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--color-text-muted);
    font-weight: var(--font-weight-semibold);
  }
  .lb-practice__options {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2);
  }
  .lb-option {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .lb-option--selected {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
  }
  .lb-option input {
    inline-size: 1.15rem;
    block-size: 1.15rem;
    margin-block-start: 0.2rem;
    accent-color: var(--color-primary);
    flex: 0 0 auto;
  }
  .lb-option:focus-within {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
  }
  .lb-option__letter {
    font-weight: var(--font-weight-bold);
    color: var(--color-primary-strong);
  }
  .lb-practice__option-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
  .lb-practice__option-list li {
    overflow-wrap: anywhere;
  }
  .lb-practice__slots {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .lb-slot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .lb-slot__label {
    min-inline-size: 7rem;
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }
  .lb-slot__select {
    min-block-size: var(--target-min);
    min-inline-size: 4.5rem;
    padding: var(--space-1) var(--space-2);
    border: var(--border-width) solid var(--color-border-control, var(--color-border));
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
  }
  .lb-feedback {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }
  .lb-feedback--correct {
    border-inline-start: 4px solid var(--color-success, var(--color-primary));
  }
  .lb-feedback--incorrect {
    border-inline-start: 4px solid var(--color-danger, var(--color-text));
  }
  .lb-feedback__verdict {
    margin: 0;
    font-weight: var(--font-weight-semibold);
  }
  .lb-feedback__answer,
  .lb-feedback__explanation {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .lb-feedback__slot {
    margin: 0;
    font-size: var(--text-sm);
    flex: 1 1 100%;
  }
  .lb-feedback__slot--correct {
    color: var(--color-success, var(--color-primary-strong));
  }
  .lb-feedback__slot--incorrect {
    color: var(--color-danger, var(--color-text));
  }
  .lb-practice__plays {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    color: var(--color-text-muted);
  }
  .lb-practice__plays--empty {
    color: var(--color-text);
  }
  .lb-practice__error {
    min-inline-size: 0;
  }
  .lb-practice__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .lb-practice__submit {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    align-items: flex-start;
  }
  .lb-practice__progress {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--color-text-muted);
  }
  .lb-practice__summary {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
  }
  .lb-practice__transcript {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }
  .lb-turn {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }
  .lb-turn__speaker {
    font-size: var(--text-sm);
    color: var(--color-text-muted);
  }
  .lb-word {
    display: inline;
    min-block-size: 0;
    margin: 0;
    padding: 0 1px;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: inherit;
    font: inherit;
    line-height: inherit;
    text-decoration: underline;
    text-decoration-style: dotted;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .lb-word:hover {
    background: var(--color-primary-soft);
  }
  .lb-word--active {
    background: var(--color-primary-soft);
    outline: 2px solid var(--color-primary);
  }
  .lb-word:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: 2px;
  }
  .lb-word-panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: 2px solid var(--color-primary);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }
  .lb-word-panel__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .lb-word-panel__word {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
  }
  .lb-word-panel__gloss {
    margin: 0;
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }
  .lb-word-panel__context {
    margin: 0;
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }
  .lb-practice__saved {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding-block-start: var(--space-3);
    border-top: var(--border-width) solid var(--color-border);
  }
  .lb-saved-word {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    min-inline-size: 0;
  }
  .lb-saved-word__selection {
    margin: 0;
    font-weight: var(--font-weight-bold);
    font-size: var(--text-md);
  }
  .lb-practice__next {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--space-3);
    padding-block-start: var(--space-3);
    border-top: var(--border-width) solid var(--color-border);
  }
  .lb-practice__title:focus-visible,
  .lb-practice__h2:focus-visible,
  .lb-word-panel:focus-visible,
  .lb-practice__hint:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }
  @media (max-width: 36rem) {
    .lb-practice__options,
    .lb-practice__option-list {
      grid-template-columns: 1fr;
    }
    .lb-slot__label {
      min-inline-size: 0;
      flex: 1 1 100%;
    }
  }
</style>

<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { deserialize } from '$app/forms';
  import type { SubmitFunction } from '@sveltejs/kit';
  import ReviewPlayer from '$lib/components/audio/ReviewPlayer.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import TextField from '$lib/components/ui/TextField.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import type {
    ListeningPracticeData,
    ListeningPracticeTurnView,
    ListeningReflectionFeedback,
    ListeningReflectionRound,
    ListeningReflectionState
  } from './types';

  // H-321 · práctica de Listening de una tarea guiada (H-108) en
  // `/app/listening/[taskId]`: audio local (reutiliza ReviewPlayer de H-401/
  // H-313, con Play/Pause, barra y velocidad), las dos preguntas visibles
  // desde el inicio (como H-401), corrección al responder cada una y
  // transcripción al terminar ambas. Las claves y el guion no están en el
  // load; llegan por `?/check` y `?/finish`. La reflexión final registra la
  // tarea guiada con `?/done` (H-108); no crea Attempts de evaluación.
  let { data }: { data: ListeningPracticeData } = $props();

  const c = copy.listeningPractice;
  const task = $derived(data.task);
  const extract = $derived(data.extract);
  const questions = $derived(data.questions ?? []);
  const playerLabels = c.player;

  interface CheckFeedback {
    correct: boolean;
    /** Solo choice (Part 1/3). */
    correctIndex?: number;
    correctLetter?: string;
    /** Solo gap (Part 2): texto canónico devuelto tras responder. */
    correctAnswer?: string;
    explanation: string;
  }

  let selected = $state<Record<string, string>>({});
  let results = $state<Record<string, CheckFeedback>>({});
  let checkingId = $state<string | null>(null);
  let finishing = $state(false);
  let error = $state<string | null>(null);
  let errorKind = $state<'check' | 'finish' | null>(null);
  let audioError = $state<string | null>(null);
  let retryToken = $state(0);
  // svelte-ignore state_referenced_locally
  let reflection = $state(data.task.reflection ?? '');
  let reflectionError = $state<string | null>(null);
  let reflectionPending = $state(false);
  let transcript = $state<ListeningPracticeTurnView[] | null>(untrack(() => data.transcript ?? null));

  // Nota DEV 42 · feedback con IA de la reflexión (H-321/CU-61). El feedback
  // vive solo en esta pantalla; la reflexión guardada sigue siendo la de Done.
  let reflectionState = $state<ListeningReflectionState>(
    untrack(() => (data.reflectionAiAvailable ? 'idle' : 'consent'))
  );
  let reflectionFeedback = $state<ListeningReflectionFeedback | null>(null);
  let reflectionAiError = $state<string | null>(null);
  let rewrite = $state('');
  let rewriteError = $state<string | null>(null);
  let round = $state<ListeningReflectionRound>(1);
  let pendingRound = $state<ListeningReflectionRound>(1);
  let failedRound = $state<ListeningReflectionRound>(1);
  let firstReflection = $state('');
  const reflectionChecking = $derived(reflectionState === 'checking');
  const reflectionVerdictLabels = c.reflectionVerdicts as Record<string, string>;
  const reflectionVerdictLabel = $derived(
    reflectionFeedback
      ? (reflectionVerdictLabels[reflectionFeedback.verdict] ?? reflectionFeedback.verdict)
      : ''
  );
  // Volver a esta misma pantalla tras conceder `llm_transfer` (H-306/H-501).
  const consentHref = $derived(
    `${resolve('/consent/llm')}?returnTo=${encodeURIComponent(page.url.pathname + page.url.search)}`
  );

  const transcriptUnlocked = $derived(transcript !== null);
  const reflectionVisible = $derived(transcript !== null || task.done);
  const allAnswered = $derived(
    questions.length > 0 && questions.every((question) => Boolean(results[question.id]))
  );
  const questionRows = $derived(
    questions.map((question, questionIndex) => ({
      id: question.id,
      kind: question.kind,
      prompt: question.prompt,
      questionIndex,
      feedback: results[question.id],
      gapParts: question.kind === 'gap' ? question.prompt.split(/_{3,}/) : [],
      options:
        question.kind === 'choice'
          ? question.options.map((text, optionIndex) => ({
              text,
              optionIndex,
              letter: optionLetter(optionIndex),
              id: `listening-practice-option-${question.id}-${optionIndex}`
            }))
          : []
    }))
  );
  const MAX_LENGTH = 280;

  function focusById(id: string): void {
    void tick().then(() => {
      document.getElementById(id)?.focus();
    });
  }

  function showError(message: string, kind: 'check' | 'finish' | null): void {
    error = message;
    errorKind = kind;
    focusById('listening-practice-error');
  }

  async function postAction(
    name: 'check' | 'finish',
    fields: Record<string, string>
  ): Promise<{ ok: boolean; data: Record<string, unknown> }> {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) body.set(key, value);
    try {
      const response = await fetch(`?/${name}`, {
        method: 'POST',
        body,
        headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
      });
      const result = deserialize(await response.text());
      if (result.type === 'success') {
        return { ok: true, data: result.data ?? {} };
      }
      const failure = result.type === 'failure' ? result.data : undefined;
      return { ok: false, data: failure ?? {} };
    } catch {
      return { ok: false, data: {} };
    }
  }

  async function finishPractice(): Promise<void> {
    if (finishing || transcript !== null) return;
    const answers: Record<string, string> = {};
    for (const question of questions) {
      const value = selected[question.id];
      if (value === undefined) {
        showError(c.errors.finish, 'finish');
        return;
      }
      answers[question.id] = value;
    }
    finishing = true;
    error = null;
    errorKind = null;
    const outcome = await postAction('finish', { answers: JSON.stringify(answers) });
    finishing = false;
    const raw = outcome.data.transcript;
    if (!outcome.ok || !Array.isArray(raw)) {
      showError(c.errors.finish, 'finish');
      return;
    }
    transcript = raw as ListeningPracticeTurnView[];
    await tick();
    document.getElementById('listening-practice-transcript-title')?.focus();
  }

  async function checkQuestion(questionId: string): Promise<void> {
    if (checkingId !== null || finishing || results[questionId]) return;
    const question = questions.find((item) => item.id === questionId);
    if (!question) return;
    const picked = selected[questionId];
    if (question.kind === 'gap' ? !picked || picked.trim() === '' : picked === undefined) {
      showError(question.kind === 'gap' ? c.errors.gapRequired : c.errors.choose, 'check');
      return;
    }
    checkingId = questionId;
    error = null;
    errorKind = null;
    const outcome = await postAction(
      'check',
      question.kind === 'gap'
        ? { itemId: questionId, answer: picked ?? '' }
        : { itemId: questionId, option: picked ?? '' }
    );
    checkingId = null;
    if (question.kind === 'gap') {
      if (
        !outcome.ok ||
        typeof outcome.data.correct !== 'boolean' ||
        typeof outcome.data.correctAnswer !== 'string'
      ) {
        showError(c.errors.check, 'check');
        return;
      }
      const feedback: CheckFeedback = {
        correct: outcome.data.correct,
        correctAnswer: outcome.data.correctAnswer,
        explanation: typeof outcome.data.explanation === 'string' ? outcome.data.explanation : ''
      };
      const next = { ...results, [questionId]: feedback };
      results = next;
      if (questions.every((item) => Boolean(next[item.id]))) {
        await finishPractice();
      } else {
        focusById(`listening-practice-gap-feedback-${questionId}`);
      }
      return;
    }
    if (
      !outcome.ok ||
      typeof outcome.data.correct !== 'boolean' ||
      typeof outcome.data.correctIndex !== 'number'
    ) {
      showError(c.errors.check, 'check');
      return;
    }
    const feedback: CheckFeedback = {
      correct: outcome.data.correct,
      correctIndex: Math.max(0, Math.min(3, outcome.data.correctIndex)),
      correctLetter:
        typeof outcome.data.correctLetter === 'string'
          ? outcome.data.correctLetter
          : String.fromCharCode(65 + outcome.data.correctIndex),
      explanation: typeof outcome.data.explanation === 'string' ? outcome.data.explanation : ''
    };
    const next = { ...results, [questionId]: feedback };
    results = next;
    if (questions.every((item) => Boolean(next[item.id]))) {
      await finishPractice();
    }
  }

  function handleAudioError(): void {
    audioError = c.errors.audio;
    focusById('listening-practice-audio-error');
  }

  function retryAudio(): void {
    audioError = null;
    retryToken += 1;
    focusById(`listening-practice-play-${extract.id}`);
  }

  function singleLine(raw: string): string {
    return raw.replace(/[\r\n]+/g, ' ');
  }

  function reflectionErrorText(code: string | null): string {
    switch (code) {
      case 'reflection_required':
        return c.errors.reflectionRequired;
      case 'reflection_too_long':
        return c.errors.reflectionTooLong;
      case 'invalid_task':
        return c.errors.invalidTask;
      case 'forbidden':
        return c.errors.generic;
      default:
        return c.errors.generic;
    }
  }

  function doneAnswer(): string {
    return round === 2 ? singleLine(rewrite).trim() : singleLine(reflection).trim();
  }

  function answerProblem(value: string): string | null {
    if (value === '') return c.errors.reflectionRequired;
    if (value.length > MAX_LENGTH) return c.errors.reflectionTooLong;
    return null;
  }

  function reflectionInputTarget(): string {
    return round === 2 ? 'listening-practice-reflection-rewrite' : 'listening-practice-reflection';
  }

  function handleReflectionInput(): void {
    if (reflectionError) reflectionError = null;
    if (reflectionState === 'checking') return;
    // Editar la respuesta invalida el comentario anterior; el siguiente Check
    // vuelve a empezar por la ronda 1.
    if (
      reflectionState === 'feedback' ||
      reflectionState === 'rewriting' ||
      reflectionState === 'failed'
    ) {
      reflectionState = data.reflectionAiAvailable ? 'idle' : 'consent';
      reflectionFeedback = null;
      reflectionAiError = null;
      rewrite = '';
      rewriteError = null;
      firstReflection = '';
      round = 1;
      failedRound = 1;
    }
  }

  function handleRewriteInput(): void {
    if (rewriteError) rewriteError = null;
  }

  async function postReflectionAction(fields: Record<string, string>): Promise<{
    ok: boolean;
    data: Record<string, unknown>;
  }> {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) body.set(key, value);
    // Si la tarea aún no está Done, el servidor exige las dos respuestas para
    // validar la transcripción (no se confía en el texto que llegue de vuelta).
    if (!task.done) body.set('answers', JSON.stringify(selected));
    try {
      const response = await fetch('?/reflection-feedback', {
        method: 'POST',
        body,
        headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
      });
      const result = deserialize(await response.text());
      if (result.type === 'success') return { ok: true, data: result.data ?? {} };
      const failure = result.type === 'failure' ? result.data : undefined;
      return { ok: false, data: failure ?? {} };
    } catch {
      return { ok: false, data: {} };
    }
  }

  function feedbackFailureMessage(errorCode: string | null): string {
    switch (errorCode) {
      case 'invalid_task':
        return c.reflectionErrors.invalidTask;
      case 'reflection_required':
        return c.reflectionErrors.required;
      case 'reflection_too_long':
        return c.reflectionErrors.tooLong;
      case 'previous_required':
      case 'previous_too_long':
        return c.reflectionErrors.previousRequired;
      case 'invalid_answers':
        return c.reflectionErrors.invalidAnswers;
      default:
        return c.reflectionFailed;
    }
  }

  function applyReflectionOutcome(
    outcome: { ok: boolean; data: Record<string, unknown> },
    sentRound: ListeningReflectionRound,
    sentAnswer: string
  ): void {
    const raw = outcome.data;
    if (!outcome.ok) {
      failedRound = sentRound;
      reflectionAiError = feedbackFailureMessage(
        typeof raw.error === 'string' ? raw.error : null
      );
      reflectionState = 'failed';
      focusById('listening-practice-reflection-error');
      return;
    }
    if (raw.state === 'consent') {
      reflectionState = 'consent';
      reflectionAiError = null;
      focusById('listening-practice-reflection-consent');
      return;
    }
    const verdict =
      raw.verdict === 'supported' || raw.verdict === 'partly' || raw.verdict === 'not_supported'
        ? raw.verdict
        : null;
    if (
      raw.state !== 'feedback' ||
      verdict === null ||
      typeof raw.strengths !== 'string' ||
      typeof raw.gaps !== 'string' ||
      typeof raw.where !== 'string'
    ) {
      failedRound = sentRound;
      reflectionAiError = c.reflectionFailed;
      reflectionState = 'failed';
      focusById('listening-practice-reflection-error');
      return;
    }
    reflectionFeedback = {
      verdict,
      strengths: raw.strengths,
      gaps: raw.gaps,
      where: raw.where,
      round: sentRound
    };
    reflectionAiError = null;
    if (sentRound === 1) {
      firstReflection = sentAnswer;
      round = 1;
      if (verdict === 'supported') {
        reflectionState = 'feedback';
      } else {
        // La reescritura siempre parte de la respuesta del aprendiz, nunca del
        // texto de la IA; es la única que se ofrece.
        rewrite = sentAnswer;
        rewriteError = null;
        reflectionState = 'rewriting';
        round = 2;
      }
    } else {
      round = 2;
      reflectionState = 'feedback';
    }
    focusById('listening-practice-feedback');
  }

  async function checkReflection(): Promise<void> {
    if (reflectionChecking) return;
    const answer = singleLine(reflection).trim();
    const problem = answerProblem(answer);
    if (problem) {
      reflectionError = problem;
      focusById('listening-practice-reflection');
      return;
    }
    reflectionError = null;
    reflectionAiError = null;
    pendingRound = 1;
    round = 1;
    if (!data.reflectionAiAvailable) {
      reflectionState = 'consent';
      return;
    }
    reflectionState = 'checking';
    reflectionFeedback = null;
    const outcome = await postReflectionAction({ reflection: answer, round: '1' });
    if (singleLine(reflection).trim() !== answer) {
      reflectionState = data.reflectionAiAvailable ? 'idle' : 'consent';
      return;
    }
    applyReflectionOutcome(outcome, 1, answer);
  }

  async function checkRewrite(): Promise<void> {
    if (reflectionChecking) return;
    const answer = singleLine(rewrite).trim();
    const problem = answerProblem(answer);
    if (problem) {
      rewriteError = problem;
      focusById('listening-practice-reflection-rewrite');
      return;
    }
    const previous = firstReflection || singleLine(reflection).trim();
    if (previous === '') {
      rewriteError = c.reflectionErrors.previousRequired;
      focusById('listening-practice-reflection-rewrite');
      return;
    }
    rewriteError = null;
    reflectionAiError = null;
    pendingRound = 2;
    round = 2;
    if (!data.reflectionAiAvailable) {
      reflectionState = 'consent';
      return;
    }
    reflectionState = 'checking';
    const outcome = await postReflectionAction({
      reflection: answer,
      round: '2',
      previous_reflection: previous
    });
    if (singleLine(rewrite).trim() !== answer) {
      reflectionState = 'rewriting';
      return;
    }
    applyReflectionOutcome(outcome, 2, answer);
  }

  async function retryReflection(): Promise<void> {
    if (reflectionChecking) return;
    if (failedRound === 2) await checkRewrite();
    else await checkReflection();
  }

  function skipRewrite(): void {
    rewrite = '';
    rewriteError = null;
    round = 1;
    reflectionState = 'feedback';
    focusById('listening-practice-feedback');
  }

  const submitReflection: SubmitFunction = ({ cancel, formData }) => {
    if (reflectionPending) {
      cancel();
      return;
    }
    const answer = doneAnswer();
    const problem = answerProblem(answer);
    if (problem) {
      if (round === 2) rewriteError = problem;
      else reflectionError = problem;
      cancel();
      focusById(reflectionInputTarget());
      return;
    }
    reflectionError = null;
    rewriteError = null;
    reflectionPending = true;
    formData.set('reflection', answer);
    const targetId = reflectionInputTarget();
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          const failure = result.data as { error?: unknown } | null | undefined;
          const message = reflectionErrorText(
            typeof failure?.error === 'string' ? failure.error : null
          );
          if (round === 2) rewriteError = message;
          else reflectionError = message;
          await update({ reset: false });
          focusById(targetId);
        } else if (result.type === 'error') {
          if (round === 2) rewriteError = c.errors.generic;
          else reflectionError = c.errors.generic;
          focusById(targetId);
        } else {
          await update();
        }
      } finally {
        reflectionPending = false;
      }
    };
  };
  const reflectionForm = enhancedForm(submitReflection);

  function optionLetter(index: number): string {
    return String.fromCharCode(65 + index);
  }
</script>

<svelte:head>
  <title>{c.pageTitle}</title>
</svelte:head>

<AppShell variant="learner" wide="reading">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbar()}
    <Link id="listening-practice-back" href={resolve('/app/today')} standalone>{c.back}</Link>
  {/snippet}

  <div
    class="listening-practice tone-listening"
    id="listening-practice"
    data-task={task.guidedTaskId}
    data-extract={extract.id}
    data-done={task.done ? 'true' : 'false'}
    data-state={task.done ? 'done' : transcriptUnlocked ? 'finished' : 'practising'}
    data-reflection-state={reflectionState}
  >
    <header class="listening-practice__header">
      <div class="listening-practice__eyebrow-row">
        <p class="listening-practice__eyebrow">{c.eyebrow}</p>
        <ExamTag label={formatMessage(c.examLabel, { part: extract.part })} />
        {#if task.done}
          <span class="listening-practice__done" id="listening-practice-done-badge">
            {c.doneBadge}
          </span>
        {/if}
      </div>
      <h1 class="listening-practice__title" id="listening-practice-title" tabindex="-1">
        {task.title}
      </h1>
      {#if task.minutes > 0}
        <p class="listening-practice__minutes">
          {formatMessage(copy.app.minutes, { minutes: task.minutes })}
        </p>
      {/if}
    </header>

    <section
      class="listening-practice__context"
      aria-labelledby="listening-practice-context-title"
    >
      <h2 class="listening-practice__h2" id="listening-practice-context-title">
        {c.contextLabel}
      </h2>
      <p class="listening-practice__context-text" id="listening-practice-context">
        {extract.context}
      </p>
    </section>

    <section
      class="listening-practice__card listening-practice__audio"
      id="listening-practice-audio"
      aria-labelledby="listening-practice-listen-title"
    >
      <h2 class="listening-practice__h2" id="listening-practice-listen-title">
        {c.listenTitle}
      </h2>
      <p class="listening-practice__hint">{c.listenHint}</p>
      <ReviewPlayer
        src={extract.audioUrl}
        extractId={extract.id}
        index={1}
        idPrefix="listening-practice"
        speedIdPrefix="listening-practice-speed"
        storageKey="c1.h321.listeningPracticeSpeeds"
        retryToken={retryToken}
        labels={{
          play: playerLabels.play,
          pause: playerLabels.pause,
          startAgain: playerLabels.startAgain,
          playbackSpeed: playerLabels.playbackSpeed,
          speed075: playerLabels.speed075,
          speed1: playerLabels.speed1,
          speed125: playerLabels.speed125,
          seekThrough: playerLabels.seekThrough,
          reviewPlayer: playerLabels.reviewPlayer
        }}
        onError={handleAudioError}
      />
      {#if audioError}
        <div
          class="listening-practice__error"
          id="listening-practice-audio-error"
          role="alert"
          tabindex="-1"
        >
          <Alert tone="error">{audioError}</Alert>
        </div>
        <div class="listening-practice__notice-actions">
          <Button
            id="listening-practice-audio-retry"
            type="button"
            variant="secondary"
            onclick={retryAudio}
          >
            {c.tryAgain}
          </Button>
        </div>
      {/if}
    </section>

    <section
      class="listening-practice__card listening-practice__questions-card"
      id="listening-practice-questions"
      aria-labelledby="listening-practice-questions-title"
    >
      <h2 class="listening-practice__h2" id="listening-practice-questions-title">
        {c.questionsTitle}
      </h2>

      {#if error}
        <div
          class="listening-practice__error"
          id="listening-practice-error"
          role="alert"
          tabindex="-1"
        >
          <Alert tone="error">{error}</Alert>
        </div>
        {#if errorKind === 'finish' && allAnswered && !transcriptUnlocked}
          <div class="listening-practice__notice-actions">
            <Button
              id="listening-practice-finish-retry"
              type="button"
              variant="secondary"
              loading={finishing}
              onclick={() => void finishPractice()}
            >
              {c.tryAgain}
            </Button>
          </div>
        {/if}
      {/if}

      {#each questionRows as row (row.id)}
        <fieldset
          class="listening-practice__question"
          id={`listening-practice-question-${row.id}`}
          data-question-id={row.id}
          data-question-index={row.questionIndex + 1}
          data-question-kind={row.kind}
        >
          <legend class="listening-practice__question-legend">
            {row.kind === 'gap'
              ? formatMessage(c.gapLabel, { n: row.questionIndex + 1, total: questions.length })
              : formatMessage(c.questionLabel, {
                  n: row.questionIndex + 1,
                  total: questions.length
                })}
          </legend>
          {#if row.kind === 'gap'}
            <p
              class="listening-practice__prompt listening-practice__gap-prompt"
              id={`listening-practice-prompt-${row.id}`}
            >
              {row.gapParts[0] ?? ''}<input
                class="listening-practice__gap-input"
                id={`listening-practice-gap-${row.id}`}
                name={`listening-practice-gap-${row.id}`}
                type="text"
                value={selected[row.id] ?? ''}
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                disabled={Boolean(row.feedback) || checkingId !== null || finishing}
                aria-label={formatMessage(c.gapAnswerLabel, { n: row.questionIndex + 1 })}
                aria-describedby={`listening-practice-prompt-${row.id}`}
                oninput={(event: Event & { currentTarget: HTMLInputElement }) => {
                  selected = { ...selected, [row.id]: event.currentTarget.value };
                  if (errorKind === 'check') {
                    error = null;
                    errorKind = null;
                  }
                }}
              />{row.gapParts[1] ?? ''}
            </p>
          {:else}
            <p class="listening-practice__prompt" id={`listening-practice-prompt-${row.id}`}>
              {row.prompt}
            </p>
            <p
              class="listening-practice__answer-label"
              id={`listening-practice-answer-label-${row.id}`}
            >
              {c.answerLabel}
            </p>
            <div class="listening-practice__options">
            {#each row.options as option (option.optionIndex)}
              <label
                class={`listening-practice__option${
                  row.feedback && option.optionIndex === row.feedback.correctIndex
                    ? ' listening-practice__option--correct'
                    : ''
                }`}
                for={option.id}
                data-option-index={option.optionIndex}
                data-correct-option={row.feedback && option.optionIndex === row.feedback.correctIndex
                  ? 'true'
                  : undefined}
              >
                <input
                  class="listening-practice__radio"
                  id={option.id}
                  type="radio"
                  name={`listening-practice-${row.id}`}
                  value={String(option.optionIndex)}
                  checked={selected[row.id] === String(option.optionIndex)}
                  disabled={Boolean(row.feedback) || checkingId !== null || finishing}
                  aria-describedby={`listening-practice-prompt-${row.id}`}
                  onchange={() => {
                    selected = { ...selected, [row.id]: String(option.optionIndex) };
                    if (errorKind === 'check') {
                      error = null;
                      errorKind = null;
                    }
                  }}
                />
                <span class="listening-practice__option-text">
                  <strong>{option.letter}</strong> · {option.text}
                </span>
              </label>
            {/each}
          </div>
          {/if}

          {#if row.kind === 'choice'}
            {#if row.feedback}
              <div
                class="listening-practice__feedback"
                id={`listening-practice-feedback-${row.id}`}
                role="status"
                data-correct={row.feedback.correct ? 'true' : 'false'}
                tabindex="-1"
              >
                <p class="listening-practice__verdict">
                  {row.feedback.correct ? c.correct : c.incorrect}
                </p>
                {#if !row.feedback.correct}
                  <p class="listening-practice__correct-answer">
                    {formatMessage(c.correctAnswer, {
                      letter: row.feedback.correctLetter ?? '',
                      text: row.options[row.feedback.correctIndex ?? -1]?.text ?? ''
                    })}
                  </p>
                {/if}
                {#if row.feedback.explanation}
                  <p class="listening-practice__explanation">
                    <strong>{c.explanation}</strong> {row.feedback.explanation}
                  </p>
                {/if}
              </div>
            {:else}
              <div class="listening-practice__question-actions">
                <Button
                  id={`listening-practice-check-${row.id}`}
                  type="button"
                  loading={checkingId === row.id}
                  disabled={checkingId !== null || finishing}
                  onclick={() => void checkQuestion(row.id)}
                >
                  {checkingId === row.id ? c.checking : c.check}
                </Button>
              </div>
            {/if}
          {:else if row.feedback}
            <div
              class="listening-practice__feedback"
              id={`listening-practice-gap-feedback-${row.id}`}
              role="status"
              data-correct={row.feedback.correct ? 'true' : 'false'}
              tabindex="-1"
            >
              <p class="listening-practice__verdict">
                {row.feedback.correct ? c.correct : c.incorrect}
              </p>
              {#if !row.feedback.correct}
                <p class="listening-practice__correct-answer">
                  {formatMessage(c.gapCorrectAnswer, {
                    answer: row.feedback.correctAnswer ?? ''
                  })}
                </p>
              {/if}
              {#if row.feedback.explanation}
                <p class="listening-practice__explanation">
                  <strong>{c.explanation}</strong> {row.feedback.explanation}
                </p>
              {/if}
            </div>
          {:else}
            <div class="listening-practice__question-actions">
              <Button
                id={`listening-practice-gap-check-${row.id}`}
                type="button"
                loading={checkingId === row.id}
                disabled={checkingId !== null || finishing}
                onclick={() => void checkQuestion(row.id)}
              >
                {checkingId === row.id ? c.checking : c.check}
              </Button>
            </div>
          {/if}
        </fieldset>
      {/each}
    </section>

    {#if transcript}
      {#if !task.done}
        <p
          class="listening-practice__finished"
          id="listening-practice-finished"
          role="status"
        >
          {c.allAnswered}
        </p>
      {/if}
      <section
        class="listening-practice__card listening-practice__transcript"
        id="listening-practice-transcript"
        aria-labelledby="listening-practice-transcript-title"
      >
        <h2
          class="listening-practice__h2"
          id="listening-practice-transcript-title"
          tabindex="-1"
        >
          {c.transcriptTitle}
        </h2>
        {#each transcript as turn, turnIndex (turnIndex)}
          <p class="listening-practice__turn" data-turn data-speaker={turn.speaker}>
            <strong class="listening-practice__speaker">{turn.name ?? turn.speaker}</strong>
            <span class="listening-practice__turn-text">{turn.text}</span>
          </p>
        {/each}
      </section>
    {:else}
      <p
        class="listening-practice__transcript-pending"
        id="listening-practice-transcript-pending"
        role="status"
      >
        {c.transcriptPending}
      </p>
    {/if}

    {#if reflectionVisible}
      <section
        class="listening-practice__card listening-practice__reflection"
        id="listening-practice-reflection-section"
        aria-labelledby="listening-practice-reflection-title"
      >
        <h2 class="listening-practice__h2" id="listening-practice-reflection-title">
          {c.reflectionTitle}
        </h2>
        <p class="listening-practice__hint">{c.reflectionLead}</p>
        <p class="listening-practice__reflection-prompt">
          <strong>{c.reflectionPromptLabel}:</strong> {task.reflectionPrompt}
        </p>

        {#if reflectionState === 'consent'}
          <div
            class="listening-practice__reflection-consent"
            id="listening-practice-reflection-consent"
            tabindex="-1"
          >
            <Alert tone="info">
              {c.reflectionConsent}
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
              <a id="listening-practice-reflection-consent-link" class="listening-practice__consent-link" href={consentHref}>{c.reflectionConsentLink}</a>
            </Alert>
          </div>
        {/if}

        <form
          class="listening-practice__reflection-form"
          method="POST"
          action="?/done"
          novalidate
          {@attach reflectionForm}
        >
          <TextField
            id="listening-practice-reflection"
            name="reflection"
            label={c.reflectionLabel}
            hint={c.reflectionHint}
            maxlength={MAX_LENGTH}
            autocomplete="off"
            sanitize={singleLine}
            bind:value={reflection}
            error={reflectionError ?? undefined}
            oninput={handleReflectionInput}
            required
          />
          {#if reflectionState === 'idle' || (reflectionState === 'checking' && pendingRound === 1)}
            <Button
              id="listening-practice-reflection-check"
              type="button"
              variant="secondary"
              fullWidth
              loading={reflectionState === 'checking' && pendingRound === 1}
              onclick={() => void checkReflection()}
            >
              {reflectionState === 'checking' && pendingRound === 1
                ? c.reflectionChecking
                : c.reflectionCheck}
            </Button>
          {/if}
          <Button
            id="listening-practice-done"
            type="submit"
            fullWidth
            loading={reflectionPending}
          >
            {task.done ? c.doneAgain : c.done}
          </Button>
        </form>

        {#if reflectionState === 'checking'}
          <p
            class="listening-practice__reflection-checking"
            id="listening-practice-reflection-checking"
            role="status"
          >
            {c.reflectionChecking}
          </p>
        {/if}

        {#if reflectionState === 'failed'}
          <div
            class="listening-practice__reflection-error"
            id="listening-practice-reflection-error"
            role="alert"
            tabindex="-1"
          >
            <Alert tone="error">{reflectionAiError ?? c.reflectionFailed}</Alert>
            <div class="listening-practice__reflection-actions">
              <Button
                id="listening-practice-reflection-retry"
                type="button"
                variant="secondary"
                fullWidth
                loading={reflectionChecking}
                onclick={() => void retryReflection()}
              >
                {c.reflectionRetry}
              </Button>
            </div>
          </div>
        {/if}

        {#if reflectionFeedback}
          <section
            class="listening-practice__feedback"
            id="listening-practice-feedback"
            role="status"
            tabindex="-1"
            aria-labelledby="listening-practice-feedback-verdict"
          >
            <p
              class="listening-practice__feedback-verdict"
              id="listening-practice-feedback-verdict"
              data-verdict={reflectionFeedback.verdict}
            >
              {reflectionVerdictLabel}
            </p>
            {#if reflectionFeedback.round === 1 && reflectionFeedback.verdict === 'supported'}
              <p class="listening-practice__feedback-note" id="listening-practice-feedback-supported">
                {c.reflectionSupported}
              </p>
            {/if}
            <div class="listening-practice__feedback-block">
              <h3 class="listening-practice__feedback-heading" id="listening-practice-feedback-strengths-title">
                {reflectionFeedback.round === 1
                  ? c.reflectionStrengthsRound1
                  : c.reflectionStrengthsRound2}
              </h3>
              <p class="listening-practice__feedback-text" id="listening-practice-feedback-strengths">
                {reflectionFeedback.strengths}
              </p>
            </div>
            <div class="listening-practice__feedback-block">
              <h3 class="listening-practice__feedback-heading" id="listening-practice-feedback-gaps-title">
                {reflectionFeedback.round === 1
                  ? c.reflectionGapsRound1
                  : c.reflectionGapsRound2}
              </h3>
              <p class="listening-practice__feedback-text" id="listening-practice-feedback-gaps">
                {reflectionFeedback.gaps}
              </p>
            </div>
            <div class="listening-practice__feedback-block">
              <h3 class="listening-practice__feedback-heading" id="listening-practice-feedback-where-title">
                {c.reflectionWhere}
              </h3>
              <p class="listening-practice__feedback-text" id="listening-practice-feedback-where">
                {reflectionFeedback.where}
              </p>
            </div>
            {#if reflectionFeedback.round === 2}
              <p class="listening-practice__feedback-note" id="listening-practice-feedback-round2-note">
                {c.reflectionRound2Note}
              </p>
            {/if}
          </section>
        {/if}

        {#if reflectionState === 'rewriting'}
          <form
            class="listening-practice__reflection-form listening-practice__reflection-rewrite"
            id="listening-practice-reflection-rewrite-form"
            method="POST"
            action="?/reflection-feedback"
            novalidate
            onsubmit={(event) => {
              event.preventDefault();
              void checkRewrite();
            }}
          >
            <h3 class="listening-practice__feedback-heading" id="listening-practice-rewrite-title">
              {c.reflectionRewriteTitle}
            </h3>
            <p class="listening-practice__hint">{c.reflectionRewriteLead}</p>
            <TextField
              id="listening-practice-reflection-rewrite"
              name="reflection"
              label={c.reflectionRewriteLabel}
              hint={c.reflectionRewriteHint}
              maxlength={MAX_LENGTH}
              autocomplete="off"
              sanitize={singleLine}
              bind:value={rewrite}
              error={rewriteError ?? undefined}
              oninput={handleRewriteInput}
              required
            />
            <div class="listening-practice__reflection-actions">
              <Button
                id="listening-practice-reflection-rewrite-submit"
                type="submit"
                fullWidth
              >
                {c.reflectionRewriteSubmit}
              </Button>
              <Button
                id="listening-practice-reflection-rewrite-skip"
                type="button"
                variant="secondary"
                fullWidth
                onclick={skipRewrite}
              >
                {c.reflectionRewriteSkip}
              </Button>
            </div>
          </form>
        {/if}
      </section>
    {/if}
  </div>
</AppShell>

<style>
  .listening-practice {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    inline-size: 100%;
    max-inline-size: 48rem;
    min-inline-size: 0;
  }

  .listening-practice__header {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .listening-practice__eyebrow-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .listening-practice__eyebrow {
    margin: 0;
    color: var(--skill-accent-strong, var(--color-text));
    font-size: var(--text-sm);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .listening-practice__done {
    display: inline-flex;
    align-items: center;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--skill-soft, var(--color-primary-soft));
    color: var(--skill-accent-strong, var(--color-primary-strong));
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .listening-practice__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .listening-practice__title:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .listening-practice__minutes {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .listening-practice__h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .listening-practice__h2:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .listening-practice__context {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-4);
    border-inline-start: var(--border-width-accent) solid
      var(--skill-accent, var(--color-primary));
    border-radius: var(--radius-md);
    background: var(--skill-soft, var(--color-surface-alt));
  }

  .listening-practice__context-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .listening-practice__card {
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

  .listening-practice__hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .listening-practice__error {
    min-inline-size: 0;
  }

  .listening-practice__error:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .listening-practice__notice-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .listening-practice__question {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    margin: 0;
    padding: var(--space-4) 0 0;
    border: 0;
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .listening-practice__question:first-of-type {
    border-block-start: 0;
    padding-block-start: 0;
  }

  .listening-practice__question-legend {
    float: none;
    padding: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .listening-practice__prompt {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  /* Nota DEV 43 · Part 2: el hueco es un campo de texto en la propia frase. */
  .listening-practice__gap-prompt {
    font-weight: var(--font-weight-regular);
    line-height: var(--leading-relaxed);
  }

  .listening-practice__gap-input {
    inline-size: min(18rem, 100%);
    min-block-size: var(--target-min);
    margin-inline: var(--space-1);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    vertical-align: middle;
  }

  .listening-practice__gap-input:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--space-1);
  }

  .listening-practice__gap-input:disabled {
    background: var(--color-surface-alt);
    color: var(--color-text-muted);
  }

  .listening-practice__answer-label {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .listening-practice__options {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .listening-practice__option {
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

  .listening-practice__option:has(input:checked) {
    border-width: var(--border-width-strong);
    border-color: var(--color-primary);
  }

  .listening-practice__option:has(input:focus-visible) {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--space-1);
  }

  .listening-practice__option--correct {
    border-width: var(--border-width-strong);
    border-color: var(--color-success);
    background: var(--color-surface-alt);
  }

  .listening-practice__radio {
    flex: none;
    inline-size: 1.25rem;
    block-size: 1.25rem;
    margin: 0;
    accent-color: var(--color-primary);
  }

  .listening-practice__option-text {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .listening-practice__question-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .listening-practice__feedback {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .listening-practice__feedback[data-correct='true'] {
    border-inline-start-color: var(--color-success);
  }

  .listening-practice__feedback[data-correct='false'] {
    border-inline-start-color: var(--color-danger);
  }

  .listening-practice__feedback:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--space-1);
  }

  .listening-practice__verdict {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .listening-practice__correct-answer {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .listening-practice__explanation {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .listening-practice__finished {
    margin: 0;
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background: var(--skill-soft, var(--color-primary-soft));
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .listening-practice__transcript-pending {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .listening-practice__turn {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-2);
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .listening-practice__speaker {
    color: var(--color-text);
    font-weight: var(--font-weight-bold);
  }

  .listening-practice__turn-text {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .listening-practice__reflection-prompt {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .listening-practice__reflection-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  /* Nota DEV 42 · feedback de la reflexión (H-321/CU-61). */
  .listening-practice__reflection-consent,
  .listening-practice__reflection-error,
  .listening-practice__feedback {
    min-inline-size: 0;
  }

  .listening-practice__reflection-consent,
  .listening-practice__reflection-error {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .listening-practice__consent-link {
    color: var(--color-primary);
    font-weight: var(--font-weight-semibold);
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  .listening-practice__consent-link:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .listening-practice__reflection-consent:focus-visible,
  .listening-practice__reflection-error:focus-visible,
  .listening-practice__feedback:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .listening-practice__reflection-actions {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .listening-practice__reflection-checking {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .listening-practice__feedback {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
  }

  .listening-practice__feedback-verdict {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .listening-practice__feedback-verdict[data-verdict='supported'] {
    color: var(--color-success);
  }

  .listening-practice__feedback-verdict[data-verdict='partly'] {
    color: var(--color-primary-strong);
  }

  .listening-practice__feedback-verdict[data-verdict='not_supported'] {
    color: var(--color-danger);
  }

  .listening-practice__feedback-note {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .listening-practice__feedback-block {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .listening-practice__feedback-heading {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .listening-practice__feedback-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .listening-practice__reflection-rewrite {
    padding-block-start: var(--space-3);
    border-block-start: var(--border-width) solid var(--color-border);
  }

  @media (min-width: 64rem) {
    .listening-practice__title {
      font-size: var(--text-3xl);
    }
  }
</style>

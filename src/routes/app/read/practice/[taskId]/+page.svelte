<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import type { ReadingP8AnswerView, ReadingP8PageData } from '$lib/server/reading-p8';

  interface TaskInfo {
    done: boolean;
    reflection: string | null;
  }
  let { data }: { data: ReadingP8PageData & { task: TaskInfo } } = $props();

  const c = {
    eyebrow: 'Reading · Part 8',
    heading: 'Paste an article with four sections',
    title: 'Title',
    sourceUrl: 'Source URL (optional)',
    sourceHint: 'We only save this address for you. We never open it or send it to the AI.',
    section: (key: string) => `Section ${key}`,
    generate: 'Generate 10 questions',
    generating: 'Generating questions…',
    retry: 'Try again',
    newArticle: 'Use another article',
    tooShort: 'This article is too short for Reading Part 8. Add more text to all four sections.',
    missing: 'Add text to all four sections to build a Reading Part 8 task.',
    tooLong: 'This article is too long for Reading Part 8. Shorten it to 1200 words or fewer.',
    failed:
      "We couldn't build 10 reliable questions from this article. Try a longer article or one with four clear sections.",
    consent: 'Turn on AI feedback to generate questions.',
    questions: 'Questions',
    choose: 'Choose the section',
    check: 'Check answer',
    correct: 'Correct',
    incorrect: 'Incorrect',
    correctSection: (section: string) => `Correct section: ${section}`,
    where: 'Where in the text',
    progress: (done: number) => `${done} of 10`,
    done: 'Mark task done',
    update: 'Update reflection',
    back: 'Back to Today',
    reflection: 'One-line reflection',
    capture: 'Save word or phrase',
    captureStatus: 'Saved privately with this article.',
    captureHelp: 'Select a word or phrase in the article, then save it.',
    captureEmpty: 'Select a word or phrase in the article first.',
    captureError: "We couldn't save that word. Try again.",
    words: (n: number) => `${n} words`,
    error: "We couldn't check that answer. Try again."
  } as const;

  const form = $derived((page.form ?? null) as { error?: string; feedback?: ReadingP8AnswerView } | null);
  const actionError = $derived(form?.error ?? null);
  const answers = $derived<ReadingP8AnswerView[]>(data.answers ?? []);
  const answerByIndex = $derived(new Map(answers.map((answer) => [answer.questionIndex, answer])));
  const doneCount = $derived(answers.length);
  const questions = $derived(data.questions ?? []);
  const invalidCode = $derived(
    actionError && ['article_too_short', 'article_too_long', 'missing_section', 'invalid_article'].includes(actionError)
      ? actionError
      : null
  );
  const invalidMessage = $derived(
    invalidCode === 'article_too_short'
      ? c.tooShort
      : invalidCode === 'article_too_long'
        ? c.tooLong
        : invalidCode === 'missing_section' || invalidCode === 'invalid_article'
          ? c.missing
          : null
  );
  const consentError = $derived(actionError === 'not_authorized' || !data.aiAvailable);
  let generating = $state(false);
  const viewState = $derived(
    generating
      ? 'generating'
      : invalidMessage
        ? 'invalid'
        : consentError
          ? 'consent'
          : data.state
  );

  let title = $state(data.article?.title ?? '');
  let sourceUrl = $state(data.article?.sourceUrl ?? '');
  let sectionA = $state(data.article?.sections.find((s) => s.key === 'A')?.text ?? '');
  let sectionB = $state(data.article?.sections.find((s) => s.key === 'B')?.text ?? '');
  let sectionC = $state(data.article?.sections.find((s) => s.key === 'C')?.text ?? '');
  let sectionD = $state(data.article?.sections.find((s) => s.key === 'D')?.text ?? '');
  const wordCount = $derived(
    [sectionA, sectionB, sectionC, sectionD].reduce((sum, text) => sum + (text.trim() ? text.trim().split(/\s+/).length : 0), 0)
  );
  let attemptIds = $state<Record<number, string>>({});
  let captureStatus = $state<string | null>(null);
  let capturing = $state(false);

  $effect(() => {
    // Un UUID de intento por pregunta (cliente). Si cambian las preguntas, se regenera.
    if (questions.length > 0 && questions.some((question) => !attemptIds[question.index])) {
      const next: Record<number, string> = {};
      for (const question of questions) {
        next[question.index] = attemptIds[question.index] ?? crypto.randomUUID();
      }
      attemptIds = next;
    }
  });

  onMount(() => {
    // Foco inicial en el título si aún no hay artículo; no se roba foco al responder.
    if (!data.article) document.getElementById('reading-p8-article-title')?.focus();
  });

  function clearArticle(): void {
    title = '';
    sourceUrl = '';
    sectionA = '';
    sectionB = '';
    sectionC = '';
    sectionD = '';
    generating = false;
  }

  function sentenceFor(text: string, selection: string): string | null {
    const index = text.indexOf(selection);
    if (index < 0) return null;
    let start = index;
    while (start > 0 && !/[.!?]/.test(text[start - 1] ?? '')) start -= 1;
    let end = index + selection.length;
    while (end < text.length && !/[.!?]/.test(text[end] ?? '')) end += 1;
    const sentence = text.slice(start, end + 1).replace(/\s+/g, ' ').trim();
    const words = sentence.split(' ').slice(0, 40).join(' ');
    return words.slice(0, 500);
  }

  async function captureSelection(key: string, sectionText: string): Promise<void> {
    if (capturing || !data.article) return;
    const selection = (window.getSelection()?.toString() ?? '').replace(/\s+/g, ' ').trim();
    if (!selection || selection.length > 200) {
      captureStatus = c.captureEmpty;
      return;
    }
    capturing = true;
    captureStatus = null;
    try {
      const response = await fetch('/api/v1/reading/captures', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          captureId: crypto.randomUUID(),
          articleId: data.article.id,
          channel: 'manual',
          selection,
          sentence: sentenceFor(sectionText, selection),
          gloss: null,
          senseId: null,
          meaningStatus: 'unverified',
          reviewChoice: 'skip',
          reviewReason: 'user'
        })
      });
      captureStatus = response.ok ? c.captureStatus : c.captureError;
    } catch {
      captureStatus = c.captureError;
    } finally {
      capturing = false;
    }
  }
</script>

<svelte:head><title>Reading Part 8 · C1 Advanced</title></svelte:head>
<AppShell variant="learner" wide="reading">
  <div class="p8" id="reading-p8" data-state={viewState}>
    <Link id="reading-p8-back" href={resolve('/app/today')} standalone>{c.back}</Link>
    <p class="p8__eyebrow">{c.eyebrow}</p>
    <h1 class="p8__title" id="reading-p8-title" tabindex="-1">{c.heading}</h1>

    {#if invalidMessage}
      <div id="reading-p8-invalid" role="alert" tabindex="-1"><Alert tone="error">{invalidMessage}</Alert></div>
    {/if}
    {#if consentError}
      <div id="reading-p8-consent-llm" tabindex="-1">
        <Alert tone="info">
          {c.consent}
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
          <a id="reading-p8-consent-link" href={`${resolve('/consent/llm')}?returnTo=${encodeURIComponent(page.url.pathname)}`}>Turn on AI feedback</a>
        </Alert>
      </div>
    {/if}
    {#if actionError && !invalidMessage && !consentError && data.state !== 'generation_failed'}
      <div id="reading-p8-error" role="alert" tabindex="-1"><Alert tone="error">{c.error}</Alert></div>
    {/if}

    <form class="p8__card" id="reading-p8-input" method="POST" action="?/generate" onsubmit={() => (generating = true)}>
      <label class="p8__label" for="reading-p8-article-title">{c.title}</label>
      <input class="p8__input" id="reading-p8-article-title" name="title" maxlength="200" bind:value={title} required />
      <label class="p8__label" for="reading-p8-source-url">{c.sourceUrl}</label>
      <input class="p8__input" id="reading-p8-source-url" name="sourceUrl" maxlength="500" bind:value={sourceUrl} />
      <p class="p8__hint">{c.sourceHint}</p>
      <label class="p8__label" for="reading-p8-section-a">{c.section('A')}</label>
        <textarea class="p8__textarea" id="reading-p8-section-a" name="sectionA" rows="6" bind:value={sectionA}></textarea>
        <label class="p8__label" for="reading-p8-section-b">{c.section('B')}</label>
        <textarea class="p8__textarea" id="reading-p8-section-b" name="sectionB" rows="6" bind:value={sectionB}></textarea>
        <label class="p8__label" for="reading-p8-section-c">{c.section('C')}</label>
        <textarea class="p8__textarea" id="reading-p8-section-c" name="sectionC" rows="6" bind:value={sectionC}></textarea>
        <label class="p8__label" for="reading-p8-section-d">{c.section('D')}</label>
        <textarea class="p8__textarea" id="reading-p8-section-d" name="sectionD" rows="6" bind:value={sectionD}></textarea>
        
      <p class="p8__count" id="reading-p8-word-count">{c.words(wordCount)}</p>
      {#if data.state === 'generating' || generating}
        <p id="reading-p8-generating" role="status">{c.generating}</p>
      {/if}
      <Button id="reading-p8-generate" type="submit" fullWidth disabled={!data.aiAvailable || generating}>
        {data.state === 'generation_failed' ? c.retry : c.generate}
      </Button>
      {#if data.state === 'generation_failed'}
        <div id="reading-p8-generation-failed" role="alert" tabindex="-1"><Alert tone="error">{c.failed}</Alert></div>
        <Button id="reading-p8-retry" type="submit" variant="secondary" fullWidth disabled={!data.aiAvailable || generating}>{c.retry}</Button>
        <Button id="reading-p8-new" type="button" variant="secondary" fullWidth onclick={clearArticle}>{c.newArticle}</Button>
      {/if}
    </form>

    {#if data.article}
      <section class="p8__card" id="reading-p8-article" aria-label="Article">
        <h2 class="p8__h2">{data.article.title}</h2>
        {#if data.article.sourceUrl}<p class="p8__hint">{data.article.sourceUrl}</p>{/if}
        {#each data.article.sections as section (section.key)}
          <div class="p8__section" data-section={section.key}>
            <h3 class="p8__h3">{c.section(section.key)}</h3>
            <p class="p8__text">{section.text}</p>
            <button type="button" class="p8__capture" data-capture={section.key} disabled={capturing} onclick={() => void captureSelection(section.key, section.text)}>
              {c.capture}
            </button>
          </div>
        {/each}
        <p class="p8__hint">{c.captureHelp}</p>
        {#if captureStatus}<p id="reading-p8-capture-status" role="status">{captureStatus}</p>{/if}
      </section>
    {/if}

    {#if questions.length > 0}
      <section class="p8__card" id="reading-p8-questions" aria-label={c.questions}>
        <h2 class="p8__h2">{c.questions}</h2>
        <p class="p8__count" id="reading-p8-progress" role="status">{c.progress(doneCount)}</p>
        {#each questions as question (question.index)}
          {@const answer = answerByIndex.get(question.index)}
          <fieldset class="p8__question" data-question={question.index} id={`reading-p8-choose-${question.index}`} disabled={Boolean(answer)}>
            <legend class="p8__prompt" id={`reading-p8-prompt-${question.index}`}>{question.index}. {question.prompt}</legend>
            <form method="POST" action="?/answer">
              <input type="hidden" name="questionIndex" value={question.index} />
              <input type="hidden" name="attemptId" value={attemptIds[question.index] ?? ''} />
              {#each ['A', 'B', 'C', 'D'] as const as key (key)}
                <label class="p8__radio">
                  <input type="radio" name="chosenSection" value={key} required disabled={Boolean(answer)} checked={answer?.chosenSection === key} />
                  {c.section(key)}
                </label>
              {/each}
              {#if !answer}
                <Button id={`reading-p8-check-${question.index}`} type="submit" variant="secondary" fullWidth>{c.check}</Button>
              {/if}
            </form>
            {#if answer}
              <div id={`reading-p8-feedback-${question.index}`} role="status" tabindex="-1" class="p8__feedback">
                <p id={`reading-p8-correct-${question.index}`} class:is-correct={answer.verdict === 'correct'} class:is-wrong={answer.verdict === 'incorrect'}>
                  {answer.verdict === 'correct' ? c.correct : c.incorrect}
                </p>
                <p id={`reading-p8-answer-section-${question.index}`}>{c.correctSection(answer.correctSection)}</p>
                <p id={`reading-p8-evidence-${question.index}`}><strong>{c.where}:</strong> <q>{answer.evidence.quote}</q></p>
              </div>
            {/if}
          </fieldset>
        {/each}
      </section>
    {/if}

    <form class="p8__card" method="POST" action="?/done">
      <label class="p8__label" for="reading-p8-reflect">{c.reflection}</label>
      <textarea class="p8__textarea" id="reading-p8-reflect" name="reflection" rows="2" maxlength="280">{data.task.reflection ?? ''}</textarea>
      <Button id="reading-p8-done" type="submit" fullWidth>{data.task.done ? c.update : c.done}</Button>
    </form>
  </div>
</AppShell>

<style>
  .p8 { display: flex; flex-direction: column; gap: var(--space-4); max-width: 42rem; margin: 0 auto; padding: var(--space-4) 0; overflow-wrap: anywhere; }
  .p8__eyebrow { margin: 0; font-size: var(--font-size-sm); font-weight: 700; color: var(--color-primary); }
  .p8__title { margin: 0; font-size: var(--font-size-2xl); line-height: 1.2; }
  .p8__card { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-md); background: var(--color-surface); }
  .p8__label { font-weight: 700; margin-top: var(--space-2); }
  .p8__input, .p8__textarea { width: 100%; min-height: var(--target-large); padding: var(--space-2); border: var(--border-width) solid var(--color-border-strong); border-radius: var(--radius-sm); font: inherit; color: var(--color-text); background: var(--color-surface); }
  .p8__textarea { min-height: 7rem; resize: vertical; }
  .p8__hint, .p8__count { margin: 0; color: var(--color-text-muted); font-size: var(--font-size-sm); }
  .p8__h2 { margin: 0; font-size: var(--font-size-xl); }
  .p8__h3 { margin: 0; font-size: var(--font-size-lg); }
  .p8__section { display: flex; flex-direction: column; gap: var(--space-1); padding-top: var(--space-3); border-top: var(--border-width) solid var(--color-border); }
  .p8__text { margin: 0; white-space: pre-wrap; line-height: 1.6; }
  .p8__capture { min-height: var(--target-large); padding: var(--space-1) var(--space-3); border: var(--border-width) solid var(--color-border-strong); border-radius: var(--radius-sm); background: var(--color-surface); font: inherit; cursor: pointer; align-self: flex-start; }
  .p8__question { display: flex; flex-direction: column; gap: var(--space-1); margin: 0; padding: var(--space-3) 0; border: 0; border-top: var(--border-width) solid var(--color-border); min-width: 0; }
  .p8__question:first-of-type { border-top: 0; }
  .p8__prompt { padding: 0; font-weight: 700; margin-bottom: var(--space-1); }
  .p8__radio { display: flex; align-items: center; gap: var(--space-2); min-height: var(--target-large); }
  .p8__radio input { width: 1.25rem; height: 1.25rem; }
  .p8__feedback { display: flex; flex-direction: column; gap: var(--space-1); padding: var(--space-2); border-radius: var(--radius-sm); background: var(--color-surface-alt); }
  .p8__feedback p { margin: 0; }
  .p8__feedback .is-correct { font-weight: 700; color: var(--color-success); }
  .p8__feedback .is-wrong { font-weight: 700; color: var(--color-danger); }
  #reading-p8-article-title { min-height: var(--target-large); }
</style>

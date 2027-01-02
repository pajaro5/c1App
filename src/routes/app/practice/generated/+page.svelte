<!-- eslint-disable svelte/no-navigation-without-resolve -->
<script lang="ts">
  /* eslint-disable @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/no-base-to-string */
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const form = $derived((page.form ?? null) as { error?: string; ok?: boolean; feedback?: { items: Array<{ number: number; correct: boolean | null; expected: string | null; explanation: string | null }> } } | null);
  const error = $derived(form?.error ?? null);
  const feedback = $derived(form?.feedback ?? null);
  let attemptId = $state('');
  let offline = $state(false);
  $effect(() => { if (!attemptId) attemptId = crypto.randomUUID(); });

  const c = {
    back: 'Back to Practice', eyebrow: 'AI-generated practice', title: 'New exercise', hubTitle: 'Generate a new exercise',
    note: 'AI-generated practice is not an official score. It does not change your estimate or plan.',
    report: 'Report', reported: 'This exercise was reported and is no longer available.', reportConfirm: 'Report this exercise?',
    generate: 'Generate a new exercise',
    offline: 'New exercises need a connection. You can repeat the ones you have already done.',
    generating: 'Generating and checking a new exercise…', answer: 'Check answers', audio: 'Listen to the recording',
    transcript: 'Transcript', reflection: 'Your answer', done: 'Practice recorded', reason: {
      daily_limit: "You've reached today's limit for new exercises. You can repeat the ones you've already done.",
      llm_budget: "New exercises aren't available right now. You can repeat the ones you've already done.",
      voice_budget: "Listening practice isn't available right now. You can repeat the ones you've already done.",
      pool_not_exhausted: 'Finish the fixed exercises first. You can repeat them or come back later.',
      pool_unavailable: 'This part is not available yet.',
      in_progress: 'A new exercise is already being prepared. Try again in a moment.',
      not_available: 'This exercise is no longer available.',
      already_answered: 'You already answered this exercise.',
      generation_failed: "We couldn't build a reliable exercise this time. Try again or repeat one you've already done."
    } as Record<string, string>,
    unavailable: 'New exercises are not available right now.'
  } as const;

  const exercise = $derived(data.mode === 'exercise' ? data.exercise : null);
  const payload = $derived((exercise?.payload ?? {}) as Record<string, unknown>);
  const items = $derived(Array.isArray(payload.items) ? (payload.items as Array<Record<string, unknown>>) : []);
  const questions = $derived(Array.isArray(payload.questions) ? (payload.questions as Array<Record<string, unknown>>) : []);
  const script = $derived(Array.isArray(payload.script) ? (payload.script as Array<{ speaker?: string; text?: string }>) : []);
  const answer = $derived(data.mode === 'exercise' ? data.exercise.answered : false);
</script>

<svelte:head><title>AI-generated practice · C1 Advanced</title></svelte:head>
<AppShell variant="learner" wide="reading">
  <div class="gp" id="generated-exercise" data-state={offline ? 'offline' : data.mode === 'exercise' ? (exercise?.status === 'reported' ? 'reported' : answer && feedback ? 'feedback' : 'ready') : 'hub'}>
    <Link id="generated-back" href={resolve('/app/practice')} standalone>{c.back}</Link>
    <p class="gp__eyebrow">{c.eyebrow}</p>
    <h1 class="gp__title" tabindex="-1">{c.hubTitle}</h1>
    <p class="gp__note">{c.note}</p>

    {#if data.mode === 'hub'}
      {#if data.kind && data.part && data.availability}
        {#if data.availability.canGenerate}
          {#if offline}<div id="generated-offline" role="alert" tabindex="-1" class="gp__card"><Alert tone="info">{c.offline}</Alert></div>{/if}
          <form method="POST" action="?/generate" class="gp__card" onsubmit={(event) => { if (typeof navigator !== 'undefined' && !navigator.onLine) { event.preventDefault(); offline = true; } }}>
            <input type="hidden" name="kind" value={data.kind} />
            <input type="hidden" name="part" value={data.part} />
            <Button id="generated-generate" type="submit" fullWidth>{c.generate}</Button>
          </form>
        {:else}
          <div id="generated-unavailable" role="status" tabindex="-1" class="gp__card">
            <Alert tone="info">{c.reason[data.availability.reason ?? ''] ?? c.unavailable}</Alert>
          </div>
        {/if}
      {:else}
        <div class="gp__card">
          <p>Choose a part from Practice, or use one of these:</p>
          <ul class="gp__list">
            {#each [['uoe', 2, 'Use of English · Part 2'], ['uoe', 3, 'Use of English · Part 3'], ['uoe', 4, 'Use of English · Part 4'], ['listening', 1, 'Listening · Part 1'], ['listening', 3, 'Listening · Part 3'], ['listening', 2, 'Listening · Part 2'], ['speaking_question', 1, 'Speaking · Part 1']] as const as entry (entry[0] + entry[1])}
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
              <li><a href={`/app/practice/generated?kind=${entry[0]}&part=${entry[1]}`}>{entry[2]}</a></li>
            {/each}
          </ul>
        </div>
      {/if}
      {#if data.generated && data.generated.length > 0}
        <section class="gp__card" aria-label="AI-generated practice">
          <h2 class="gp__h2">Your AI-generated practice</h2>
          <ul class="gp__list">
            {#each data.generated as item (item.id)}
              <li>
                <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
                <a href={`/app/practice/generated?id=${item.id}`}>{item.kind.replace('_', ' ')} · Part {item.part}{item.status === 'reported' ? ' (reported)' : ''}</a>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    {:else if exercise}
      {#if exercise.status === 'reported'}
        <div id="generated-reported" role="status" class="gp__card"><Alert tone="info">{c.reported}</Alert></div>
      {:else if exercise.status !== 'validated' || !exercise.payload}
        <div id="generated-unavailable" role="status" class="gp__card"><Alert tone="info">{c.reason[error ?? 'not_available'] ?? c.unavailable}</Alert></div>
      {:else}
        <div id="generated-ai-label" class="gp__badge">AI-generated practice</div>
        {#if data.kind === 'listening'}
          <div class="gp__card">
            <audio id="generated-audio" controls preload="metadata" src={`/api/v1/practice/generated/${exercise.id}/audio`} aria-label={c.audio}></audio>
          </div>
        {/if}
        <form method="POST" action={`?/answer&id=${exercise.id}`} class="gp__card">
          <input type="hidden" name="id" value={exercise.id} />
          <input type="hidden" name="attemptId" value={attemptId} />
          {#if data.kind === 'uoe'}
            {#if typeof payload.passage === 'string'}<p class="gp__passage">{payload.passage}</p>{/if}
            {#each items as item, i (String(item.number ?? i))}
              <fieldset class="gp__item" data-item={String(item.number ?? i + 1)}>
                <legend>{String(item.number ?? i + 1)}. {typeof item.stem === 'string' ? item.stem : typeof item.lead === 'string' ? item.lead : typeof item.key === 'string' ? `Key word: ${item.key}` : ''}</legend>
                {#if Array.isArray(item.options)}
                  {#each item.options as option, oi (String(oi))}
                    <label class="gp__option"><input type="radio" name={`answer_${i}`} value={String.fromCharCode(65 + oi)} /> {String.fromCharCode(65 + oi)}. {String(option)}</label>
                  {/each}
                {:else}
                  <input class="gp__input" name={`answer_${i}`} aria-label={`Answer ${i + 1}`} autocomplete="off" />
                {/if}
              </fieldset>
            {/each}
          {:else if data.kind === 'listening' && data.part === 2}
            {#each items as item, i (String(item.number ?? i))}
              <label class="gp__label" for={`generated-gap-${i + 1}`}>{typeof item.prompt === 'string' ? item.prompt : `Gap ${i + 1}`}</label>
              <input class="gp__input" id={`generated-gap-${i + 1}`} name={`answer_${i}`} autocomplete="off" />
            {/each}
          {:else if data.kind === 'listening'}
            {#each questions as q, i (String(q.number ?? i))}
              <fieldset class="gp__item" data-item={String(q.number ?? i + 1)}>
                <legend>{String(q.number ?? i + 1)}. {typeof q.prompt === 'string' ? q.prompt : ''}</legend>
                {#if Array.isArray(q.options)}
                  {#each q.options as option, oi (String(oi))}
                    <label class="gp__option"><input type="radio" name={`answer_${i}`} value={String.fromCharCode(65 + oi)} /> {String.fromCharCode(65 + oi)}. {String(option)}</label>
                  {/each}
                {/if}
              </fieldset>
            {/each}
          {:else}
            <p class="gp__passage">{typeof payload.question === 'string' ? payload.question : ''}</p>
            {#if typeof payload.guidance === 'string'}<p class="gp__note">{payload.guidance}</p>{/if}
            <label class="gp__label" for="generated-reflection">{c.reflection}</label>
            <textarea class="gp__textarea" id="generated-reflection" name="reflection" rows="4"></textarea>
          {/if}
          <Button id="generated-check" type="submit" fullWidth>{c.answer}</Button>
        </form>
        {#if feedback}
          <div id="generated-feedback" role="status" tabindex="-1" class="gp__card">
            {#each feedback.items as item (item.number)}
              <p id={`generated-feedback-${item.number}`} data-correct={String(item.correct)}>
                {item.number}. {item.correct === null ? c.done : item.correct ? 'Correct' : `Incorrect${item.expected ? ` — answer: ${item.expected}` : ''}`}
                {#if item.explanation}<span class="gp__explanation">{item.explanation}</span>{/if}
              </p>
            {/each}
            <p class="gp__note">{c.note}</p>
          </div>
        {/if}
        {#if answer && script.length > 0}
          <details id="generated-transcript" class="gp__card">
            <summary>{c.transcript}</summary>
            {#each script as line, i (i)}
              <p class="gp__line"><strong>{line.speaker ?? ''}</strong> {line.text ?? ''}</p>
            {/each}
          </details>
        {/if}
        <form method="POST" action={`?/report&id=${exercise.id}`} class="gp__report" onsubmit={(e) => { if (!confirm(c.reportConfirm)) e.preventDefault(); }}>
          <input type="hidden" name="id" value={exercise.id} />
          <Button id="generated-report" type="submit" variant="secondary" fullWidth>{c.report}</Button>
        </form>
      {/if}
    {/if}
  </div>
</AppShell>

<style>
  .gp { display: flex; flex-direction: column; gap: var(--space-4); max-width: 42rem; margin: 0 auto; padding: var(--space-4) 0; overflow-wrap: anywhere; }
  .gp__eyebrow { margin: 0; font-size: var(--font-size-sm); font-weight: 700; color: var(--color-primary); }
  .gp__title { margin: 0; font-size: var(--font-size-2xl); line-height: 1.2; }
  .gp__note { margin: 0; color: var(--color-text-muted); font-size: var(--font-size-sm); }
  .gp__card { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-md); background: var(--color-surface); }
  .gp__badge { align-self: flex-start; padding: var(--space-1) var(--space-3); border-radius: var(--radius-pill); background: var(--color-surface-alt); font-size: var(--font-size-sm); font-weight: 700; }
  .gp__h2 { margin: 0; font-size: var(--font-size-xl); }
  .gp__list { margin: 0; padding-left: var(--space-5); display: flex; flex-direction: column; gap: var(--space-2); }
  .gp__list a { display: inline-block; min-height: var(--target-large); padding: var(--space-1) 0; }
  .gp__passage { margin: 0; white-space: pre-wrap; line-height: 1.6; }
  .gp__item { display: flex; flex-direction: column; gap: var(--space-1); margin: 0; padding: var(--space-2) 0; border: 0; border-top: var(--border-width) solid var(--color-border); min-width: 0; }
  .gp__item:first-of-type { border-top: 0; }
  .gp__item legend { padding: 0; font-weight: 700; margin-bottom: var(--space-1); }
  .gp__option { display: flex; align-items: center; gap: var(--space-2); min-height: var(--target-large); }
  .gp__option input { width: 1.25rem; height: 1.25rem; }
  .gp__label { font-weight: 700; }
  .gp__input, .gp__textarea { width: 100%; min-height: var(--target-large); padding: var(--space-2); border: var(--border-width) solid var(--color-border-strong); border-radius: var(--radius-sm); font: inherit; color: var(--color-text); background: var(--color-surface); }
  .gp__textarea { min-height: 7rem; resize: vertical; }
  .gp__explanation { display: block; color: var(--color-text-muted); font-size: var(--font-size-sm); }
  .gp__line { margin: var(--space-1) 0; }
  .gp__report { display: flex; }
  audio { width: 100%; }
</style>

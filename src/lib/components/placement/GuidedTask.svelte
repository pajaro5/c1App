<script lang="ts">
  import type { ResolvedPathname } from '$app/types';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import TextField from '$lib/components/ui/TextField.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage, todayErrorText } from '$lib/i18n';
  import { skillToneClass } from '$lib/skill-tone';
  import type { GuidedTask } from './types';

  interface Props {
    task: GuidedTask;
    /** Código de error del servidor si el fallo fue de esta tarea. */
    errorCode?: string | null;
    /** Valores devueltos por el servidor en `fail` para no perder la reflexión. */
    formValues?: { reflection?: string | null } | null;
    /** H-321: si hay práctica de Listening en la app, abre `/app/listening/[taskId]`. */
    listeningHref?: ResolvedPathname | null;
  /** H-808: si hay práctica Reading P8 en la app, abre `/app/read/practice/[taskId]`. */
  readingHref?: ResolvedPathname | null;
  }

  let { task, errorCode = null, formValues = null, listeningHref = null, readingHref = null }: Props = $props();

  const MAX_LENGTH = 280;

  const skillLabels = copy.placement.result.skills as Record<string, string>;
  const tagLabel = $derived(task.examLabel ?? skillLabels[task.skill] ?? task.skill);
  // H-318 · cada tarea tiene el color y el nombre escrito de su destreza.
  const skillName = $derived(skillLabels[task.skill] ?? task.skill);
  const tone = $derived(skillToneClass(task.skill));
  // Ids DOM seguros aunque el slotKey traiga caracteres raros; el valor que se
  // envía en `taskId` es siempre el id original.
  const safeId = $derived(task.id.replace(/[^a-zA-Z0-9_-]/g, '-'));
  const fieldId = $derived(`reflection-${safeId}`);
  const promptId = $derived(`reflection-prompt-${safeId}`);
  const titleId = $derived(`task-title-${safeId}`);

  // svelte-ignore state_referenced_locally
  let reflection = $state(formValues?.reflection ?? '');
  let clientError = $state<string | null>(null);
  let pending = $state(false);

  const errorMessage = $derived(
    pending ? null : (clientError ?? todayErrorText(errorCode) ?? null)
  );
  const fieldError = $derived(errorMessage ?? undefined);

  function singleLine(raw: string): string {
    return raw.replace(/[\r\n]+/g, ' ');
  }

  function validate(): string | null {
    const value = singleLine(reflection).trim();
    if (value === '') return copy.today.errors.reflectionRequired;
    if (value.length > MAX_LENGTH) return copy.today.errors.reflectionTooLong;
    return null;
  }

  function markEdited() {
    if (clientError) clientError = null;
  }

  function focusField() {
    void tick().then(() => {
      document.getElementById(fieldId)?.focus();
    });
  }

  const submit: SubmitFunction = ({ cancel }) => {
    if (pending) {
      cancel();
      return;
    }
    const problem = validate();
    if (problem) {
      clientError = problem;
      focusField();
      cancel();
      return;
    }
    clientError = null;
    pending = true;
    return async ({ update }) => {
      try {
        // reset:false conserva la reflexión si el servidor devuelve un error.
        await update({ reset: false });
      } finally {
        pending = false;
      }
    };
  };

  const reflectionForm = enhancedForm(submit);
</script>

{#if task.done}
  <article
    class={`guided-task ${tone} guided-task--done`}
    data-skill={task.skill}
    aria-labelledby={titleId}
  >
    <header class="guided-task__head">
      <div class="guided-task__tags">
        {#if tagLabel !== skillName}
          <ExamTag label={tagLabel} />
        {/if}
        <span class="guided-task__skill">{skillName}</span>
      </div>
      <span class="guided-task__done">{copy.today.doneBadge}</span>
    </header>
    <h2 class="guided-task__title" id={titleId}>{task.title}</h2>
    {#if !listeningHref && !readingHref}
      <p class="guided-task__instructions">{task.instructions}</p>
    {/if}
    {#if readingHref}
      <div class="guided-task__practice">
        <p class="guided-task__practice-title">{copy.today.readingPractice.hereTitle}</p>
        <p class="guided-task__practice-note">{copy.today.readingPractice.note}</p>
        <LinkButton id={`reading-p8-${safeId}`} href={readingHref} variant="secondary" fullWidth>
          {copy.today.readingPractice.openAgain}
        </LinkButton>
      </div>
      <div class="guided-task__optional">
        <p class="guided-task__optional-title">{copy.today.readingPractice.outsideTitle}</p>
        <p class="guided-task__optional-text">{task.instructions}</p>
      </div>
    {/if}
    {#if listeningHref}
      <div class="guided-task__practice">
        <p class="guided-task__practice-title">{copy.today.listeningPractice.hereTitle}</p>
        <p class="guided-task__practice-note">{copy.today.listeningPractice.note}</p>
        <LinkButton
          id={`listening-practice-${safeId}`}
          href={listeningHref}
          variant="secondary"
          fullWidth
        >
          {copy.today.listeningPractice.openAgain}
        </LinkButton>
      </div>
      <div class="guided-task__optional">
        <p class="guided-task__optional-title">{copy.today.listeningPractice.outsideTitle}</p>
        <p class="guided-task__optional-text">{task.instructions}</p>
      </div>
    {/if}
    {#if task.task}
      <p class="guided-task__task-meta" data-task-id={task.task.id}>
        <span>{formatMessage(copy.today.taskDue, { date: task.task.dueDate })}</span>
        <span>·</span>
        <span>{formatMessage(copy.today.taskReason, { reason: task.task.reason })}</span>
      </p>
    {/if}
    {#if task.reflection}
      <div class="guided-task__saved">
        <p class="guided-task__saved-label">{copy.today.reflectionLabel}</p>
        <p class="guided-task__saved-text">{task.reflection}</p>
      </div>
    {/if}
  </article>
{:else}
  <article class={`guided-task ${tone}`} data-skill={task.skill} aria-labelledby={titleId}>
    <header class="guided-task__head">
      <div class="guided-task__tags">
        {#if tagLabel !== skillName}
          <ExamTag label={tagLabel} />
        {/if}
        <span class="guided-task__skill">{skillName}</span>
      </div>
      {#if task.minutes !== null && task.minutes !== undefined}
        <span class="guided-task__minutes">
          {formatMessage(copy.app.minutes, { minutes: task.minutes })}
        </span>
      {/if}
    </header>
    <h2 class="guided-task__title" id={titleId}>{task.title}</h2>
    {#if !listeningHref && !readingHref}
      <p class="guided-task__instructions">{task.instructions}</p>
    {/if}
    {#if task.task}
      <p class="guided-task__task-meta" data-task-id={task.task.id}>
        <span>{formatMessage(copy.today.taskDue, { date: task.task.dueDate })}</span>
        <span>·</span>
        <span>{formatMessage(copy.today.taskReason, { reason: task.task.reason })}</span>
      </p>
    {/if}

    {#if readingHref}
      <div class="guided-task__practice">
        <p class="guided-task__practice-title">{copy.today.readingPractice.hereTitle}</p>
        <p class="guided-task__practice-note">{copy.today.readingPractice.note}</p>
        <LinkButton id={`reading-p8-${safeId}`} href={readingHref} variant="secondary" fullWidth>
          {copy.today.readingPractice.openAgain}
        </LinkButton>
      </div>
      <div class="guided-task__optional">
        <p class="guided-task__optional-title">{copy.today.readingPractice.outsideTitle}</p>
        <p class="guided-task__optional-text">{task.instructions}</p>
      </div>
    {/if}
    {#if listeningHref}
      <div class="guided-task__practice">
        <p class="guided-task__practice-title">{copy.today.listeningPractice.hereTitle}</p>
        <p class="guided-task__practice-note">{copy.today.listeningPractice.note}</p>
        <LinkButton
          id={`listening-practice-${safeId}`}
          href={listeningHref}
          variant="secondary"
          fullWidth
        >
          {copy.today.listeningPractice.open}
        </LinkButton>
      </div>
      <div class="guided-task__optional">
        <p class="guided-task__optional-title">{copy.today.listeningPractice.outsideTitle}</p>
        <p class="guided-task__optional-text">{task.instructions}</p>
      </div>
    {/if}

    <form
      class="guided-task__form"
      method="POST"
      action="?/done"
      novalidate
      {@attach reflectionForm}
    >
      <input type="hidden" name="taskId" value={task.id} />
      <p class="guided-task__question" id={promptId}>{task.reflectionPrompt}</p>
      <TextField
        id={fieldId}
        name="reflection"
        label={copy.today.reflectionLabel}
        hint={copy.today.reflectionHint}
        maxlength={MAX_LENGTH}
        autocomplete="off"
        sanitize={singleLine}
        bind:value={reflection}
        error={fieldError}
        announceError
        aria-describedby={promptId}
        oninput={markEdited}
        required
      />
      <!-- Nota 46: el error de reflexión (cliente o servidor) se muestra una sola
           vez, asociado al campo (aria-invalid + aria-describedby) y anunciado
           con role=alert en el propio error; sin Alert duplicado. -->
      <Button type="submit" fullWidth loading={pending}>{copy.today.doneButton}</Button>
    </form>
  </article>
{/if}

<style>
  .guided-task {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--skill-accent, var(--color-border-control));
    border-radius: var(--radius-lg);
    background: var(--skill-soft, var(--color-bg));
    min-inline-size: 0;
  }

  .guided-task--done {
    border-color: var(--color-border);
    border-inline-start-color: var(--skill-accent, var(--color-primary));
  }

  .guided-task__head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .guided-task__tags {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .guided-task__skill {
    color: var(--skill-accent-strong, var(--color-text));
    font-size: var(--text-sm);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .guided-task__minutes {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .guided-task__practice {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .guided-task__practice-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .guided-task__practice-note {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  /* Encargo tanda 2 · Listening: la práctica in-app (un extracto) y la
     ampliación opcional fuera (tres extractos, instrucción C-19 existente). */
  .guided-task__optional {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .guided-task__optional-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .guided-task__optional-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .guided-task__done {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  /* El check es decorativo (CSS); el estado lo dice el texto "Done". */
  .guided-task__done::before {
    content: '✓';
  }

  .guided-task__title {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .guided-task__instructions {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  /* H-701: motivo y entrega de la tarea del tutor, visibles en Today. */
  .guided-task__task-meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .guided-task__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding-block-start: var(--space-3);
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .guided-task__question {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .guided-task__saved {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .guided-task__saved-label {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .guided-task__saved-text {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }
</style>

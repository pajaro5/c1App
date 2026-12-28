<script lang="ts">
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import TextField from '$lib/components/ui/TextField.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage, practiceErrorText } from '$lib/i18n';
  import type { ActivityFeedback, ActivityItem } from './types';

  // H-203 · Una actividad = un turno de la sesión. El load no trae claves;
  // `expected`/`explanation` solo llegan en el feedback tras enviar.
  // Envío: ?/answer con activityId + attemptId (UUID cliente) + response +
  // latencyMs + attemptNumber; tras el feedback, ?/next (sin campos).
  interface Props {
    activity: ActivityItem;
    /** Feedback devuelto por ?/answer (null antes de responder). */
    feedback?: ActivityFeedback | null;
    /** Error de ?/answer (invalid_answer | stale_item | unknown). */
    errorCode?: string | null;
    current?: number;
    total?: number;
    isLast?: boolean;
    /** H-205 PR3: modo offline; califica y avanza en cliente sin llamar al servidor. */
    offline?: {
      onAnswer: (input: {
        attemptId: string;
        response: string;
        latencyMs: number;
        attemptNumber: 1 | 2;
      }) => Promise<ActivityFeedback>;
      onNext: () => void;
    } | null;
  }

  let {
    activity,
    feedback = null,
    errorCode = null,
    current = 1,
    total = 1,
    isLast = false,
    offline = null
  }: Props = $props();

  const dragCopy = copy.practice.drag;
  const feedbackCopy = copy.practice.feedback;

  const kind = $derived.by<
    | 'drag_words'
    | 'multiple_choice'
    | 'fill_blanks'
    | 'write_definition'
    | 'frame_recognition'
    | 'structure_recognition'
  >(() => {
    const value = activity.kind;
    if (
      value === 'drag_words' ||
      value === 'multiple_choice' ||
      value === 'fill_blanks' ||
      value === 'write_definition' ||
      value === 'frame_recognition' ||
      value === 'structure_recognition'
    ) {
      return value;
    }
    if ((activity.options ?? []).length > 0) return 'multiple_choice';
    if ((activity.chunks ?? []).length > 0) return 'drag_words';
    if (activity.definition) return 'write_definition';
    return 'fill_blanks';
  });

  // H-305 · turno nuevo C-07: MC de reconocimiento (marco/estructura), sin
  // C-08, sin pistas y con feedback propio (Correct/Not quite + correcta +
  // explicación + ejemplo). No reutiliza `multiple_choice` de PHaVE.
  const isC07 = $derived(kind === 'frame_recognition' || kind === 'structure_recognition');
  const activityInstruction = $derived(
    activity.instruction?.trim() ||
      (copy.practice.instructions as Record<string, string>)[String(kind)] ||
      ''
  );

  const prompt = $derived(activity.prompt ?? '');
  const context = $derived(activity.context ?? '');
  const definition = $derived(activity.definition ?? '');
  // H-310: `come out · meaning 2 of 3` y definición corta (solo actividades PHaVE).
  const meaningLabel = $derived(activity.meaningLabel ?? '');
  const meaningDefinition = $derived(activity.meaningDefinition ?? '');
  const hint = $derived(activity.hint ?? '');
  const options = $derived(activity.options ?? []);
  const chunks = $derived(activity.chunks ?? []);
  const activityId = $derived(activity.id ?? activity.activityId ?? '');
  const learnerItemId = $derived(activity.learnerItemId ?? activity.itemId ?? '');
  const cardId = $derived(activity.cardId ?? '');
  const attemptNumber = $derived(activity.attemptNumber ?? 1);

  /** `context` con huecos `[[gap]]`: trozos entre huecos. */
  const contextParts = $derived(context ? context.split('[[gap]]') : []);
  const tokenCount = $derived(Math.max(0, contextParts.length - 1));
  const gapCount = $derived.by(() => {
    if (kind !== 'drag_words') return 0;
    return tokenCount > 0 ? tokenCount : Math.max(1, activity.gaps ?? 1);
  });

  /** drag_words: índice de chunk colocado en cada hueco (o null). */
  let placed = $state<(number | null)[]>([]);
  // Al montar (o si cambia el nº de huecos) se crea el array de huecos vacíos.
  $effect(() => {
    const count = gapCount;
    if (kind === 'drag_words' && placed.length !== count) {
      placed = Array.from({ length: count }, () => null);
    }
  });

  let selected = $state('');
  let openAnswer = $state('');
  let clientError = $state<string | null>(null);
  let answerPending = $state(false);
  let nextPending = $state(false);
  let attemptId = $state('');
  let localFeedback = $state<ActivityFeedback | null>(null);

  // En offline el feedback lo produce el motor local; en online llega del action.
  const currentFeedback = $derived(feedback ?? localFeedback);

  // UUID del intento generado en cliente (ADR-028): se crea al montar, no en SSR.
  $effect(() => {
    if (!attemptId) attemptId = newAttemptId();
  });

  // Momento en que la actividad quedó visible (para latencyMs).
  const shownAt = typeof performance !== 'undefined' ? performance.now() : 0;

  // Al llegar el feedback, el foco pasa a su contenedor (se anuncia el
  // resultado y el siguiente Tab lleva a "Next"/"Finish"); el botón "Check"
  // desaparece, así que sin esto el foco se perdería en el body.
  $effect(() => {
    if (!currentFeedback) return;
    void tick().then(() => {
      document.getElementById('practice-feedback')?.focus();
    });
  });

  // H-305 · listas de feedback C-07: el servidor puede mandar array o string.
  function listText(value: string[] | string | null | undefined): string {
    if (Array.isArray(value)) return value.filter(Boolean).join(', ');
    return typeof value === 'string' ? value.trim() : '';
  }

  const c07Use = $derived(listText(currentFeedback?.use));
  const c07Register = $derived(listText(currentFeedback?.register));

  const errorMessage = $derived(
    answerPending ? null : (clientError ?? practiceErrorText(errorCode) ?? null)
  );
  const isText = $derived(kind === 'fill_blanks' || kind === 'write_definition');
  const fieldError = $derived(isText ? (errorMessage ?? undefined) : undefined);
  const locked = $derived(Boolean(currentFeedback) || answerPending);
  const responseJson = $derived(JSON.stringify(placed));

  function newAttemptId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `a-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function markEdited() {
    if (clientError) clientError = null;
  }

  function gapWord(gapIndex: number): string | null {
    const chunkIndex = placed[gapIndex];
    if (chunkIndex === null || chunkIndex === undefined) return null;
    return chunks[chunkIndex] ?? null;
  }

  function isPlaced(chunkIndex: number): boolean {
    return placed.includes(chunkIndex);
  }

  /** Coloca el chunk en el primer hueco libre (orden de lectura). */
  function placeWord(chunkIndex: number) {
    if (locked || isPlaced(chunkIndex)) return;
    const nextGap = placed.findIndex((value) => value === null);
    if (nextGap === -1) return;
    placed[nextGap] = chunkIndex;
    markEdited();
  }

  function clearGap(gapIndex: number) {
    if (locked) return;
    if (placed[gapIndex] === null || placed[gapIndex] === undefined) return;
    placed[gapIndex] = null;
    markEdited();
  }

  function validate(): string | null {
    if (kind === 'multiple_choice' || isC07) {
      if (selected === '' || !/^\d+$/.test(selected) || Number(selected) >= options.length) {
        return copy.practice.errors.choose;
      }
      return null;
    }
    if (kind === 'drag_words') {
      if (placed.length !== gapCount || placed.some((value) => value === null)) {
        return copy.practice.errors.placeAll;
      }
      return null;
    }
    if (openAnswer.trim() === '') return copy.practice.errors.write;
    return null;
  }

  function focusFirstInvalid() {
    void tick().then(() => {
      if (kind === 'multiple_choice' || isC07) {
        document.querySelector<HTMLInputElement>('.activity__options input[name="response"]')?.focus();
      } else if (kind === 'drag_words') {
        document
          .querySelector<HTMLButtonElement>('.activity__chunk:not([aria-disabled="true"])')
          ?.focus();
      } else {
        document.getElementById('practice-answer')?.focus();
      }
    });
  }

  const submitAnswer: SubmitFunction = ({ cancel, formData }) => {
    if (answerPending || currentFeedback) {
      cancel();
      return;
    }
    const problem = validate();
    if (problem) {
      clientError = problem;
      focusFirstInvalid();
      cancel();
      return;
    }
    clientError = null;
    answerPending = true;
    if (!attemptId) attemptId = newAttemptId();
    // Los campos de control (response) ya viajan en el form; estos se añaden
    // o sobrescriben aquí (intento idempotente, latencia y número de intento).
    formData.set('activityId', activityId);
    formData.set('attemptId', attemptId);
    formData.set('attemptNumber', String(attemptNumber));
    formData.set('latencyMs', String(Math.max(0, Math.round(performance.now() - shownAt))));
    if (learnerItemId) formData.set('learnerItemId', learnerItemId);
    if (cardId) formData.set('cardId', cardId);
    if (kind === 'drag_words') formData.set('response', JSON.stringify(placed));
    if (offline) {
      // Offline: no hay action; se califica en el motor local y se pinta el feedback.
      cancel();
      const latencyMs = Math.max(0, Math.round(performance.now() - shownAt));
      const rawResponse = formData.get('response');
      const response =
        kind === 'drag_words'
          ? JSON.stringify(placed)
          : typeof rawResponse === 'string'
            ? rawResponse
            : '';
      void (async () => {
        try {
          localFeedback = await offline.onAnswer({
            attemptId,
            response,
            latencyMs,
            attemptNumber: attemptNumber === 2 ? 2 : 1
          });
        } catch {
          clientError = copy.practice.errors.generic;
        } finally {
          answerPending = false;
        }
      })();
      return;
    }
    return async ({ result, update }) => {
      try {
        if (result.type === 'success') {
          // El feedback llega como datos de la acción: se pinta sin recargar el turno.
          await update({ reset: false, invalidateAll: false });
        } else if (result.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
        }
      } finally {
        answerPending = false;
      }
    };
  };

  const nextSubmit: SubmitFunction = ({ cancel }) => {
    if (nextPending) {
      cancel();
      return;
    }
    if (offline) {
      cancel();
      offline.onNext();
      return;
    }
    nextPending = true;
    return async ({ update }) => {
      try {
        await update();
        // Turno nuevo → foco en su tarjeta; cierre → foco en el título.
        void tick().then(() => {
          const target =
            document.getElementById('practice-prompt') ??
            document.getElementById('session-close-title');
          target?.focus();
        });
      } finally {
        nextPending = false;
      }
    };
  };

  const answerForm = enhancedForm(submitAnswer);
  const nextForm = enhancedForm(nextSubmit);
</script>

<article
  class="activity"
  data-activity={kind}
  data-item-type={activity.itemType ?? undefined}
  data-c07-id={activity.c07Id ?? undefined}
  data-card-id={cardId || undefined}
>
  <div class="activity__card" id="practice-prompt" tabindex="-1">
    <span class="visually-hidden">
      {formatMessage(copy.practice.promptCount, { current, total })}
    </span>

    {#if meaningLabel}
      <p class="activity__meaning" id="practice-meaning">{meaningLabel}</p>
    {/if}
    {#if meaningDefinition && kind !== 'write_definition'}
      <p class="activity__meaning-definition" id="practice-meaning-definition">
        {meaningDefinition}
      </p>
    {/if}

    {#if prompt}
      <p class="activity__question">{prompt}</p>
    {/if}

    {#if isC07}
      <p class="activity__instruction" id="practice-instruction">{activityInstruction}</p>
    {:else if kind === 'multiple_choice'}
      <p class="activity__context">{context}</p>
    {:else if kind === 'drag_words'}
      <p class="activity__context">
        {#each contextParts as part, index (index)}
          {part}
          {#if index < contextParts.length - 1}
            <button
              type="button"
              class={['activity__gap', gapWord(index) && 'activity__gap--filled']
                .filter(Boolean)
                .join(' ')}
              aria-label={gapWord(index)
                ? formatMessage(dragCopy.filledGap, {
                    number: index + 1,
                    word: gapWord(index) ?? ''
                  })
                : formatMessage(dragCopy.emptyGap, { number: index + 1 })}
              disabled={locked}
              onclick={() => clearGap(index)}
            >
              {gapWord(index) ?? '____'}
            </button>
          {/if}
        {/each}
        {#if tokenCount === 0}
          {#each Array.from({ length: gapCount }, (_, index) => index) as gapIndex (gapIndex)}
            <button
              type="button"
              class={['activity__gap', gapWord(gapIndex) && 'activity__gap--filled']
                .filter(Boolean)
                .join(' ')}
              aria-label={gapWord(gapIndex)
                ? formatMessage(dragCopy.filledGap, {
                    number: gapIndex + 1,
                    word: gapWord(gapIndex) ?? ''
                  })
                : formatMessage(dragCopy.emptyGap, { number: gapIndex + 1 })}
              disabled={locked}
              onclick={() => clearGap(gapIndex)}
            >
              {gapWord(gapIndex) ?? '____'}
            </button>
          {/each}
        {/if}
      </p>
    {:else if kind === 'fill_blanks'}
      <p class="activity__context">
        {#each contextParts as part, index (index)}
          {part}
          {#if index < contextParts.length - 1}
            <span class="activity__blank" aria-hidden="true">
              {openAnswer.trim() || '________'}
            </span>
          {/if}
        {/each}
        {#if tokenCount === 0}
          <span class="activity__blank" aria-hidden="true">
            {openAnswer.trim() || '________'}
          </span>
        {/if}
      </p>
      {#if hint}
        <p class="activity__hint">
          <span class="activity__hint-label">{copy.practice.hintLabel}:</span>
          {hint}
        </p>
      {/if}
    {:else}
      <p class="activity__definition" id="practice-meaning-definition">{definition}</p>
    {/if}
  </div>

  {#if kind === 'drag_words'}
    <div class="activity__bank" role="group" aria-label={dragCopy.bankLabel}>
      {#each chunks as chunk, index (index)}
        <button
          type="button"
          class={['activity__chunk', isPlaced(index) && 'activity__chunk--placed']
            .filter(Boolean)
            .join(' ')}
          aria-disabled={isPlaced(index) ? 'true' : undefined}
          disabled={locked}
          onclick={() => placeWord(index)}
        >
          {chunk}
        </button>
      {/each}
    </div>
    <p class="activity__help">{dragCopy.help}</p>
  {/if}

  <form class="activity__form" method="POST" action="?/answer" novalidate {@attach answerForm}>
    <input type="hidden" name="activityId" value={activityId} />
    <input type="hidden" name="attemptId" value={attemptId} />
    <input type="hidden" name="attemptNumber" value={attemptNumber} />
    {#if learnerItemId}
      <input type="hidden" name="learnerItemId" value={learnerItemId} />
    {/if}
    {#if cardId}
      <input type="hidden" name="cardId" value={cardId} />
    {/if}

    {#if kind === 'multiple_choice' || isC07}
      <fieldset
        class="activity__options"
        aria-describedby={isC07 ? 'practice-instruction' : undefined}
      >
        <legend class="visually-hidden">{copy.practice.optionsLabel}</legend>
        {#each options as option, index (index)}
          <label class="option">
            <input
              type="radio"
              name="response"
              value={String(index)}
              bind:group={selected}
              onchange={markEdited}
              disabled={locked}
              required
            />
            <span class="option__text">{option}</span>
          </label>
        {/each}
      </fieldset>
    {:else if kind === 'drag_words'}
      <input type="hidden" name="response" value={responseJson} />
    {:else}
      <TextField
        id="practice-answer"
        name="response"
        label={copy.practice.answerLabel}
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        bind:value={openAnswer}
        error={fieldError}
        disabled={locked}
        oninput={markEdited}
        required
      />
    {/if}

    {#if !feedback}
      {#if errorMessage}
        <Alert tone="error">{errorMessage}</Alert>
      {/if}
      <Button type="submit" fullWidth loading={answerPending}>{copy.practice.check}</Button>
    {/if}
  </form>

  {#if currentFeedback}
    <div
      class="activity__feedback"
      id="practice-feedback"
      tabindex="-1"
      role={isC07 ? 'status' : undefined}
      aria-live={isC07 ? 'polite' : undefined}
      aria-atomic={isC07 ? 'true' : undefined}
      data-correct={currentFeedback.correct ? 'true' : 'false'}
    >
      {#if isC07}
        <Alert
          tone={currentFeedback.correct ? 'success' : 'error'}
          title={currentFeedback.correct ? feedbackCopy.correct : feedbackCopy.incorrect}
        >
          {#if kind === 'structure_recognition'}
            <!-- Estructura: la opción correcta ES el ejemplo de otro tema; se
                 enseña siempre como Example y, si falla, también como Answer. -->
            {#if currentFeedback.example || currentFeedback.expected}
              <p>
                {copy.practice.c07.example}: {currentFeedback.example ?? currentFeedback.expected}
              </p>
            {/if}
            {#if !currentFeedback.correct && currentFeedback.expected}
              <p>{formatMessage(feedbackCopy.answer, { answer: currentFeedback.expected })}</p>
            {/if}
          {:else}
            {#if currentFeedback.expected}
              <p>{formatMessage(feedbackCopy.answer, { answer: currentFeedback.expected })}</p>
            {/if}
            {#if currentFeedback.example}
              <p>{copy.practice.c07.example}: {currentFeedback.example}</p>
            {/if}
          {/if}
          {#if currentFeedback.note}
            <p>{currentFeedback.note}</p>
          {:else if currentFeedback.commonError}
            <p>{currentFeedback.commonError}</p>
          {/if}
          {#if currentFeedback.name || currentFeedback.pattern}
            <p>
              {[currentFeedback.name, currentFeedback.pattern].filter(Boolean).join(' · ')}
            </p>
          {/if}
          {#if c07Use}
            <p>{copy.practice.c07.use}: {c07Use}</p>
          {/if}
          {#if c07Register}
            <p>{copy.practice.c07.register}: {c07Register}</p>
          {/if}
          {#if currentFeedback.explanation && !currentFeedback.note && !currentFeedback.commonError}
            <p>{currentFeedback.explanation}</p>
          {/if}
        </Alert>
      {:else if currentFeedback.pendingEvaluation}
        <Alert tone="info" title={feedbackCopy.pendingTitle}>
          <p>{feedbackCopy.pendingText}</p>
        </Alert>
      {:else if currentFeedback.correct}
        <Alert tone="success" title={feedbackCopy.correct}>
          {#if currentFeedback.explanation}
            <p>{currentFeedback.explanation}</p>
          {/if}
        </Alert>
      {:else}
        <Alert tone="error" title={feedbackCopy.incorrect}>
          {#if currentFeedback.explanation}
            <p>{currentFeedback.explanation}</p>
          {/if}
          {#if currentFeedback.expected}
            <p>{formatMessage(feedbackCopy.answer, { answer: currentFeedback.expected })}</p>
          {/if}
        </Alert>
      {/if}

      <form method="POST" action="?/next" {@attach nextForm}>
        <input type="hidden" name="activityId" value={activityId} />
        <Button type="submit" fullWidth loading={nextPending}>
          {isLast ? copy.practice.finish : copy.practice.next}
        </Button>
      </form>
    </div>
  {/if}
</article>

<style>
  .activity {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .activity__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .activity__question {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .activity__instruction {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .activity__context {
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-medium);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
    white-space: pre-line;
  }

  .activity__meaning {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .activity__meaning-definition {
    margin: 0 0 var(--space-2);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .activity__definition {
    color: var(--color-text);
    font-family: var(--font-serif);
    font-size: var(--text-lg);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
    white-space: pre-line;
  }

  .activity__blank {
    display: inline-block;
    min-inline-size: 6rem;
    border-block-end: var(--border-width-strong) solid var(--color-primary);
    color: var(--color-primary-strong);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-align: center;
    vertical-align: baseline;
  }

  .activity__gap {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 5.5rem;
    min-block-size: var(--target-min);
    margin-inline: var(--space-1);
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border: var(--border-width) dashed var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text-muted);
    font-family: var(--font-sans);
    font-size: var(--text-md);
    font-weight: var(--font-weight-medium);
    line-height: var(--leading-snug);
    vertical-align: middle;
    cursor: pointer;
    transition:
      background-color var(--duration-fast) var(--ease-standard),
      border-color var(--duration-fast) var(--ease-standard);
  }

  .activity__gap--filled {
    border-style: solid;
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-weight: var(--font-weight-semibold);
  }

  .activity__gap:disabled {
    cursor: default;
    opacity: var(--opacity-disabled);
  }

  .activity__hint {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .activity__hint-label {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
  }

  .activity__bank {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .activity__chunk {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-block-size: var(--target-min);
    min-inline-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-4);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-md);
    font-weight: var(--font-weight-medium);
    line-height: var(--leading-snug);
    cursor: pointer;
    transition:
      background-color var(--duration-fast) var(--ease-standard),
      border-color var(--duration-fast) var(--ease-standard);
  }

  .activity__chunk:hover:not(:disabled) {
    background: var(--color-surface-alt);
  }

  .activity__chunk--placed {
    border-style: dashed;
    border-color: var(--color-border);
    background: var(--color-surface-alt);
    color: var(--color-text-muted);
    cursor: default;
  }

  .activity__chunk:disabled {
    opacity: var(--opacity-disabled);
    cursor: default;
  }

  .activity__help {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .activity__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .activity__options {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .option {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    cursor: pointer;
    transition:
      background-color var(--duration-fast) var(--ease-standard),
      border-color var(--duration-fast) var(--ease-standard);
  }

  .option:hover {
    background: var(--color-surface-alt);
  }

  .option input {
    flex: 0 0 auto;
    inline-size: var(--text-md);
    block-size: var(--text-md);
    margin: 0;
    accent-color: var(--color-primary);
  }

  .option input:focus-visible {
    outline: none;
  }

  .option:has(input:focus-visible) {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
  }

  .option:has(input:checked) {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
  }

  .option:has(input:disabled) {
    cursor: default;
  }

  .option:has(input:disabled:not(:checked)) {
    opacity: var(--opacity-disabled);
  }

  .option__text {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .activity__feedback {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .activity__feedback p + p {
    margin-block-start: var(--space-1);
  }

  .activity__feedback p {
    overflow-wrap: anywhere;
  }
</style>

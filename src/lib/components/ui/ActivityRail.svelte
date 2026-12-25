<script lang="ts">
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import ProgressBar from '$lib/components/ui/ProgressBar.svelte';
  import { copy, formatMessage } from '$lib/i18n';

  // #233 · Panel de 20rem de las actividades (design-system v0.3 §4.4).
  // Solo parte del examen, progreso, instrucciones y tiempo: NUNCA pistas ni
  // respuestas. El contenido de la actividad sigue en `main` (40rem).
  let {
    examLabel = null,
    instruction = null,
    current = 1,
    total = 1,
    minutesLeft = null,
    title = null
  }: {
    examLabel?: string | null;
    instruction?: string | null;
    current?: number;
    total?: number;
    minutesLeft?: number | null;
    title?: string | null;
  } = $props();
</script>

<div class="activity-panel" id="activity-panel" role="region" aria-label={copy.activityPanel.title}>
  <h2 class="activity-panel__title" id="activity-panel-title">
    {title || copy.activityPanel.title}
  </h2>

  {#if examLabel}
    <section class="activity-panel__section" aria-labelledby="activity-panel-exam-title">
      <h3 class="activity-panel__h" id="activity-panel-exam-title">{copy.activityPanel.exam}</h3>
      <div id="activity-panel-exam">
        <ExamTag label={examLabel} />
      </div>
    </section>
  {/if}

  <section class="activity-panel__section" aria-labelledby="activity-panel-progress-title">
    <h3 class="activity-panel__h" id="activity-panel-progress-title">
      {copy.activityPanel.progress}
    </h3>
    <p class="activity-panel__text" id="activity-panel-progress">
      {formatMessage(copy.activityPanel.progressValue, { current, total })}
    </p>
    <ProgressBar
      label={copy.activityPanel.progress}
      value={current}
      max={total}
      compact
    />
  </section>

  {#if instruction}
    <section class="activity-panel__section" aria-labelledby="activity-panel-instructions-title">
      <h3 class="activity-panel__h" id="activity-panel-instructions-title">
        {copy.activityPanel.instructions}
      </h3>
      <p class="activity-panel__text" id="activity-panel-instructions">{instruction}</p>
    </section>
  {/if}

  {#if typeof minutesLeft === 'number'}
    <section class="activity-panel__section" aria-labelledby="activity-panel-time-title">
      <h3 class="activity-panel__h" id="activity-panel-time-title">{copy.activityPanel.time}</h3>
      <p class="activity-panel__text" id="activity-panel-time">
        {formatMessage(copy.activityPanel.timeValue, { minutes: minutesLeft })}
      </p>
    </section>
  {/if}
</div>

<style>
  .activity-panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .activity-panel__title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .activity-panel__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .activity-panel__h {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-transform: uppercase;
  }

  .activity-panel__text {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }
</style>

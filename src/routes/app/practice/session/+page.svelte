<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import FirstEncounter from '$lib/components/practice/FirstEncounter.svelte';
  import PracticeActivity from '$lib/components/practice/PracticeActivity.svelte';
  import SessionClose from '$lib/components/practice/SessionClose.svelte';
  import ActivityRail from '$lib/components/ui/ActivityRail.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import ProgressBar from '$lib/components/ui/ProgressBar.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import type { PracticeActionData, PracticeData } from '$lib/components/practice/types';

  // Contrato con src/routes/app/practice/session/+page.server.ts (H-204):
  // load → { phase: 'activity', activity, progress:{current,total}, minutesLeft,
  // cap:{targetMinutes,capMinutes,offerFinish,capReached} }
  //      | { phase: 'first_encounter', firstEncounter:{ ...ficha C-08, nowYou,
  // image, audioUrl, status, examLabels }, progress, minutesLeft, cap }
  //      | { phase: 'close', close:{ minutes, movedUp, chunkChoices,
  // chosenChunkId, tomorrow, capReached } }.
  // ?/answer (activityId, attemptId, response, latencyMs, attemptNumber) →
  // datos { feedback } sin redirect; ?/next → 303 aquí; ?/finish (tope RN-03,
  // ofrecido por el servidor con cap.offerFinish) → 303 aquí (close);
  // ?/close (chunkId) → 303 /app/today; ?/first-encounter (?/encounter) y
  // ?/report (H-207) → 303 aquí (siguiente turno o cierre).
  let { data, form }: { data: PracticeData; form: PracticeActionData | null } = $props();

  const phase = $derived(data.phase ?? null);
  const progress = $derived(data.progress ?? null);
  const activity = $derived(data.activity ?? null);
  const firstEncounter = $derived(data.firstEncounter ?? null);
  const close = $derived(data.close ?? null);
  const cap = $derived(data.cap ?? null);
  const current = $derived(progress?.current ?? 1);
  const total = $derived(progress?.total ?? 1);
  const isLast = $derived(current >= total);
  const capOffer = $derived(cap?.offerFinish === true);
  const instructions = copy.practice.instructions as Record<string, string>;
  const instruction = $derived(
    activity?.instruction?.trim() ||
      (activity?.kind ? (instructions[String(activity.kind)] ?? '') : '')
  );
  const examLabel = $derived(activity?.examLabel ?? '');
  // #233 · panel de actividad (solo parte/progreso/instrucciones/tiempo).
  const hasRail = $derived(
    (phase === 'activity' && Boolean(activity)) ||
      (phase === 'first_encounter' && Boolean(firstEncounter))
  );
  const firstEncounterExamLabel = $derived(
    firstEncounter?.examLabels?.filter(Boolean).join(' · ') ?? ''
  );
  // Una instancia nueva de la actividad por turno: reinicia respuesta, intento
  // (attemptId/latencyMs) y errores sin perder el estado si solo cambia el
  // feedback o un error del mismo turno.
  const activityKey = $derived(activity?.id ?? activity?.activityId ?? '');
  // Igual que la actividad: una instancia nueva por ficha (reinicia respuesta,
  // intentos locales, attemptId y estado de report).
  const encounterKey = $derived(firstEncounter?.learnerItemId ?? firstEncounter?.cardId ?? '');

  const countText = $derived.by(() => {
    if (!progress) return '';
    const base = formatMessage(copy.practice.count, { current, total });
    if (data.minutesLeft === null || data.minutesLeft === undefined) return base;
    return `${base} · ${formatMessage(copy.practice.minutesLeft, { minutes: data.minutesLeft })}`;
  });
  const firstCountText = $derived.by(() => {
    if (!progress) return '';
    const base = formatMessage(copy.practice.firstEncounter.count, { current, total });
    if (data.minutesLeft === null || data.minutesLeft === undefined) return base;
    return `${base} · ${formatMessage(copy.practice.minutesLeft, { minutes: data.minutesLeft })}`;
  });

  let finishPending = $state(false);

  // Botón "Finish today's session" (solo cuando el servidor ofrece terminar a
  // partir de T): pasa al cierre; lo pendiente queda para mañana.
  const submitFinish: SubmitFunction = ({ cancel }) => {
    if (finishPending) {
      cancel();
      return;
    }
    finishPending = true;
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
          void tick().then(() => {
            document.getElementById('session-close-title')?.focus();
          });
        }
      } finally {
        finishPending = false;
      }
    };
  };

  const finishForm = enhancedForm(submitFinish);
</script>

<svelte:head>
  <title>{phase === 'close'
      ? 'Session complete'
      : phase === 'first_encounter'
        ? 'New chunk'
        : 'Practice'} · C1 Advanced</title>
</svelte:head>

  {#snippet activityRail()}
    {#if phase === 'activity' && activity}
      <ActivityRail
        examLabel={examLabel || null}
        instruction={instruction || null}
        {current}
        {total}
        minutesLeft={data.minutesLeft ?? null}
      />
    {:else if phase === 'first_encounter' && firstEncounter}
      <ActivityRail
        examLabel={firstEncounterExamLabel || null}
        title={copy.activityPanel.newChunk}
        {current}
        {total}
        minutesLeft={data.minutesLeft ?? null}
      />
    {/if}
  {/snippet}

<AppShell variant="focus" wide={hasRail ? 'wide' : 'reading'} rail={hasRail ? activityRail : undefined}>
  {#snippet topbar()}
    {#if phase === 'close'}
      <span class="practice__brand">{copy.app.name}</span>
      <span class="practice__topbar">{copy.today.session.title}</span>
    {:else if phase === 'first_encounter'}
      <Link href={resolve('/app/today')} standalone>{copy.practice.pause}</Link>
      {#if firstCountText}
        <span class="practice__topbar">{firstCountText}</span>
      {/if}
    {:else if phase === 'activity'}
      <Link href={resolve('/app/today')} standalone>{copy.practice.pause}</Link>
      {#if countText}
        <span class="practice__topbar">{countText}</span>
      {/if}
    {:else}
      <span class="practice__brand">{copy.app.name}</span>
      <Link href={resolve('/app/today')} standalone>{copy.practice.backToToday}</Link>
    {/if}
  {/snippet}


  {#if (phase === 'activity' && activity) || (phase === 'first_encounter' && firstEncounter)}
    <div class="practice" data-phase={phase}>
      <ProgressBar
        label={copy.practice.progressLabel}
        value={current}
        max={total}
        compact
      />

      {#if capOffer}
        <form
          class="practice__cap"
          id="practice-cap"
          method="POST"
          action="?/finish"
          {@attach finishForm}
        >
          <Alert tone="info" title={copy.practice.cap.title}>{copy.practice.cap.text}</Alert>
          <Button id="practice-finish" type="submit" fullWidth loading={finishPending}>
            {copy.practice.cap.finish}
          </Button>
        </form>
      {/if}

      {#if phase === 'activity' && activity}
        <div class="practice__intro">
          {#if examLabel}
            <ExamTag label={examLabel} />
          {/if}
          <h1 class="practice__instruction" id="practice-instruction">{instruction}</h1>
        </div>

        {#key activityKey}
          <PracticeActivity
            {activity}
            feedback={form?.feedback ?? null}
            errorCode={form?.error ?? null}
            {current}
            {total}
            {isLast}
          />
        {/key}
      {:else if phase === 'first_encounter' && firstEncounter}
        {#key encounterKey}
          <FirstEncounter
            encounter={firstEncounter}
            errorCode={form?.error ?? null}
            pendingTomorrow={form?.pendingTomorrow === true}
            pendingFor={form?.pendingFor ?? null}
          />
        {/key}
      {/if}

      <p class="practice__footer">{copy.practice.footer}</p>
    </div>
  {:else if phase === 'close' && close}
    <div class="practice practice--close" data-phase="close">
      <SessionClose
        {close}
        errorCode={form?.closeError ?? null}
        formValues={form?.values ?? null}
      />
    </div>
  {:else}
    <div class="practice">
      <h1 class="practice__instruction">{copy.practice.title}</h1>
      <Alert tone="error">{copy.practice.errors.load}</Alert>
      <div>
        <Link href={resolve('/app/today')} standalone>{copy.practice.backToToday}</Link>
      </div>
    </div>
  {/if}
</AppShell>

<style>
  .practice {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .practice__brand {
    color: var(--color-primary);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .practice__topbar {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    text-align: end;
    white-space: nowrap;
  }

  .practice__cap {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .practice__intro {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
  }

  .practice__instruction {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .practice__footer {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
    text-align: center;
  }
</style>

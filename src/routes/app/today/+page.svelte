<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import GuidedTaskCard from '$lib/components/placement/GuidedTask.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import { skillToneClass } from '$lib/skill-tone';
  import type { TodayActionData, TodayData } from '$lib/components/placement/types';

  // Contrato con src/routes/app/today/+page.server.ts (auth-dev):
  // load → { displayName, localDate, tasks: [guided/self_reported + weekly
  // writing], goal, saved } (H-108, intacto) + `blocksPending` (hoy
  // ['block2','block3']) y `session` (H-204: { state, targetMinutes,
  // capMinutes, estimatedMinutes, reviewCount, blockLabel, ... }).
  // Acción ?/done con taskId + reflection; éxito 303 a /app/today?saved=1;
  // fallo fail(400, { error, values: { taskId, reflection } }).
  // La sesión diaria (repaso + cierre) vive en /app/practice; el "bloque del
  // día" en R1 son estas tareas guiadas de Today.
  let { data, form }: { data: TodayData; form: TodayActionData | null } = $props();

  const tasks = $derived(data.tasks ?? []);
  const failedTaskId = $derived(form?.taskId ?? form?.values?.taskId ?? null);
  const dateLabel = $derived(formatLocalDate(data.localDate ?? null));
  // H-320: el aviso nombra solo los bloques que faltan según el mismo avance
  // que /app (no siempre "Blocks 2 and 3").
  const pendingBlocks = $derived(data.blocksPending ?? []);
  const blocksPending = $derived(pendingBlocks.length > 0);
  const planNoticeText = $derived.by(() => {
    if (pendingBlocks.length >= 2) return copy.today.planNotice.text;
    if (pendingBlocks[0] === 'block2') return copy.today.planNotice.textBlock2;
    if (pendingBlocks[0] === 'block3') return copy.today.planNotice.textBlock3;
    return '';
  });
  const session = $derived(data.session ?? null);
  const sessionState = $derived(session?.state ?? 'ready');
  const sessionMeta = $derived(
    session?.estimatedMinutes === null || session?.estimatedMinutes === undefined
      ? ''
      : formatMessage(copy.today.session.meta, { minutes: session.estimatedMinutes })
  );
  const reviewText = $derived.by(() => {
    const count = session?.reviewCount ?? 0;
    return count === 1
      ? copy.today.session.reviewOne
      : formatMessage(copy.today.session.review, { count });
  });
  // H-207: primeros encuentros pendientes (ítems captured). Aditivo: si el
  // server no lo manda o es 0, la tarjeta queda como en H-204.
  const newChunksText = $derived.by(() => {
    const count = session?.firstEncounterCount ?? 0;
    if (count <= 0) return '';
    return count === 1
      ? copy.today.session.newChunkOne
      : formatMessage(copy.today.session.newChunks, { count });
  });
  const blockLabel = $derived(session?.blockLabel || copy.today.session.defaultBlock);
  // H-317: tarjeta de Writing con el siguiente paso (planificar → escribir →
  // ver feedback → mejorar), derivado de H-502/H-503/H-504 en el load.
  const writing = $derived(data.writing ?? null);
  const writingStepLabel = $derived(writing ? copy.today.writing.steps[writing.step] : '');
  const writingCta = $derived(writing ? copy.today.writing.cta[writing.step] : '');
  const writingStatusLabel = $derived.by(() => {
    if (!writing || writing.step !== 'feedback') return '';
    if (writing.slow) return copy.today.writing.takingLong;
    if (writing.status === 'failed') return copy.today.writing.status.failed;
    if (writing.status === 'in_progress') return copy.today.writing.status.inProgress;
    if (writing.status === 'ready') return copy.today.writing.status.ready;
    return '';
  });

  // #233 · Plan de la semana por destreza (rail de 20rem en ≥80rem): agrupa
  // las tareas guiadas de la semana por destreza, con su color fijo y el
  // nombre escrito. No inventa datos: sale de `tasks` del load de Today.
  const SKILL_ORDER = ['reading', 'use_of_english', 'writing', 'listening', 'speaking'] as const;
  const SKILL_LABELS = copy.placement.result.skills as Record<string, string>;
  const weekSkills = $derived.by(() => {
    const groups: Record<string, { skill: string; label: string; tone: string; done: number; total: number }> = {};
    for (const task of tasks) {
      const skill = task.skill || 'other';
      const current =
        groups[skill] ??
        {
          skill,
          label: SKILL_LABELS[skill] ?? skill,
          tone: skillToneClass(skill),
          done: 0,
          total: 0
        };
      current.total += 1;
      if (task.done) current.done += 1;
      groups[skill] = current;
    }
    const order = (skill: string): number => {
      const index = (SKILL_ORDER as readonly string[]).indexOf(skill);
      return index === -1 ? SKILL_ORDER.length : index;
    };
    return Object.values(groups).sort((a, b) => order(a.skill) - order(b.skill));
  });

  // H-208: aviso in-app del recordatorio diario (N-L1). No se pinta si la
  // sesión ya está terminada; el título/cuerpo vienen de la plantilla.
  const reminderNotice = $derived(data.reminderNotice ?? null);
  const showReminder = $derived(Boolean(reminderNotice) && sessionState !== 'done');
  let reminderBusy = $state(false);
  const reminderErrorMessage = $derived(
    form?.reminderError && !reminderBusy ? copy.today.reminder.readError : null
  );

  const reminderReadSubmit: SubmitFunction = ({ cancel }) => {
    if (reminderBusy) {
      cancel();
      return;
    }
    reminderBusy = true;
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
          void tick().then(() => {
            document.getElementById('today-session-title')?.focus();
          });
        }
      } finally {
        reminderBusy = false;
      }
    };
  };

  const reminderReadForm = enhancedForm(reminderReadSubmit);

  function formatLocalDate(iso: string | null): string {
    if (!iso) return '';
    const date = new Date(`${iso}T12:00:00Z`);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC'
    }).format(date);
  }
</script>

<svelte:head>
  <title>Today · C1 Advanced</title>
</svelte:head>

<AppShell variant="learner" wide="dashboard">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbarEnd()}
    <Link href={resolve('/account')} standalone>{copy.today.accountLink}</Link>
  {/snippet}

  <div class="today">
    <div class="today__layout">
      <div class="today__main">
        <header class="today__intro">
      {#if dateLabel}
        <p class="today__date">{dateLabel}</p>
      {/if}
      <div class="today__heading">
        <h1>{copy.today.title}</h1>
        {#if data.goal?.target}
          <p class="today__goal">
            {formatMessage(copy.today.goal, { target: data.goal.target })}
          </p>
        {/if}
      </div>
    </header>

    {#if data.saved}
      <Alert tone="success">{copy.today.saved}</Alert>
    {/if}

    {#if blocksPending}
      <Alert tone="info" title={copy.today.planNotice.title}>{planNoticeText}</Alert>
    {/if}

    {#if session}
      <section
        class="today__session"
        data-session-state={sessionState}
        aria-labelledby="today-session-title"
      >
        <header class="today__session-head">
          <h2 class="today__session-title" id="today-session-title" tabindex="-1">
            {copy.today.session.title}
          </h2>
          {#if sessionState !== 'done' && sessionMeta}
            <p class="today__session-meta">{sessionMeta}</p>
          {/if}
        </header>
        {#if sessionState === 'done'}
          <Alert tone="success">{copy.today.session.done}</Alert>
        {:else}
          <ul class="today__session-parts">
            <li>{reviewText}</li>
            {#if newChunksText}
              <li>{newChunksText}</li>
            {/if}
            <li>{formatMessage(copy.today.session.block, { label: blockLabel })}</li>
            <li>{copy.today.session.close}</li>
          </ul>
          <LinkButton href={resolve('/app/practice')} fullWidth>
            {sessionState === 'in_progress'
              ? copy.today.session.continue
              : copy.today.session.start}
          </LinkButton>
        {/if}
      </section>
    {/if}

    {#if writing}
      <section
        class="today__writing"
        id="today-writing"
        data-step={writing.step}
        data-status={writing.status ?? 'none'}
        data-slow={writing.slow ? 'true' : 'false'}
        aria-labelledby="today-writing-title"
      >
        <header class="today__writing-head">
          <h2 class="today__writing-title" id="today-writing-title">{copy.today.writing.title}</h2>
          <p class="today__writing-step" id="today-writing-step">{writingStepLabel}</p>
        </header>
        {#if writingStatusLabel}
          <p class="today__writing-status" id="today-writing-status" role="status">
            {writingStatusLabel}
          </p>
        {/if}
        <LinkButton id="today-writing-link" href={resolve(writing.href)} fullWidth>
          {writingCta}
        </LinkButton>
      </section>
    {/if}

    {#if showReminder && reminderNotice}
      <section
        class="today__reminder"
        id="today-reminder"
        data-notice-id={reminderNotice.id ?? undefined}
        aria-label={reminderNotice.title || copy.today.reminder.region}
      >
        <Alert tone="info" title={reminderNotice.title ?? undefined}>
          <p class="today__reminder-body">{reminderNotice.body ?? ''}</p>
        </Alert>
        {#if reminderErrorMessage}
          <div id="today-reminder-error">
            <Alert tone="error">{reminderErrorMessage}</Alert>
          </div>
        {/if}
        <form
          id="reminder-read-form"
          method="POST"
          action="?/reminderRead"
          {@attach reminderReadForm}
        >
          <input type="hidden" name="noticeId" value={reminderNotice.id ?? ''} />
          <Button
            id="reminder-read"
            type="submit"
            variant="secondary"
            fullWidth
            loading={reminderBusy}
          >
            {copy.today.reminder.read}
          </Button>
        </form>
      </section>
    {/if}

    {#if tasks.length > 0}
      <div class="today__tasks">
        {#each tasks as task (task.id)}
          <GuidedTaskCard
            task={task}
            errorCode={failedTaskId === task.id ? (form?.error ?? null) : null}
            formValues={failedTaskId === task.id ? (form?.values ?? null) : null}
          />
        {/each}
      </div>
    {:else}
      <p class="today__empty">{copy.today.empty}</p>
    {/if}

      </div>

      <!-- #233 · Rail de 20rem en ≥80rem (debajo en pantallas menores). -->
      <aside class="today__rail" id="today-rail" aria-label={copy.today.rail.region}>
        <section class="rail-card" aria-labelledby="today-week-title">
          <h2 class="rail-card__title" id="today-week-title">{copy.today.rail.weekTitle}</h2>
          {#if weekSkills.length > 0}
            <ul class="week-plan" id="today-week-plan">
              {#each weekSkills as group (group.skill)}
                <li class={`week-plan__item ${group.tone}`} data-skill={group.skill}>
                  <span class="week-plan__dot" aria-hidden="true"></span>
                  <span class="week-plan__name">{group.label}</span>
                  <span class="week-plan__count">
                    {formatMessage(copy.today.rail.weekProgress, {
                      done: group.done,
                      total: group.total
                    })}
                  </span>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="rail-card__text">{copy.today.rail.weekEmpty}</p>
          {/if}
        </section>

        <section class="rail-card" aria-labelledby="today-rail-reminder-title">
          <h2 class="rail-card__title" id="today-rail-reminder-title">
            {copy.today.rail.reminderTitle}
          </h2>
          {#if reminderNotice?.title}
            <p class="rail-card__text">{reminderNotice.title}</p>
          {:else}
            <p class="rail-card__text">{copy.today.rail.reminderEmpty}</p>
          {/if}
          <Link href={resolve('/account')} standalone>{copy.today.rail.reminderManage}</Link>
        </section>

        <section class="rail-card" aria-labelledby="today-links-title">
          <h2 class="rail-card__title" id="today-links-title">{copy.today.rail.linksTitle}</h2>
          <div class="today__links" id="today-links">
            <Link href={resolve('/app/progress')} standalone>{copy.today.progressLink}</Link>
            <Link href={resolve('/app/placement/result')} standalone>
              {copy.today.startingPointLink}
            </Link>
          </div>
        </section>
      </aside>
    </div>
  </div>
</AppShell>

<style>
  .today {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .today__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .today__date {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .today__heading {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .today__goal {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    text-align: end;
  }

  .today__session {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-primary);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .today__session-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .today__session-title {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
  }

  .today__session-meta {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .today__session-parts {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .today__session-parts li {
    position: relative;
    padding-inline-start: var(--space-3);
  }

  .today__session-parts li::before {
    content: '';
    position: absolute;
    inset-inline-start: 0;
    inset-block-start: calc((var(--leading-snug) * var(--text-sm) - var(--space-1)) / 2);
    inline-size: var(--space-1);
    block-size: var(--space-1);
    border-radius: var(--radius-round);
    background: var(--color-primary);
  }

  .today__writing {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .today__writing-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .today__writing-title {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
  }

  .today__writing-step {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .today__writing-status {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .today__tasks {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .today__empty {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .today__reminder {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .today__reminder-body {
    overflow-wrap: anywhere;
  }

  .today__layout {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-inline-size: 0;
  }

  .today__main {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    inline-size: 100%;
    max-inline-size: var(--content-max);
    min-inline-size: 0;
  }

  .today__rail {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    inline-size: 100%;
    max-inline-size: var(--content-max);
    min-inline-size: 0;
  }

  .rail-card {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .rail-card__title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .rail-card__text {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .week-plan {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .week-plan__item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .week-plan__dot {
    flex: 0 0 auto;
    inline-size: 0.75rem;
    block-size: 0.75rem;
    border-radius: var(--radius-round);
    background: var(--skill-accent);
  }

  .week-plan__name {
    font-weight: var(--font-weight-semibold);
    overflow-wrap: anywhere;
  }

  .week-plan__count {
    margin-inline-start: auto;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .today__links {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1);
  }

  /* ≥80rem: main 40rem + rail 20rem + gap 32 = 62rem (shell de 80rem). */
  @media (min-width: 80rem) {
    .today__layout {
      display: grid;
      grid-template-columns: minmax(0, var(--content-max)) minmax(0, var(--rail-width));
      gap: var(--space-8);
      align-items: start;
    }

    .today__main,
    .today__rail {
      max-inline-size: none;
    }

    .today__rail {
      position: sticky;
      top: var(--space-8);
    }
  }
</style>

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
  // La sesión diaria (repaso + cierre) vive en /app/practice/session; el
  // "bloque del día" en R1 son estas tareas guiadas de Today. Encargo tanda 3
  // §13: Today ya no enlaza sueltos UoE/Listening ni «Reading now».
  let { data, form }: { data: TodayData; form: TodayActionData | null } = $props();

  const tasks = $derived(data.tasks ?? []);
  const adjustments = $derived(data.adjustments ?? []);
  const adjustmentKinds = copy.today.adjustmentKinds as Record<string, string>;
  const todaySkillLabels = copy.placement.result.skills as Record<string, string>;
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
  // Encargo tanda 3 · H-503/H-317: una sola tarjeta `Weekly writing`; CTA
  // `Write` y, si el texto está entregado, `Done` + `Open writing`. El estado
  // viene de `writing-today.ts` (getCreativeView → drafts.submitted_at).
  const writing = $derived(data.writing ?? null);
  const writingCta = $derived(
    writing
      ? writing.state === 'done'
        ? copy.today.writing.cta.open
        : copy.today.writing.cta.write
      : ''
  );
  const writingGenre = $derived(
    writing?.genreLabel
      ? formatMessage(copy.today.writing.genre, { genre: writing.genreLabel })
      : ''
  );
  const writingDone = $derived(writing?.state === 'done');
  // H-321: tareas guiadas de Listening con práctica dentro de la app.
  const listeningPracticeTaskIds = $derived(new Set(data.listeningPracticeTaskIds ?? []));
  const speakingPracticeTaskIds = $derived(new Set(data.speakingPracticeTaskIds ?? []));
  // H-808: práctica de Reading P8 dentro de la app (solo read-03).
  const readingP8TaskIds = $derived(new Set(data.readingP8TaskIds ?? []));

  // #233 · Plan de la semana por destreza (rail de 20rem en ≥80rem): agrupa
  // las tareas guiadas de la semana por destreza, con su color fijo y el
  // nombre escrito. No inventa datos: sale de `tasks` del load de Today.
  const SKILL_ORDER = ['reading', 'use_of_english', 'writing', 'listening', 'speaking'] as const;
  const SKILL_LABELS = copy.placement.result.skills as Record<string, string>;
  const weekSkills = $derived.by(() => {
    const groups: Record<
      string,
      { skill: string; label: string; tone: string; done: number; total: number; percent: number }
    > = {};
    for (const task of tasks) {
      const skill = task.skill || 'other';
      const current =
        groups[skill] ??
        {
          skill,
          label: SKILL_LABELS[skill] ?? skill,
          tone: skillToneClass(skill),
          done: 0,
          total: 0,
          percent: 0
        };
      current.total += 1;
      if (task.done) current.done += 1;
      current.percent = current.total > 0 ? Math.round((current.done / current.total) * 100) : 0;
      groups[skill] = current;
    }
    // Encargo tanda 3: Writing no está en `tasks` (no es tarea guiada); si la
    // tarjeta semanal existe, el rail cuenta su entrega, no una tarea extra.
    if (writing) {
      groups.writing = {
        skill: 'writing',
        label: SKILL_LABELS.writing,
        tone: skillToneClass('writing'),
        done: writing.state === 'done' ? 1 : 0,
        total: 1,
        percent: writing.state === 'done' ? 100 : 0
      };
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

<AppShell variant="learner" wide="full">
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
          <div class="today__session-body">
            <Alert tone="success">{copy.today.session.done}</Alert>
          </div>
        {:else}
          <div class="today__session-body">
            <ul class="today__session-parts">
              <li class="today__session-part tone-uoe">
                <span class="today__session-part-bar" aria-hidden="true"></span>
                <span class="today__session-part-copy">
                  <span class="today__session-part-text">{reviewText}</span>
                  <span class="today__session-part-skill">
                    {SKILL_LABELS.use_of_english ?? 'Use of English'}
                  </span>
                </span>
              </li>
              {#if newChunksText}
                <li class="today__session-part tone-writing">
                  <span class="today__session-part-bar" aria-hidden="true"></span>
                  <span class="today__session-part-copy">
                    <span class="today__session-part-text">{newChunksText}</span>
                    <span class="today__session-part-skill">
                      {copy.today.session.vocabularyLabel}
                    </span>
                  </span>
                </li>
              {/if}
              <li class="today__session-part tone-listening">
                <span class="today__session-part-bar" aria-hidden="true"></span>
                <span class="today__session-part-copy">
                  <span class="today__session-part-text">
                    {formatMessage(copy.today.session.block, { label: blockLabel })}
                  </span>
                  <span class="today__session-part-skill">{blockLabel}</span>
                </span>
              </li>
              <li class="today__session-part today__session-part--plain">
                <span class="today__session-part-bar" aria-hidden="true"></span>
                <span class="today__session-part-copy">
                  <span class="today__session-part-text">{copy.today.session.close}</span>
                </span>
              </li>
            </ul>
            <LinkButton
              href={resolve('/app/practice/session')}
              class="today__session-cta"
              fullWidth
            >
              {sessionState === 'in_progress'
                ? copy.today.session.continue
                : copy.today.session.start}
            </LinkButton>
          </div>
        {/if}
      </section>
    {/if}

    {#if writing}
      <section
        class="today__writing tone-writing"
        id="today-writing"
        data-skill="writing"
        data-state={writing.state}
        data-week-start={writing.weekStart ?? undefined}
        aria-labelledby="today-writing-title"
      >
        <header class="today__writing-head">
          <h2 class="today__writing-title" id="today-writing-title">{copy.today.writing.title}</h2>
          {#if writingGenre}
            <p class="today__writing-step" id="today-writing-genre">{writingGenre}</p>
          {/if}
        </header>
        {#if writingDone}
          <p class="today__writing-status" id="today-writing-status" role="status">
            {copy.today.writing.done}
          </p>
        {/if}
        <LinkButton
          id="today-writing-link"
          class="today__writing-cta"
          href={resolve(writing.href)}
          fullWidth
        >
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

    {#if adjustments.length > 0}
      <section
        class="today__adjustments"
        id="today-adjustments"
        aria-labelledby="today-adjustments-title"
      >
        <h2 class="today__adjustments-title" id="today-adjustments-title">
          {copy.today.adjustmentsTitle}
        </h2>
        <ul class="today__adjustment-list">
          {#each adjustments as adjustment (adjustment.id)}
            <li
              class="today__adjustment"
              data-adjustment-id={adjustment.id}
              data-kind={adjustment.kind}
            >
              <p class="today__adjustment-head">
                {adjustmentKinds[adjustment.kind] ?? adjustment.kind}{#if adjustment.skill}
                  · {todaySkillLabels[adjustment.skill] ?? adjustment.skill}{/if}
              </p>
              <p class="today__adjustment-reason">{adjustment.reason}</p>
              <p class="today__adjustment-until">
                {adjustment.validTo
                  ? formatMessage(copy.today.adjustmentsUntil, { date: adjustment.validTo })
                  : copy.today.adjustmentsOpen}
              </p>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if tasks.length > 0}
      <div class="today__tasks">
        {#each tasks as task (task.id)}
          <GuidedTaskCard
            task={task}
            errorCode={failedTaskId === task.id ? (form?.error ?? null) : null}
            formValues={failedTaskId === task.id ? (form?.values ?? null) : null}
            listeningHref={task.skill === 'listening' &&
            task.guidedTaskId &&
            listeningPracticeTaskIds.has(task.guidedTaskId)
              ? resolve('/app/listening/[taskId]', { taskId: task.guidedTaskId })
              : null}
            speakingHref={task.skill === 'speaking' &&
            task.guidedTaskId &&
            speakingPracticeTaskIds.has(task.guidedTaskId)
              ? resolve('/app/speaking/[taskId]', { taskId: task.guidedTaskId })
              : null}
            readingHref={task.skill === 'reading' &&
            task.guidedTaskId &&
            readingP8TaskIds.has(task.guidedTaskId)
              ? resolve('/app/read/practice/[taskId]', { taskId: task.guidedTaskId })
              : null}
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
                  <span class="week-plan__head">
                    <span class="week-plan__name">{group.label}</span>
                    <span class="week-plan__count">
                      {formatMessage(copy.today.rail.weekProgress, {
                        done: group.done,
                        total: group.total
                      })}
                    </span>
                  </span>
                  <span class="week-plan__bar" aria-hidden="true">
                    <span class="week-plan__fill" style={`width:${group.percent}%`}></span>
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
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .today__heading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .today__heading h1 {
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
  }

  /* Punto 58 · etiqueta del design system (como ExamTag): fondo suave, texto
     de contraste, radio de etiqueta (--radius-sm) y sin sombra de tarjeta. */
  .today__goal {
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    max-inline-size: 100%;
    overflow-wrap: anywhere;
  }

  .today__session {
    display: flex;
    flex-direction: column;
    gap: 0;
    padding: 0;
    border: 0;
    border-radius: var(--radius-xl);
    background: var(--color-bg);
    box-shadow: var(--shadow-card);
    overflow: hidden;
  }

  .today__session-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-5) var(--space-6);
    background: var(--color-primary);
    color: var(--color-bg);
  }

  .today__session-title {
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .today__session-title:focus-visible {
    outline: var(--focus-ring-width) solid var(--color-bg);
    outline-offset: var(--focus-ring-offset);
    border-radius: var(--radius-sm);
  }

  .today__session-meta {
    color: var(--color-bg);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .today__session-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-5) var(--space-6) var(--space-6);
    min-inline-size: 0;
  }

  .today__session-parts {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--color-text);
    line-height: var(--leading-snug);
  }

  .today__session-part {
    display: flex;
    align-items: stretch;
    gap: var(--space-4);
    min-inline-size: 0;
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-md);
    background: var(--skill-soft, var(--color-surface-alt));
  }

  .today__session-part-bar {
    flex: 0 0 var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--skill-accent, var(--color-border-control));
  }

  .today__session-part-copy {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: var(--space-0);
    min-inline-size: 0;
  }

  .today__session-part-text {
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .today__session-part-skill {
    color: var(--skill-accent-strong, var(--color-text-muted));
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .today__session-part--plain {
    background: var(--color-surface-alt);
  }

  .today__session-part--plain .today__session-part-text {
    font-weight: var(--font-weight-medium);
    font-size: var(--text-md);
  }

  :global(.today__session-cta) {
    min-block-size: var(--target-large);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-bold);
  }

  .today__writing {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: 0;
    border-inline-start: var(--border-width-accent) solid var(--skill-accent, var(--color-primary));
    border-radius: var(--radius-xl);
    background: var(--skill-soft, var(--color-bg));
    box-shadow: var(--shadow-card);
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

  :global(.today__writing-cta) {
    min-block-size: var(--target-large);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-bold);
  }

  .today__tasks {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  /* H-701: motivo y vigencia de los ajustes vigentes del tutor. */
  .today__adjustments {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .today__adjustments-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .today__adjustment-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .today__adjustment {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding-block-start: var(--space-2);
    border-block-start: var(--border-width) solid var(--color-border);
    min-inline-size: 0;
  }

  .today__adjustment:first-child {
    padding-block-start: 0;
    border-block-start: 0;
  }

  .today__adjustment-head {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .today__adjustment-reason,
  .today__adjustment-until {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .today__adjustment-until {
    color: var(--color-text-muted);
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
    gap: var(--space-3);
    padding: var(--space-5) var(--space-6);
    border: 0;
    border-radius: var(--radius-xl);
    background: var(--color-bg);
    box-shadow: var(--shadow-card);
    min-inline-size: 0;
  }

  .rail-card__title {
    font-size: var(--text-xl);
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
    gap: var(--space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .week-plan__item {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    color: var(--color-text);
    line-height: var(--leading-snug);
  }

  .week-plan__head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-1) var(--space-2);
    min-inline-size: 0;
  }

  .week-plan__name {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    overflow-wrap: anywhere;
  }

  .week-plan__count {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    white-space: nowrap;
  }

  .week-plan__bar {
    display: block;
    block-size: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-border);
    overflow: hidden;
  }

  .week-plan__fill {
    display: block;
    block-size: 100%;
    min-inline-size: 4%;
    border-radius: inherit;
    background: var(--skill-accent, var(--color-primary));
  }

  .today__links {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1);
  }

  /* H-318 · ≥80rem: sesión (40rem = 640) + rail de 20rem (320); el espacio
     sobrante se reparte entre ambas. En anchos menores se apilan en una
     columna. */
  @media (min-width: 80rem) {
    .today__layout {
      display: grid;
      grid-template-columns: minmax(0, 40rem) minmax(0, var(--rail-width));
      justify-content: space-between;
      gap: var(--space-5);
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

  @media (min-width: 64rem) {
    .today__heading h1 {
      font-size: var(--text-3xl);
    }
  }

    /* 53 · ancho real (≥1600): la sesión crece y el rail pasa a 420 px; sin
       huecos muertos entre ambos. */
    @media (min-width: 100rem) {
      .today__layout {
        grid-template-columns: minmax(0, 1fr) 26.25rem;
        justify-content: initial;
        gap: var(--space-6);
      }
    }
</style>

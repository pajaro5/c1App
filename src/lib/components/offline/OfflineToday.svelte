<script lang="ts">
  import { resolve } from '$app/paths';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import { isOfflineSessionDone, type OfflineBoot } from '$lib/client/offline';
  import { formatOfflineDay } from '$lib/client/offline-core';
  import OfflineReconnect from './OfflineReconnect.svelte';

  // H-205 PR3 · Today local (shell offline): sesión del día desde el bundle,
  // tareas guiadas read-only, avisos de 3/7 días y enlaces a Progress/Account.
  // Sin formularios ni `/api`; los enlaces recargan para que el SW sirva el
  // shell en la nueva URL.
  let { boot }: { boot: OfflineBoot } = $props();

  const bundle = $derived(boot.bundle ?? null);
  const state = $derived(boot.state ?? null);
  const session = $derived(bundle?.session ?? null);
  const today = $derived(bundle?.today ?? null);
  const expired = $derived(Boolean(boot.expired));
  const done = $derived(state ? isOfflineSessionDone(bundle, state) : false);
  const turnsCount = $derived(bundle?.turns?.length ?? 0);
  const pendingCount = $derived(
    Math.max(state?.pendingTurnIds?.length ?? 0, bundle?.pendingEvaluation ?? 0)
  );
  const reviews = $derived(bundle?.counts?.reviews ?? 0);
  const firstEncounters = $derived(bundle?.counts?.firstEncounters ?? 0);
  const started = $derived(
    Boolean(state?.startedAt) || session?.state === 'in_progress' || session?.state === 'closing'
  );
  const tasks = $derived(today?.tasks ?? []);
  const dateLabel = $derived(
    formatOfflineDay(today?.localDate ?? bundle?.localDay ?? state?.localDay ?? '')
  );
  const sessionState = $derived(
    done
      ? 'done'
      : expired
        ? 'expired'
        : !bundle
          ? 'no-bundle'
          : session?.state === 'closing' || turnsCount > 0
            ? started
              ? 'in_progress'
              : 'ready'
            : 'empty'
  );
</script>

<svelte:head>
  <title>{copy.offline.local.todayTitle} · C1 Advanced</title>
</svelte:head>

<AppShell variant="learner" wide="reading">
  {#snippet topbarEnd()}
    <nav class="offline-nav" aria-label="Offline navigation">
      <a class="offline-nav__link" href={resolve('/app/today')} data-sveltekit-reload aria-current="page">
        {copy.offline.local.todayLink}
      </a>
      <a class="offline-nav__link" href={resolve('/app/progress')} data-sveltekit-reload>
        {copy.offline.local.progressLink}
      </a>
      <a class="offline-nav__link" href={resolve('/account')} data-sveltekit-reload>
        {copy.offline.local.accountLink}
      </a>
    </nav>
  {/snippet}

  <div class="offline-today" id="offline-today">
    <OfflineReconnect />

    <header class="offline-today__intro">
      <h1>{copy.today.title}</h1>
      {#if dateLabel}
        <p class="offline-today__date">{dateLabel}</p>
      {/if}
      {#if today?.goal?.target}
        <p class="offline-today__goal">
          {formatMessage(copy.today.goal, { target: today.goal.target })}
        </p>
      {/if}
    </header>

    {#if expired}
      <div id="offline-expired">
        <Alert tone="info">{copy.offline.local.keepPractising}</Alert>
      </div>
    {:else if boot.backupDue}
      <div id="offline-backup-notice">
        <Alert tone="info">{copy.offline.local.backupDue}</Alert>
      </div>
    {/if}

    <section
      class="offline-card"
      id="offline-session-card"
      data-session-state={sessionState}
      aria-labelledby="offline-session-title"
    >
      <h2 id="offline-session-title">{copy.today.session.title}</h2>

      {#if done}
        <Alert tone="success">{copy.offline.local.sessionDone}</Alert>
        {#if pendingCount > 0}
          <p class="offline-today__text" id="offline-pending">
            {pendingCount === 1
              ? copy.offline.local.pendingOne
              : formatMessage(copy.offline.local.pendingMany, { count: pendingCount })}
          </p>
        {/if}
      {:else if expired}
        <p class="offline-today__text">{copy.offline.local.keepPractising}</p>
      {:else if sessionState === 'no-bundle'}
        <p class="offline-today__text">{copy.offline.local.noSession}</p>
      {:else if sessionState === 'empty'}
        <p class="offline-today__text">{copy.offline.local.nothingDue}</p>
        {#if pendingCount > 0}
          <p class="offline-today__text" id="offline-pending">
            {pendingCount === 1
              ? copy.offline.local.pendingOne
              : formatMessage(copy.offline.local.pendingMany, { count: pendingCount })}
          </p>
        {/if}
      {:else}
        {#if session?.targetMinutes}
          <p class="offline-today__meta">
            {formatMessage(copy.today.session.meta, { minutes: session.targetMinutes })}
          </p>
        {/if}
        {#if reviews > 0}
          <p class="offline-today__line">
            {reviews === 1
              ? copy.today.session.reviewOne
              : formatMessage(copy.today.session.review, { count: reviews })}
          </p>
        {/if}
        {#if firstEncounters > 0}
          <p class="offline-today__line">
            {firstEncounters === 1
              ? copy.today.session.newChunkOne
              : formatMessage(copy.today.session.newChunks, { count: firstEncounters })}
          </p>
        {/if}
        {#if pendingCount > 0}
          <p class="offline-today__text" id="offline-pending">
            {pendingCount === 1
              ? copy.offline.local.pendingOne
              : formatMessage(copy.offline.local.pendingMany, { count: pendingCount })}
          </p>
        {/if}
        <div class="offline-today__actions">
          <a
            id="offline-start-session"
            class="offline-cta"
            href={resolve('/app/practice/session')}
            data-sveltekit-reload
          >
            {started ? copy.today.session.continue : copy.today.session.start}
          </a>
        </div>
      {/if}
    </section>

    {#if tasks.length > 0}
      <section class="offline-tasks" id="offline-guided-tasks" aria-labelledby="offline-tasks-title">
        <h2 id="offline-tasks-title">{copy.offline.local.guidedTitle}</h2>
        <p class="offline-tasks__note">{copy.offline.local.guidedReadOnly}</p>
        <ul class="offline-tasks__list">
          {#each tasks as task, index (task.id ?? index)}
            <li class="offline-task" data-task-id={task.id ?? ''} data-done={task.done ? 'true' : 'false'}>
              <div class="offline-task__head">
                <h3 class="offline-task__title">{task.title ?? ''}</h3>
                {#if task.done}
                  <span class="offline-task__badge">{copy.offline.local.guidedDone}</span>
                {/if}
              </div>
              <p class="offline-task__meta">
                {#if task.examLabel}
                  <ExamTag label={task.examLabel} />
                {/if}
                {#if task.minutes}
                  <span>{formatMessage(copy.app.minutes, { minutes: task.minutes })}</span>
                {/if}
              </p>
              {#if task.instructions}
                <p class="offline-task__instructions">{task.instructions}</p>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    <p class="offline-today__links">
      <a class="offline-link" href={resolve('/app/progress')} data-sveltekit-reload>
        {copy.today.progressLink}
      </a>
    </p>
  </div>
</AppShell>

<style>
  .offline-nav {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1) var(--space-3);
  }

  .offline-nav__link {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-medium);
  }

  .offline-nav__link[aria-current='page'] {
    font-weight: var(--font-weight-semibold);
    text-decoration: underline;
  }

  .offline-today {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .offline-today__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .offline-today__date,
  .offline-today__goal,
  .offline-today__meta,
  .offline-today__line,
  .offline-today__text {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .offline-today__meta,
  .offline-today__line {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .offline-card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .offline-today__actions {
    margin-block-start: var(--space-1);
  }

  .offline-cta {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-block-size: var(--target-min);
    min-inline-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-4);
    border-radius: var(--radius-md);
    background: var(--color-primary);
    color: var(--color-bg);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-align: center;
  }

  .offline-cta:hover {
    background: var(--color-primary-strong);
  }

  .offline-tasks {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .offline-tasks__note {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .offline-tasks__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .offline-task {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .offline-task__head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .offline-task__title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .offline-task__badge {
    padding-block: var(--space-0);
    padding-inline: var(--space-2);
    border-radius: var(--radius-round);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
  }

  .offline-task__meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .offline-task__instructions {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .offline-today__links {
    margin: 0;
  }

  .offline-link {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }
</style>

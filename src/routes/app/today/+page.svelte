<script lang="ts">
  import { resolve } from '$app/paths';
  import GuidedTaskCard from '$lib/components/placement/GuidedTask.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import type { TodayActionData, TodayData } from '$lib/components/placement/types';

  // Contrato con src/routes/app/today/+page.server.ts (auth-dev):
  // load → { displayName, localDate, tasks: [guided/self_reported + weekly
  // writing], goal, saved }; acción ?/done con taskId + reflection; éxito 303
  // a /app/today?saved=1; fallo fail(400, { error, values: { taskId, reflection } }).
  let { data, form }: { data: TodayData; form: TodayActionData | null } = $props();

  const tasks = $derived(data.tasks ?? []);
  const failedTaskId = $derived(form?.taskId ?? form?.values?.taskId ?? null);
  const dateLabel = $derived(formatLocalDate(data.localDate ?? null));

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

<AppShell variant="learner" wide="reading">
  {#snippet topbarEnd()}
    <Link href={resolve('/account')} standalone>{copy.today.accountLink}</Link>
  {/snippet}

  <div class="today">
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

    <div class="today__links">
      <Link href={resolve('/app/placement/result')} standalone>
        {copy.today.startingPointLink}
      </Link>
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

  .today__links {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
  }
</style>

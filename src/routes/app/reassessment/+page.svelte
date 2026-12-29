<script lang="ts">
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import type { ReassessmentHubState } from '$lib/server/reassessment';

  let {
    data
  }: {
    data: { hub: ReassessmentHubState };
  } = $props();

  const c = copy.placement.reassessment;
  const hub = $derived(data.hub);

  const target = $derived.by(() => {
    if (hub.status === 'eligible') return '/app/reassessment/stage1';
    if (hub.status === 'in_progress' && hub.nextStep) return `/app/reassessment/${hub.nextStep}`;
    if (hub.status === 'completed') return '/app/reassessment/result';
    return '/app';
  });

  const ctaLabel = $derived.by(() => {
    if (hub.status === 'eligible') return c.start;
    if (hub.status === 'in_progress') return c.continue;
    if (hub.status === 'completed') return c.viewResult;
    return c.back;
  });

  const statusText = $derived.by(() => {
    if (hub.status === 'initial_incomplete') return c.initialIncomplete;
    if (hub.status === 'too_early') {
      const date = hub.availableAt ? new Date(hub.availableAt) : null;
      const formatted =
        date && !Number.isNaN(date.getTime())
          ? new Intl.DateTimeFormat('en-GB', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
              timeZone: 'UTC'
            }).format(date)
          : '';
      return formatMessage(c.tooEarly, { date: formatted || 'soon' });
    }
    if (hub.status === 'eligible') return c.eligible;
    if (hub.status === 'in_progress') return c.inProgress;
    return c.completed;
  });
</script>

<svelte:head>
  <title>{c.title} · C1 Advanced</title>
</svelte:head>

<AppShell variant="learner" wide="wide">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  <div class="reassessment" id="reassessment-hub" data-status={hub.status}>
    <p class="reassessment__eyebrow">{c.eyebrow}</p>
    <h1 class="reassessment__title" id="reassessment-title" tabindex="-1">{c.title}</h1>
    <p class="reassessment__intro">{c.intro}</p>
    <p class="reassessment__status" id="reassessment-status" role="status">{statusText}</p>
    <p class="reassessment__note">{c.note}</p>
    <div class="reassessment__actions">
      <LinkButton id="reassessment-cta" href={resolve(target as '/app')} fullWidth>
        {ctaLabel}
      </LinkButton>
      <Link href={resolve('/app')} standalone id="reassessment-back">{c.back}</Link>
    </div>
  </div>
</AppShell>

<style>
  .reassessment {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    max-inline-size: 40rem;
    min-inline-size: 0;
  }

  .reassessment__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .reassessment__title {
    margin: 0;
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
  }

  .reassessment__intro,
  .reassessment__status,
  .reassessment__note {
    margin: 0;
    color: var(--color-text);
    line-height: var(--leading-normal);
  }

  .reassessment__status {
    font-weight: 600;
  }

  .reassessment__note {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .reassessment__actions {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-3);
    margin-block-start: var(--space-2);
  }
</style>

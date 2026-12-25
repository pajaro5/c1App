<script lang="ts">
  import { resolve } from '$app/paths';
  import ProfileForm from '$lib/components/placement/ProfileForm.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { copy } from '$lib/i18n';
  import type {
    GoalsValues,
    InterestOption,
    PlacementFormValues,
    ProfilePageData,
    SelfAssessmentData
  } from '$lib/components/placement/types';

  // Contrato con src/routes/app/placement/profile/+page.server.ts (auth-dev):
  // load → { displayName, goals, selfAssessment, interestsOptions };
  // acción ?/save → 303 a /app/placement/vocab o fail(400, { error, values }).
  interface ProfileActionData {
    error?: string;
    values?: PlacementFormValues;
  }

  let { data, form }: { data: ProfilePageData; form: ProfileActionData | null } = $props();

  const fallbackGoals: GoalsValues = {
    examDate: null,
    horizonMonths: 12,
    minutes: 18,
    interests: []
  };

  const goals = $derived(data.goals ?? fallbackGoals);
  const selfAssessment = $derived<SelfAssessmentData | null>(data.selfAssessment ?? null);
  const interestsOptions = $derived<InterestOption[]>(data.interestsOptions ?? []);
</script>

<svelte:head>
  <title>Your profile and goals · C1 Advanced</title>
</svelte:head>

<AppShell variant="learner" wide="form">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbar()}
    <Link href={resolve('/app')} standalone>{copy.placement.profile.back}</Link>
    <span class="profile__topbar">{copy.placement.profile.topbar}</span>
  {/snippet}

  <div class="profile">
    <header class="profile__intro">
      <h1>{copy.placement.profile.title}</h1>
      <p class="profile__lead">{copy.placement.profile.intro}</p>
    </header>

    <ProfileForm
      mode="profile"
      action="?/save"
      {goals}
      {selfAssessment}
      {interestsOptions}
      errorCode={form?.error ?? null}
      formValues={form?.values ?? null}
      submitLabel={copy.placement.profile.submit}
    />

    <p class="profile__note">{copy.placement.profile.pauseNote}</p>
  </div>
</AppShell>

<style>
  .profile {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .profile__topbar {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    text-align: end;
  }

  .profile__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .profile__lead {
    max-inline-size: var(--content-max);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .profile__note {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
    text-align: center;
  }
</style>

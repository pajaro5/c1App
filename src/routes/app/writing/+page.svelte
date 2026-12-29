<script lang="ts">
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import WritingSubmit from '$lib/components/writing/WritingSubmit.svelte';
  import { normalizeWritingSubmit } from '$lib/client/writing';
  import { copy } from '$lib/i18n';

  // H-411 · `/app/writing` (WritingSubmit): load/acciones en +page.server.ts
  // (auth-dev). `?/submit` → 303 `/app/result/[evaluationId]`.
  let {
    data,
    form
  }: {
    data: unknown;
    form: { error?: string } | null;
  } = $props();

  const writing = $derived(normalizeWritingSubmit(data));
  const errorCode = $derived(form?.error ?? null);
</script>

<svelte:head>
  <title>{copy.writing.pageTitle}</title>
</svelte:head>

<AppShell variant="learner" wide="form">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  <WritingSubmit {writing} {errorCode} />
</AppShell>

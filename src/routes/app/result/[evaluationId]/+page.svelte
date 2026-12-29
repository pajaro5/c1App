<script lang="ts">
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import WritingResult from '$lib/components/writing/WritingResult.svelte';
  import { normalizeWritingResult } from '$lib/client/writing';
  import { normalizeChallenges } from '$lib/client/challenge';
  import { copy } from '$lib/i18n';

  // H-411 · `/app/result/[evaluationId]` (Result Writing H-233): load/acciones
  // en +page.server.ts (auth-dev). El load del dueño oculta bandas/citas/feedback/
  // lowConfidence/σ hasta `?/self-assessment`; `?/retry-evaluation` reencola.
  let {
    data,
    form
  }: {
    data: unknown;
    form: { error?: string } | null;
  } = $props();

  const result = $derived(normalizeWritingResult(data));
  // H-613 · impugnaciones por criterio (load extendido; null si no vienen).
  const challenges = $derived(normalizeChallenges(data));
  const errorCode = $derived(form?.error ?? null);
</script>

<svelte:head>
  <title>{copy.feedback.pageTitle}</title>
</svelte:head>

<AppShell variant="learner" wide="wide">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  <WritingResult {result} {errorCode} {challenges} />
</AppShell>

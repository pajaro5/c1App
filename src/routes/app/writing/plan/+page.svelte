<script lang="ts">
  import WritingPlan from '$lib/components/writing/WritingPlan.svelte';
  import { normalizeWritingPlan } from '$lib/client/writing-plan';

  // H-502 · `/app/writing/plan` (WritingPlan, CU-15b): load/acciones en
  // +page.server.ts (auth-dev). Pantalla propia; no modifica `/app/writing`
  // (H-411) ni `/app/placement/writing` (H-402).
  let { data }: { data: unknown } = $props();

  const plan = $derived(normalizeWritingPlan(data));
</script>

<WritingPlan {plan} />

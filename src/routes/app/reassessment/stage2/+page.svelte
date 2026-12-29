<script lang="ts">
  import PlacementStage2 from '$lib/components/placement/PlacementStage2.svelte';
  import { normalizeStage2 } from '$lib/client/placement-block2';

  // H-401 · `/app/placement/stage2` (PlacementStage2). Load/acciones en
  // +page.server.ts (auth-dev): `?/save` avanza y `?/pause` vuelve a `/app`.
  let {
    data,
    form
  }: {
    data: unknown;
    form: { error?: string } | null;
  } = $props();

  const stage2 = $derived(normalizeStage2(data));
  const errorCode = $derived(form?.error ?? null);
</script>

<svelte:head>
  <title>Stage 2 · Use of English and Reading · C1 Advanced</title>
</svelte:head>

<PlacementStage2 {stage2} {errorCode} />

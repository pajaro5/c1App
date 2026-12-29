<script lang="ts">
  import PlacementWriting from '$lib/components/placement/PlacementWriting.svelte';
  import { normalizePlacementWriting } from '$lib/client/placement-writing';

  // H-402 · `/app/placement/writing` (PlacementWriting). Load/acciones en
  // +page.server.ts (auth-dev): `?/save`, `?/pause`, `?/submit`,
  // `?/retry-evaluation`; escribir y ver el resultado en la misma ruta.
  let {
    data,
    form
  }: {
    data: unknown;
    form: { error?: string } | null;
  } = $props();

  const view = $derived(normalizePlacementWriting(data));
  const errorCode = $derived(form?.error ?? null);
</script>

<svelte:head>
  <title>Writing · C1 Advanced</title>
</svelte:head>

<PlacementWriting {view} {errorCode} />

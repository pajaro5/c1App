<script lang="ts">
  import PlacementListening from '$lib/components/placement/PlacementListening.svelte';
  import { normalizeListening } from '$lib/client/placement-block2';

  // H-401 · `/app/placement/listening` (PlacementListening). Load/acciones en
  // +page.server.ts (auth-dev): `?/play`, `?/answer`, `?/submit`; la review es
  // la misma ruta con `data-state="review"`.
  let {
    data,
    form
  }: {
    data: unknown;
    form: { error?: string; missingItemIds?: string[] } | null;
  } = $props();

  const view = $derived(normalizeListening(data));
  const errorCode = $derived(form?.error ?? null);
  const formMissingItemIds = $derived(form?.missingItemIds ?? []);
</script>

<svelte:head>
  <title>Listening · C1 Advanced</title>
</svelte:head>

<PlacementListening {view} {errorCode} {formMissingItemIds} />

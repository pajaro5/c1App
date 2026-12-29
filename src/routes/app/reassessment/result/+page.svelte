<script lang="ts">
  import Alert from '$lib/components/ui/Alert.svelte';
  import PlacementResultInitial from '$lib/components/placement/PlacementResultInitial.svelte';
  import { normalizePlacementResultInitial } from '$lib/client/placement-result';
  import { copy } from '$lib/i18n';

  // H-405 · mismo componente que H-404 en su variante `reassessment`.
  let { data }: { data: unknown } = $props();
  const view = $derived(normalizePlacementResultInitial(data));
</script>

<svelte:head>
  <title>{copy.placement.resultReassessment.title} · C1 Advanced</title>
</svelte:head>

{#if view}
  <PlacementResultInitial result={view} variant="reassessment" />
{:else}
  <Alert tone="error">{copy.placement.result.errors.generic}</Alert>
{/if}

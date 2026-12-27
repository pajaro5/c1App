<script lang="ts">
  import PlacementSpeaking from '$lib/components/placement/PlacementSpeaking.svelte';
  import { normalizePlacementSpeaking } from '$lib/client/placement-speaking';

  // H-403 · `/app/placement/speaking` (PlacementSpeaking). Load/acciones en
  // +page.server.ts (auth-dev): `?/consent`, `?/submit` multipart,
  // `?/retry-evaluation`, `?/skip-speaking`.
  let {
    data,
    form
  }: {
    data: unknown;
    form: { error?: string } | null;
  } = $props();

  const view = $derived(normalizePlacementSpeaking(data));
  const errorCode = $derived(form?.error ?? null);
</script>

<svelte:head>
  <title>Speaking · C1 Advanced</title>
</svelte:head>

<PlacementSpeaking {view} {errorCode} />

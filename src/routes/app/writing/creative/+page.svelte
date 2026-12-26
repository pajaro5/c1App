<script lang="ts">
  import Creative from '$lib/components/writing/Creative.svelte';
  import { normalizeCreative } from '$lib/client/creative';

  // H-503 · `/app/writing/creative` (Creative, CU-33/CU-15): load/acciones en
  // +page.server.ts (auth-dev). Pantalla propia; H-411 `/app/writing`, H-402 y
  // H-502 `/app/writing/plan` intactos.
  let { data }: { data: unknown } = $props();

  const view = $derived(normalizeCreative(data));
</script>

<Creative {view} />

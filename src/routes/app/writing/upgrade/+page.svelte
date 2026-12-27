<script lang="ts">
  import Upgrade from '$lib/components/writing/Upgrade.svelte';
  import { normalizeUpgrade } from '$lib/client/upgrade';

  // H-504 · `/app/writing/upgrade` (Upgrade, CU-44): load/acciones en
  // +page.server.ts (auth-dev). Pantalla propia; H-411/H-503/H-502 intactos.
  let { data }: { data: unknown } = $props();

  const view = $derived(normalizeUpgrade(data));
</script>

<Upgrade {view} />

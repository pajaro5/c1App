<script lang="ts">
  import AdminSidebar from '$lib/components/ui/AdminSidebar.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import CuratorLearnability from '$lib/components/admin/CuratorLearnability.svelte';
  import type { PageData } from './$types';

  // H-614 · `/admin/content` (CuratorLearnability). Guard curator en el server;
  // la página solo pinta la evidencia agregada y el formulario de cambio.
  let { data, form }: { data: PageData; form: { learnabilityError?: 'invalid_input' | 'not_found' } | null } = $props();
  const capabilities = $derived(data.capabilities);
</script>

<AppShell variant="admin">
  {#snippet sidebar()}
    <AdminSidebar {capabilities} />
  {/snippet}
  <CuratorLearnability
    view={data.view}
    formError={form?.learnabilityError ?? null}
    saved={data.saved}
    recalculated={data.recalculated}
  />
</AppShell>

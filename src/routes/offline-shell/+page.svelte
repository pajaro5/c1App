<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import OfflineAccount from '$lib/components/offline/OfflineAccount.svelte';
  import OfflinePractice from '$lib/components/offline/OfflinePractice.svelte';
  import OfflineProgress from '$lib/components/offline/OfflineProgress.svelte';
  import OfflineToday from '$lib/components/offline/OfflineToday.svelte';
  import { copy } from '$lib/i18n';
  import {
    isLocalLearnerPath,
    resolveOfflineBoot,
    type OfflineBoot
  } from '$lib/client/offline';

  // H-205 · Shell offline.
  // PR1: página pública genérica ("This area needs a connection.") que el SW
  // sirve como fallback de navegación.
  // PR3: si el SW la sirve para una ruta de aprendiz y hay sesión local válida
  // (c1app-meta + c1app-<id>, ≤7 días), arranca la app local desde Dexie
  // (Today/Practice/Progress/Account) sin `/api` ni `__data.json`. En
  // /offline-shell directo, rutas de staff/auth/placement o sin sesión se
  // mantiene el shell genérico.
  let mode = $state<'generic' | 'local'>('generic');
  let boot = $state<OfflineBoot | null>(null);

  onMount(() => {
    void (async () => {
      if (typeof window === 'undefined') return;
      const path = window.location.pathname;
      if (!isLocalLearnerPath(path)) {
        mode = 'generic';
        return;
      }
      if (path === '/' || path === '/app') {
        const today = await resolveOfflineBoot('/app/today');
        if (today.view !== 'generic') {
          window.location.replace('/app/today');
          return;
        }
        mode = 'generic';
        return;
      }
      const resolved = await resolveOfflineBoot(path);
      if (resolved.view === 'generic') {
        mode = 'generic';
        return;
      }
      boot = resolved;
      mode = 'local';
    })();
  });

  const pageTitle = $derived.by(() => {
    if (mode !== 'local' || !boot) return copy.offline.title;
    if (boot.view === 'practice') return copy.offline.local.practiceTitle;
    if (boot.view === 'progress') return copy.offline.local.progressTitle;
    if (boot.view === 'account') return copy.offline.local.accountTitle;
    return copy.offline.local.todayTitle;
  });
</script>

<svelte:head>
  <title>{pageTitle} · C1 Advanced</title>
  <meta name="robots" content="noindex" />
</svelte:head>

{#if mode === 'local' && boot}
  {#if boot.view === 'practice'}
    <OfflinePractice {boot} />
  {:else if boot.view === 'progress'}
    <OfflineProgress {boot} />
  {:else if boot.view === 'account'}
    <OfflineAccount {boot} />
  {:else}
    <OfflineToday {boot} />
  {/if}
{:else}
  <AppShell variant="auth">
    <div class="offline" id="offline-shell">
      <h1 class="offline__title">{copy.offline.heading}</h1>
      <p class="offline__lead">{copy.offline.connection}</p>
      <p class="offline__hint">{copy.offline.hint}</p>
      <div class="offline__actions">
        <LinkButton id="offline-retry" href={resolve('/')} fullWidth>
          {copy.offline.retry}
        </LinkButton>
      </div>
    </div>
  </AppShell>
{/if}

<style>
  .offline {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .offline__title {
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
  }

  .offline__lead {
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
  }

  .offline__hint {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .offline__actions {
    margin-block-start: var(--space-2);
    inline-size: 100%;
  }
</style>

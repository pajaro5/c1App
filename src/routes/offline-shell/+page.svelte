<script lang="ts">
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import { copy } from '$lib/i18n';

  // H-205 PR1 · Shell offline genérico y público (sin datos del usuario).
  // El service worker lo usa como fallback de navegación cuando no hay red y
  // como página de "This area needs a connection." para consolas que requieren
  // conexión. También se puede abrir directamente en /offline-shell.
</script>

<svelte:head>
  <title>{copy.offline.title} · C1 Advanced</title>
  <meta name="robots" content="noindex" />
</svelte:head>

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

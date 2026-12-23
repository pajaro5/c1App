<script lang="ts">
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { copy } from '$lib/i18n';

  // Fallback visual. La redirección real de `/` vive en
  // src/routes/+page.server.ts (auth-dev): sin sesión → /sign-in; con sesión,
  // admin → /admin y learner/tutor → /account. Si esa carga no existe, esta
  // pantalla da una salida accesible a SignIn.
</script>

<svelte:head>
  <title>C1 Advanced</title>
</svelte:head>

<AppShell variant="auth">
  <div class="home">
    <h1>{copy.app.name}</h1>
    <p class="home__tagline">{copy.auth.signIn.tagline}</p>
    <p class="home__intro">{copy.auth.signIn.intro}</p>
    <div>
      <Link href={resolve('/sign-in')} standalone>{copy.auth.signIn.title}</Link>
    </div>
  </div>
</AppShell>

<style>
  .home {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .home__tagline {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .home__intro {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
</style>

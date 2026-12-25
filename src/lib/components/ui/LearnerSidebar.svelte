<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { copy } from '$lib/i18n';

  // #233 · Menú lateral del aprendiz (≥64rem, design-system v0.3 §4.1/§4.4).
  // Mismos destinos construidos que la navegación del aprendiz: Today, Read
  // (Reading now, H-301), Practice y Progress; Account abajo. Write se añadirá
  // cuando exista su pantalla ("solo los que ya están construidos", §4.1).
  // En <64rem este bloque no se pinta (AppShell); la topbar sigue con marca y
  // Account. La página activa lleva aria-current="page".
  const pathname = $derived(page.url.pathname);

  const primary = [
    {
      key: 'today',
      label: copy.nav.today,
      href: resolve('/app/today'),
      match: (path: string) => path === '/app/today' || path.startsWith('/app/placement')
    },
    {
      key: 'read',
      label: copy.nav.read,
      href: `${resolve('/app')}#reading-now`,
      match: (path: string) => path === '/app' || path.startsWith('/app/read')
    },
    {
      key: 'practice',
      label: copy.nav.practice,
      href: resolve('/app/practice'),
      match: (path: string) => path.startsWith('/app/practice')
    },
    {
      key: 'progress',
      label: copy.nav.progress,
      href: resolve('/app/progress'),
      match: (path: string) => path.startsWith('/app/progress')
    }
  ];

  const accountActive = $derived(
    pathname === '/account' || pathname.startsWith('/account/')
  );
</script>

<div class="learner-nav" id="learner-sidebar-nav">
  <a class="learner-nav__brand" id="learner-sidebar-brand" href={resolve('/app')}>
    {copy.app.name}
  </a>
  <nav class="learner-nav__nav" aria-label={copy.nav.primary}>
    <!-- Los href ya salen de resolve(); el de Read añade el ancla #reading-now. -->
    <!-- eslint-disable svelte/no-navigation-without-resolve -->
    <ul class="learner-nav__list">
      {#each primary as item (item.key)}
        <li>
          <a
            class={`learner-nav__link${item.match(pathname) ? ' learner-nav__link--active' : ''}`}
            id={`sidebar-${item.key}`}
            href={item.href}
            aria-current={item.match(pathname) ? 'page' : undefined}
          >
            {item.label}
          </a>
        </li>
      {/each}
    </ul>
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
  </nav>
  <a
    class={`learner-nav__account${accountActive ? ' learner-nav__link--active' : ''}`}
    id="learner-sidebar-account"
    href={resolve('/account')}
    aria-current={accountActive ? 'page' : undefined}
  >
    {copy.nav.account}
  </a>
</div>

<style>
  .learner-nav {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-block-size: 100%;
    inline-size: 100%;
    min-inline-size: 0;
  }

  .learner-nav__brand {
    display: flex;
    align-items: center;
    min-block-size: var(--target-min);
    margin-block-end: var(--space-4);
    padding-inline: var(--space-3);
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-snug);
    text-decoration: none;
  }

  .learner-nav__brand:hover {
    color: var(--color-primary-strong);
  }

  .learner-nav__nav {
    flex: 1 1 auto;
  }

  .learner-nav__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .learner-nav__link,
  .learner-nav__account {
    display: flex;
    align-items: center;
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border-radius: var(--radius-md);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-medium);
    line-height: var(--leading-snug);
    text-decoration: none;
  }

  .learner-nav__link:hover,
  .learner-nav__account:hover {
    background: var(--color-surface-alt);
  }

  .learner-nav__link--active,
  .learner-nav__link--active:hover,
  .learner-nav__account.learner-nav__link--active,
  .learner-nav__account.learner-nav__link--active:hover {
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-weight: var(--font-weight-semibold);
  }

  .learner-nav__account {
    margin-block-start: auto;
  }
</style>

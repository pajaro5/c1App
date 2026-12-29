<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { copy } from '$lib/i18n';

  // #233 · Sidebar de admin (16rem ≥64rem; fila superior con scroll propio en
  // <64rem). Overview/Reported cards (platform), Content (curator, H-614) y
  // Account. Cada entrada se pinta solo si la capacidad correspondiente está
  // presente; no se pinta una entrada sin destino.
  interface Props {
    capabilities?: string[];
  }
  let { capabilities = ['platform', 'curator'] }: Props = $props();
  const canPlatform = $derived(capabilities.includes('platform'));
  const canContent = $derived(capabilities.includes('curator'));
  const pathname = $derived(page.url.pathname);
  const overviewActive = $derived(pathname === '/admin' || pathname === '/admin/');
  const contentActive = $derived(
    pathname === '/admin/content' || pathname.startsWith('/admin/content/')
  );
  const accountActive = $derived(pathname === '/account' || pathname.startsWith('/account/'));
  const brandHref = $derived(canPlatform ? resolve('/admin') : resolve('/admin/content'));
</script>

<div class="admin-nav" id="admin-nav">
  <a class="admin-nav__brand" id="admin-sidebar-brand" href={brandHref}>
    {copy.app.name}
  </a>
  <nav class="admin-nav__nav" aria-label={copy.nav.primary}>
    <!-- El ancla de Reported cards ya sale de resolve(); el lint no lo detecta. -->
    <!-- eslint-disable svelte/no-navigation-without-resolve -->
    <ul class="admin-nav__list">
      {#if canPlatform}
        <li>
          <a
            class={`admin-nav__link${overviewActive ? ' admin-nav__link--active' : ''}`}
            id="admin-sidebar-overview"
            href={resolve('/admin')}
            aria-current={overviewActive ? 'page' : undefined}
          >
            {copy.nav.adminOverview}
          </a>
        </li>
        <li>
          <a class="admin-nav__link" id="admin-sidebar-reported" href={`${resolve('/admin')}#reported-title`}>
            {copy.admin.reported.title}
          </a>
        </li>
      {/if}
      {#if canContent}
        <li>
          <a
            class={`admin-nav__link${contentActive ? ' admin-nav__link--active' : ''}`}
            id="admin-sidebar-content"
            href={resolve('/admin/content')}
            aria-current={contentActive ? 'page' : undefined}
          >
            {copy.nav.content}
          </a>
        </li>
      {/if}
    </ul>
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
  </nav>
  <a
    class={`admin-nav__account${accountActive ? ' admin-nav__link--active' : ''}`}
    id="admin-sidebar-account"
    href={resolve('/account')}
    aria-current={accountActive ? 'page' : undefined}
  >
    {copy.nav.account}
  </a>
</div>

<style>
  .admin-nav {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    inline-size: 100%;
    min-block-size: 100%;
  }

  .admin-nav__brand {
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

  .admin-nav__brand:hover {
    color: var(--color-primary-strong);
  }

  .admin-nav__nav {
    flex: 1 1 auto;
  }

  .admin-nav__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .admin-nav__link,
  .admin-nav__account {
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

  .admin-nav__link:hover,
  .admin-nav__account:hover {
    background: var(--color-surface-alt);
  }

  .admin-nav__link--active,
  .admin-nav__link--active:hover,
  .admin-nav__account.admin-nav__link--active,
  .admin-nav__account.admin-nav__link--active:hover {
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-weight: var(--font-weight-semibold);
  }

  .admin-nav__account {
    margin-block-start: auto;
  }

  /* <64rem: fila superior; los enlaces se desplazan en horizontal dentro de la
     propia sidebar, nunca en la página. */
  @media (max-width: 63.99rem) {
    .admin-nav {
      min-block-size: 0;
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-1) var(--space-2);
    }

    .admin-nav__brand {
      margin-block-end: 0;
      padding-inline: var(--space-2);
    }

    .admin-nav__nav {
      flex: 1 1 auto;
      min-inline-size: 0;
    }

    .admin-nav__list {
      flex-direction: row;
      flex-wrap: wrap;
    }

    .admin-nav__account {
      margin-block-start: 0;
    }
  }
</style>

<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { copy } from '$lib/i18n';
  import { learnerNavItems } from './learner-nav';

  // #233 · Menú lateral del aprendiz (≥64rem); H-318 lo pinta oscuro pegado al
  // borde izquierdo. Mismos destinos que la barra inferior: Today, Read
  // (Reading now, H-301), Practice, Write (H-503), Progress y Notebook (H-811); Account abajo.
  // En <64rem este bloque no se pinta (AppShell); la topbar sigue con marca y
  // Account. La página activa lleva aria-current="page".
  const pathname = $derived(page.url.pathname);

  const accountActive = $derived(
    pathname === '/account' ||
      pathname.startsWith('/account/') ||
      pathname === '/my-data' ||
      pathname.startsWith('/my-data/')
  );
</script>

{#snippet navIcon(key: string)}
  <svg
    class="learner-nav__icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {#if key === 'today'}
      <path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
    {:else if key === 'read'}
      <path d="M2 5a9 9 0 0 1 10 1 9 9 0 0 1 10-1v14a9 9 0 0 0-10 1 9 9 0 0 0-10-1z" />
      <path d="M12 6v14" />
    {:else if key === 'practice'}
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4" />
    {:else if key === 'write'}
      <path d="M4 20l1-5L16 4l4 4L9 19z" />
    {:else if key === 'progress'}
      <path d="M4 20V11M12 20V4M20 20v-6" />
    {:else if key === 'notebook'}
      <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" />
      <path d="M5 17a3 3 0 0 1 3-3h11M9 8h7M9 11h5" />
    {:else if key === 'account'}
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21v-2a6 6 0 0 1 12 0v2" />
    {/if}
  </svg>
{/snippet}

<div class="learner-nav" id="learner-sidebar-nav">
  <a class="learner-nav__brand" id="learner-sidebar-brand" href={resolve('/app')}>
    {copy.app.name}
  </a>
  <nav class="learner-nav__nav" aria-label={copy.nav.primary}>
    <!-- Los href ya salen de resolve(); Read apunta a su pantalla propia /app/read. -->
    <!-- eslint-disable svelte/no-navigation-without-resolve -->
    <ul class="learner-nav__list">
      {#each learnerNavItems as item (item.key)}
        <li>
          <a
            class={`learner-nav__link${item.match(pathname) ? ' learner-nav__link--active' : ''}`}
            id={item.key === 'notebook' ? 'nav-notebook' : `sidebar-${item.key}`}
            href={item.href}
            aria-current={item.match(pathname) ? 'page' : undefined}
          >
            {@render navIcon(item.key)}
            <span class="learner-nav__label">{item.label}</span>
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
    {@render navIcon('account')}
    <span class="learner-nav__label">{copy.nav.account}</span>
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
    padding-block: 0 var(--space-5);
    padding-inline: var(--space-3);
    color: var(--color-sidebar-text-strong);
    font-size: var(--sidebar-brand-size);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-snug);
    text-decoration: none;
    overflow-wrap: anywhere;
  }

  .learner-nav__brand:hover {
    color: var(--color-sidebar-text);
  }

  .learner-nav__brand:focus-visible {
    outline: var(--focus-ring-width) solid var(--color-sidebar-focus);
    outline-offset: var(--focus-ring-offset);
    border-radius: var(--radius-sm);
  }

  .learner-nav__nav {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  .learner-nav__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .learner-nav__link,
  .learner-nav__account {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-block-size: var(--sidebar-item-min);
    min-inline-size: 0;
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border-radius: var(--radius-md);
    color: var(--color-sidebar-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-decoration: none;
  }

  .learner-nav__icon {
    flex: 0 0 auto;
    inline-size: var(--sidebar-icon-size);
    block-size: var(--sidebar-icon-size);
    stroke-width: var(--icon-stroke-width);
  }

  .learner-nav__label {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .learner-nav__link:hover,
  .learner-nav__account:hover {
    background: var(--color-sidebar-hover);
    color: var(--color-sidebar-text-strong);
  }

  .learner-nav__link:focus-visible,
  .learner-nav__account:focus-visible {
    outline: var(--focus-ring-width) solid var(--color-sidebar-focus);
    outline-offset: var(--focus-ring-offset);
  }

  .learner-nav__link--active,
  .learner-nav__link--active:hover,
  .learner-nav__account.learner-nav__link--active,
  .learner-nav__account.learner-nav__link--active:hover {
    background: var(--color-sidebar-active);
    color: var(--color-sidebar-text-strong);
    font-weight: var(--font-weight-bold);
  }

  .learner-nav__account {
    margin-block-start: auto;
  }
</style>

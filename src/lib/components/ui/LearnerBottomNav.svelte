<script lang="ts">
  import { page } from '$app/state';
  import { learnerNavItems } from './learner-nav';

  // #233 · Barra inferior del aprendiz (<64rem, design-system §4.1): los
  // mismos destinos que el menú lateral, incluido Write. AppShell la monta
  // automáticamente en las pantallas learner con navegación; las actividades
  // (variant="focus") no la llevan.
  const pathname = $derived(page.url.pathname);
</script>

<!-- Los href ya salen de resolve() en learnerNavItems. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
<ul class="learner-bottom-nav" id="learner-bottom-nav">
  {#each learnerNavItems as item (item.key)}
    <li>
      <a
        class={`learner-bottom-nav__link${item.match(pathname) ? ' learner-bottom-nav__link--active' : ''}`}
        id={item.key === 'notebook' ? 'nav-notebook-mobile' : `bottom-${item.key}`}
        data-nav-notebook={item.key === 'notebook' ? 'true' : undefined}
        href={item.href}
        aria-current={item.match(pathname) ? 'page' : undefined}
      >
        {item.label}
      </a>
    </li>
  {/each}
</ul>
<!-- eslint-enable svelte/no-navigation-without-resolve -->

<style>
  .learner-bottom-nav {
    display: flex;
    flex: 1 1 auto;
    align-items: stretch;
    justify-content: space-around;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .learner-bottom-nav li {
    display: flex;
    flex: 1 1 0;
    min-inline-size: 0;
  }

  .learner-bottom-nav__link {
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    justify-content: center;
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: 0;
    border-radius: var(--radius-md);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-medium);
    line-height: var(--leading-snug);
    text-align: center;
    text-decoration: none;
    white-space: nowrap;
  }

  .learner-bottom-nav__link:hover {
    background: var(--color-surface-alt);
  }

  .learner-bottom-nav__link--active,
  .learner-bottom-nav__link--active:hover {
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-weight: var(--font-weight-semibold);
  }
</style>

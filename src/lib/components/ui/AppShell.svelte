<script lang="ts">
  import type { ResolvedPathname } from '$app/types';
  import type { Snippet } from 'svelte';
  import copy from '$lib/i18n/en.json';

  interface Props {
    /**
     * `auth`: pantallas públicas de acceso (fondo surface-alt, columna estrecha).
     * `focus`: actividades de evaluación o práctica (barra superior compacta,
     *   sin barra inferior para dar foco, design-system §4.1).
     * `learner`: aprendiz (sin barra lateral; barra inferior si se pasa `bottomNav`).
     * `tutor` / `admin`: web (barra lateral si se pasa `sidebar`).
     */
    variant?: 'auth' | 'focus' | 'learner' | 'tutor' | 'admin';
    /**
     * Ancho de la columna en escritorio (≥64rem) para `focus` y `learner`:
     * `wide` = hub, `form` = perfil, `reading` = lectura, `account` = Account.
     * En móvil/tablet `focus` sigue en columna estrecha y `learner` en 40rem.
     */
    wide?: 'wide' | 'form' | 'reading' | 'account';
    children: Snippet;
    /**
     * Si se pasa, la marca es un enlace interno ya resuelto con `resolve()`
     * (`href={resolve('/...')}`); si no, texto. La navegación real la decidirá cada rol (H-005).
     */
    brandHref?: ResolvedPathname;
    /** Contenido opcional a la derecha de la barra superior (p. ej. botón de cuenta). */
    topbarEnd?: Snippet;
    /**
     * Sustituye todo el contenido de la barra superior. Para actividades:
     * Back/Pause a la izquierda y el progreso a la derecha.
     */
    topbar?: Snippet;
    /** Barra inferior del aprendiz (5 destinos: Today · Read · Practice · Write · Progress, R1). */
    bottomNav?: Snippet;
    /** Barra lateral de tutor/admin (R1). */
    sidebar?: Snippet;
  }

  let {
    variant = 'auth',
    wide = 'wide',
    children,
    brandHref,
    topbarEnd,
    topbar,
    bottomNav,
    sidebar
  }: Props = $props();

  const hasSidebar = $derived(Boolean(sidebar) && (variant === 'tutor' || variant === 'admin'));
  const hasBottomNav = $derived(Boolean(bottomNav) && variant === 'learner');
</script>

<a class="skip-link" href="#main-content">{copy.app.skipToContent}</a>

<div class="shell shell--{variant} shell--wide-{wide}">
  {#if hasSidebar}
    <aside class="shell__sidebar">{@render sidebar?.()}</aside>
  {/if}

  <div class="shell__column">
    <header class="shell__topbar">
      {#if topbar}
        {@render topbar()}
      {:else}
        {#if brandHref}
          <a class="shell__brand shell__brand--link" href={brandHref}>{copy.app.name}</a>
        {:else}
          <span class="shell__brand">{copy.app.name}</span>
        {/if}
        {#if topbarEnd}
          <div class="shell__topbar-end">{@render topbarEnd()}</div>
        {/if}
      {/if}
    </header>

    <!-- tabindex="-1" permite que el skip link mueva el foco aquí. -->
    <main id="main-content" class="shell__main" tabindex="-1">
      {@render children()}
    </main>

    {#if hasBottomNav}
      <nav class="shell__bottom" aria-label="Primary">{@render bottomNav?.()}</nav>
    {/if}
  </div>
</div>

<style>
  .shell {
    display: flex;
    min-block-size: var(--viewport-min-block);
    background: var(--color-bg);
    color: var(--color-text);
  }

  .shell--auth,
  .shell--focus {
    background: var(--color-surface-alt);
  }

  /* Ancho de la columna según variante y breakpoint. `--shell-max` incluye el
     padding lateral; la barra superior y el contenido comparten el mismo eje. */
  .shell--auth {
    --shell-max: var(--auth-max);
  }

  .shell--focus {
    --shell-max: var(--auth-max);
  }

  .shell--learner {
    --shell-max: var(--content-max);
  }

  /* Tablet (48–63.99rem): las actividades ganan algo de aire (40rem). */
  @media (min-width: 48rem) {
    .shell--focus {
      --shell-max: var(--content-max);
    }
  }

  /* Escritorio (≥64rem): cada página elige su ancho cómodo. */
  @media (min-width: 64rem) {
    .shell--focus.shell--wide-wide {
      --shell-max: var(--wide-max);
    }

    .shell--focus.shell--wide-form {
      --shell-max: var(--form-max);
    }

    .shell--focus.shell--wide-reading {
      --shell-max: var(--content-max);
    }

    /* H-306 stopgap: aviso de privacidad y prompt LLM (auth + reading) a
       40rem solo en escritorio; móvil/tablet conservan auth 26rem y sus
       paddings. La política final de escritorio es task-72. */
    .shell--auth.shell--wide-reading {
      --shell-max: var(--content-max);
    }

    .shell--learner.shell--wide-account {
      --shell-max: var(--account-max);
    }
  }

  .shell__column {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-inline-size: 0;
  }

  /* Vista web de tutor/admin: lateral + contenido; si no cabe, la columna
     baja debajo de la barra lateral en lugar de provocar scroll horizontal. */
  .shell--tutor .shell__column,
  .shell--admin .shell__column {
    flex: 1 1 var(--content-max);
    min-inline-size: 0;
  }

  .shell__sidebar {
    flex: 0 1 var(--sidebar-width);
    min-inline-size: 0;
    padding: var(--space-4);
    border-inline-end: var(--border-width) solid var(--color-border);
    background: var(--color-surface-alt);
  }

  .shell__topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    min-block-size: var(--topbar-min-height);
    padding-block: var(--space-2);
    padding-inline: var(--space-4);
  }

  .shell__brand {
    color: var(--color-primary);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-decoration: none;
  }

  .shell__brand--link:hover {
    color: var(--color-primary-strong);
    text-decoration: underline;
    text-underline-offset: var(--underline-offset);
  }

  .shell__topbar-end {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .shell__main {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  /* --- Columnas centradas: auth (siempre 26rem), focus y learner ----------- */

  .shell--auth .shell__topbar,
  .shell--auth .shell__main,
  .shell--focus .shell__topbar,
  .shell--focus .shell__main,
  .shell--learner .shell__topbar,
  .shell--learner .shell__main {
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: var(--shell-max);
    margin-inline: auto;
  }

  /* --- Público (SignIn, check-email) --------------------------------------- */

  .shell--auth .shell__topbar {
    min-block-size: 0;
    padding-block-start: var(--space-8);
    padding-block-end: 0;
    padding-inline: var(--space-4);
  }

  .shell--auth .shell__main {
    padding-block: var(--space-5) var(--space-8);
    padding-inline: var(--space-4);
  }

  /* --- Actividades (evaluación): barra compacta ---------------------------- */

  .shell--focus .shell__topbar {
    min-block-size: 0;
    padding-block-start: var(--space-5);
    padding-block-end: 0;
    padding-inline: var(--space-4);
  }

  .shell--focus .shell__main {
    padding-block: var(--space-4) var(--space-8);
    padding-inline: var(--space-4);
  }

  /* --- Aprendiz / web ----------------------------------------------------- */

  .shell--learner .shell__main {
    padding-block: var(--space-2) var(--space-6);
    padding-inline: var(--space-4);
  }

  @media (min-width: 64rem) {
    .shell--focus .shell__topbar {
      padding-block-start: var(--space-6);
    }

    .shell--focus .shell__main {
      padding-block-start: var(--space-5);
    }

    .shell--learner .shell__main {
      padding-block-start: var(--space-4);
    }
  }

  .shell--tutor .shell__main,
  .shell--admin .shell__main {
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: var(--layout-max);
    margin-inline: auto;
    padding-block: var(--space-2) var(--space-8);
    padding-inline: var(--space-4);
  }

  /* Barra inferior del aprendiz: en el flujo (no fija), así nunca tapa el foco. */
  .shell__bottom {
    display: flex;
    align-items: stretch;
    justify-content: space-around;
    gap: var(--space-1);
    padding: var(--space-2);
    border-block-start: var(--border-width) solid var(--color-border);
    background: var(--color-bg);
  }
</style>

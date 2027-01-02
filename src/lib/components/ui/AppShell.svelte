<script lang="ts">
  import type { ResolvedPathname } from '$app/types';
  import type { Snippet } from 'svelte';
  import copy from '$lib/i18n/en.json';
  import LearnerBottomNav from './LearnerBottomNav.svelte';

  interface Props {
    /**
     * `auth`: pantallas públicas de acceso (fondo surface-alt, columna estrecha).
     * `focus`: actividades de evaluación o práctica (barra superior compacta,
     *   sin barra inferior para dar foco, design-system §4.1).
     * `learner`: aprendiz (menú lateral si se pasa `sidebar` y ≥64rem; barra
     *   inferior si se pasa `bottomNav`).
     * `tutor` / `admin`: web (barra lateral si se pasa `sidebar`).
     */
    variant?: 'auth' | 'focus' | 'learner' | 'tutor' | 'admin';
    /**
     * Ancho de la columna en escritorio (≥64rem) para `focus` y `learner`:
     * `wide` = hub, `form` = perfil, `reading` = lectura, `account` = Account,
     * `dashboard` = páginas del aprendiz con menú lateral (#233: Today,
     * Progress, Result, Account/Perfil; shell 80rem = 14 sidebar + 4 padding +
     * 62 contenido). `reader` (entrega 2 · punto 53) es el lector ancho:
     * main fluido hasta `--reader-main-max` (1600) con sidebar de 220; a 1366
     * conserva el ancho normal de 1100–1200. En móvil/tablet `focus` sigue en
     * columna estrecha y `learner` en 40rem.
     */
    wide?: 'wide' | 'form' | 'reading' | 'account' | 'dashboard' | 'reader' | 'full';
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
    /** Barra lateral de tutor/admin (R1) o menú lateral del aprendiz (≥64rem, #233). */
    sidebar?: Snippet;
    /**
     * #233 · Banda de marca para la pantalla partida de acceso (SignIn,
     * check-email): a la izquierda en ≥64rem y arriba en móvil/tablet. La
     * tarjeta de acceso conserva la columna de --auth-max.
     */
    band?: Snippet;
    /**
     * #233 · Panel lateral de 20rem para actividades (sin sidebar, tarjeta de
     * actividad de 40rem) y Reader (con sidebar). En ≥64rem va a la derecha de
     * `main`; en <64rem queda encima de `main` (cabecera) salvo `railAfter`.
     * Nunca debe contener pistas ni respuestas.
     */
    rail?: Snippet;
    /** En <64rem el rail va debajo de main (Reader: "panel debajo"). */
    railAfter?: boolean;
    /** Nombre accesible del aside del rail (p. ej. "Captures in this chapter"). */
    railLabel?: string;
  }

  let {
    variant = 'auth',
    wide = 'wide',
    children,
    brandHref,
    topbarEnd,
    topbar,
    bottomNav,
    sidebar,
    band,
    rail,
    railAfter = false,
    railLabel
  }: Props = $props();

  // #233 · El menú lateral del aprendiz solo existe en ≥64rem: se monta bajo
  // demanda con matchMedia (en móvil/tablet no queda en el DOM ni cuenta para
  // el orden de tabulación). Admin/tutor conservan su sidebar en todos los
  // tamaños (en <64rem pasa a fila superior).
  const DESKTOP_QUERY = '(min-width: 64rem)';
  let isDesktop = $state(false);

  $effect(() => {
    if (typeof window === 'undefined') return;
    const media = window.matchMedia(DESKTOP_QUERY);
    const update = () => {
      isDesktop = media.matches;
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  });

  const hasSidebar = $derived(
    Boolean(sidebar) &&
      (variant === 'tutor' || variant === 'admin' || (variant === 'learner' && isDesktop))
  );
  // En móvil/tablet la barra inferior usa los mismos destinos que el menú
  // lateral (design-system §4.1): si la pantalla learner trae sidebar, la
  // barra se monta sola salvo que se pase un `bottomNav` propio. Las
  // actividades (`focus`) no la llevan.
  const hasBottomNav = $derived(
    variant === 'learner' && !isDesktop && (Boolean(bottomNav) || Boolean(sidebar))
  );
</script>

<a class="skip-link" href="#main-content">{copy.app.skipToContent}</a>

<div
  class={`shell shell--${variant} shell--wide-${wide}${hasSidebar ? ' shell--has-sidebar' : ''}${topbar ? ' shell--has-topbar' : ''}${band ? ' shell--has-band' : ''}${rail ? ' shell--has-rail' : ''}${railAfter ? ' shell--rail-after' : ''}`}
>
  {#if band}
    <aside class="shell__band">{@render band()}</aside>
  {/if}
  {#if hasSidebar}
    <aside
      class="shell__sidebar"
      id={variant === 'learner'
        ? 'learner-sidebar'
        : variant === 'admin'
          ? 'admin-sidebar'
          : undefined}
    >
      {@render sidebar?.()}
    </aside>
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

    {#if rail}
      <aside class="shell__rail" aria-label={railLabel}>{@render rail()}</aside>
    {/if}

    {#if hasBottomNav}
      <nav class="shell__bottom" aria-label="Primary">
        {#if bottomNav}
          {@render bottomNav()}
        {:else}
          <LearnerBottomNav />
        {/if}
      </nav>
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

  /* H-318 · base 18 px para el aprendiz; auth, tutor y admin conservan 16 px. */
  .shell--auth,
  .shell--tutor,
  .shell--admin {
    font-size: var(--text-md);
  }

  .shell--auth,
  .shell--focus,
  .shell--learner {
    background: var(--color-surface-alt);
  }

  /* #233 · Pantalla partida de acceso: banda de marca + tarjeta de 26rem. */
  .shell__band {
    display: flex;
    align-items: center;
    min-block-size: 7rem;
    padding-block: var(--space-6);
    padding-inline: var(--space-5);
    background: var(--color-primary);
    color: var(--color-bg);
  }

  .shell--auth.shell--has-band {
    flex-direction: column;
    background: var(--color-bg);
  }

  .shell--auth.shell--has-band .shell__topbar {
    display: none;
  }

  @media (min-width: 64rem) {
    .shell--auth.shell--has-band {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }

    .shell--auth.shell--has-band .shell__band {
      min-block-size: 100dvh;
      align-items: flex-start;
      padding: var(--space-8);
    }

    .shell--auth.shell--has-band .shell__column {
      justify-content: center;
    }

    .shell--auth.shell--has-band .shell__main {
      padding-block: var(--space-8);
    }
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

  /* El menú lateral del aprendiz solo existe en ≥64rem (ver media query). */
  .shell--learner .shell__sidebar {
    display: none;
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

    /* H-318 · Shell del aprendiz a ancho completo: sidebar oscura pegada al
       borde izquierdo (220 px) y main de hasta 1100 px. La excepción son las
       páginas que piden un ancho de columna propio (Account, formularios). */
    .shell--learner {
      --shell-max: var(--learner-main-max);
    }

    .shell--learner.shell--wide-account {
      --shell-max: var(--account-max);
    }

    /* Punto 53 · lector ancho (≥1600): main fluido hasta 1600 + sidebar 220. */
    .shell--learner.shell--wide-reader {
      --shell-max: var(--reader-main-max);
    }

    .shell--learner.shell--wide-form {
      --shell-max: var(--form-max);
    }

    /* 53 · pantallas anchas: main hasta 1600 px; en 1366 el ancho disponible
       (viewport - sidebar - padding) mantiene el bloque en ~1100–1200. */
    .shell--learner.shell--wide-full {
      --shell-max: var(--reader-main-max);
    }

    .shell--learner.shell--has-sidebar {
      background: var(--color-surface-alt);
    }

    .shell--learner.shell--has-sidebar .shell__sidebar {
      display: flex;
      flex: 0 0 var(--sidebar-learner-width);
      flex-direction: column;
      position: sticky;
      top: 0;
      align-self: flex-start;
      block-size: 100dvh;
      max-block-size: 100dvh;
      overflow: auto;
      padding: var(--space-6) var(--space-4);
      border-inline-end: 0;
      background: var(--color-sidebar);
      color: var(--color-sidebar-text);
    }

    .shell--learner.shell--has-sidebar .shell__main {
      padding-block: var(--space-7) var(--space-8);
      padding-inline: var(--space-8);
    }

    .shell--learner.shell--has-sidebar .shell__topbar {
      padding-inline: var(--space-8);
    }

    /* En el escritorio la marca y Account viven en la sidebar; si la página
       necesita una topbar propia (p. ej. Back de Result) se conserva. */
    .shell--learner.shell--has-sidebar:not(.shell--has-topbar) .shell__topbar {
      display: none;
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

  /* #233 · Admin: sidebar de 16rem + contenido de hasta 64rem (con padding de
     2×32px: 60rem reales a 1280 y 64rem desde 84rem de viewport). */
  .shell--admin {
    max-inline-size: calc(var(--sidebar-width) + 2 * var(--space-8) + var(--admin-content-max));
    margin-inline: auto;
    background: var(--color-surface-alt);
  }

  .shell--admin .shell__sidebar {
    flex: 0 0 var(--sidebar-width);
    padding: var(--space-5) var(--space-3);
    border-inline-end: var(--border-width) solid var(--color-border);
    background: var(--color-bg);
  }

  .shell--admin .shell__column {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  .shell--admin .shell__topbar {
    display: none;
  }

  .shell--admin .shell__main {
    max-inline-size: calc(var(--admin-content-max) + 2 * var(--space-8));
    padding-block: var(--space-7) var(--space-8);
    padding-inline: var(--space-8);
  }

  @media (max-width: 63.99rem) {
    .shell--admin {
      flex-direction: column;
    }

    .shell--admin .shell__sidebar {
      flex: 0 0 auto;
      inline-size: 100%;
      overflow-x: auto;
      padding: var(--space-3) var(--space-4);
      border-inline-end: 0;
      border-block-end: var(--border-width) solid var(--color-border);
    }

    .shell--admin .shell__main {
      max-inline-size: calc(var(--admin-content-max) + 2 * var(--space-4));
      padding-block: var(--space-5) var(--space-8);
      padding-inline: var(--space-4);
    }
  }

  /* #233 · Panel lateral de 20rem (actividades y Reader): en <64rem queda
     debajo de la topbar y encima del contenido (equivale a la cabecera del
     panel); en ≥64rem va a la derecha de main, que conserva 40rem. */
  .shell--has-rail .shell__column {
    display: flex;
    flex-direction: column;
  }

  .shell--has-rail .shell__topbar {
    order: 0;
  }

  .shell--has-rail .shell__rail {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    order: 1;
    min-inline-size: 0;
    padding: var(--space-4) var(--space-4) var(--space-6);
  }

  .shell--has-rail .shell__main {
    order: 2;
  }

  .shell--rail-after .shell__rail {
    order: 3;
  }

  .shell--rail-after .shell__main {
    order: 1;
  }

  @media (min-width: 64rem) {
    .shell--has-rail .shell__column {
      display: grid;
      grid-template-columns: minmax(0, var(--content-max)) minmax(0, var(--rail-width));
      grid-template-areas:
        'topbar topbar'
        'main rail'
        'bottom bottom';
      column-gap: var(--space-8);
      align-content: start;
      justify-content: center;
    }

    .shell--has-rail .shell__topbar {
      grid-area: topbar;
      max-inline-size: none;
      margin-inline: 0;
      padding-inline: 0;
    }

    .shell--has-rail .shell__main {
      grid-area: main;
      max-inline-size: none;
      margin-inline: 0;
      padding-inline: var(--space-4);
    }

    .shell--learner.shell--has-sidebar.shell--has-rail .shell__main {
      padding-inline: var(--space-4);
    }

    .shell--has-rail .shell__rail {
      grid-area: rail;
      order: 0;
      position: sticky;
      top: var(--space-8);
      align-self: start;
      padding: var(--space-5) 0 var(--space-8);
    }

    .shell--has-rail .shell__bottom {
      grid-area: bottom;
    }
  }

  /* 64–79.99rem con sidebar + rail (Reader): no caben 40 + 20 + sidebar; el
     rail baja debajo de main y main conserva 40rem (sin scroll horizontal). */
  @media (min-width: 64rem) and (max-width: 79.99rem) {
    .shell--learner.shell--has-sidebar.shell--has-rail .shell__column {
      display: flex;
      flex-direction: column;
    }

    .shell--learner.shell--has-sidebar.shell--has-rail .shell__topbar {
      order: 0;
    }

    .shell--learner.shell--has-sidebar.shell--has-rail .shell__main {
      order: 1;
      max-inline-size: var(--content-max);
      margin-inline: auto;
      padding-inline: var(--space-4);
    }

    .shell--learner.shell--has-sidebar.shell--has-rail .shell__rail {
      order: 3;
      position: static;
      max-inline-size: var(--content-max);
      margin-inline: auto;
      padding: var(--space-4) var(--space-4) var(--space-8);
    }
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

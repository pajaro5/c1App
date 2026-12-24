<script lang="ts">
  import { page } from '$app/state';
  import Button from '$lib/components/ui/Button.svelte';
  import { copy } from '$lib/i18n';
  import {
    ensureServiceWorkerRegistration,
    requestServiceWorkerActivation,
    serviceWorkerContainerForEvents,
    watchServiceWorkerUpdate
  } from '$lib/client/sw';
  import { detectIosNeedsInstall } from '$lib/client/push';

  // H-205 PR1 · Avisos globales de la PWA (van antes del contenido de cada
  // página, fuera de `main`):
  // - `#pwa-update` "Update ready · Restart": solo con un SW en espera y fuera
  //   de `/app/practice`. Al pulsar Restart se manda SKIP_WAITING y se recarga
  //   una vez al recibir `controllerchange` (nunca en la primera instalación).
  // - `#network-status`: "You're offline." mientras no hay red; al volver,
  //   "You're back online." durante unos segundos.
  // - `#ios-install-notice`: en Today, iOS sin instalar, una vez por navegador.
  const IOS_NOTICE_KEY = 'c1app:ios-install-notice:v1';

  let updateAvailable = $state(false);
  let restarting = $state(false);
  let registration = $state<ServiceWorkerRegistration | null>(null);
  let online = $state(true);
  let showBackOnline = $state(false);
  let iosNotice = $state(false);
  let onlineTimer: ReturnType<typeof setTimeout> | undefined;

  const onPractice = $derived(page.url.pathname.startsWith('/app/practice'));
  const showUpdate = $derived(updateAvailable && !onPractice);
  const networkState = $derived(!online ? 'offline' : showBackOnline ? 'online' : null);
  const hasBanner = $derived(showUpdate || networkState !== null || iosNotice);

  // Registro global + vigilancia de actualizaciones + recarga al activar.
  $effect(() => {
    if (typeof window === 'undefined') return;
    let alive = true;
    let stopWatching: (() => void) | undefined;
    const container = serviceWorkerContainerForEvents();
    const onControllerChange = () => {
      if (alive && restarting) window.location.reload();
    };
    container?.addEventListener?.('controllerchange', onControllerChange);

    void (async () => {
      const reg = await ensureServiceWorkerRegistration();
      if (!alive || !reg) return;
      registration = reg;
      stopWatching = watchServiceWorkerUpdate(reg, () => {
        if (alive) updateAvailable = true;
      });
    })();

    return () => {
      alive = false;
      stopWatching?.();
      container?.removeEventListener?.('controllerchange', onControllerChange);
    };
  });

  // Indicador offline/online.
  $effect(() => {
    if (typeof window === 'undefined') return;
    online = navigator.onLine !== false;
    const goOffline = () => {
      online = false;
      showBackOnline = false;
      if (onlineTimer) clearTimeout(onlineTimer);
    };
    const goOnline = () => {
      online = true;
      showBackOnline = true;
      if (onlineTimer) clearTimeout(onlineTimer);
      onlineTimer = setTimeout(() => {
        showBackOnline = false;
      }, 4000);
    };
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
      if (onlineTimer) clearTimeout(onlineTimer);
    };
  });

  // Aviso iOS "Add to Home Screen" en Today, una vez por navegador.
  $effect(() => {
    if (typeof window === 'undefined') return;
    const pathname = page.url.pathname;
    if (pathname !== '/app/today') {
      iosNotice = false;
      return;
    }
    if (!detectIosNeedsInstall()) {
      iosNotice = false;
      return;
    }
    let seen: boolean;
    try {
      seen = window.localStorage.getItem(IOS_NOTICE_KEY) === '1';
    } catch {
      seen = true;
    }
    if (seen) {
      iosNotice = false;
      return;
    }
    try {
      window.localStorage.setItem(IOS_NOTICE_KEY, '1');
    } catch {
      /* sin localStorage se muestra igualmente una vez por carga */
    }
    iosNotice = true;
  });

  function restart() {
    if (restarting) return;
    const requested = requestServiceWorkerActivation(registration);
    if (!requested) {
      updateAvailable = false;
      return;
    }
    restarting = true;
  }

  function dismissIosNotice() {
    iosNotice = false;
    try {
      window.localStorage.setItem(IOS_NOTICE_KEY, '1');
    } catch {
      /* nada */
    }
  }
</script>

{#if hasBanner}
  <div class="pwa-banners">
    {#if showUpdate}
      <div class="pwa-banner pwa-banner--update" id="pwa-update" role="status">
        <span class="pwa-banner__text">{copy.pwa.updateReady} ·</span>
        <Button
          id="pwa-update-restart"
          type="button"
          variant="secondary"
          loading={restarting}
          onclick={restart}
        >
          {copy.pwa.restart}
        </Button>
      </div>
    {/if}

    {#if networkState}
      <div
        class="pwa-banner pwa-banner--network"
        id="network-status"
        role="status"
        aria-live="polite"
        data-state={networkState}
      >
        {networkState === 'offline' ? copy.pwa.offline : copy.pwa.backOnline}
      </div>
    {/if}

    {#if iosNotice}
      <div class="pwa-banner pwa-banner--ios" id="ios-install-notice" role="status">
        <span class="pwa-banner__text">{copy.pwa.iosInstall}</span>
        <Button
          id="ios-install-dismiss"
          type="button"
          variant="secondary"
          onclick={dismissIosNotice}
        >
          {copy.pwa.gotIt}
        </Button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .pwa-banners {
    display: flex;
    flex-direction: column;
    inline-size: 100%;
  }

  .pwa-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: var(--space-2) var(--space-3);
    padding-block: var(--space-2);
    padding-inline: var(--space-4);
    border-block-end: var(--border-width) solid var(--color-border);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    text-align: center;
  }

  .pwa-banner--update {
    background: var(--color-primary-soft);
  }

  .pwa-banner--network {
    background: var(--color-surface-alt);
  }

  .pwa-banner--network[data-state='offline'] {
    background: var(--color-exam-soft);
  }

  .pwa-banner--ios {
    background: var(--color-surface-alt);
  }

  .pwa-banner__text {
    font-weight: var(--font-weight-semibold);
    overflow-wrap: anywhere;
  }
</style>

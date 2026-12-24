<script lang="ts">
  import Alert from '$lib/components/ui/Alert.svelte';
  import { copy } from '$lib/i18n';

  // H-205 PR3 · Aviso de reconexión en el shell local: si vuelve la red, se
  // ofrece recargar la app real (el shell offline no navega por el router).
  let online = $state(typeof navigator !== 'undefined' ? navigator.onLine : false);

  $effect(() => {
    if (typeof window === 'undefined') return;
    online = navigator.onLine !== false;
    const goOnline = () => {
      online = true;
    };
    const goOffline = () => {
      online = false;
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  });
</script>

{#if online}
  <div id="offline-reconnect" class="offline-reconnect">
    <Alert tone="info">
      <p>{copy.offline.local.reconnect}</p>
      <p class="offline-reconnect__action">
        <button
          id="offline-reconnect-open"
          type="button"
          class="offline-reconnect__link"
          onclick={() => window.location.reload()}
        >
          {copy.offline.local.openApp}
        </button>
      </p>
    </Alert>
  </div>
{/if}

<style>
  .offline-reconnect {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .offline-reconnect__action {
    margin-block-start: var(--space-2);
  }

  .offline-reconnect__link {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-primary-strong);
    font-family: var(--font-sans);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
    text-decoration: underline;
  }
</style>

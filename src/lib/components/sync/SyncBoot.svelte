<script lang="ts">
  import { afterNavigate } from '$app/navigation';
  import {
    isPublicSyncPath,
    refreshOfflineBundle,
    requestSync,
    resetSyncAtSignIn,
    startSyncController,
    syncStatus
  } from '$lib/client/sync';

  // H-205 PR2 · Arranque global del motor de sincronización (sin UI).
  // Se monta en el layout raíz: "al abrir la app", "online" y cada 5 min; el
  // cierre de sesión de práctica lo dispara PR3 con `notifySessionEnded()`.
  $effect(() => {
    startSyncController();
  });

  // Al volver a la app tras iniciar sesión (p. ej. después de session_expired o
  // session_revoked) hay que revalidar `/me` y arrancar el sync. En rutas
  // públicas (/sign-in*, /auth*, /offline-shell) no se consulta `/me` ni se
  // abre base: solo se limpia el estado en memoria.
  afterNavigate(() => {
    if (typeof window === 'undefined') return;
    if (isPublicSyncPath(window.location.pathname)) {
      resetSyncAtSignIn();
      return;
    }
    const state = syncStatus.get().state;
    if (state === 'idle' || state === 'revoked' || state === 'expired' || state === 'not_learner') {
      void requestSync();
    }
    // El bundle offline (cola/fichas/Today) se refresca al entrar en Today o
    // Practice con red; sin red la función sale sin hacer nada.
    if (
      window.location.pathname === '/app/today' ||
      window.location.pathname === '/app/practice/session'
    ) {
      void refreshOfflineBundle();
    }
  });
</script>

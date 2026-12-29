<script lang="ts">
  import '../app.css';
  // Fuentes OFL servidas desde la propia app, sin Google Fonts ni CDN
  // (design-system §2.2). Los archivos los empaqueta Vite.
  import '@fontsource/inter/400.css';
  import '@fontsource/inter/500.css';
  import '@fontsource/inter/600.css';
  import '@fontsource/inter/700.css';
  import '@fontsource/source-serif-4/400.css';
  import type { Snippet } from 'svelte';
  import { onMount } from 'svelte';
  import PwaStatus from '$lib/components/pwa/PwaStatus.svelte';
  import SyncBoot from '$lib/components/sync/SyncBoot.svelte';
  import { installClickLock } from '$lib/client/click-lock';

  let { children }: { children: Snippet } = $props();

  // H-320 · bloqueo global de doble clic (incluye audio y envíos de datos).
  onMount(() => installClickLock());
</script>

<svelte:head>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <!-- H-205 PR1 · PWA instalable (manifest/iconos los sirve infra en /static). -->
  <link rel="manifest" href="/manifest.webmanifest" />
  <meta name="theme-color" content="#0060c4" />
  <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
</svelte:head>

<!-- Avisos globales de la PWA (update, offline/online, aviso iOS): van antes
     del contenido de la página y fuera de `main`. -->
<PwaStatus />

<!-- H-205 PR2 · Arranque global del motor de sincronización (sin UI). -->
<SyncBoot />

{@render children()}

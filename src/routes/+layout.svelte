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

  let { children }: { children: Snippet } = $props();
</script>

<svelte:head>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
</svelte:head>

{@render children()}

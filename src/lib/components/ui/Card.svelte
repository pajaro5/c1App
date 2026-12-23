<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    children: Snippet;
    /** La jerarquía se marca con espacio y tipo; la sombra se reserva a tarjetas elevadas. */
    elevated?: boolean;
    class?: string;
  }

  let { children, elevated = false, class: className = '' }: Props = $props();

  const classes = $derived(
    ['card', elevated && 'card--elevated', className].filter(Boolean).join(' ')
  );
</script>

<div class={classes}>
  {@render children()}
</div>

<style>
  .card {
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    color: var(--color-text);
  }

  .card--elevated {
    box-shadow: var(--shadow-card);
  }
</style>

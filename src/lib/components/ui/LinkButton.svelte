<script lang="ts">
  import type { ResolvedPathname } from '$app/types';
  import type { Snippet } from 'svelte';

  interface Props {
    /** Ruta interna ya resuelta con `resolve()` de `$app/paths`. */
    href: ResolvedPathname;
    /** Misma jerarquía visual que Button: un solo primario por vista. */
    variant?: 'primary' | 'secondary' | 'ghost';
    fullWidth?: boolean;
    /** Id opcional para selectores estables (p. ej. `#offline-retry`). */
    id?: string;
    /** H-401 · bloque de la evaluación al que lleva el CTA (`block2`/`block3`). */
    dataBlock?: string;
    class?: string;
    children: Snippet;
  }

  let {
    href,
    variant = 'primary',
    fullWidth = false,
    id,
    dataBlock,
    class: className = '',
    children
  }: Props = $props();

  const classes = $derived(
    ['link-button', `link-button--${variant}`, fullWidth && 'link-button--full', className]
      .filter(Boolean)
      .join(' ')
  );
</script>

<!-- Navegación real: es un <a> con la apariencia de Button (design-system §1 y §3). -->
<a {id} {href} class={classes} data-block={dataBlock}>{@render children()}</a>

<style>
  .link-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    min-inline-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-4);
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
    text-align: center;
    text-decoration: none;
    cursor: pointer;
    transition:
      background-color var(--duration-fast) var(--ease-standard),
      border-color var(--duration-fast) var(--ease-standard),
      color var(--duration-fast) var(--ease-standard);
  }

  .link-button--full {
    inline-size: 100%;
  }

  .link-button--primary {
    background: var(--color-primary);
    color: var(--color-bg);
  }

  .link-button--primary:hover {
    background: var(--color-primary-strong);
  }

  .link-button--primary:active {
    background: var(--color-primary-strong);
  }

  .link-button--secondary {
    background: var(--color-bg);
    border-color: var(--color-border-control);
    color: var(--color-text);
  }

  .link-button--secondary:hover {
    background: var(--color-surface-alt);
  }

  .link-button--secondary:active {
    background: var(--color-primary-soft);
  }

  .link-button--ghost {
    background: transparent;
    color: var(--color-primary);
  }

  .link-button--ghost:hover {
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
  }

  .link-button--ghost:active {
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
  }
</style>

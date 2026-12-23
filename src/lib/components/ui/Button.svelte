<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLButtonAttributes, 'children' | 'class'> {
    /** Un solo primario por vista (design-system §1). */
    variant?: 'primary' | 'secondary' | 'ghost';
    /** true conserva el texto del botón y añade aria-busy (design-system §3). */
    loading?: boolean;
    fullWidth?: boolean;
    /** `lg` = 56 px de alto para las respuestas grandes de la evaluación. */
    size?: 'md' | 'lg';
    /** `start` alinea el texto a la izquierda (opciones largas de PHaVE). */
    align?: 'center' | 'start';
    class?: string;
    children: Snippet;
  }

  let {
    variant = 'primary',
    loading = false,
    fullWidth = false,
    size = 'md',
    align = 'center',
    type = 'button',
    disabled = false,
    class: className = '',
    children,
    ...rest
  }: Props = $props();

  const classes = $derived(
    [
      'button',
      `button--${variant}`,
      fullWidth && 'button--full',
      size === 'lg' && 'button--lg',
      align === 'start' && 'button--start',
      className
    ]
      .filter(Boolean)
      .join(' ')
  );
</script>

<!-- `loading` no deshabilita el botón: conserva el foco del teclado y añade
     aria-busy; quien lo usa ignora los envíos repetidos mientras está ocupado. -->
<button
  {type}
  class={classes}
  {disabled}
  aria-busy={loading ? 'true' : undefined}
  {...rest}
>
  {#if loading}
    <span class="button__spinner" aria-hidden="true"></span>
  {/if}
  <span class="button__label">{@render children()}</span>
</button>

<style>
  .button {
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

  .button--full {
    inline-size: 100%;
  }

  .button--lg {
    min-block-size: var(--target-large);
    font-size: var(--text-lg);
  }

  .button--start {
    justify-content: flex-start;
    text-align: start;
  }

  .button--primary {
    background: var(--color-primary);
    color: var(--color-bg);
  }

  .button--primary:hover:not(:disabled) {
    background: var(--color-primary-strong);
  }

  .button--primary:active:not(:disabled) {
    background: var(--color-primary-strong);
  }

  .button--secondary {
    background: var(--color-bg);
    border-color: var(--color-border-control);
    color: var(--color-text);
  }

  .button--secondary:hover:not(:disabled) {
    background: var(--color-surface-alt);
  }

  .button--secondary:active:not(:disabled) {
    background: var(--color-primary-soft);
  }

  .button--ghost {
    background: transparent;
    color: var(--color-primary);
  }

  .button--ghost:hover:not(:disabled) {
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
  }

  .button--ghost:active:not(:disabled) {
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
  }

  .button:disabled {
    cursor: not-allowed;
    opacity: var(--opacity-disabled);
  }

  .button[aria-busy='true'] {
    cursor: progress;
  }

  .button__label {
    display: inline-block;
  }

  .button__spinner {
    inline-size: var(--spinner-size);
    block-size: var(--spinner-size);
    border: var(--spinner-border-width) solid currentColor;
    border-block-start-color: transparent;
    border-radius: var(--radius-round);
    animation: button-spin var(--duration-spin) linear infinite;
  }

  @keyframes button-spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* Con movimiento reducido el spinner queda quieto; el estado sigue
     anunciándose con aria-busy y el botón sigue deshabilitado. */
  @media (prefers-reduced-motion: reduce) {
    .button__spinner {
      animation: none;
    }
  }
</style>

<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** `error` usa role="alert"; el resto, role="status" (design-system §3). */
    tone?: 'info' | 'success' | 'error';
    title?: string;
    children: Snippet;
  }

  let { tone = 'info', title, children }: Props = $props();

  const role = $derived(tone === 'error' ? 'alert' : 'status');
</script>

<div class="alert alert--{tone}" {role}>
  <svg
    class="alert__icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {#if tone === 'error'}
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5V13" />
      <path d="M12 16.5h.01" />
    {:else if tone === 'success'}
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.5 2.6 2.6L16 9.5" />
    {:else}
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 7.5h.01" />
    {/if}
  </svg>
  <div class="alert__body">
    {#if title}
      <p class="alert__title">{title}</p>
    {/if}
    <div class="alert__text">{@render children()}</div>
  </div>
</div>

<style>
  .alert {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    padding-block: var(--space-3);
    padding-inline: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .alert--error {
    border-inline-start-color: var(--color-danger);
  }

  .alert--success {
    border-inline-start-color: var(--color-success);
  }

  .alert__icon {
    inline-size: var(--icon-size);
    block-size: var(--icon-size);
    color: var(--color-primary);
    stroke-width: var(--icon-stroke-width);
  }

  .alert--error .alert__icon {
    color: var(--color-danger);
  }

  .alert--success .alert__icon {
    color: var(--color-success);
  }

  .alert__body {
    min-inline-size: 0;
  }

  .alert__title {
    margin-block-end: var(--space-1);
    font-weight: var(--font-weight-semibold);
  }

  .alert__text > :global(p + p) {
    margin-block-start: var(--space-2);
  }
</style>

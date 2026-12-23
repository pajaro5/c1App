<script lang="ts">
  import copy from '$lib/i18n/en.json';
  import { formatMessage } from '$lib/i18n';

  interface Props {
    /** Nombre de lo que mide la barra (aria-label del progressbar). */
    label: string;
    value: number;
    max: number;
    class?: string;
  }

  let { label, value, max, class: className = '' }: Props = $props();

  const safeMax = $derived(max > 0 ? max : 1);
  const current = $derived(Math.min(Math.max(value, 0), safeMax));
  const percent = $derived(Math.round((current / safeMax) * 100));
  const countText = $derived(
    formatMessage(copy.app.progress.of, { value: current, total: safeMax })
  );
</script>

<div class="progress {className}">
  <p class="progress__label">{label}</p>
  <div
    class="progress__track"
    role="progressbar"
    aria-label={label}
    aria-valuemin={0}
    aria-valuemax={safeMax}
    aria-valuenow={current}
    aria-valuetext={countText}
  >
    <div class="progress__fill" style="inline-size: {percent}%"></div>
  </div>
  <!-- El mismo dato está en aria-valuetext; se oculta para no duplicarlo en lectores. -->
  <p class="progress__count" aria-hidden="true">{countText}</p>
</div>

<style>
  .progress {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .progress__label {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .progress__track {
    overflow: hidden;
    block-size: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-border);
  }

  .progress__fill {
    block-size: 100%;
    border-radius: var(--radius-sm);
    background: var(--color-primary);
    transition: inline-size var(--duration-base) var(--ease-standard);
  }

  .progress__count {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
</style>

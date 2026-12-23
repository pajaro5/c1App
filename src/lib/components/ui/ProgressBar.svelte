<script lang="ts">
  import copy from '$lib/i18n/en.json';
  import { formatMessage } from '$lib/i18n';

  interface Props {
    /** Nombre de lo que mide la barra (aria-label del progressbar) y etiqueta visible. */
    label: string;
    value: number;
    max: number;
    /** Si se pasa, pinta N segmentos (bloques o pasos) en lugar de una barra continua. */
    segments?: number;
    /**
     * Paso activo (1..segments) que se resalta; `null` = ninguno.
     * Por defecto es `value + 1` si cabe dentro de `max`.
     */
    current?: number | null;
    /** Oculta etiqueta y contador visibles; el nombre accesible sigue en aria-label. */
    compact?: boolean;
    class?: string;
  }

  let {
    label,
    value,
    max,
    segments,
    current,
    compact = false,
    class: className = ''
  }: Props = $props();

  const safeMax = $derived(max > 0 ? max : 1);
  const safeValue = $derived(Math.min(Math.max(value, 0), safeMax));
  const percent = $derived(Math.round((safeValue / safeMax) * 100));
  const active = $derived(
    current === undefined ? (safeValue < safeMax ? safeValue + 1 : null) : current
  );
  const countText = $derived(
    formatMessage(copy.app.progress.of, { value: safeValue, total: safeMax })
  );
  const steps = $derived(
    typeof segments === 'number' && segments > 0
      ? Array.from({ length: segments }, (_, index) => index + 1)
      : []
  );
</script>

<div class={['progress', compact && 'progress--compact', className].filter(Boolean).join(' ')}>
  {#if !compact}
    <p class="progress__label">{label}</p>
  {/if}

  {#if steps.length > 0}
    <div
      class="progress__steps"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={safeValue}
      aria-valuetext={countText}
    >
      {#each steps as step (step)}
        <span
          class={[
            'progress__step',
            step <= safeValue && 'progress__step--done',
            active === step && step > safeValue && 'progress__step--current'
          ]
            .filter(Boolean)
            .join(' ')}
        ></span>
      {/each}
    </div>
  {:else}
    <div
      class="progress__track"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={safeValue}
      aria-valuetext={countText}
    >
      <div class="progress__fill" style="inline-size: {percent}%"></div>
    </div>
  {/if}

  {#if !compact}
    <!-- El mismo dato está en aria-valuetext; se oculta para no duplicarlo en lectores. -->
    <p class="progress__count" aria-hidden="true">{countText}</p>
  {/if}
</div>

<style>
  .progress {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .progress--compact {
    gap: 0;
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

  .progress__steps {
    display: flex;
    gap: var(--space-1);
  }

  .progress__step {
    flex: 1 1 0;
    block-size: var(--space-2);
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-sm);
    background: var(--color-border);
  }

  .progress__step--done {
    background: var(--color-primary);
  }

  /* El paso actual se distingue del hecho por borde y tono; además el texto
     visible ("Done"/"Now"/"Later") lo dice sin depender del color. */
  .progress__step--current {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
  }

  .progress__count {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
</style>

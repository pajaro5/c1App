<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  type InputType =
    | 'text'
    | 'email'
    | 'password'
    | 'tel'
    | 'search'
    | 'url'
    | 'number'
    | 'date'
    | 'time';

  interface Props
    extends Omit<HTMLInputAttributes, 'children' | 'class' | 'id' | 'type' | 'value'> {
    id: string;
    /** Etiqueta visible siempre; el placeholder no sustituye al label (design-system §3). */
    label: string;
    value?: string;
    type?: InputType;
    /** Error del campo: se une con aria-describedby y marca aria-invalid. */
    error?: string;
    /** Nota 46 · anuncia el error a lectores de pantalla con `role="alert"` (sin duplicar el texto). */
    announceError?: boolean;
    hint?: string;
    /** `code` usa la tipografía de 6 dígitos del CodeInput. */
    variant?: 'default' | 'code';
    /** Normaliza lo tecleado/pegado antes de guardarlo (CodeInput: solo dígitos). */
    sanitize?: (raw: string) => string;
    class?: string;
    oninput?: (event: Event & { currentTarget: HTMLInputElement }) => void;
  }

  let {
    id,
    label,
    value = $bindable(''),
    type = 'text',
    error,
    announceError = false,
    hint,
    variant = 'default',
    sanitize,
    class: className = '',
    oninput,
    'aria-describedby': ariaDescribedBy,
    ...rest
  }: Props = $props();

  const hintId = $derived(`${id}-hint`);
  const errorId = $derived(`${id}-error`);
  const describedBy = $derived(
    [hint ? hintId : null, error ? errorId : null, ariaDescribedBy ?? null]
      .filter(Boolean)
      .join(' ') || undefined
  );
  const classes = $derived(
    ['field', className, error && 'field--error'].filter(Boolean).join(' ')
  );
  const inputClasses = $derived(
    ['field__input', variant === 'code' && 'field__input--code'].filter(Boolean).join(' ')
  );

  function handleInput(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget;
    const next = sanitize ? sanitize(input.value) : input.value;
    if (input.value !== next) input.value = next;
    value = next;
    oninput?.(event);
  }
</script>

<div class={classes}>
  <label class="field__label" for={id}>{label}</label>
  {#if hint}
    <p class="field__hint" id={hintId}>{hint}</p>
  {/if}
  <input
    {id}
    {type}
    class={inputClasses}
    value={value}
    aria-invalid={error ? 'true' : undefined}
    aria-describedby={describedBy}
    oninput={handleInput}
    {...rest}
  />
  {#if error}
    <p class="field__error" id={errorId} role={announceError ? 'alert' : undefined}>{error}</p>
  {/if}
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .field__label {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .field__hint {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .field__input {
    inline-size: 100%;
    min-inline-size: 0;
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-md);
    font-weight: var(--font-weight-regular);
    line-height: var(--leading-snug);
    transition:
      border-color var(--duration-fast) var(--ease-standard),
      background-color var(--duration-fast) var(--ease-standard);
  }

  .field__input::placeholder {
    color: var(--color-text-muted);
    opacity: 1;
  }

  .field__input:hover:not(:disabled) {
    border-color: var(--color-text-muted);
  }

  .field__input:disabled {
    background: var(--color-surface-alt);
    cursor: not-allowed;
  }

  /* El error nunca va solo por color: hay texto debajo y aria-invalid. */
  .field__input[aria-invalid='true'] {
    border-color: var(--color-danger);
  }

  .field__input--code {
    font-size: var(--text-lg);
    font-variant-numeric: tabular-nums;
    letter-spacing: var(--tracking-code);
  }

  .field__error {
    color: var(--color-danger);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-medium);
    line-height: var(--leading-snug);
  }
</style>

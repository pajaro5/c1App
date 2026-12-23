<script lang="ts">
  import TextField from './TextField.svelte';

  interface Props {
    id: string;
    label: string;
    value?: string;
    name?: string;
    error?: string;
    hint?: string;
    disabled?: boolean;
    required?: boolean;
    class?: string;
    oninput?: (event: Event & { currentTarget: HTMLInputElement }) => void;
  }

  let {
    id,
    label,
    value = $bindable(''),
    name = 'code',
    error,
    hint,
    disabled = false,
    required = true,
    class: className = '',
    oninput
  }: Props = $props();

  /** Un solo campo de 6 dígitos: así funcionan el pegado y el autocompletado
      del sistema (design-system §3). Acepta "123 456" o "123-456" al pegar. */
  function onlyDigits(raw: string): string {
    return raw.replace(/\D/g, '').slice(0, 6);
  }
</script>

<TextField
  {id}
  {label}
  {name}
  {error}
  {hint}
  {disabled}
  {required}
  class={className}
  type="text"
  variant="code"
  inputmode="numeric"
  autocomplete="one-time-code"
  maxlength={6}
  minlength={6}
  pattern={"[0-9]{6}"}
  spellcheck={false}
  autocapitalize="off"
  enterkeyhint="done"
  sanitize={onlyDigits}
  {oninput}
  bind:value={value}
/>

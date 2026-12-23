<script lang="ts">
  import type { ResolvedPathname } from '$app/types';
  import type { Snippet } from 'svelte';
  import type { HTMLAnchorAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLAnchorAttributes, 'children' | 'class' | 'href'> {
    /**
     * Ruta interna ya resuelta con `resolve()` de `$app/paths`
     * (p. ej. `href={resolve('/sign-in')}`). Para URLs externas usa un `<a>` normal.
     */
    href: ResolvedPathname;
    /** Enlace suelto (fuera de texto corrido): conserva el objetivo táctil de 44 px. */
    standalone?: boolean;
    class?: string;
    children: Snippet;
  }

  let { href, standalone = false, class: className = '', children, ...rest }: Props = $props();

  const classes = $derived(
    ['link', standalone && 'link--standalone', className].filter(Boolean).join(' ')
  );
</script>

<a {href} class={classes} {...rest}>{@render children()}</a>

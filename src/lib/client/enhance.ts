import { enhance } from '$app/forms';
import type { SubmitFunction } from '@sveltejs/kit';
import type { Attachment } from 'svelte/attachments';

/**
 * `enhance` de SvelteKit es una acción (`use:enhance`), deprecada en Svelte
 * 5.63. Este adaptador la expone como attachment (`{@attach ...}`) con la
 * misma mejora progresiva: sin JS el formulario sigue siendo un POST normal.
 *
 * Crea el attachment una vez por formulario (en el script, no en la
 * plantilla) para que no se vuelva a enganchar en cada cambio de estado.
 */
export function enhancedForm(submit: SubmitFunction): Attachment<HTMLFormElement> {
  return (node) => {
    const action = enhance(node, submit);
    return () => {
      action.destroy();
    };
  };
}

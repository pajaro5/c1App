<script lang="ts">
  import ListeningPractice from '$lib/components/listening/ListeningPractice.svelte';
  import type { ListeningPracticeData } from '$lib/components/listening/types';

  // H-321 · práctica de Listening de una tarea guiada (`/app/listening/[taskId]`).
  // Load/acciones en +page.server.ts: preguntas visibles desde el inicio (como
  // H-401); claves y transcripción solo tras responder.
  let { data }: { data: ListeningPracticeData } = $props();
</script>

<ListeningPractice {data} />

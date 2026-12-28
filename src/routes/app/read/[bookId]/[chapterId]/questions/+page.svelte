<script lang="ts">
  import Comprehension from '$lib/components/comprehension/Comprehension.svelte';
  import type { ComprehensionData } from '$lib/components/comprehension/types';

  // H-501 · Comprehension del capítulo (`/app/read/[bookId]/[chapterId]/questions`).
  // Load/acciones (`?/generate`, `?/answer`) los aporta el backend (lead):
  // { chapter, state, questions, answers, bankHref }.
  let { data }: { data: ComprehensionData } = $props();
</script>

<Comprehension {data} />

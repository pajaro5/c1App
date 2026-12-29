<script lang="ts">
  import WeeklyReview from '$lib/components/coaching/WeeklyReview.svelte';
  import type { WeeklyReviewData } from '$lib/components/coaching/types';

  // H-612 · WeeklyReview (`/app/weekly-review`): la API de lectura/acciones
  // vive en coaching.ts; el load abre la última revisión del alumno.
  let { data }: { data: WeeklyReviewData } = $props();
</script>

<WeeklyReview {data} />

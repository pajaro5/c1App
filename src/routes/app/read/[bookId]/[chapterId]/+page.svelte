<script lang="ts">
  import Reader from '$lib/components/reader/Reader.svelte';
  import type { ReaderData } from '$lib/components/reader/types';

  // H-302 · Reader del capítulo (`/app/read/[bookId]/[chapterId]`).
  // load (content-dev/auth): { chapter, passage, chunks } del propio learner;
  // H-305 añade chapterFinished/spotIt (solo dueño). Sin captures ni sentence.
  // Glosa C-11 vía POST /api/v1/reading/gloss; capturas vía Dexie/outbox
  // (auth) + sync; fin de capítulo vía POST …/finish.
  let { data }: { data: ReaderData } = $props();
</script>

<Reader
  chapter={data.chapter}
  passage={data.passage}
  chunks={data.chunks ?? []}
  chapterFinished={data.chapterFinished ?? false}
  spotIt={data.spotIt ?? []}
/>

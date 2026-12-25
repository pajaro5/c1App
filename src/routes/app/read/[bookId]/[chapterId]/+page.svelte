<script lang="ts">
  import Reader from '$lib/components/reader/Reader.svelte';
  import type { ReaderData } from '$lib/components/reader/types';

  // H-302 · Reader del capítulo (`/app/read/[bookId]/[chapterId]`).
  // load (content-dev): { chapter, passage, chunks } del propio learner; sin
  // captures ni sentence. Glosa C-11 vía POST /api/v1/reading/gloss; capturas
  // vía Dexie/outbox (auth) + sync.
  let { data }: { data: ReaderData } = $props();
</script>

<Reader chapter={data.chapter} passage={data.passage} chunks={data.chunks ?? []} />

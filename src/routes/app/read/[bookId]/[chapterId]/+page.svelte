<script lang="ts">
  import Reader from '$lib/components/reader/Reader.svelte';
  import type { ReaderData } from '$lib/components/reader/types';

  // H-302 · Reader del capítulo (`/app/read/[bookId]/[chapterId]`).
  // Load (content-dev/auth, entrega 2): `{ chapter, passage, chunks, chapterFinished,
  // spotIt, parts, position, lastReadChapterId, nextPartId, previousPartId }`.
  // Los campos nuevos son opcionales en el cliente para no romper si el load
  // todavía no los trae (estado honesto: una sola parte, sin posición).
  let { data }: { data: ReaderData } = $props();
</script>

<Reader
  chapter={data.chapter}
  passage={data.passage}
  chunks={data.chunks ?? []}
  chapterFinished={data.chapterFinished ?? false}
  spotIt={data.spotIt ?? []}
  parts={data.parts ?? []}
  position={data.position ?? null}
  lastReadChapterId={data.lastReadChapterId ?? null}
  nextPartId={data.nextPartId ?? null}
  previousPartId={data.previousPartId ?? null}
/>

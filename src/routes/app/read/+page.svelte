<script lang="ts">
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import ReadingNow from '$lib/components/reading/ReadingNow.svelte';
  import ReadingPdfImport from '$lib/components/reading/ReadingPdfImport.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import type { ReadingActionResult, ReadingData } from '$lib/components/reading/types';
  import type { PageData } from './$types';

  // Encargo tanda 3 §13 · Read (`/app/read`), índice propio del aprendiz.
  // H-301/H-302/H-308/H-501: la biblioteca y sus formularios vienen de
  // `ReadingNow` (movidos desde `/app`); aquí van la cabecera de Read y
  // «Reading now»: el último capítulo sin terminar del dueño. Si no hay
  // ninguno, la tarjeta se oculta. Sin datos inventados: `finished` viene de
  // planning y los capítulos del load (sin pasaje).
  let {
    data,
    form = null
  }: {
    data: PageData & { reading: ReadingData | null; locked: boolean };
    form?: ReadingActionResult | null;
  } = $props();

  const reading = $derived(data.reading ?? null);
  const locked = $derived(data.locked === true);
  const books = $derived(reading?.books ?? []);

  // «Último capítulo sin terminar»: el último de la biblioteca (orden de libros
  // y capítulos del load) cuyo `finished` es false. No hay timestamp de
  // lectura guardado; no se inventa uno. Si todos están terminados, null.
  const readNow = $derived.by(() => {
    let found: { book: (typeof books)[number]; chapter: (typeof books)[number]['chapters'][number] } | null =
      null;
    for (const book of books) {
      for (const chapter of book.chapters) {
        if (!chapter.finished) found = { book, chapter };
      }
    }
    return found;
  });

  const continueHref = $derived(
    readNow
      ? resolve('/app/read/[bookId]/[chapterId]', {
          bookId: readNow.book.id,
          chapterId: readNow.chapter.id
        })
      : resolve('/app/read')
  );
</script>

<svelte:head>
  <title>{copy.read.title} · C1 Advanced</title>
</svelte:head>

<AppShell variant={locked ? 'focus' : 'learner'} wide={locked ? 'wide' : 'reading'}>
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}

  <div class="read" id="read" data-locked={locked ? 'true' : 'false'}>
    <header class="read__head">
      <p class="read__eyebrow">{copy.read.eyebrow}</p>
      <h1 class="read__title" id="read-title" tabindex="-1">{copy.read.title}</h1>
      <p class="read__intro">{copy.read.intro}</p>
    </header>

    {#if locked}
      <section class="read__locked" id="read-locked" aria-labelledby="read-locked-title">
        <h2 class="read__locked-title" id="read-locked-title">{copy.read.lockedTitle}</h2>
        <p class="read__locked-text">{copy.read.locked}</p>
        <div class="read__locked-actions">
          <LinkButton id="read-locked-cta" href={resolve('/app')} fullWidth>
            {copy.read.lockedCta}
          </LinkButton>
        </div>
      </section>
    {:else}
      {#if readNow}
        <section
          class="read__now"
          id="reading-now"
          data-book-id={readNow.book.id}
          data-chapter-id={readNow.chapter.id}
          aria-labelledby="reading-now-title"
        >
          <div class="read__now-head">
            <span class="read__now-cover" aria-hidden="true">
              <span>{readNow.book.title}</span>
            </span>
            <div class="read__now-copy">
              <p class="read__now-eyebrow">{copy.read.readNow}</p>
              <h2 class="read__now-title" id="reading-now-title">{readNow.book.title}</h2>
              <p class="read__now-chapter">
                {formatMessage(copy.reading.chapterLabel, { number: readNow.chapter.number })}
                {#if readNow.chapter.title}
                  · {readNow.chapter.title}
                {/if}
              </p>
              <p class="read__now-private">{copy.read.private}</p>
            </div>
          </div>
          <LinkButton id="read-continue" href={continueHref} fullWidth>
            {copy.read.continue}
          </LinkButton>
        </section>
      {/if}

      <ReadingNow books={books} result={form} hidePdf />
      <ReadingPdfImport />
    {/if}
  </div>
</AppShell>

<style>
  .read {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-inline-size: 0;
    max-inline-size: var(--learner-main-max);
  }

  .read__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .read__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.06em;
    line-height: var(--leading-snug);
    text-transform: uppercase;
  }

  .read__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .read__title:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
    border-radius: var(--radius-sm);
  }

  .read__intro {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .read__now {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-block-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-xl);
    background: var(--color-bg);
    box-shadow: var(--shadow-card);
  }

  .read__now-head {
    display: flex;
    align-items: flex-start;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .read__now-cover {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    inline-size: 5rem;
    block-size: 7rem;
    padding: var(--space-2);
    border-radius: var(--radius-md);
    background: var(--color-sidebar);
    color: var(--color-sidebar-text-strong);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-align: center;
    overflow-wrap: anywhere;
  }

  .read__now-copy {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .read__now-eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.06em;
    line-height: var(--leading-snug);
    text-transform: uppercase;
  }

  .read__now-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .read__now-chapter {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .read__now-private {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .read__locked {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-xl);
    background: var(--color-bg);
    box-shadow: var(--shadow-card);
  }

  .read__locked-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .read__locked-text {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
  }

  .read__locked-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  @media (min-width: 64rem) {
    .read__title {
      font-size: var(--text-3xl);
    }
  }

  @media (max-width: 26rem) {
    .read__now-cover {
      inline-size: 4rem;
      block-size: 5.5rem;
    }
  }
</style>

<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { deserialize } from '$app/forms';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import { classifyPdfError, validatePdfSize } from '$lib/client/pdf-text';
  import { copy, formatMessage } from '$lib/i18n';

  // Nota DEV 50 Â· H-308 ampliado: PDF entero local â†’ partes (capÃ­tulos H-301)
  // â†’ revisiÃ³n con tÃ­tulos editables â†’ `?/save-parts` (libro + todas las
  // partes en una transacciÃ³n). El PDF no se sube ni se guarda; solo se envÃ­an
  // los pasajes de las partes confirmadas. El import vive en `/app/read`; el
  // lector solo consume el load (ui-dev).
  interface ImportPart {
    title: string;
    passage: string;
    words: number;
  }

  const c = copy.reading.import;
  let stage = $state<'idle' | 'reading' | 'review' | 'saving' | 'error'>('idle');
  let error = $state<string | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);
  let fileName = $state('');
  let title = $state('');
  let author = $state('');
  let parts = $state<ImportPart[]>([]);
  let wordsTotal = $state(0);

  const MAX_PARTS = 200;
  const MAX_TOTAL_WORDS = 300_000;

  function setError(message: string, focus = true): void {
    stage = 'error';
    error = message;
    if (focus) {
      queueMicrotask(() => document.getElementById('reader-import-error')?.focus());
    }
  }

  function reset(): void {
    stage = 'idle';
    error = null;
    fileName = '';
    title = '';
    author = '';
    parts = [];
    wordsTotal = 0;
    if (fileInput) fileInput.value = '';
  }

  function errorMessage(code: string, detail?: { words?: number; min?: number; max?: number }): string {
    switch (code) {
      case 'book_title_required':
        return c.errors.titleRequired;
      case 'book_title_too_long':
        return c.errors.titleTooLong;
      case 'book_author_too_long':
        return c.errors.authorTooLong;
      case 'passage_too_short':
        return formatMessage(c.errors.partTooShort, {
          count: detail?.words ?? 0,
          min: detail?.min ?? 150
        });
      case 'passage_too_long':
        return formatMessage(c.errors.partTooLong, {
          count: detail?.words ?? 0,
          max: detail?.max ?? 3000
        });
      case 'chapter_title_too_long':
        return c.errors.partTitleTooLong;
      case 'too_many_parts':
        return c.errors.tooManyParts;
      case 'book_too_large':
        return c.errors.bookTooLarge;
      case 'invalid_parts':
        return c.errors.invalidParts;
      default:
        return c.errors.saveFailed;
    }
  }

  async function onFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    error = null;
    fileName = file.name;
    if (validatePdfSize(file.size) === 'too_large') {
      setError(c.errors.tooLarge);
      return;
    }
    stage = 'reading';
    let pdf: Awaited<ReturnType<(typeof import('$lib/client/pdf-reader'))['openPdf']>> | null = null;
    try {
      const { openPdf } = await import('$lib/client/pdf-reader');
      pdf = await openPdf(file);
      const result = await pdf.readBook();
      if (!result.ok) {
        setError(
          result.error === 'too_short'
            ? c.errors.tooShort
            : result.error === 'too_long'
              ? c.errors.tooLong
              : c.errors.noText
        );
        return;
      }
      parts = result.parts.map((part, index) => ({
        title: part.title?.trim() || formatMessage(c.partFallback, { n: index + 1 }),
        passage: part.passage,
        words: part.words
      }));
      wordsTotal = parts.reduce((sum, part) => sum + part.words, 0);
      title = (pdf.title || file.name.replace(/\.pdf$/i, '')).trim().slice(0, 200);
      author = (pdf.author || '').trim().slice(0, 120);
      stage = 'review';
    } catch (cause) {
      const kind = classifyPdfError(cause);
      setError(kind === 'protected' ? c.errors.protected : c.errors.readFailed);
    } finally {
      await pdf?.destroy().catch(() => undefined);
      // Permite volver a elegir el mismo archivo.
      if (fileInput) fileInput.value = '';
    }
  }

  function firstFragment(text: string): string {
    const compact = text.replace(/\s+/g, ' ').trim();
    return compact.length <= 120 ? compact : `${compact.slice(0, 119).trimEnd()}â€¦`;
  }

  function validate(): string | null {
    if (parts.length === 0) return c.errors.invalidParts;
    if (parts.length > MAX_PARTS) return c.errors.tooManyParts;
    if (wordsTotal > MAX_TOTAL_WORDS) return c.errors.bookTooLarge;
    const cleanTitle = title.trim();
    if (!cleanTitle) return c.errors.titleRequired;
    if (cleanTitle.length > 200) return c.errors.titleTooLong;
    if (author.trim().length > 120) return c.errors.authorTooLong;
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index];
      if (!part) continue;
      if (part.title.trim().length > 200) return c.errors.partTitleTooLong;
      if (part.words < 150) return formatMessage(c.errors.partTooShort, { count: part.words, min: 150 });
      if (part.words > 3000) return formatMessage(c.errors.partTooLong, { count: part.words, max: 3000 });
    }
    return null;
  }

  async function save(): Promise<void> {
    if (stage === 'saving') return;
    const invalid = validate();
    if (invalid) {
      setError(invalid);
      return;
    }
    stage = 'saving';
    error = null;
    const body = new FormData();
    body.set('title', title.trim());
    body.set('author', author.trim());
    body.set(
      'parts',
      JSON.stringify(
        parts.map((part, index) => ({
          title: part.title.trim() || formatMessage(c.partFallback, { n: index + 1 }),
          passage: part.passage
        }))
      )
    );
    try {
      const response = await fetch('?/save-parts', {
        method: 'POST',
        body,
        headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
      });
      const result = deserialize(await response.text());
      if (result.type === 'success') {
        const data = result.data as {
          success?: boolean;
          bookId?: string;
          firstChapterId?: string | null;
        };
        if (data.success && data.bookId) {
          if (data.firstChapterId) {
            await goto(
              resolve('/app/read/[bookId]/[chapterId]', {
                bookId: data.bookId,
                chapterId: data.firstChapterId
              })
            );
          } else {
            await goto(resolve('/app/read'));
          }
          return;
        }
        setError(c.errors.saveFailed);
        return;
      }
      if (result.type === 'failure') {
        const data = (result.data ?? {}) as {
          errorCode?: string;
          words?: number;
          min?: number;
          max?: number;
        };
        setError(errorMessage(data.errorCode ?? 'unknown', data));
        return;
      }
      setError(c.errors.saveFailed);
    } catch {
      setError(c.errors.saveFailed);
    }
  }
</script>

<section
  class="reader-import"
  id="reader-import"
  data-state={stage}
  aria-labelledby="reader-import-title"
>
  <header class="reader-import__head">
    <p class="reader-import__eyebrow">{c.eyebrow}</p>
    <h2 class="reader-import__title" id="reader-import-title">{c.title}</h2>
    <p class="reader-import__privacy" id="reader-import-privacy">{c.privacy}</p>
  </header>

  {#if error}
    <div
      class="reader-import__error"
      id="reader-import-error"
      role="alert"
      tabindex="-1"
    >
      <Alert tone="error">{error}</Alert>
    </div>
  {/if}

  {#if stage === 'idle' || stage === 'error'}
    <div class="reader-import__choose">
      <label class="reader-import__label" for="reader-import-file">{c.fileLabel}</label>
      <p class="reader-import__hint" id="reader-import-file-hint">{c.fileHint}</p>
      <input
        class="reader-import__file"
        id="reader-import-file"
        bind:this={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        aria-describedby="reader-import-privacy reader-import-file-hint"
        onchange={(event) => void onFile(event)}
      />
    </div>
  {:else if stage === 'reading'}
    <p class="reader-import__status" id="reader-import-status" role="status">
      {c.loading}
      {#if fileName}
        <span class="reader-import__file-name">
          {formatMessage(c.selectedFile, { name: fileName })}
        </span>
      {/if}
    </p>
  {/if}

  {#if stage === 'review' || stage === 'saving'}
    <p class="reader-import__lead" id="reader-import-parts-lead">{c.partsLead}</p>
    <p class="reader-import__clean" id="reader-import-clean-note">
      <strong>{c.cleanNoteTitle}</strong> {c.cleanNote}
    </p>

    <div class="reader-import__meta">
      <label class="reader-import__label" for="reader-import-title-input">{c.bookTitle}</label>
      <input
        class="reader-import__input"
        id="reader-import-title-input"
        type="text"
        maxlength="200"
        autocomplete="off"
        bind:value={title}
        disabled={stage === 'saving'}
      />
      <label class="reader-import__label" for="reader-import-author-input">{c.author}</label>
      <input
        class="reader-import__input"
        id="reader-import-author-input"
        type="text"
        maxlength="120"
        autocomplete="off"
        bind:value={author}
        disabled={stage === 'saving'}
      />
    </div>

    <div class="reader-import__parts" id="reader-import-parts">
      {#each parts as part, index (index)}
        <article class="reader-import__part" data-part-index={index}>
          <div class="reader-import__part-head">
            <span class="reader-import__part-number">
              {formatMessage(c.partLabel, { n: index + 1 })}
            </span>
            <span class="reader-import__part-words">
              {formatMessage(c.words, { count: part.words })}
            </span>
          </div>
          <label class="reader-import__label" for={`reader-import-part-title-${index}`}>
            {c.partTitle}
          </label>
          <input
            class="reader-import__input"
            id={`reader-import-part-title-${index}`}
            type="text"
            maxlength="200"
            autocomplete="off"
            bind:value={part.title}
            disabled={stage === 'saving'}
            aria-describedby={`reader-import-part-fragment-${index}`}
          />
          <p class="reader-import__fragment" id={`reader-import-part-fragment-${index}`}>
            {firstFragment(part.passage)}
          </p>
        </article>
      {/each}
    </div>

    <p class="reader-import__total" id="reader-import-total">
      {formatMessage(c.total, { parts: parts.length, words: wordsTotal })}
    </p>

    <div class="reader-import__actions">
      <Button
        id="reader-import-save"
        type="button"
        variant="primary"
        fullWidth
        loading={stage === 'saving'}
        disabled={stage === 'saving'}
        onclick={() => void save()}
      >
        {stage === 'saving' ? c.saving : c.save}
      </Button>
      <Button
        id="reader-import-cancel"
        type="button"
        variant="ghost"
        fullWidth
        disabled={stage === 'saving'}
        onclick={reset}
      >
        {c.cancel}
      </Button>
    </div>
  {/if}
</section>

<style>
  .reader-import {
    display: grid;
    gap: var(--space-4);
    min-inline-size: 0;
    max-inline-size: 100%;
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
  }

  .reader-import > * {
    min-inline-size: 0;
  }

  .reader-import__head {
    display: grid;
    gap: var(--space-1);
  }

  .reader-import__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .reader-import__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader-import__privacy,
  .reader-import__hint,
  .reader-import__lead,
  .reader-import__clean,
  .reader-import__total,
  .reader-import__fragment {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .reader-import__choose,
  .reader-import__meta {
    display: grid;
    gap: var(--space-2);
  }

  .reader-import__label {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .reader-import__file {
    inline-size: 100%;
    max-inline-size: 100%;
    min-inline-size: 0;
    min-block-size: var(--target-min);
    color: var(--color-text);
    font: inherit;
  }

  .reader-import__input {
    inline-size: 100%;
    max-inline-size: 100%;
    min-inline-size: 0;
    min-block-size: var(--target-min);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
  }

  .reader-import__input:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--space-1);
  }

  .reader-import__status {
    margin: 0;
    color: var(--color-text);
  }

  .reader-import__file-name {
    display: block;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .reader-import__parts {
    display: grid;
    gap: var(--space-3);
  }

  .reader-import__part {
    display: grid;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .reader-import__part-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .reader-import__part-number {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
  }

  .reader-import__part-words {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .reader-import__fragment {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-style: italic;
    overflow-wrap: anywhere;
  }

  .reader-import__actions {
    display: grid;
    gap: var(--space-2);
  }

  .reader-import__error {
    outline: none;
  }
</style>



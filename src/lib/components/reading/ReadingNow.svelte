<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick, untrack } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import TextField from '$lib/components/ui/TextField.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import {
    READING_AUTHOR_MAX,
    READING_BOOK_TITLE_MAX,
    READING_CHAPTER_TITLE_MAX,
    READING_MAX_WORDS,
    classifyPassage,
    countWords,
    takeWords,
    validateBookDraft,
    validateChapterDraft,
    validateFragment
  } from '$lib/client/reading';
  import { copy, formatMessage } from '$lib/i18n';
  import type {
    ReadingActionResult,
    ReadingBook,
    ReadingFormValues
  } from './types';

  // H-301 · "Reading now" en `/app` (solo con bloque 1 completo; el load de
  // content-dev devuelve `reading` solo entonces).
  //
  // Una decisión por pantalla: primero se elige añadir libro o capítulo; solo
  // hay un formulario abierto. Los errores de cliente se muestran sin enviar;
  // los del servidor (duplicado, libro ajeno, límites) se mapean a la misma
  // copy. El pasaje nunca se pinta en la lista ni viaja en la URL; si supera
  // 3000 palabras se conserva en memoria y se pide un fragmento ≤3000.
  let {
    books,
    result = null
  }: {
    books: ReadingBook[] | null;
    result?: ReadingActionResult | null;
  } = $props();

  const bookList = $derived(books ?? []);
  const hasBooks = $derived(bookList.length > 0);

  type Mode = 'none' | 'book' | 'chapter';
  let mode = $state<Mode>('none');
  let fragmentMode = $state(false);

  let bookTitle = $state('');
  let bookAuthor = $state('');
  let chapterBookId = $state('');
  let chapterNumber = $state('');
  let chapterTitle = $state('');
  let passageText = $state('');
  let fragmentText = $state('');

  let bookError = $state<string | null>(null);
  let chapterError = $state<string | null>(null);
  let fragmentServerError = $state<string | null>(null);
  let invalidField = $state<string | null>(null);
  let notice = $state<string | null>(null);

  let bookPending = $state(false);
  let chapterPending = $state(false);

  const wordCount = $derived(countWords(passageText));
  const wordCountLabel = $derived(
    wordCount === 1 ? copy.reading.wordCountOne : formatMessage(copy.reading.wordCount, { count: wordCount })
  );
  const fragmentWordCount = $derived(countWords(fragmentText));
  const fragmentWordCountLabel = $derived(
    fragmentWordCount === 1
      ? copy.reading.wordCountOne
      : formatMessage(copy.reading.wordCount, { count: fragmentWordCount })
  );
  const fragmentStatus = $derived(classifyPassage(fragmentText));
  const fragmentLiveError = $derived.by(() => {
    if (!fragmentMode) return null;
    if (fragmentStatus === 'empty' || fragmentStatus === 'too_short') {
      return formatMessage(copy.reading.fragment.tooShort, { count: fragmentWordCount });
    }
    if (fragmentStatus === 'too_long') {
      return formatMessage(copy.reading.fragment.tooLong, { count: fragmentWordCount });
    }
    return null;
  });
  const fragmentError = $derived(fragmentLiveError ?? fragmentServerError);
  const canUseFragment = $derived(fragmentStatus === 'ok' && !chapterPending);

  let lastResult: ReadingActionResult | null = null;

  // Resultado de la acción del servidor: éxito → aviso, cierre y foco;
  // fallo → copy mapeada, valores no sensibles restaurados y foco al campo.
  $effect(() => {
    const current = result;
    if (!current || typeof current !== 'object' || current === lastResult) return;
    lastResult = current;
    untrack(() => applyResult(current));
  });

  function entry(formData: FormData, key: string): string {
    const value = formData.get(key);
    return typeof value === 'string' ? value : '';
  }

  async function focusId(id: string): Promise<void> {
    await tick();
    document.getElementById(id)?.focus();
  }

  function errorText(
    code: string,
    options: { number?: string; words?: number } = {}
  ): string {
    const errors = copy.reading.errors;
    switch (code) {
      case 'book_title_required':
        return errors.bookTitleRequired;
      case 'book_title_too_long':
        return formatMessage(errors.bookTitleTooLong, { max: READING_BOOK_TITLE_MAX });
      case 'book_author_too_long':
        return formatMessage(errors.bookAuthorTooLong, { max: READING_AUTHOR_MAX });
      case 'chapter_book_required':
        return errors.chapterBookRequired;
      case 'chapter_number_invalid':
        return errors.chapterNumberInvalid;
      case 'chapter_number_duplicate':
        return formatMessage(errors.chapterNumberDuplicate, { number: options.number ?? '' });
      case 'chapter_title_too_long':
        return formatMessage(errors.chapterTitleTooLong, { max: READING_CHAPTER_TITLE_MAX });
      case 'passage_too_short':
        return formatMessage(errors.passageTooShort, { count: options.words ?? 0 });
      case 'passage_too_long':
        return formatMessage(errors.passageTooLong, { count: options.words ?? 0 });
      case 'book_not_found':
        return errors.bookNotFound;
      default:
        return errors.generic;
    }
  }

  function chapterFieldFor(code: string): string {
    switch (code) {
      case 'chapter_book_required':
      case 'book_not_found':
        return 'reading-chapter-book';
      case 'chapter_number_invalid':
      case 'chapter_number_duplicate':
        return 'reading-chapter-number';
      case 'chapter_title_too_long':
        return 'reading-chapter-title';
      case 'passage_too_short':
      case 'passage_too_long':
        return 'reading-chapter-passage';
      default:
        return 'reading-chapter-error';
    }
  }

  function resetBookDraft() {
    bookTitle = '';
    bookAuthor = '';
  }

  function resetChapterDraft() {
    chapterBookId = '';
    chapterNumber = '';
    chapterTitle = '';
    passageText = '';
    fragmentText = '';
  }

  function clearBookError() {
    if (bookError) bookError = null;
    if (invalidField === 'reading-book-title' || invalidField === 'reading-book-author') {
      invalidField = null;
    }
  }

  function clearChapterError() {
    if (chapterError) chapterError = null;
    if (fragmentServerError) fragmentServerError = null;
    if (
      invalidField === 'reading-chapter-book' ||
      invalidField === 'reading-chapter-number' ||
      invalidField === 'reading-chapter-title' ||
      invalidField === 'reading-chapter-passage' ||
      invalidField === 'reading-fragment-passage'
    ) {
      invalidField = null;
    }
  }

  function openBookForm() {
    mode = 'book';
    fragmentMode = false;
    notice = null;
    bookError = null;
    chapterError = null;
    fragmentServerError = null;
    invalidField = null;
    resetBookDraft();
    void focusId('reading-book-title');
  }

  function openChapterForm() {
    if (!hasBooks) return;
    mode = 'chapter';
    fragmentMode = false;
    notice = null;
    bookError = null;
    chapterError = null;
    fragmentServerError = null;
    invalidField = null;
    resetChapterDraft();
    chapterBookId = bookList[0]?.id ?? '';
    void focusId('reading-chapter-book');
  }

  function cancelBookForm() {
    mode = 'none';
    bookError = null;
    invalidField = null;
    resetBookDraft();
    void focusId('reading-add-book');
  }

  function cancelChapterForm() {
    mode = 'none';
    fragmentMode = false;
    chapterError = null;
    fragmentServerError = null;
    invalidField = null;
    resetChapterDraft();
    void focusId(hasBooks ? 'reading-add-chapter' : 'reading-add-book');
  }

  function enterFragment(original: string) {
    fragmentMode = true;
    fragmentText = takeWords(original, READING_MAX_WORDS);
    fragmentServerError = null;
    chapterError = null;
    invalidField = null;
    void focusId('reading-fragment-passage');
  }

  function backToFullText() {
    fragmentMode = false;
    fragmentServerError = null;
    chapterError = null;
    invalidField = null;
    void focusId('reading-chapter-passage');
  }

  function applyResult(current: ReadingActionResult) {
    if (current.success === true) {
      if (current.added === 'book' || current.added === 'chapter') {
        notice = current.added === 'book' ? copy.reading.bookAdded : copy.reading.chapterAdded;
        mode = 'none';
        fragmentMode = false;
        bookError = null;
        chapterError = null;
        fragmentServerError = null;
        invalidField = null;
        resetBookDraft();
        resetChapterDraft();
        void focusId('reading-notice');
      }
      return;
    }
    if (current.success !== false || !current.errorCode) return;

    const code = current.errorCode;
    const values: ReadingFormValues = current.values ?? {};
    const currentMode = untrack(() => mode);
    const chapterRelated =
      code.startsWith('chapter_') ||
      code.startsWith('passage_') ||
      code === 'book_not_found' ||
      'bookId' in values ||
      'number' in values ||
      (code === 'unknown' && currentMode === 'chapter');

    if (chapterRelated) {
      mode = 'chapter';
      if (values.bookId !== undefined) chapterBookId = String(values.bookId ?? '');
      if (values.number !== undefined) chapterNumber = String(values.number ?? '');
      if (values.title !== undefined) chapterTitle = String(values.title ?? '');
      const words =
        typeof current.words === 'number'
          ? current.words
          : countWords(untrack(() => passageText));
      const numberText =
        values.number !== undefined ? String(values.number) : untrack(() => chapterNumber);
      const message = errorText(code, { number: numberText, words });
      const inFragment = untrack(() => fragmentMode);
      const savedPassage = untrack(() => passageText);

      if (inFragment) {
        fragmentServerError = message;
        invalidField = 'reading-fragment-passage';
        void focusId('reading-fragment-passage');
      } else if (code === 'passage_too_long' && countWords(savedPassage) > READING_MAX_WORDS) {
        // Sin JS no hay pasaje restaurado; con JS el original sigue en memoria.
        enterFragment(savedPassage);
      } else {
        chapterError = message;
        const field = chapterFieldFor(code);
        invalidField = field;
        void focusId(field);
      }
      return;
    }

    mode = 'book';
    if (values.title !== undefined) bookTitle = String(values.title ?? '');
    if (values.author !== undefined) bookAuthor = String(values.author ?? '');
    bookError = errorText(code);
    const bookField =
      code === 'book_title_required' || code === 'book_title_too_long'
        ? 'reading-book-title'
        : code === 'book_author_too_long'
          ? 'reading-book-author'
          : 'reading-book-error';
    invalidField = bookField === 'reading-book-error' ? null : bookField;
    void focusId(bookField);
  }

  const bookSubmit: SubmitFunction = ({ formData, cancel }) => {
    const title = entry(formData, 'title');
    const author = entry(formData, 'author');
    const errorCode = validateBookDraft({ title, author });
    if (errorCode) {
      cancel();
      bookError = errorText(errorCode);
      const field = errorCode === 'book_author_too_long' ? 'reading-book-author' : 'reading-book-title';
      invalidField = field;
      void focusId(field);
      return;
    }
    bookError = null;
    invalidField = null;
    bookPending = true;
    return async ({ result: actionResult, update }) => {
      const failure =
        actionResult.type === 'failure'
          ? (actionResult.data as unknown as ReadingActionResult | undefined)
          : undefined;
      try {
        if (actionResult.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
        }
      } finally {
        bookPending = false;
      }
      if (failure?.errorCode) {
        // El foco del error del servidor se fija cuando `update` ya ha
        // pintado el Alert, los valores restaurados y los campos no están
        // deshabilitados por `pending`.
        await tick();
        const field =
          failure.errorCode === 'book_title_required' ||
          failure.errorCode === 'book_title_too_long'
            ? 'reading-book-title'
            : failure.errorCode === 'book_author_too_long'
              ? 'reading-book-author'
              : 'reading-book-error';
        document.getElementById(field)?.focus();
      }
    };
  };

  const chapterSubmit: SubmitFunction = ({ formData, cancel }) => {
    const passage = entry(formData, 'passage');
    if (fragmentMode) {
      const fragmentErrorCode = validateFragment(passage);
      if (fragmentErrorCode) {
        cancel();
        fragmentServerError = errorText(fragmentErrorCode, { words: countWords(passage) });
        invalidField = 'reading-fragment-passage';
        void focusId('reading-fragment-passage');
        return;
      }
      fragmentServerError = null;
      invalidField = null;
    } else {
      const bookId = entry(formData, 'bookId');
      const number = entry(formData, 'number');
      const title = entry(formData, 'title');
      const draft = validateChapterDraft({ bookId, number, title, passage });
      if (draft) {
        cancel();
        if (draft.errorCode === 'passage_too_long') {
          enterFragment(passage);
          return;
        }
        chapterError = errorText(draft.errorCode, { number, words: draft.words });
        invalidField = chapterFieldFor(draft.errorCode);
        void focusId(invalidField);
        return;
      }
      chapterError = null;
      invalidField = null;
    }
    chapterPending = true;
    return async ({ result: actionResult, update }) => {
      const failure =
        actionResult.type === 'failure'
          ? (actionResult.data as unknown as ReadingActionResult | undefined)
          : undefined;
      try {
        if (actionResult.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
        }
      } finally {
        chapterPending = false;
      }
      if (failure?.errorCode) {
        await tick();
        const inFragment = untrack(() => fragmentMode);
        const field = inFragment
          ? 'reading-fragment-passage'
          : chapterFieldFor(failure.errorCode);
        document.getElementById(field)?.focus();
      }
    };
  };

  const bookForm = enhancedForm(bookSubmit);
  const chapterForm = enhancedForm(chapterSubmit);
</script>

<section class="reading" id="reading-now" aria-labelledby="reading-now-title">
  <header class="reading__intro">
    <h2 id="reading-now-title">{copy.reading.title}</h2>
    <p class="reading__lead">{copy.reading.intro}</p>
  </header>

  {#if notice}
    <div class="reading__notice" id="reading-notice" role="status" tabindex="-1">
      {notice}
    </div>
  {/if}

  {#if hasBooks}
    <ul class="reading__books" id="reading-books">
      {#each bookList as book (book.id)}
        <li class="reading-book" data-book-id={book.id}>
          <div class="reading-book__head">
            <h3 class="reading-book__title">{book.title}</h3>
            {#if book.author}
              <p class="reading-book__author">{book.author}</p>
            {/if}
          </div>
          {#if book.chapters.length > 0}
            <ol class="reading-chapters">
              {#each book.chapters as chapter (chapter.id)}
                <li
                  class="reading-chapter"
                  data-chapter-id={chapter.id}
                  data-chapter-number={chapter.number}
                  data-finished={chapter.finished ? 'true' : 'false'}
                >
                  <!-- H-302 · abrir el capítulo en el Reader (mismo texto + enlace). -->
                  <a
                    class="reading-chapter__link"
                    href={resolve('/app/read/[bookId]/[chapterId]', {
                      bookId: book.id,
                      chapterId: chapter.id
                    })}
                  >
                    <span class="reading-chapter__number">
                      {formatMessage(copy.reading.chapterLabel, { number: chapter.number })}
                    </span>
                    {#if chapter.title}
                      <span class="reading-chapter__title">{chapter.title}</span>
                    {/if}
                    {#if chapter.finished}
                      <span class="reading-chapter__badge">{copy.reading.chapterFinished}</span>
                    {/if}
                    <span class="reading-chapter__read">{copy.reading.readChapter}</span>
                  </a>
                </li>
              {/each}
            </ol>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <div class="reading__empty" id="reading-empty">
      <p class="reading__empty-title">{copy.reading.empty}</p>
      <p class="reading__empty-hint">{copy.reading.emptyHint}</p>
    </div>
  {/if}

  {#if mode === 'none'}
    <div class="reading__actions">
      <Button id="reading-add-book" type="button" variant="secondary" onclick={openBookForm}>
        {copy.reading.addBook}
      </Button>
      {#if hasBooks}
        <Button
          id="reading-add-chapter"
          type="button"
          variant="secondary"
          onclick={openChapterForm}
        >
          {copy.reading.addChapter}
        </Button>
      {/if}
    </div>
  {:else if mode === 'book'}
    <form
      class="reading__form"
      id="reading-book-form"
      method="POST"
      action="?/addBook"
      novalidate
      {@attach bookForm}
    >
      <h3 class="reading__form-title">{copy.reading.addBook}</h3>
      {#if bookError}
        <div class="reading__error" id="reading-book-error" tabindex="-1">
          <Alert tone="error">{bookError}</Alert>
        </div>
      {/if}
      <div class="reading__fields">
        <TextField
          id="reading-book-title"
          name="title"
          label={copy.reading.bookTitle}
          bind:value={bookTitle}
          autocomplete="off"
          required
          disabled={bookPending}
          aria-invalid={invalidField === 'reading-book-title' ? 'true' : undefined}
          aria-describedby={bookError ? 'reading-book-error' : undefined}
          oninput={clearBookError}
        />
        <TextField
          id="reading-book-author"
          name="author"
          label={copy.reading.author}
          bind:value={bookAuthor}
          autocomplete="off"
          disabled={bookPending}
          aria-invalid={invalidField === 'reading-book-author' ? 'true' : undefined}
          aria-describedby={bookError ? 'reading-book-error' : undefined}
          oninput={clearBookError}
        />
      </div>
      <div class="reading__actions">
        <Button id="reading-book-submit" type="submit" loading={bookPending} disabled={bookPending}>
          {copy.reading.bookSubmit}
        </Button>
        <Button
          id="reading-book-cancel"
          type="button"
          variant="ghost"
          disabled={bookPending}
          onclick={cancelBookForm}
        >
          {copy.reading.cancel}
        </Button>
      </div>
    </form>
  {:else if mode === 'chapter'}
    <form
      class="reading__form"
      id="reading-chapter-form"
      method="POST"
      action="?/addChapter"
      novalidate
      {@attach chapterForm}
    >
      <h3 class="reading__form-title">{copy.reading.addChapter}</h3>
      {#if fragmentMode}
        <div class="reading__fragment" id="reading-fragment-step">
          <h4 class="reading__fragment-title" id="reading-fragment-title">
            {copy.reading.fragment.title}
          </h4>
          <p class="reading__fragment-intro" id="reading-fragment-intro">
            {formatMessage(copy.reading.fragment.intro, { count: wordCount })}
          </p>
          {#if fragmentError}
            <div class="reading__error" id="reading-fragment-error" tabindex="-1">
              <Alert tone="error">{fragmentError}</Alert>
            </div>
          {/if}
          <input type="hidden" name="bookId" value={chapterBookId} />
          <input type="hidden" name="number" value={chapterNumber} />
          <input type="hidden" name="title" value={chapterTitle} />
          <div class="reading__field">
            <label class="reading__label" for="reading-fragment-passage">
              {copy.reading.fragment.label}
            </label>
            <p class="reading__hint" id="reading-fragment-hint">
              {copy.reading.fragment.hint}
            </p>
            <textarea
              class="reading__textarea"
              id="reading-fragment-passage"
              name="passage"
              rows="10"
              bind:value={fragmentText}
              aria-invalid={fragmentStatus !== 'ok' ? 'true' : undefined}
              aria-describedby="reading-fragment-hint reading-fragment-count{ fragmentError
                ? ' reading-fragment-error'
                : ''}"
              disabled={chapterPending}
              oninput={() => {
                if (fragmentServerError) fragmentServerError = null;
                if (invalidField === 'reading-fragment-passage') invalidField = null;
              }}
            ></textarea>
            <p class="reading__count" id="reading-fragment-count" aria-live="polite">
              {fragmentWordCountLabel}
            </p>
          </div>
          <div class="reading__actions">
            <Button
              id="reading-fragment-use"
              type="submit"
              loading={chapterPending}
              disabled={!canUseFragment}
            >
              {copy.reading.fragment.use}
            </Button>
            <Button
              id="reading-fragment-back"
              type="button"
              variant="ghost"
              disabled={chapterPending}
              onclick={backToFullText}
            >
              {copy.reading.fragment.back}
            </Button>
          </div>
        </div>
      {:else}
        {#if chapterError}
          <div class="reading__error" id="reading-chapter-error" tabindex="-1">
            <Alert tone="error">{chapterError}</Alert>
          </div>
        {/if}
        <div class="reading__fields">
          <div class="reading__field">
            <label class="reading__label" for="reading-chapter-book">{copy.reading.chapterBook}</label>
            <select
              class="reading__select"
              id="reading-chapter-book"
              name="bookId"
              bind:value={chapterBookId}
              required
              disabled={chapterPending}
              aria-invalid={invalidField === 'reading-chapter-book' ? 'true' : undefined}
              aria-describedby={chapterError ? 'reading-chapter-error' : undefined}
              onchange={clearChapterError}
            >
              {#each bookList as book (book.id)}
                <option value={book.id}>{book.title}</option>
              {/each}
            </select>
          </div>
          <TextField
            id="reading-chapter-number"
            name="number"
            type="number"
            min="1"
            step="1"
            inputmode="numeric"
            label={copy.reading.chapterNumber}
            bind:value={chapterNumber}
            autocomplete="off"
            required
            disabled={chapterPending}
            aria-invalid={invalidField === 'reading-chapter-number' ? 'true' : undefined}
            aria-describedby={chapterError ? 'reading-chapter-error' : undefined}
            oninput={clearChapterError}
          />
          <TextField
            id="reading-chapter-title"
            name="title"
            label={copy.reading.chapterTitle}
            bind:value={chapterTitle}
            autocomplete="off"
            disabled={chapterPending}
            aria-invalid={invalidField === 'reading-chapter-title' ? 'true' : undefined}
            aria-describedby={chapterError ? 'reading-chapter-error' : undefined}
            oninput={clearChapterError}
          />
          <div class="reading__field">
            <label class="reading__label" for="reading-chapter-passage">
              {copy.reading.passage}
            </label>
            <p class="reading__hint" id="reading-chapter-passage-hint">
              {copy.reading.passageHint}
            </p>
            <textarea
              class="reading__textarea"
              id="reading-chapter-passage"
              name="passage"
              rows="10"
              bind:value={passageText}
              required
              disabled={chapterPending}
              aria-invalid={invalidField === 'reading-chapter-passage' ? 'true' : undefined}
              aria-describedby="reading-chapter-passage-hint reading-word-count{ chapterError
                ? ' reading-chapter-error'
                : ''}"
              oninput={clearChapterError}
            ></textarea>
            <p class="reading__count" id="reading-word-count" aria-live="polite">
              {wordCountLabel}
            </p>
          </div>
        </div>
        <div class="reading__actions">
          <Button
            id="reading-chapter-submit"
            type="submit"
            loading={chapterPending}
            disabled={chapterPending}
          >
            {copy.reading.chapterSubmit}
          </Button>
          <Button
            id="reading-chapter-cancel"
            type="button"
            variant="ghost"
            disabled={chapterPending}
            onclick={cancelChapterForm}
          >
            {copy.reading.cancel}
          </Button>
        </div>
      {/if}
    </form>
  {/if}
</section>

<style>
  .reading {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
    padding-block-start: var(--space-5);
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .reading__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .reading__lead {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .reading__notice {
    padding-block: var(--space-3);
    padding-inline: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-success);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reading__books {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .reading-book {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .reading-book__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .reading-book__title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reading-book__author {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reading-chapters {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    padding-inline-start: var(--space-5);
  }

  .reading-chapter {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reading-chapter__number {
    font-weight: var(--font-weight-semibold);
  }

  .reading-chapter__title {
    color: var(--color-text);
  }

  .reading-chapter__link {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1) var(--space-2);
    min-block-size: var(--target-min);
    color: inherit;
    text-decoration: none;
  }

  .reading-chapter__link:hover .reading-chapter__number,
  .reading-chapter__link:hover .reading-chapter__title {
    text-decoration: underline;
  }

  .reading-chapter__badge {
    display: inline-flex;
    align-items: center;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-full);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .reading-chapter__read {
    margin-inline-start: auto;
    color: var(--color-primary-strong);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
  }

  .reading__empty {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }

  .reading__empty-title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .reading__empty-hint {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .reading__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .reading__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .reading__form-title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .reading__fields {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .reading__field {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .reading__label {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .reading__hint {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .reading__select,
  .reading__textarea {
    inline-size: 100%;
    min-inline-size: 0;
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-md);
    font-weight: var(--font-weight-regular);
    line-height: var(--leading-snug);
  }

  .reading__textarea {
    resize: vertical;
    min-block-size: 12rem;
  }

  .reading__select:disabled,
  .reading__textarea:disabled {
    background: var(--color-surface-alt);
    cursor: not-allowed;
  }

  .reading__select[aria-invalid='true'],
  .reading__textarea[aria-invalid='true'] {
    border-color: var(--color-danger);
  }

  .reading__count {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-medium);
    line-height: var(--leading-snug);
    font-variant-numeric: tabular-nums;
  }

  .reading__error {
    min-inline-size: 0;
  }

  .reading__fragment {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .reading__fragment-title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .reading__fragment-intro {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
</style>

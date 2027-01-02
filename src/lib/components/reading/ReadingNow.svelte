<script lang="ts">
  import { resolve } from '$app/paths';
  import { invalidateAll } from '$app/navigation';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick, untrack } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import TextField from '$lib/components/ui/TextField.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import {
    chapterNumberFromTitle,
    classifyPdfError,
    validatePageRange,
    validatePdfSize,
    type PdfChapter
  } from '$lib/client/pdf-text';
  import type { LoadedPdf } from '$lib/client/pdf-reader';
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

  // H-301 · biblioteca de lectura en `/app/read` (encargo tanda 3 §13; el load
  // devuelve `reading` solo con el bloque 1 completo). «Reading now» y la
  // cabecera de Read viven en la página; este componente pinta la biblioteca,
  // el estado vacío, los formularios H-301/H-308 y el panel de añadir.
  //
  // Una decisión por pantalla: primero se elige añadir libro o capítulo; solo
  // hay un formulario abierto. Los errores de cliente se muestran sin enviar;
  // los del servidor (duplicado, libro ajeno, límites) se mapean a la misma
  // copy. El pasaje nunca se pinta en la lista ni viaja en la URL; si supera
  // 3000 palabras se conserva en memoria y se pide un fragmento ≤3000.
  let {
    books,
    result = null,
    hidePdf = false
  }: {
    books: ReadingBook[] | null;
    result?: ReadingActionResult | null;
    /** Nota DEV 50: el import del PDF entero vive en `ReadingPdfImport` (página Read). */
    hidePdf?: boolean;
  } = $props();

  const bookList = $derived(books ?? []);
  const hasBooks = $derived(bookList.length > 0);
  const chapterCount = $derived(bookList.reduce((total, book) => total + book.chapters.length, 0));
  const libraryCount = $derived.by(() => {
    const bookLabel =
      bookList.length === 1
        ? copy.read.bookOne
        : formatMessage(copy.read.booksMany, { count: bookList.length });
    const chapterLabel =
      chapterCount === 1
        ? copy.reading.chaptersOne
        : formatMessage(copy.reading.chaptersMany, { count: chapterCount });
    return formatMessage(copy.read.libraryCount, { books: bookLabel, chapters: chapterLabel });
  });

  type Mode = 'none' | 'book' | 'chapter' | 'pdf';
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

  // H-308 · PDF (pdf.js en el navegador): el archivo no se sube ni se guarda;
  // solo el texto revisado y confirmado se envía con ?/addBook + ?/addChapter.
  let pdfDoc: LoadedPdf | null = null;
  let pdfFileInput = $state<HTMLInputElement | null>(null);
  let pdfFileName = $state('');
  let pdfLoading = $state(false);
  let pdfPending = $state(false);
  let pdfLoaded = $state(false);
  let pdfPageCount = $state(0);
  let pdfChapters = $state<PdfChapter[]>([]);
  let pdfBookId = $state('__new__');
  let pdfNewBookTitle = $state('');
  let pdfNewBookAuthor = $state('');
  let pdfFromPage = $state('1');
  let pdfToPage = $state('1');
  let pdfChapterIndex = $state('');
  let pdfReview = $state(false);
  let pdfPassage = $state('');
  let pdfFragmentMode = $state(false);
  let pdfFragmentText = $state('');
  let pdfError = $state<string | null>(null);
  let pdfChapterNumber = $state('');
  let pdfChapterTitle = $state('');
  let createdPdfBookId: string | null = null;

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

  // H-308 · contadores/estado del PDF (mismos límites 150–3000 que H-301).
  const pdfIsNewBook = $derived(pdfBookId === '__new__');
  const pdfWordCount = $derived(countWords(pdfPassage));
  const pdfWordCountLabel = $derived(
    pdfWordCount === 1
      ? copy.reading.wordCountOne
      : formatMessage(copy.reading.wordCount, { count: pdfWordCount })
  );
  const pdfPassageStatus = $derived(classifyPassage(pdfPassage));
  const pdfPassageError = $derived.by(() => {
    if (!pdfReview || pdfFragmentMode) return null;
    if (pdfPassageStatus === 'empty' || pdfPassageStatus === 'too_short') {
      return formatMessage(copy.reading.errors.passageTooShort, { count: pdfWordCount });
    }
    if (pdfPassageStatus === 'too_long') {
      return formatMessage(copy.reading.errors.passageTooLong, { count: pdfWordCount });
    }
    return null;
  });
  const pdfFragmentWordCount = $derived(countWords(pdfFragmentText));
  const pdfFragmentWordCountLabel = $derived(
    pdfFragmentWordCount === 1
      ? copy.reading.wordCountOne
      : formatMessage(copy.reading.wordCount, { count: pdfFragmentWordCount })
  );
  const pdfFragmentStatus = $derived(classifyPassage(pdfFragmentText));
  const pdfFragmentLiveError = $derived.by(() => {
    if (!pdfFragmentMode) return null;
    if (pdfFragmentStatus === 'empty' || pdfFragmentStatus === 'too_short') {
      return formatMessage(copy.reading.fragment.tooShort, { count: pdfFragmentWordCount });
    }
    if (pdfFragmentStatus === 'too_long') {
      return formatMessage(copy.reading.fragment.tooLong, { count: pdfFragmentWordCount });
    }
    return null;
  });
  const pdfCanUseFragment = $derived(
    pdfFragmentStatus === 'ok' && !pdfPending && !pdfLoading
  );
  const canSavePdf = $derived(
    pdfReview &&
      !pdfFragmentMode &&
      pdfPassageStatus === 'ok' &&
      !pdfPending &&
      !pdfLoading
  );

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

  // H-308 · PDF: limpieza de estado y apertura (solo cliente; pdf.js se importa
  // dinámicamente). El archivo nunca se envía: solo se lee con File.arrayBuffer.
  function destroyPdfDoc() {
    if (pdfDoc) {
      void pdfDoc.destroy();
      pdfDoc = null;
    }
  }

  function resetPdfState() {
    destroyPdfDoc();
    pdfFileName = '';
    pdfLoading = false;
    pdfPending = false;
    pdfLoaded = false;
    pdfPageCount = 0;
    pdfChapters = [];
    pdfBookId = '__new__';
    pdfNewBookTitle = '';
    pdfNewBookAuthor = '';
    pdfFromPage = '1';
    pdfToPage = '1';
    pdfChapterIndex = '';
    pdfReview = false;
    pdfPassage = '';
    pdfFragmentMode = false;
    pdfFragmentText = '';
    pdfError = null;
    pdfChapterNumber = '';
    pdfChapterTitle = '';
    createdPdfBookId = null;
    if (pdfFileInput) pdfFileInput.value = '';
  }

  function openPdfForm() {
    resetPdfState();
    mode = 'pdf';
    fragmentMode = false;
    notice = null;
    bookError = null;
    chapterError = null;
    fragmentServerError = null;
    invalidField = null;
    void focusId('reading-pdf-file');
  }

  function cancelPdfForm() {
    resetPdfState();
    mode = 'none';
    notice = null;
    bookError = null;
    chapterError = null;
    fragmentServerError = null;
    invalidField = null;
    resetBookDraft();
    resetChapterDraft();
    void focusId('reading-upload-pdf');
  }

  function pdfFileErrorText(kind: 'invalid' | 'protected' | 'noText' | 'tooLarge'): string {
    const errors = copy.reading.pdf.errors;
    return errors[kind];
  }

  function decodeActionData(raw: unknown): Record<string, unknown> {
    if (typeof raw !== 'string') {
      return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    }
    try {
      const arr = JSON.parse(raw) as unknown[];
      const decode = (node: unknown): unknown => {
        if (
          typeof node === 'number' &&
          Number.isInteger(node) &&
          node > 0 &&
          node < arr.length
        ) {
          return decode(arr[node]);
        }
        if (Array.isArray(node)) return node.map((item) => decode(item));
        if (node && typeof node === 'object') {
          return Object.fromEntries(
            Object.entries(node as Record<string, unknown>).map(([key, value]) => [
              key,
              decode(value)
            ])
          );
        }
        return node;
      };
      return (decode(arr[0]) ?? {}) as Record<string, unknown>;
    } catch {
      return {};
    }
  }

  /**
   * Ejecuta una acción H-301 existente (`?/addBook` o `?/addChapter`) sin
   * recargar y devuelve `{success, ...}`. Solo manda los campos del formulario
   * confirmado; nunca el PDF ni texto no confirmado.
   */
  async function postReadingAction(
    action: 'addBook' | 'addChapter',
    form: Record<string, string>
  ): Promise<{ ok: boolean; data: Record<string, unknown> }> {
    const body = new URLSearchParams(form);
    const response = await fetch(`${location.pathname}?/${action}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
        accept: 'application/json',
        'x-sveltekit-action': 'true'
      },
      body: body.toString()
    });
    let json: { type?: string; data?: unknown };
    try {
      json = (await response.json()) as { type?: string; data?: unknown };
    } catch {
      return { ok: false, data: {} };
    }
    return {
      ok: response.ok && json.type === 'success',
      data: decodeActionData(json.data)
    };
  }

  function pdfFieldForError(code: string): string {
    switch (code) {
      case 'book_title_required':
      case 'book_title_too_long':
        return 'reading-pdf-book-title';
      case 'book_author_too_long':
        return 'reading-pdf-book-author';
      case 'book_not_found':
      case 'chapter_book_required':
        return 'reading-pdf-book';
      case 'chapter_number_invalid':
      case 'chapter_number_duplicate':
        return 'reading-pdf-chapter-number';
      case 'chapter_title_too_long':
        return 'reading-pdf-chapter-title';
      case 'passage_too_short':
      case 'passage_too_long':
        return pdfFragmentMode ? 'reading-fragment-passage' : 'reading-pdf-passage';
      default:
        return 'reading-pdf-error';
    }
  }

  function showPdfError(message: string, field = 'reading-pdf-error') {
    pdfError = message;
    void focusId(field);
  }

  async function onPdfFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    resetPdfState();
    pdfFileName = file.name;
    if (validatePdfSize(file.size) === 'too_large') {
      showPdfError(pdfFileErrorText('tooLarge'));
      return;
    }
    pdfLoading = true;
    try {
      // pdf.js se carga solo en el navegador; el archivo se pasa en memoria.
      const { openPdf } = await import('$lib/client/pdf-reader');
      const loaded = await openPdf(file);
      pdfDoc = loaded;
      pdfLoaded = true;
      pdfPageCount = loaded.pageCount;
      pdfChapters = loaded.chapters;
      pdfNewBookTitle = loaded.title;
      pdfNewBookAuthor = loaded.author;
      const match = loaded.title
        ? bookList.find(
            (book) => book.title.trim().toLowerCase() === loaded.title.trim().toLowerCase()
          )
        : undefined;
      pdfBookId = match ? match.id : '__new__';
      pdfFromPage = '1';
      pdfToPage = String(loaded.pageCount);
      pdfChapterIndex = '';
      pdfChapterNumber = '';
      pdfChapterTitle = '';
      pdfReview = false;
      pdfPassage = '';
      pdfFragmentMode = false;
      pdfFragmentText = '';
      void focusId(pdfIsNewBook ? 'reading-pdf-book-title' : 'reading-pdf-chapters');
    } catch (error) {
      pdfLoaded = false;
      const kind = classifyPdfError(error);
      showPdfError(pdfFileErrorText(kind === 'protected' ? 'protected' : 'invalid'));
    } finally {
      pdfLoading = false;
      if (pdfFileInput) pdfFileInput.value = '';
    }
  }

  function onPdfBookChange() {
    createdPdfBookId = null;
    if (pdfError) pdfError = null;
    if (pdfIsNewBook) void focusId('reading-pdf-book-title');
  }

  function onPdfPageInput() {
    pdfChapterIndex = '';
  }

  async function extractPdfRange(from: number, to: number) {
    if (!pdfDoc) return;
    if (!Number.isInteger(from) || !Number.isInteger(to) || validatePageRange(from, to, pdfPageCount)) {
      showPdfError(
        formatMessage(copy.reading.pdf.errors.invalidRange, { total: pdfPageCount })
      );
      return;
    }
    pdfError = null;
    pdfLoading = true;
    try {
      const result = await pdfDoc.readPages(from, to);
      if (!result.text.trim() || result.words === 0) {
        pdfReview = false;
        pdfPassage = '';
        pdfFragmentMode = false;
        pdfFragmentText = '';
        showPdfError(pdfFileErrorText('noText'));
        return;
      }
      pdfPassage = result.text;
      pdfReview = true;
      pdfChapterNumber = pdfChapterNumber || '';
      pdfFragmentMode = result.words > READING_MAX_WORDS;
      if (pdfFragmentMode) {
        pdfFragmentText = takeWords(result.text);
        void focusId('reading-fragment-passage');
      } else {
        pdfFragmentText = '';
        void focusId('reading-pdf-passage');
      }
    } catch {
      pdfReview = false;
      showPdfError(copy.reading.pdf.errors.readFailed);
    } finally {
      pdfLoading = false;
    }
  }

  async function extractPdfSelected() {
    await extractPdfRange(Number(pdfFromPage), Number(pdfToPage));
  }

  async function onPdfChapterChange() {
    if (pdfChapterIndex === '') return;
    const index = Number(pdfChapterIndex);
    const chapter = pdfChapters[index];
    if (!chapter) return;
    pdfFromPage = String(chapter.page);
    pdfToPage = String(chapter.endPage);
    pdfChapterNumber = String(chapterNumberFromTitle(chapter.title, index + 1));
    pdfChapterTitle = chapter.title.slice(0, READING_CHAPTER_TITLE_MAX);
    await extractPdfRange(chapter.page, chapter.endPage);
  }

  function openPdfFragment() {
    if (!pdfReview || pdfWordCount <= READING_MAX_WORDS) return;
    pdfFragmentText = takeWords(pdfPassage);
    pdfFragmentMode = true;
    pdfError = null;
    void focusId('reading-fragment-passage');
  }

  function usePdfFragment() {
    if (!pdfCanUseFragment) {
      pdfError = pdfFragmentLiveError ?? copy.reading.fragment.tooShort;
      void focusId('reading-fragment-passage');
      return;
    }
    pdfPassage = pdfFragmentText;
    pdfFragmentMode = false;
    pdfError = null;
    void focusId('reading-pdf-passage');
  }

  function backToPdfFullText() {
    pdfFragmentMode = false;
    pdfError = null;
    void focusId('reading-pdf-passage');
  }

  async function savePdfChapter() {
    if (!pdfReview || pdfFragmentMode || pdfPending) return;
    if (!pdfDoc) return;
    const selectedBook = pdfBookId === '__new__' ? null : (bookList.find((book) => book.id === pdfBookId) ?? null);
    if (pdfBookId !== '__new__' && !selectedBook) {
      showPdfError(errorText('book_not_found'), 'reading-pdf-book');
      return;
    }
    if (!selectedBook) {
      const bookError = validateBookDraft({
        title: pdfNewBookTitle,
        author: pdfNewBookAuthor
      });
      if (bookError) {
        showPdfError(errorText(bookError), pdfFieldForError(bookError));
        return;
      }
    }
    const draft = validateChapterDraft({
      bookId: selectedBook?.id ?? '__new__',
      number: pdfChapterNumber,
      title: pdfChapterTitle,
      passage: pdfPassage
    });
    if (draft) {
      const message = errorText(draft.errorCode, {
        number: pdfChapterNumber,
        words: draft.words
      });
      showPdfError(message, pdfFieldForError(draft.errorCode));
      return;
    }
    pdfError = null;
    pdfPending = true;
    try {
      let bookId = selectedBook?.id ?? createdPdfBookId;
      if (!bookId) {
        const bookResult = await postReadingAction('addBook', {
          title: pdfNewBookTitle,
          author: pdfNewBookAuthor
        });
        if (!bookResult.ok) {
          const code =
            typeof bookResult.data.errorCode === 'string' ? bookResult.data.errorCode : 'unknown';
          showPdfError(errorText(code), pdfFieldForError(code));
          return;
        }
        bookId = typeof bookResult.data.bookId === 'string' ? bookResult.data.bookId : '';
        if (!bookId) {
          showPdfError(copy.reading.errors.generic);
          return;
        }
        createdPdfBookId = bookId;
      }
      const chapterResult = await postReadingAction('addChapter', {
        bookId,
        number: pdfChapterNumber,
        title: pdfChapterTitle,
        passage: pdfPassage
      });
      if (!chapterResult.ok) {
        const code =
          typeof chapterResult.data.errorCode === 'string'
            ? chapterResult.data.errorCode
            : 'unknown';
        const values =
          chapterResult.data.values && typeof chapterResult.data.values === 'object'
            ? (chapterResult.data.values as Record<string, unknown>)
            : {};
        const words =
          typeof chapterResult.data.words === 'number' ? chapterResult.data.words : undefined;
        const numberText =
          typeof values.number === 'string' || typeof values.number === 'number'
            ? String(values.number)
            : pdfChapterNumber;
        const message = errorText(code, { number: numberText, words });
        showPdfError(message, pdfFieldForError(code));
        return;
      }
      await invalidateAll();
      resetPdfState();
      mode = 'none';
      notice = copy.reading.chapterAdded;
      bookError = null;
      chapterError = null;
      fragmentServerError = null;
      invalidField = null;
      resetBookDraft();
      resetChapterDraft();
      await focusId('reading-notice');
    } catch {
      showPdfError(copy.reading.errors.generic);
    } finally {
      pdfPending = false;
    }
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

<section class="reading" id="reading-library" aria-labelledby="reading-library-title">
  <header class="reading__library-head">
    <h2 id="reading-library-title">{copy.read.libraryTitle}</h2>
    {#if hasBooks}
      <p class="reading__library-count" id="reading-library-count">{libraryCount}</p>
    {/if}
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
                  {#if chapter.finished}
                    <a
                      class="reading-chapter__questions"
                      href={resolve('/app/read/[bookId]/[chapterId]/questions', {
                        bookId: book.id,
                        chapterId: chapter.id
                      })}
                    >
                      {copy.reading.questions}
                    </a>
                  {/if}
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

  <section class="reading__add" id="reading-add" aria-labelledby="reading-add-title">
    <h2 class="reading__add-title" id="reading-add-title">{copy.read.addTitle}</h2>
    <p class="reading__lead">{copy.reading.intro}</p>
    {#if mode === 'none'}
      <div class="reading__actions reading__actions--menu">
        <Button
          id="reading-add-book"
          type="button"
          variant="primary"
          fullWidth
          onclick={openBookForm}
        >
          {copy.reading.addBook}
        </Button>
        {#if hasBooks}
          <Button
            id="reading-add-chapter"
            type="button"
            variant="secondary"
            fullWidth
            onclick={openChapterForm}
          >
            {copy.reading.addChapter}
          </Button>
        {/if}
        {#if !hidePdf}
          <Button
            id="reading-upload-pdf"
            type="button"
            variant="ghost"
            fullWidth
            onclick={openPdfForm}
          >
            {copy.reading.pdf.button}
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
  {:else if mode === 'pdf'}
    <section class="reading__pdf" id="reading-pdf" aria-labelledby="reading-pdf-title">
      <h3 class="reading__form-title" id="reading-pdf-title">{copy.reading.pdf.button}</h3>
      <p class="reading__hint" id="reading-pdf-privacy">{copy.reading.pdf.privacy}</p>
      <div class="reading__field">
        <label class="reading__label" for="reading-pdf-file">{copy.reading.pdf.fileLabel}</label>
        <p class="reading__hint" id="reading-pdf-file-hint">{copy.reading.pdf.fileHint}</p>
        <input
          class="reading__file"
          id="reading-pdf-file"
          type="file"
          accept="application/pdf,.pdf"
          bind:this={pdfFileInput}
          onchange={onPdfFileChange}
          disabled={pdfLoading || pdfPending}
          aria-describedby="reading-pdf-privacy reading-pdf-file-hint"
        />
        {#if pdfFileName}
          <p class="reading__count" id="reading-pdf-file-name">
            {formatMessage(copy.reading.pdf.selectedFile, { name: pdfFileName })}
          </p>
        {/if}
        {#if pdfLoading}
          <p class="reading__status" id="reading-pdf-loading" role="status">
            {copy.reading.pdf.loading}
          </p>
        {/if}
      </div>

      {#if pdfError}
        <div class="reading__error" id="reading-pdf-error" role="alert" tabindex="-1">
          <Alert tone="error">{pdfError}</Alert>
        </div>
      {/if}

      {#if pdfLoaded}
        <div class="reading__pdf-section" id="reading-pdf-book-section">
          <div class="reading__field">
            <label class="reading__label" for="reading-pdf-book">{copy.reading.pdf.book}</label>
            <select
              class="reading__select"
              id="reading-pdf-book"
              bind:value={pdfBookId}
              onchange={onPdfBookChange}
              disabled={pdfPending || pdfLoading}
            >
              {#each bookList as book (book.id)}
                <option value={book.id}>{book.title}</option>
              {/each}
              <option value="__new__">{copy.reading.pdf.newBook}</option>
            </select>
          </div>
          {#if pdfIsNewBook}
            <TextField
              id="reading-pdf-book-title"
              name="pdfBookTitle"
              label={copy.reading.bookTitle}
              bind:value={pdfNewBookTitle}
              autocomplete="off"
              required
              disabled={pdfPending}
              oninput={() => {
                if (pdfError) pdfError = null;
              }}
            />
            <TextField
              id="reading-pdf-book-author"
              name="pdfBookAuthor"
              label={copy.reading.author}
              bind:value={pdfNewBookAuthor}
              autocomplete="off"
              disabled={pdfPending}
              oninput={() => {
                if (pdfError) pdfError = null;
              }}
            />
          {/if}
        </div>

        <div class="reading__pdf-section" id="reading-pdf-choose">
          <h4 class="reading__fragment-title">{copy.reading.pdf.chooseWhat}</h4>
          {#if pdfChapters.length > 0}
            <div class="reading__field">
              <label class="reading__label" for="reading-pdf-chapters">
                {copy.reading.pdf.chapters}
              </label>
              <select
                class="reading__select"
                id="reading-pdf-chapters"
                bind:value={pdfChapterIndex}
                onchange={onPdfChapterChange}
                disabled={pdfLoading || pdfPending}
              >
                <option value="">{copy.reading.pdf.chooseChapter}</option>
                {#each pdfChapters as chapter, index (chapter.page + ':' + chapter.title)}
                  <option value={String(index)}>{chapter.title}</option>
                {/each}
              </select>
            </div>
          {:else}
            <p class="reading__hint" id="reading-pdf-no-chapters">{copy.reading.pdf.noChapters}</p>
          {/if}
          <p class="reading__hint" id="reading-pdf-pages-hint">
            {formatMessage(copy.reading.pdf.pagesHint, { total: pdfPageCount })}
          </p>
          <div class="reading__pdf-pages">
            <TextField
              id="reading-pdf-from-page"
              name="pdfFromPage"
              type="number"
              min="1"
              max={String(pdfPageCount)}
              step="1"
              inputmode="numeric"
              label={copy.reading.pdf.fromPage}
              bind:value={pdfFromPage}
              autocomplete="off"
              disabled={pdfLoading || pdfPending}
              oninput={onPdfPageInput}
            />
            <TextField
              id="reading-pdf-to-page"
              name="pdfToPage"
              type="number"
              min="1"
              max={String(pdfPageCount)}
              step="1"
              inputmode="numeric"
              label={copy.reading.pdf.toPage}
              bind:value={pdfToPage}
              autocomplete="off"
              disabled={pdfLoading || pdfPending}
              oninput={onPdfPageInput}
            />
          </div>
          <div class="reading__actions">
            <Button
              id="reading-pdf-extract"
              type="button"
              variant="secondary"
              loading={pdfLoading}
              disabled={pdfLoading || pdfPending}
              onclick={() => {
                void extractPdfSelected();
              }}
            >
              {copy.reading.pdf.extract}
            </Button>
          </div>
        </div>

        {#if pdfFragmentMode}
          <div class="reading__fragment" id="reading-fragment-step">
            <h4 class="reading__fragment-title" id="reading-fragment-title">
              {copy.reading.fragment.title}
            </h4>
            <p class="reading__fragment-intro" id="reading-fragment-intro">
              {formatMessage(copy.reading.fragment.intro, { count: pdfWordCount })}
            </p>
            {#if pdfFragmentLiveError}
              <div class="reading__error" id="reading-fragment-error" role="alert" tabindex="-1">
                <Alert tone="error">{pdfFragmentLiveError}</Alert>
              </div>
            {/if}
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
                name="pdfFragment"
                rows="10"
                bind:value={pdfFragmentText}
                aria-invalid={pdfFragmentStatus !== 'ok' ? 'true' : undefined}
                aria-describedby="reading-fragment-hint reading-fragment-count{ pdfFragmentLiveError
                  ? ' reading-fragment-error'
                  : ''}"
                disabled={pdfPending}
              ></textarea>
              <p class="reading__count" id="reading-fragment-count" aria-live="polite">
                {pdfFragmentWordCountLabel}
              </p>
            </div>
            <div class="reading__actions">
              <Button
                id="reading-fragment-use"
                type="button"
                loading={pdfPending}
                disabled={!pdfCanUseFragment}
                onclick={usePdfFragment}
              >
                {copy.reading.fragment.use}
              </Button>
              <Button
                id="reading-fragment-back"
                type="button"
                variant="ghost"
                disabled={pdfPending}
                onclick={backToPdfFullText}
              >
                {copy.reading.fragment.back}
              </Button>
            </div>
          </div>
        {:else if pdfReview}
          <div class="reading__pdf-section" id="reading-pdf-review">
            <h4 class="reading__fragment-title">{copy.reading.pdf.reviewTitle}</h4>
            {#if pdfPassageError}
              <div
                class="reading__error"
                id="reading-pdf-passage-error"
                role="alert"
                tabindex="-1"
              >
                <Alert tone="error">{pdfPassageError}</Alert>
              </div>
            {/if}
            <div class="reading__field">
              <label class="reading__label" for="reading-pdf-passage">
                {copy.reading.pdf.passageLabel}
              </label>
              <p class="reading__hint" id="reading-pdf-passage-hint">
                {copy.reading.pdf.passageHint}
              </p>
              <textarea
                class="reading__textarea"
                id="reading-pdf-passage"
                name="pdfPassage"
                rows="10"
                bind:value={pdfPassage}
                aria-invalid={pdfPassageStatus !== 'ok' ? 'true' : undefined}
                aria-describedby="reading-pdf-passage-hint reading-pdf-word-count{ pdfPassageError
                  ? ' reading-pdf-passage-error'
                  : ''}"
                disabled={pdfPending}
                oninput={() => {
                  if (pdfError) pdfError = null;
                }}
              ></textarea>
              <p class="reading__count" id="reading-pdf-word-count" aria-live="polite">
                {pdfWordCountLabel}
              </p>
            </div>
            <div class="reading__fields">
              <TextField
                id="reading-pdf-chapter-number"
                name="pdfChapterNumber"
                type="number"
                min="1"
                step="1"
                inputmode="numeric"
                label={copy.reading.chapterNumber}
                bind:value={pdfChapterNumber}
                autocomplete="off"
                required
                disabled={pdfPending}
                oninput={() => {
                  if (pdfError) pdfError = null;
                }}
              />
              <TextField
                id="reading-pdf-chapter-title"
                name="pdfChapterTitle"
                label={copy.reading.chapterTitle}
                bind:value={pdfChapterTitle}
                autocomplete="off"
                disabled={pdfPending}
                oninput={() => {
                  if (pdfError) pdfError = null;
                }}
              />
            </div>
            {#if pdfPassageStatus === 'too_long'}
              <div class="reading__actions">
                <Button
                  id="reading-pdf-choose-fragment"
                  type="button"
                  variant="secondary"
                  disabled={pdfPending}
                  onclick={openPdfFragment}
                >
                  {copy.reading.pdf.chooseFragment}
                </Button>
              </div>
            {/if}
          </div>
        {/if}
      {/if}

      <div class="reading__actions">
        {#if pdfLoaded && pdfReview && !pdfFragmentMode}
          <Button
            id="reading-pdf-save"
            type="button"
            loading={pdfPending}
            disabled={!canSavePdf}
            onclick={() => {
              void savePdfChapter();
            }}
          >
            {copy.reading.chapterSubmit}
          </Button>
        {/if}
        <Button
          id="reading-pdf-cancel"
          type="button"
          variant="ghost"
          disabled={pdfPending || pdfLoading}
          onclick={cancelPdfForm}
        >
          {copy.reading.cancel}
        </Button>
      </div>
    </section>
    {/if}
    <p class="reading__privacy" id="reading-privacy">{copy.read.privacy}</p>
  </section>
</section>

<style>
  .reading {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .reading__library-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-1) var(--space-3);
    min-inline-size: 0;
  }

  .reading__library-head h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reading__library-count {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .reading__lead {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reading__add {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-xl);
    background: var(--color-bg);
  }

  .reading__add-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .reading__actions--menu {
    flex-direction: column;
    align-items: stretch;
  }

  .reading__privacy {
    margin: 0;
    padding-block-start: var(--space-2);
    border-block-start: var(--border-width) solid var(--color-border);
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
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

  .reading-chapter__questions {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-decoration: underline;
    overflow-wrap: anywhere;
  }

  .reading-chapter__questions:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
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

  .reading__pdf {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .reading__pdf-section {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .reading__pdf-pages {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
    gap: var(--space-3);
  }

  .reading__file {
    inline-size: 100%;
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-sm);
  }

  .reading__status {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }
</style>

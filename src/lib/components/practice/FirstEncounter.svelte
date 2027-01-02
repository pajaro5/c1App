<script lang="ts">
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import { SvelteDate } from 'svelte/reactivity';
  import { resolve } from '$app/paths';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import TextField from '$lib/components/ui/TextField.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import { matchesAccepted, matchesCopy, normalizeTokens, revealAnswer } from './now-you';
  import type { FirstEncounterFamily, FirstEncounterItem, FirstEncounterPartner } from './types';

  // H-207 · Primer encuentro de un ítem `captured`: ficha C-08 + "Now you"
  // (2 intentos con comparación local y copia tras 2 fallos) + frase propia
  // opcional + "Report a problem". Contrato con auth-dev:
  // load → firstEncounter { learnerItemId, senseId, cardId, form, ipa,
  // definition, usagePct, exampleContext, exampleOtherRegister, partners,
  // family, metaphor, learnability, otherSenses, image, audioKey, audioUrl,
  // status, source, nowYou:{ sentence, gap, acceptedLemmas }, examLabels };
  // ?/first-encounter (learnerItemId, attemptId, nowYou, nowYouAttempts '1'|'2'|'3',
  // copied '1'|'0', latencyMs, personalSentence opcional) → 303 /app/practice;
  // ?/report (learnerItemId, cardId) → 303 /app/practice.
  // `acceptedLemmas` llega en el load para comparar en cliente; no se pinta ni
  // se pone en inputs/atributos hasta que el estudiante falla 2 veces.
  let {
    encounter,
    errorCode = null,
    offline = null,
    pendingTomorrow = false,
    pendingFor = null
  }: {
    encounter: FirstEncounterItem;
    errorCode?: string | null;
    /** H-304 · RN-01: la completion quedó pendiente para otro día. */
    pendingTomorrow?: boolean;
    /** Día local en que el pending entra al repaso (forma de la acción). */
    pendingFor?: string | null;
    /** H-205 PR3: modo offline; completa el FE en cliente sin llamar al servidor. */
    offline?: {
      onComplete: (input: {
        attemptId: string;
        answer: string;
        attempts: 1 | 2 | 3;
        copied: boolean;
        latencyMs: number;
        personalSentence?: string | null;
      }) => Promise<{ ok: true } | { ok: false; error?: string }>;
    } | null;
  } = $props();

  const fe = copy.practice.firstEncounter;

  const learnerItemId = $derived(encounter.learnerItemId ?? '');
  const cardId = $derived(encounter.cardId ?? '');
  const senseId = $derived(encounter.senseId ?? '');
  // H-304 · origen y tipo de ficha: PHaVE (H-207) o captura (IA compartida /
  // mínima privada). La frase del libro solo llega al dueño en `bookSentence`.
  const encounterSource = $derived<'capture' | 'phave'>(
    encounter.origin ??
      encounter.encounterSource ??
      (encounter.captureId || encounter.cardSource === 'minimal' || encounter.bookSentence
        ? 'capture'
        : 'phave')
  );
  const isCapture = $derived(encounterSource === 'capture');
  const rawCardSource = $derived(encounter.cardSource ?? null);
  const cardSource = $derived<'author' | 'ai' | 'minimal'>(
    !isCapture
      ? rawCardSource === 'author'
        ? 'author'
        : 'ai'
      : rawCardSource === 'minimal'
        ? 'minimal'
        : 'ai'
  );
  const isMinimal = $derived(cardSource === 'minimal');
  const cardStatus = $derived(
    isMinimal ? null : (encounter.cardStatus ?? encounter.status ?? null)
  );
  const generationState = $derived(
    encounter.generationState ?? (isMinimal ? 'minimal' : 'ready')
  );
  // H-304 · RN-01: la acción `?/first-encounter` puede devolver
  // `{pendingTomorrow:true,pendingFor}` sin redirect; el estado local conserva
  // el aviso aunque el load ya no sirva la captura (pasa a la siguiente
  // actividad). Sin `update()` no se pierde el aviso ni la completion.
  let localPending = $state(false);
  let localPendingFor = $state<string | null>(null);
  const pending = $derived(
    pendingTomorrow || encounter.pendingTomorrow === true || localPending
  );
  const pendingDay = $derived(localPendingFor ?? pendingFor ?? encounter.pendingFor ?? '');
  const pendingText = $derived.by(() => {
    if (!pending) return '';
    return pendingDay && pendingDay > localDay(1) ? fe.pendingNextDay : fe.pendingTomorrow;
  });

  /** H-304 · resultado de la acción que deja la completion pendiente (RN-01). */
  function pendingResult(data: unknown): { pendingFor: string | null } | null {
    if (!data || typeof data !== 'object') return null;
    if ((data as { pendingTomorrow?: unknown }).pendingTomorrow !== true) return null;
    const raw = (data as { pendingFor?: unknown }).pendingFor;
    return { pendingFor: typeof raw === 'string' ? raw : null };
  }

  /** H-307/H-309 · feedback de la frase propia (inicial o reintento). */
  function sentenceFeedbackResult(data: unknown): SentenceFeedback | null {
    if (!data || typeof data !== 'object') return null;
    const raw = (data as { sentenceFeedback?: unknown }).sentenceFeedback;
    if (!raw || typeof raw !== 'object') return null;
    const entry = raw as Record<string, unknown>;
    const status = entry.status;
    if (status !== 'result' && status !== 'fallback' && status !== 'consent') return null;
    const sentence =
      typeof entry.sentence === 'string' && entry.sentence.length > 0
        ? entry.sentence
        : ownSentence.trim();
    const attempt =
      typeof entry.attemptId === 'string' && entry.attemptId.length > 0
        ? entry.attemptId
        : attemptId;
    const retryCount =
      typeof entry.retryCount === 'number' && Number.isFinite(entry.retryCount)
        ? Math.max(0, Math.min(2, Math.floor(entry.retryCount)))
        : 0;
    const rawTip = entry.tip;
    const tip =
      rawTip &&
      typeof rawTip === 'object' &&
      typeof (rawTip as { fragment?: unknown }).fragment === 'string' &&
      typeof (rawTip as { note?: unknown }).note === 'string'
        ? {
            fragment: ((rawTip as { fragment: string }).fragment ?? '').trim(),
            note: ((rawTip as { note: string }).note ?? '').trim()
          }
        : null;
    if (status === 'fallback' || status === 'consent') {
      return { status, sentence, attemptId: attempt, retryCount, canRetry: false, tip: null };
    }
    const verdict =
      entry.verdict === 'correct' || entry.verdict === 'minor' || entry.verdict === 'incorrect'
        ? entry.verdict
        : 'incorrect';
    const canRetry =
      typeof entry.canRetry === 'boolean'
        ? entry.canRetry
        : (verdict === 'minor' || verdict === 'incorrect') && retryCount < 2;
    return {
      status: 'result',
      sentence,
      attemptId: attempt,
      retryCount,
      canRetry,
      verdict,
      explanation: typeof entry.explanation === 'string' ? entry.explanation : '',
      example: typeof entry.example === 'string' ? entry.example : null,
      tip: tip && tip.fragment.length > 0 && tip.note.length > 0 ? tip : null,
      reported: entry.reported === true
    };
  }

  /** Fecha local YYYY-MM-DD a `offset` días (para distinguir mañana/otro día). */
  function localDay(offset: number): string {
    const date = new SvelteDate();
    date.setDate(date.getDate() + offset);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
      date.getDate()
    ).padStart(2, '0')}`;
  }
  const formText = $derived((encounter.form ?? '').trim());
  const definition = $derived((encounter.definition ?? '').trim());
  // H-310: `come out · meaning 2 of 3` y aviso de acepción nueva de un verbo conocido.
  const meaningLabel = $derived(
    encounter.sense !== null &&
      encounter.sense !== undefined &&
      encounter.senseCount !== null &&
      encounter.senseCount !== undefined &&
      formText.length > 0
      ? formatMessage(fe.meaningLabel, {
          form: formText,
          current: encounter.sense,
          total: encounter.senseCount
        })
      : ''
  );
  const previousMeaning = $derived((encounter.previousSense?.definition ?? '').trim());
  // H-319 · SenseCompare: dos tarjetas («You already know» / «New today») cuando
  // hay un significado antiguo reconocido; el ejemplo antiguo viene de su C-08
  // (vacío → la tarjeta no pinta ejemplo). `pattern` es opcional.
  const previousExample = $derived((encounter.previousSense?.example ?? '').trim());
  const compareMode = $derived(previousMeaning.length > 0);
  const previousSenseNumber = $derived(encounter.previousSense?.sense ?? null);
  const senseCount = $derived(encounter.senseCount ?? null);
  const newPattern = $derived((encounter.pattern ?? '').trim());
  const previousMeta = $derived(
    compareMode &&
      previousSenseNumber !== null &&
      senseCount !== null &&
      senseCount !== undefined
      ? formatMessage(fe.compareMeaning, { current: previousSenseNumber, total: senseCount })
      : ''
  );
  const ipa = $derived((encounter.ipa ?? '').trim());
  const contextSentence = $derived(
    (isCapture ? (encounter.bookSentence ?? encounter.exampleContext) : encounter.exampleContext)?.trim() ?? ''
  );
  const contextKind = $derived(isCapture ? 'book' : 'phave');
  const otherRegister = $derived((encounter.exampleOtherRegister ?? '').trim());
  const metaphor = $derived((encounter.metaphor ?? '').trim());
  const nowYou = $derived(encounter.nowYou ?? {});
  const sentence = $derived((nowYou.sentence ?? '').trim());
  const gap = $derived(nowYou.gap === 'verb_only' ? 'verb_only' : 'full');
  const acceptedLemmas = $derived(nowYou.acceptedLemmas ?? []);
  const expected = $derived(revealAnswer(acceptedLemmas, gap));
  // La ficha mínima no es una ficha IA compartida: no lleva “AI-generated
  // card” ni “Report a problem”. PHaVE conserva su comportamiento H-207.
  const aiGenerated = $derived(
    !isMinimal &&
      (isCapture
        ? cardSource === 'ai' && cardStatus === 'unreviewed'
        : encounter.status === 'unreviewed')
  );
  // PHaVE conserva H-207 (report disponible salvo offline); captura solo
  // reporta la ficha generada `unreviewed`; la mínima y `validated` no.
  const canReport = $derived(
    !offline &&
      !isMinimal &&
      (isCapture ? cardSource === 'ai' && cardStatus === 'unreviewed' : true)
  );
  const examLabels = $derived(
    [...(encounter.examLabels ?? []), ...(encounter.examLabel ? [encounter.examLabel] : [])]
      .map((label) => String(label ?? '').trim())
      .filter((label, index, all) => label.length > 0 && all.indexOf(label) === index)
  );
  const partners = $derived(partnerTexts(encounter.partners));
  const family = $derived(familyItems(encounter.family));
  const otherSenses = $derived(
    (encounter.otherSenses ?? []).map((entry) => String(entry ?? '').trim()).filter(Boolean)
  );
  const directional = $derived(encounter.learnability === 'directional');
  // La ficha mínima solo enseña definición, frase del libro y Now You.
  const showRichCard = $derived(!isMinimal);
  const hasMoreDetails = $derived(
    showRichCard && directional && (family.length > 0 || Boolean(otherRegister))
  );
  const imageUrl = $derived(
    encounter.image?.url && encounter.image?.alt && encounter.image?.status !== 'reported'
      ? encounter.image.url
      : null
  );
  const imageAlt = $derived(encounter.image?.alt ?? '');
  const audioSrc = $derived.by(() => {
    const direct = (encounter.audioUrl ?? '').trim();
    if (direct) return direct;
    const key = (encounter.audioKey ?? '').trim();
    return /^(https?:|\/|data:)/.test(key) ? key : null;
  });
  const usagePercent = $derived(
    encounter.usagePct === null ||
      encounter.usagePct === undefined ||
      String(encounter.usagePct).trim() === ''
      ? null
      : String(encounter.usagePct)
  );
  const usageText = $derived(
    usagePercent === null ? '' : formatMessage(fe.usage, { percent: usagePercent })
  );
  const newMeta = $derived(
    compareMode &&
      encounter.sense !== null &&
      encounter.sense !== undefined &&
      senseCount !== null &&
      senseCount !== undefined
      ? formatMessage(fe.compareMeaning, { current: encounter.sense, total: senseCount })
      : ''
  );
  const sentenceParts = $derived(splitSentence(sentence));

  // Estado local del intento: `attempts` = fallos acumulados (0, 1, 2);
  // con 2 fallos se revela la respuesta y hay que copiarla una vez.
  let answer = $state('');
  let ownSentence = $state('');
  let attempts = $state(0);
  let clientError = $state<string | null>(null);
  let submitPending = $state(false);
  let reportOpen = $state(false);
  let reportPending = $state(false);
  // H-307/H-309 · corrección de la frase propia (veredicto/fallback/consentimiento),
  // tip aparte y reintento (máx. 2). Se conserva la frase tal cual; el campo de
  // reintento solo se rellena con la frase del alumno, nunca con texto de la IA
  // (ADR-016).
  type SentenceFeedbackTip = { fragment: string; note: string };
  type SentenceFeedback = {
    status: 'result' | 'fallback' | 'consent';
    sentence: string;
    attemptId?: string;
    retryCount?: number;
    canRetry?: boolean;
    verdict?: 'correct' | 'minor' | 'incorrect';
    explanation?: string;
    example?: string | null;
    tip?: SentenceFeedbackTip | null;
    reported?: boolean;
  };
  let localFeedback = $state<SentenceFeedback | null>(null);
  let sfReportOpen = $state(false);
  let sfReportPending = $state(false);
  let sfReportError = $state<string | null>(null);
  let sfRetryOpen = $state(false);
  let sfRetryPending = $state(false);
  let sfRetryError = $state<string | null>(null);
  let sfRetrySentence = $state('');
  let sfRetryAttemptId = $state('');
  let moreOpen = $state(false);
  let attemptId = $state('');
  let errorSource = $state<'check' | 'report'>('check');
  let acknowledgedError = $state<string | null>(null);
  const shownAt = performance.now();

  $effect(() => {
    if (!attemptId) attemptId = crypto.randomUUID();
  });

  // H-304 · RN-01: si la completion queda pendiente para mañana, se anuncia y
  // se enfoca el aviso (no se pierde la completion ni se bloquea la sesión).
  $effect(() => {
    if (pending) {
      void tick().then(() => document.getElementById('encounter-pending')?.focus());
    } else if (isMinimal) {
      void tick().then(() => document.getElementById('encounter-minimal')?.focus());
    }
  });

  // H-307 · foco al estado de comprobación (la tarjeta cambia de Now you a
  // sentence_feedback; el foco no debe perderse con el botón que desaparece).
  $effect(() => {
    if (checking) {
      void tick().then(() => document.getElementById('encounter-sentence-feedback')?.focus());
    }
  });

  // H-304 · al reportar una ficha AI de captura, la misma ruta re-sirve el
  // ítem como mínima `reported`: SvelteKit reutiliza el componente. Si la
  // ficha deja de ser reportable (o cambia), se cierra el confirm para que no
  // quede encima de la mínima. PHaVE H-207 no cambia (allí el ítem sale de la
  // cola y el componente se remonta con otra ficha).
  $effect(() => {
    if (!canReport && reportOpen) reportOpen = false;
  });

  // H-307 · mientras el servidor comprueba la frase propia (hasta 15 s), la
  // tarjeta muestra `checking`; la frase se conserva tal cual.
  const checking = $derived(
    submitPending && localFeedback === null && !localPending && ownSentence.trim().length > 0
  );
  const feedbackState = $derived.by<'checking' | 'result' | 'fallback' | 'consent' | 'reported' | null>(
    () => {
      if (!localFeedback) return checking ? 'checking' : null;
      if (localFeedback.status === 'result') return localFeedback.reported ? 'reported' : 'result';
      return localFeedback.status;
    }
  );
  const feedbackSentence = $derived(localFeedback?.sentence ?? (checking ? ownSentence : ''));
  const feedbackVerdict = $derived(
    localFeedback?.status === 'result' ? (localFeedback.verdict ?? 'incorrect') : null
  );
  const verdictText = $derived.by(() => {
    if (feedbackVerdict === 'correct') return fe.sentenceFeedback.verdicts.correct;
    if (feedbackVerdict === 'minor') return fe.sentenceFeedback.verdicts.minor;
    if (feedbackVerdict === 'incorrect') return fe.sentenceFeedback.verdicts.incorrect;
    return '';
  });
  const feedbackExample = $derived(
    localFeedback?.status === 'result' && typeof localFeedback.example === 'string'
      ? localFeedback.example.trim()
      : ''
  );
  const feedbackTip = $derived(
    localFeedback?.status === 'result' && localFeedback.tip ? localFeedback.tip : null
  );
  const feedbackReported = $derived(localFeedback?.reported === true);
  const feedbackAttemptId = $derived(localFeedback?.attemptId ?? attemptId);
  // Nota 49 · con `incorrect` (*Check this*) la reescritura se pide directamente:
  // el campo H-309 aparece bajo el feedback sin pulsar *Try again*. Con `minor`
  // (*Almost there*) se conserva el botón Try again.
  const directRewrite = $derived(
    feedbackState === 'result' &&
      localFeedback?.status === 'result' &&
      feedbackVerdict === 'incorrect' &&
      localFeedback.canRetry === true
  );
  let preparedDirectFeedbackId: string | null = null;
  // Prefill con la frase ACTUAL del estudiante (nunca con explicación, ejemplo
  // ni tip de la IA) y un attemptId nuevo por feedback. Si el reintento vuelve
  // a salir `incorrect`, el id cambia y se prepara otra reescritura (si quedan
  // reintentos); si sale `correct`, el bloque desaparece.
  $effect(() => {
    if (!directRewrite) {
      preparedDirectFeedbackId = null;
      return;
    }
    const id = localFeedback?.attemptId ?? null;
    if (id === preparedDirectFeedbackId) return;
    preparedDirectFeedbackId = id;
    sfRetryError = null;
    sfRetrySentence = localFeedback?.sentence ?? ownSentence;
    sfRetryAttemptId = crypto.randomUUID();
  });

  const revealed = $derived(attempts >= 2);
  const showAttempt = $derived(!revealed);
  const wrongVisible = $derived(attempts === 1);
  const attemptText = $derived(
    showAttempt ? formatMessage(fe.attempt, { current: attempts + 1 }) : ''
  );
  const hintText = $derived(
    revealed ? fe.feedback.copyHint : gap === 'verb_only' ? fe.answerHintVerbOnly : fe.answerHintFull
  );
  const nowYouAttempts = $derived(revealed ? '3' : String(attempts + 1));
  const copiedValue = $derived(revealed ? '1' : '0');

  const errorMessage = $derived.by(() => {
    if (!errorCode || submitPending || reportPending) return null;
    if (acknowledgedError === errorCode) return null;
    if (errorSource === 'report') return fe.errors.report;
    if (errorCode === 'invalid_sentence' || errorCode === 'too_long') {
      return fe.sentenceFeedback.tooLong;
    }
    if (errorCode === 'invalid_state' || errorCode === 'not_practicable') return fe.errors.changed;
    return fe.errors.invalid;
  });
  const checkError = $derived(errorSource === 'report' ? null : errorMessage);
  const reportError = $derived(errorSource === 'report' ? errorMessage : null);
  const answerError = $derived(clientError ?? checkError);

  function partnerTexts(list: readonly FirstEncounterPartner[] | null | undefined): string[] {
    return (list ?? [])
      .map((partner) => (typeof partner === 'string' ? partner : (partner?.text ?? '')))
      .map((text) => String(text).trim())
      .filter(Boolean);
  }

  function familyItems(
    list: readonly FirstEncounterFamily[] | null | undefined
  ): { word: string; pos: string }[] {
    return (list ?? [])
      .map((entry) =>
        typeof entry === 'string'
          ? { word: entry.trim(), pos: '' }
          : { word: String(entry?.word ?? '').trim(), pos: String(entry?.pos ?? '').trim() }
      )
      .filter((entry) => entry.word.length > 0);
  }

  function splitSentence(text: string): { text: string; blank: boolean }[] {
    const parts = text.split(/(_{2,})/).filter((part) => part.length > 0);
    if (!parts.some((part) => /^_{2,}$/.test(part))) {
      if (!text) return [{ text: '____', blank: true }];
      return [
        { text: `${text} `, blank: false },
        { text: '____', blank: true }
      ];
    }
    return parts.map((part) => ({ text: part, blank: /^_{2,}$/.test(part) }));
  }

  function focusAnswer() {
    void tick().then(() => {
      document.getElementById('encounter-answer')?.focus();
    });
  }

  // Tras completar o reportar: foco en la siguiente ficha, la actividad de
  // repaso o el cierre. Se espera a que el DOM refleje el turno nuevo (la
  // tarjeta anterior puede seguir montada un instante); si el destino no
  // llega, no se fuerza.
  function focusNext(previousCardId: string) {
    void (async () => {
      for (let frame = 0; frame < 30; frame += 1) {
        await new Promise<void>((resolveNow) => {
          requestAnimationFrame(() => resolveNow());
        });
        const closeTitle = document.getElementById('session-close-title');
        if (closeTitle) {
          closeTitle.focus();
          return;
        }
        const prompt = document.getElementById('practice-prompt');
        if (prompt) {
          prompt.focus();
          return;
        }
        const nextCard = document.querySelector('article.first-encounter');
        const nextCardId = nextCard?.getAttribute('data-card-id') ?? '';
        if (nextCard && nextCardId !== previousCardId) {
          document.getElementById('encounter-form')?.focus();
          return;
        }
      }
    })();
  }

  function openReport() {
    clientError = null;
    if (errorCode) acknowledgedError = errorCode;
    reportOpen = true;
    void tick().then(() => {
      document.getElementById('encounter-report-cancel')?.focus();
    });
  }

  function cancelReport() {
    if (!reportOpen) return;
    reportOpen = false;
    void tick().then(() => {
      document.getElementById('encounter-report')?.focus();
    });
  }

  function openSfReport() {
    sfReportError = null;
    sfReportOpen = true;
    void tick().then(() => {
      document.getElementById('sentence-feedback-report-cancel')?.focus();
    });
  }

  function cancelSfReport() {
    if (!sfReportOpen) return;
    sfReportOpen = false;
    void tick().then(() => {
      document.getElementById('sentence-feedback-report')?.focus();
    });
  }

  // H-309 · Try again: el campo se rellena con la frase actual del alumno
  // (nunca con explanation/example/tip de la IA).
  function startRetry() {
    if (!localFeedback || localFeedback.status !== 'result' || !localFeedback.canRetry) return;
    sfRetryError = null;
    sfRetrySentence = localFeedback.sentence;
    sfRetryAttemptId = crypto.randomUUID();
    sfRetryOpen = true;
    void tick().then(() => {
      document.getElementById('sentence-feedback-retry-sentence')?.focus();
    });
  }

  function cancelRetry() {
    if (!sfRetryOpen) return;
    sfRetryOpen = false;
    sfRetryError = null;
    void tick().then(() => {
      document.getElementById('sentence-feedback-try-again')?.focus();
    });
  }

  function handleRetryInput() {
    sfRetryError = null;
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    if (sfReportOpen) {
      event.preventDefault();
      cancelSfReport();
    } else if (sfRetryOpen) {
      event.preventDefault();
      cancelRetry();
    } else if (reportOpen) {
      event.preventDefault();
      cancelReport();
    }
  }

  function handleAnswerInput() {
    clientError = null;
    if (errorCode) acknowledgedError = errorCode;
  }

  function playAudio() {
    if (!audioSrc) return;
    const player = new Audio(audioSrc);
    void player.play().catch(() => undefined);
  }

  const submitEncounter: SubmitFunction = ({ cancel, formData }) => {
    if (submitPending || reportPending) {
      cancel();
      return;
    }
    clientError = null;
    acknowledgedError = null;
    errorSource = 'check';
    if (normalizeTokens(answer).length === 0) {
      cancel();
      clientError = fe.feedback.empty;
      focusAnswer();
      return;
    }
    if (revealed) {
      if (!matchesCopy(answer, expected)) {
        cancel();
        clientError = fe.feedback.copyMismatch;
        focusAnswer();
        return;
      }
    } else if (!matchesAccepted(answer, acceptedLemmas, gap)) {
      // Comparación local: no se envía al servidor; se gasta un intento.
      cancel();
      attempts = Math.min(2, attempts + 1);
      if (errorCode) acknowledgedError = errorCode;
      focusAnswer();
      return;
    }

    submitPending = true;
    const previousCardId = cardId;
    if (!attemptId) attemptId = crypto.randomUUID();
    formData.set('learnerItemId', learnerItemId);
    formData.set('attemptId', attemptId);
    formData.set('nowYou', answer.trim());
    formData.set('nowYouAttempts', nowYouAttempts);
    formData.set('copied', copiedValue);
    formData.set('latencyMs', String(Math.round(performance.now() - shownAt)));
    if (ownSentence.trim().length === 0) {
      formData.delete('personalSentence');
    } else {
      formData.set('personalSentence', ownSentence.trim());
    }

    if (offline) {
      cancel();
      const payload = {
        attemptId,
        answer: answer.trim(),
        attempts: Number(nowYouAttempts) as 1 | 2 | 3,
        copied: copiedValue === '1',
        latencyMs: Math.max(0, Math.round(performance.now() - shownAt)),
        personalSentence: ownSentence.trim().length > 0 ? ownSentence.trim() : null
      };
      void (async () => {
        try {
          const outcome = await offline.onComplete(payload);
          if (!outcome.ok) {
            clientError = fe.errors.invalid;
            focusAnswer();
          } else if (ownSentence.trim().length > 0) {
            // H-307 · sin red no hay IA: la frase se guarda en la cola offline y
            // se muestra el aviso con Continue (sin reintento posterior).
            localFeedback = { status: 'fallback', sentence: ownSentence };
            void tick().then(() => {
              document.getElementById('encounter-sentence-feedback')?.focus();
            });
          } else {
            focusNext(previousCardId);
          }
        } catch {
          clientError = fe.errors.invalid;
          focusAnswer();
        } finally {
          submitPending = false;
        }
      })();
      return;
    }

    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          await update({ reset: false });
        } else if (result.type === 'error') {
          // El envío falló antes de guardar: error H-304 y se conserva el texto
          // (el fallback solo aplica si la frase ya quedó guardada y falla la IA).
          clientError = fe.errors.invalid;
          focusAnswer();
        } else {
          const data = (result as { data?: unknown }).data;
          const pendingResultData = pendingResult(data);
          const feedback = pendingResultData ? null : sentenceFeedbackResult(data);
          if (pendingResultData) {
            // RN-01 lleno: no se recarga la práctica (el load ya pasa a la
            // siguiente actividad); se pinta el aviso y se enfoca.
            localPending = true;
            localPendingFor = pendingResultData.pendingFor;
          } else if (feedback) {
            // H-307 · la frase ya está guardada; la tarjeta pasa al estado
            // `sentence_feedback` sin recargar el load (no se repite la llamada).
            localFeedback = feedback;
            sfReportOpen = false;
            sfReportError = null;
            void tick().then(() => {
              document.getElementById('encounter-sentence-feedback')?.focus();
            });
          } else {
            await update();
            focusNext(previousCardId);
          }
        }
      } finally {
        submitPending = false;
      }
    };
  };

  const submitReport: SubmitFunction = ({ cancel, formData }) => {
    if (reportPending || submitPending || sfReportPending) {
      cancel();
      return;
    }
    clientError = null;
    acknowledgedError = null;
    errorSource = 'report';
    reportPending = true;
    const previousCardId = cardId;
    formData.set('learnerItemId', learnerItemId);
    formData.set('cardId', cardId);

    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          await update({ reset: false });
          reportOpen = false;
          void tick().then(() => {
            document.getElementById('encounter-report')?.focus();
          });
        } else {
          reportOpen = false;
          await update();
          focusNext(previousCardId);
        }
      } finally {
        reportPending = false;
      }
    };
  };

  // H-307 · `?/report-sentence-feedback` (attemptId) → `{ok:true,reported:true}`;
  // sin redirect: la tarjeta pasa a `reported` conservando veredicto/explicación.
  const submitSfReport: SubmitFunction = ({ cancel, formData }) => {
    if (sfReportPending || submitPending || reportPending) {
      cancel();
      return;
    }
    sfReportError = null;
    sfReportPending = true;
    formData.set('attemptId', feedbackAttemptId);
    return async ({ result }) => {
      try {
        if (result.type === 'success') {
          if (localFeedback && localFeedback.status === 'result') {
            localFeedback = { ...localFeedback, reported: true };
          }
          sfReportOpen = false;
          void tick().then(() => {
            document.getElementById('sentence-feedback-reported')?.focus();
          });
        } else {
          sfReportError = fe.sentenceFeedback.reportError;
          sfReportOpen = false;
          void tick().then(() => {
            document.getElementById('sentence-feedback-report-error')?.focus();
          });
        }
      } finally {
        sfReportPending = false;
      }
    };
  };

  // H-309 · reintento: nueva frase del alumno → nuevo Attempt + corrección;
  // el campo solo contiene la frase del alumno (nunca la explicación/tip).
  const submitRetry: SubmitFunction = ({ cancel, formData }) => {
    if (sfRetryPending || submitPending || reportPending) {
      cancel();
      return;
    }
    if (!localFeedback || localFeedback.status !== 'result' || !localFeedback.canRetry) {
      cancel();
      return;
    }
    const text = sfRetrySentence.trim();
    sfRetryError = null;
    if (text.length === 0) {
      cancel();
      sfRetryError = fe.sentenceFeedback.retryEmpty;
      void tick().then(() => {
        document.getElementById('sentence-feedback-retry-sentence')?.focus();
      });
      return;
    }
    if (text.length > 300) {
      cancel();
      sfRetryError = fe.sentenceFeedback.tooLong;
      void tick().then(() => {
        document.getElementById('sentence-feedback-retry-sentence')?.focus();
      });
      return;
    }
    sfRetryPending = true;
    const parentAttempt = localFeedback.attemptId ?? attemptId;
    if (!sfRetryAttemptId) sfRetryAttemptId = crypto.randomUUID();
    formData.set('attemptId', sfRetryAttemptId);
    formData.set('parentAttemptId', parentAttempt);
    formData.set('sentence', text);
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          const code = (result as { data?: { error?: string } }).data?.error ?? '';
          sfRetryError =
            code === 'too_long' || code === 'sentence_required'
              ? fe.sentenceFeedback.tooLong
              : code === 'no_more_retries'
                ? fe.sentenceFeedback.noMoreRetries
                : code === 'not_retryable'
                  ? fe.sentenceFeedback.notRetryable
                  : fe.sentenceFeedback.retryError;
          await update({ reset: false }).catch(() => undefined);
          void tick().then(() => {
            document.getElementById('sentence-feedback-retry-error')?.focus();
          });
        } else if (result.type === 'error') {
          sfRetryError = fe.sentenceFeedback.retryError;
          void tick().then(() => {
            document.getElementById('sentence-feedback-retry-error')?.focus();
          });
        } else {
          const data = (result as { data?: unknown }).data;
          const feedback = sentenceFeedbackResult(data);
          if (feedback) {
            ownSentence = text;
            localFeedback = feedback;
            sfRetryOpen = false;
            sfRetryError = null;
            sfReportOpen = false;
            sfReportError = null;
            void tick().then(() => {
              document.getElementById('encounter-sentence-feedback')?.focus();
            });
          } else {
            sfRetryError = fe.sentenceFeedback.retryError;
            void tick().then(() => {
              document.getElementById('sentence-feedback-retry-error')?.focus();
            });
          }
        }
      } finally {
        sfRetryPending = false;
      }
    };
  };

  const encounterForm = enhancedForm(submitEncounter);
  const reportForm = enhancedForm(submitReport);
  const sfReportForm = enhancedForm(submitSfReport);
  const retryForm = enhancedForm(submitRetry);
</script>

<svelte:window onkeydown={handleKeydown} />

{#snippet detailSections()}
  {#if otherRegister}
    <section
      class="first-encounter__section"
      id="encounter-other-register"
      aria-labelledby="encounter-other-register-title"
    >
      <h2 class="first-encounter__h2" id="encounter-other-register-title">
        {fe.otherRegisterTitle}
      </h2>
      <p class="first-encounter__example">{otherRegister}</p>
    </section>
  {/if}
  {#if family.length > 0}
    <section
      class="first-encounter__section"
      id="encounter-family"
      aria-labelledby="encounter-family-title"
    >
      <h2 class="first-encounter__h2" id="encounter-family-title">{fe.familyTitle}</h2>
      <ul class="first-encounter__family">
        {#each family as item, index (index)}
          <li>
            <span class="first-encounter__family-word">{item.word}</span>
            {#if item.pos}
              <span class="first-encounter__family-pos">{item.pos}</span>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}
{/snippet}

<article
  class="first-encounter"
  data-card-id={cardId || undefined}
  data-sense-id={senseId || undefined}
  data-learner-item={learnerItemId || undefined}
  data-capture-id={encounter.captureId ?? undefined}
  data-encounter-source={encounterSource}
  data-card-source={cardSource}
  data-card-status={cardStatus ?? ''}
  data-pending-tomorrow={pending ? 'true' : 'false'}
  data-generation-state={generationState}
  data-minimal-reason={isMinimal ? (encounter.minimalReason ?? '') : undefined}
  data-pending-for={pending ? pendingDay : undefined}
  data-status={encounter.status ?? undefined}
>
  <header class="first-encounter__meta">
    <div class="first-encounter__tags">
      {#if isMinimal}
        <span class="first-encounter__ai" id="encounter-minimal" tabindex="-1">{fe.minimal}</span>
      {:else if aiGenerated}
        <span class="first-encounter__ai" id="encounter-ai">{fe.aiGenerated}</span>
      {/if}
      {#each examLabels as label (label)}
        <ExamTag {label} />
      {/each}
    </div>
    {#if canReport}
      <Button
        id="encounter-report"
        type="button"
        variant="ghost"
        aria-expanded={reportOpen ? 'true' : 'false'}
        aria-controls="encounter-report-confirm"
        onclick={openReport}
      >
        {fe.report}
      </Button>
    {/if}
  </header>

  {#if reportError}
    <div id="encounter-report-feedback">
      <Alert tone="error">{reportError}</Alert>
    </div>
  {/if}

  {#if reportOpen && canReport}
    <div
      class="first-encounter__report-confirm"
      id="encounter-report-confirm"
      role="group"
      aria-labelledby="encounter-report-title"
    >
      <h2 class="first-encounter__report-title" id="encounter-report-title">{fe.reportTitle}</h2>
      <p class="first-encounter__report-text">{fe.reportText}</p>
      <form
        class="first-encounter__report-form"
        id="encounter-report-form"
        method="POST"
        action="?/report"
        {@attach reportForm}
      >
        <input type="hidden" name="learnerItemId" value={learnerItemId} />
        <input type="hidden" name="cardId" value={cardId} />
        {#if senseId}
          <input type="hidden" name="senseId" value={senseId} />
        {/if}
        <div class="first-encounter__report-actions">
          <Button
            id="encounter-report-cancel"
            type="button"
            variant="secondary"
            disabled={reportPending}
            onclick={cancelReport}
          >
            {fe.reportCancel}
          </Button>
          <Button
            id="encounter-report-submit"
            type="submit"
            variant="secondary"
            loading={reportPending}
          >
            {fe.reportSubmit}
          </Button>
        </div>
      </form>
    </div>
  {/if}

  <div class="first-encounter__title-row">
    <h1 class="first-encounter__heading" id="encounter-form" tabindex="-1">{formText}</h1>
    {#if showRichCard && audioSrc}
      <button
        type="button"
        class="first-encounter__audio"
        id="encounter-audio"
        aria-label={fe.playAudio}
        onclick={playAudio}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M11 5L6 9H3v6h3l5 4V5z" />
          <path d="M15.5 8.5a5 5 0 010 7" />
          <path d="M18.5 5.5a9 9 0 010 13" />
        </svg>
      </button>
    {/if}
  </div>

  {#if meaningLabel}
    <p
      class="first-encounter__meaning"
      id="encounter-meaning"
      data-sense={encounter.sense ?? undefined}
      data-sense-count={encounter.senseCount ?? undefined}
    >
      {meaningLabel}
    </p>
  {/if}
  {#if compareMode}
    <section
      class="first-encounter__new-meaning first-encounter__new-meaning--compare"
      id="encounter-new-meaning"
      aria-labelledby="encounter-new-meaning-title"
    >
      <h2 class="first-encounter__new-meaning-title" id="encounter-new-meaning-title">
        {fe.newMeaningTitle}
      </h2>
      <p class="first-encounter__compare-intro" id="encounter-compare-intro">
        {fe.compareIntro}
      </p>
      <div class="first-encounter__compare" id="encounter-sense-compare">
        <article
          class="first-encounter__sense-card first-encounter__sense-card--previous"
          data-sense-card="previous"
          aria-labelledby="encounter-previous-meaning"
        >
          <span class="first-encounter__sense-badge">{fe.alreadyKnowBadge}</span>
          <p
            class="first-encounter__definition first-encounter__definition--card"
            id="encounter-previous-meaning"
          >
            {previousMeaning}
          </p>
          {#if previousExample}
            <p
              class="first-encounter__example first-encounter__example--card"
              id="encounter-compare-old-example"
            >
              {previousExample}
            </p>
          {/if}
          {#if previousMeta}
            <p class="first-encounter__sense-meta" id="encounter-compare-old-meta">
              {previousMeta}
            </p>
          {/if}
        </article>
        <article
          class="first-encounter__sense-card first-encounter__sense-card--new tone-writing"
          data-sense-card="new"
          aria-labelledby="encounter-definition"
        >
          <span class="first-encounter__sense-badge">{fe.newTodayBadge}</span>
          <p
            class="first-encounter__definition first-encounter__definition--card"
            id="encounter-definition"
          >
            {#if ipa}<span class="first-encounter__ipa" id="encounter-ipa">{ipa}</span> ·{/if} {definition}
          </p>
          {#if newPattern}
            <p class="first-encounter__pattern" id="encounter-compare-pattern">
              {formatMessage(fe.pattern, { pattern: newPattern })}
            </p>
          {/if}
          {#if contextSentence}
            <p
              class="first-encounter__example first-encounter__example--card"
              id="encounter-compare-new-example"
            >
              {contextSentence}
            </p>
          {/if}
          {#if newMeta || usageText}
            <p class="first-encounter__sense-meta" id="encounter-usage">
              {newMeta}{#if newMeta && usageText} · {/if}{#if usageText}{usageText}{/if}
            </p>
          {/if}
        </article>
      </div>
    </section>
  {:else}
    <p class="first-encounter__definition" id="encounter-definition">
      {#if ipa}<span class="first-encounter__ipa" id="encounter-ipa">{ipa}</span> ·{/if} {definition}
    </p>
    {#if showRichCard && usagePercent !== null}
      <p class="first-encounter__usage" id="encounter-usage">{usageText}</p>
    {/if}
  {/if}

  {#if showRichCard && imageUrl}
    <figure class="first-encounter__figure">
      <img src={imageUrl} alt={imageAlt} loading="lazy" decoding="async" />
    </figure>
  {/if}

  {#if !compareMode && contextSentence}
    <section
      class="first-encounter__section first-encounter__section--context"
      id="encounter-context"
      data-context-kind={contextKind}
      aria-labelledby="encounter-context-title"
    >
      <h2 class="first-encounter__h2" id="encounter-context-title">{fe.contextTitle}</h2>
      <p class="first-encounter__example">{contextSentence}</p>
    </section>
  {/if}

  {#if showRichCard && partners.length > 0}
    <section
      class="first-encounter__section"
      id="encounter-partners"
      aria-labelledby="encounter-partners-title"
    >
      <h2 class="first-encounter__h2" id="encounter-partners-title">{fe.partnersTitle}</h2>
      <ul class="first-encounter__chips">
        {#each partners as partner, index (index)}
          <li class="first-encounter__chip">{partner}</li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if hasMoreDetails}
    <div class="first-encounter__more">
      <Button
        id="encounter-more-toggle"
        type="button"
        variant="secondary"
        aria-expanded={moreOpen ? 'true' : 'false'}
        aria-controls="encounter-more"
        onclick={() => {
          moreOpen = !moreOpen;
        }}
      >
        {moreOpen ? fe.less : fe.more}
      </Button>
      {#if moreOpen}
        <div class="first-encounter__more-panel" id="encounter-more">
          {@render detailSections()}
        </div>
      {/if}
    </div>
  {:else if showRichCard}
    {@render detailSections()}
  {/if}

  {#if showRichCard && otherSenses.length > 0}
    <p class="first-encounter__other-senses" id="encounter-other-senses">
      {formatMessage(fe.otherSenses, { list: otherSenses.join(', ') })}
    </p>
  {/if}

  {#if showRichCard && metaphor}
    <section
      class="first-encounter__section first-encounter__section--metaphor"
      id="encounter-metaphor"
      aria-labelledby="encounter-metaphor-title"
    >
      <h2 class="first-encounter__h2" id="encounter-metaphor-title">{fe.metaphorTitle}</h2>
      <p class="first-encounter__example first-encounter__metaphor">{metaphor}</p>
    </section>
  {/if}

  {#if pending}
    <section
      class="first-encounter__pending"
      id="encounter-pending"
      role="status"
      tabindex="-1"
      aria-labelledby="encounter-pending-title"
    >
      <h2 class="first-encounter__h2" id="encounter-pending-title">{fe.pendingTitle}</h2>
      <p class="first-encounter__pending-text">{pendingText}</p>
      <Button
        id="encounter-continue"
        type="button"
        fullWidth
        onclick={() => window.location.reload()}
      >
        {fe.continue}
      </Button>
    </section>
  {:else if feedbackState}
    <section
      class="first-encounter__sentence-feedback"
      id="encounter-sentence-feedback"
      data-state={feedbackState}
      data-verdict={feedbackVerdict ?? undefined}
      data-reported={feedbackReported ? 'true' : 'false'}
      tabindex="-1"
      aria-labelledby="sentence-feedback-title"
    >
      <h2 class="first-encounter__h2" id="sentence-feedback-title">
        {fe.sentenceFeedback.yourSentence}
      </h2>
      <p class="first-encounter__sf-sentence" id="sentence-feedback-sentence">
        {feedbackSentence}
      </p>

      {#if feedbackState === 'checking'}
        <p
          class="first-encounter__sf-loading"
          id="sentence-feedback-loading"
          role="status"
          aria-live="polite"
        >
          {fe.sentenceFeedback.checking}
        </p>
      {:else if localFeedback}
        {#if feedbackState === 'result' || feedbackState === 'reported'}
          <div
            class={[
              'first-encounter__sf-verdict',
              feedbackVerdict === 'correct' ? 'first-encounter__sf-verdict--correct' : '',
              feedbackVerdict === 'minor' ? 'first-encounter__sf-verdict--minor' : '',
              feedbackVerdict === 'incorrect' ? 'first-encounter__sf-verdict--incorrect' : ''
            ]
              .filter(Boolean)
              .join(' ')}
            id="sentence-feedback-verdict"
            data-verdict={feedbackVerdict}
            role="status"
          >
            <span class="first-encounter__sf-verdict-icon" aria-hidden="true">
              {#if feedbackVerdict === 'correct'}
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M8 12.5l2.7 2.7L16 9.5" />
                </svg>
              {:else if feedbackVerdict === 'minor'}
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7.5v5.5" />
                  <path d="M12 16.2h.01" />
                </svg>
              {:else}
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M9 9l6 6M15 9l-6 6" />
                </svg>
              {/if}
            </span>
            <span class="first-encounter__sf-verdict-text">{verdictText}</span>
          </div>

          <p class="first-encounter__sf-explanation" id="sentence-feedback-explanation">
            {localFeedback.explanation}
          </p>

          {#if feedbackExample}
            <p class="first-encounter__sf-example" id="sentence-feedback-example">
              <span class="first-encounter__sf-example-label">
                {fe.sentenceFeedback.exampleLabel}:
              </span>
              {feedbackExample}
            </p>
          {/if}

          {#if feedbackTip}
            <section
              class="first-encounter__sf-tip"
              id="sentence-feedback-tip"
              aria-labelledby="sentence-feedback-tip-title"
            >
              <h3 class="first-encounter__sf-tip-title" id="sentence-feedback-tip-title">
                {fe.sentenceFeedback.tipLabel}
              </h3>
              <p class="first-encounter__sf-tip-fragment" id="sentence-feedback-tip-fragment">
                “{feedbackTip.fragment}”
              </p>
              <p class="first-encounter__sf-tip-note" id="sentence-feedback-tip-note">
                {feedbackTip.note}
              </p>
            </section>
          {/if}

          {#if feedbackState === 'result' && localFeedback.status === 'result' && localFeedback.canRetry}
            {#if !directRewrite && !sfRetryOpen}
              <div class="first-encounter__sf-retry" id="sentence-feedback-retry">
                <Button
                  id="sentence-feedback-try-again"
                  type="button"
                  variant="secondary"
                  onclick={startRetry}
                >
                  {fe.sentenceFeedback.tryAgain}
                </Button>
              </div>
            {:else}
              <!-- Nota 49: con `incorrect` el bloque #sentence-feedback-rewrite se
                   muestra directamente; con `minor` se abre tras Try again. -->
              <div
                class="first-encounter__sf-retry"
                id={directRewrite ? 'sentence-feedback-rewrite' : 'sentence-feedback-retry'}
                data-rewrite-direct={directRewrite ? 'true' : 'false'}
              >
                <form
                  class="first-encounter__sf-retry-form"
                  id="sentence-feedback-retry-form"
                  method="POST"
                  action="?/retry-sentence-feedback"
                  {@attach retryForm}
                  novalidate
                >
                  <input type="hidden" name="attemptId" value={sfRetryAttemptId} />
                  <input type="hidden" name="parentAttemptId" value={feedbackAttemptId} />
                  <TextField
                    id="sentence-feedback-retry-sentence"
                    name="sentence"
                    label={fe.sentenceFeedback.retryLabel}
                    hint={directRewrite
                      ? fe.sentenceFeedback.writerSentenceHint
                      : fe.sentenceFeedback.retryHint}
                    bind:value={sfRetrySentence}
                    maxlength={300}
                    autocomplete="off"
                    oninput={handleRetryInput}
                  />
                  {#if sfRetryError}
                    <div
                      class="first-encounter__sf-retry-error"
                      id="sentence-feedback-retry-error"
                      role="alert"
                      tabindex="-1"
                    >
                      <Alert tone="error">{sfRetryError}</Alert>
                    </div>
                  {/if}
                  <div class="first-encounter__sf-retry-actions">
                    <Button
                      id="sentence-feedback-retry-submit"
                      type="submit"
                      loading={sfRetryPending}
                    >
                      {fe.sentenceFeedback.retrySubmit}
                    </Button>
                    {#if !directRewrite}
                      <Button
                        id="sentence-feedback-retry-cancel"
                        type="button"
                        variant="secondary"
                        disabled={sfRetryPending}
                        onclick={cancelRetry}
                      >
                        {fe.sentenceFeedback.reportCancel}
                      </Button>
                    {/if}
                  </div>
                </form>
              </div>
            {/if}
          {/if}

          {#if sfReportError}
            <div
              class="first-encounter__sf-report-error"
              id="sentence-feedback-report-error"
              role="alert"
              tabindex="-1"
            >
              <Alert tone="error">{sfReportError}</Alert>
            </div>
          {/if}

          {#if feedbackReported}
            <p
              class="first-encounter__sf-reported"
              id="sentence-feedback-reported"
              role="status"
              tabindex="-1"
            >
              {fe.sentenceFeedback.reported}
            </p>
          {:else if !sfReportOpen}
            <div class="first-encounter__sf-report-row">
              <Button
                id="sentence-feedback-report"
                type="button"
                variant="ghost"
                aria-expanded="false"
                aria-controls="sentence-feedback-report-confirm"
                onclick={openSfReport}
              >
                {fe.sentenceFeedback.report}
              </Button>
            </div>
          {/if}

          {#if sfReportOpen && !feedbackReported}
            <div
              class="first-encounter__sf-report-confirm"
              id="sentence-feedback-report-confirm"
              role="group"
              aria-labelledby="sentence-feedback-report-title"
            >
              <h3 class="first-encounter__sf-report-title" id="sentence-feedback-report-title">
                {fe.sentenceFeedback.reportTitle}
              </h3>
              <p class="first-encounter__sf-report-text">{fe.sentenceFeedback.reportText}</p>
              <form
                class="first-encounter__sf-report-form"
                id="sentence-feedback-report-form"
                method="POST"
                action="?/report-sentence-feedback"
                {@attach sfReportForm}
                novalidate
              >
                <input type="hidden" name="attemptId" value={feedbackAttemptId} />
                <div class="first-encounter__sf-report-actions">
                  <Button
                    id="sentence-feedback-report-cancel"
                    type="button"
                    variant="secondary"
                    disabled={sfReportPending}
                    onclick={cancelSfReport}
                  >
                    {fe.sentenceFeedback.reportCancel}
                  </Button>
                  <Button
                    id="sentence-feedback-report-submit"
                    type="submit"
                    variant="secondary"
                    loading={sfReportPending}
                  >
                    {fe.sentenceFeedback.reportSubmit}
                  </Button>
                </div>
              </form>
            </div>
          {/if}
        {:else if feedbackState === 'fallback'}
          <p
            class="first-encounter__sf-fallback"
            id="sentence-feedback-fallback"
            role="status"
            aria-live="polite"
          >
            {fe.sentenceFeedback.fallback}
          </p>
        {:else if feedbackState === 'consent'}
          <div class="first-encounter__sf-consent" id="sentence-feedback-consent" role="status">
            <p class="first-encounter__sf-consent-text">{fe.sentenceFeedback.consent}</p>
            <p class="first-encounter__sf-consent-link">
              <Link href={resolve('/account')} standalone>
                {fe.sentenceFeedback.accountLink}
              </Link>
            </p>
          </div>
        {/if}

        <div class="first-encounter__sf-actions">
          <!-- Misma URL que la práctica actual: `data-sveltekit-reload` fuerza
               una carga nueva para servir la siguiente ficha/actividad; el
               feedback no se re-sirve al recargar. -->
          <Link
            id="encounter-sentence-feedback-continue"
            href={resolve('/app/practice/session')}
            standalone
            data-sveltekit-reload
          >
            {fe.continue}
          </Link>
        </div>
      {/if}
    </section>
  {:else}
  <section class="first-encounter__now" id="now-you" aria-labelledby="now-you-title">
    <h2 class="first-encounter__h2" id="now-you-title">
      {compareMode ? fe.compareNowYouTitle : fe.nowYouTitle}
    </h2>
    <p class="first-encounter__sentence" id="now-you-sentence">
      {#each sentenceParts as part, index (index)}{#if part.blank}<span
            class="first-encounter__gap"
            role="img"
            aria-label={fe.blank}>{part.text}</span
          >{:else}{part.text}{/if}{/each}
    </p>

    <form
      class="first-encounter__answer-form"
      id="encounter-answer-form"
      method="POST"
      action="?/first-encounter"
      novalidate
      {@attach encounterForm}
    >
      <input type="hidden" name="learnerItemId" value={learnerItemId} />
      <input type="hidden" name="attemptId" value={attemptId} />
      <input type="hidden" name="nowYou" value={answer} />
      <input type="hidden" name="nowYouAttempts" value={nowYouAttempts} />
      <input type="hidden" name="copied" value={copiedValue} />
      <input type="hidden" name="latencyMs" value="0" />

      <TextField
        id="encounter-answer"
        label={fe.answerLabel}
        bind:value={answer}
        hint={hintText}
        aria-invalid={answerError ? 'true' : undefined}
        aria-describedby={answerError ? 'encounter-error' : undefined}
        maxlength={500}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        oninput={handleAnswerInput}
      />

      {#if showAttempt}
        <p class="first-encounter__attempt" id="encounter-attempt">{attemptText}</p>
      {/if}

      <div class="first-encounter__feedback" id="encounter-feedback" tabindex="-1">
        {#if answerError}
          <div id="encounter-error">
            <Alert tone="error">{answerError}</Alert>
          </div>
        {/if}
        {#if wrongVisible}
          <Alert tone="error" title={fe.feedback.tryAgainTitle}>{fe.feedback.tryAgainText}</Alert>
        {/if}
        {#if revealed}
          <div class="first-encounter__reveal" id="encounter-reveal">
            <Alert tone="info" title={fe.feedback.revealTitle}>
              <p class="first-encounter__reveal-answer" id="encounter-reveal-answer">{expected}</p>
              <p class="first-encounter__reveal-text">{fe.feedback.revealText}</p>
            </Alert>
          </div>
        {/if}
      </div>

      <TextField
        id="encounter-own-sentence"
        name="personalSentence"
        label={fe.ownSentenceLabel}
        hint={fe.ownSentenceHint}
        bind:value={ownSentence}
        maxlength={300}
        autocomplete="off"
      />

      <Button id="encounter-submit" type="submit" fullWidth loading={submitPending}>
        {fe.check}
      </Button>
    </form>
  </section>
  {/if}
</article>

<style>
  .first-encounter {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .first-encounter__meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .first-encounter__tags {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .first-encounter__ai {
    display: inline-flex;
    align-items: center;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .first-encounter__title-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .first-encounter__heading {
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
    min-inline-size: 0;
  }

  .first-encounter__audio {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    inline-size: var(--target-min);
    block-size: var(--target-min);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-round);
    background: var(--color-bg);
    color: var(--color-primary);
    cursor: pointer;
  }

  .first-encounter__meaning {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .first-encounter__new-meaning {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .first-encounter__new-meaning-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .first-encounter__previous-meaning {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  /* H-319 · SenseCompare: dos tarjetas de significado. El color (neutro vs
     lila de Writing) acompaña a las etiquetas de texto; nunca es la única
     señal. En móvil se apilan; desde 48rem, dos columnas. */
  .first-encounter__compare-intro {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .first-encounter__compare {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .first-encounter__sense-card {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-block-start: var(--border-width-accent) solid var(--color-border-control);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .first-encounter__sense-card--new {
    border-block-start-color: var(--skill-accent);
  }

  .first-encounter__sense-badge {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-large, 2.75rem);
    padding-inline: var(--space-3);
    border-radius: 999px;
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: 700;
    line-height: var(--leading-snug);
  }

  .first-encounter__sense-card--new .first-encounter__sense-badge {
    background: var(--skill-soft);
    color: var(--skill-accent-strong);
  }

  .first-encounter__definition--card {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .first-encounter__example--card {
    margin: 0;
  }

  .first-encounter__pattern {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .first-encounter__sense-meta {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  @media (min-width: 48rem) {
    .first-encounter__compare {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .first-encounter__definition {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .first-encounter__ipa {
    color: var(--color-text-muted);
  }

  .first-encounter__usage {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .first-encounter__figure {
    margin: 0;
  }

  .first-encounter__figure img {
    display: block;
    inline-size: 100%;
    max-inline-size: 100%;
    block-size: auto;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
  }

  .first-encounter__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .first-encounter__section--metaphor {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
  }

  .first-encounter__h2 {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .first-encounter__example {
    font-family: var(--font-serif);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .first-encounter__metaphor {
    color: var(--color-text);
  }

  .first-encounter__chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .first-encounter__chip {
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .first-encounter__family {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .first-encounter__family li {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .first-encounter__family-word {
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .first-encounter__family-pos {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .first-encounter__more {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-3);
  }

  .first-encounter__more-panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    inline-size: 100%;
  }

  .first-encounter__other-senses {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .first-encounter__ai:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .first-encounter__pending {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border-control);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-lg);
    background: var(--color-primary-soft);
  }

  .first-encounter__pending:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .first-encounter__pending-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .first-encounter__now {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width-strong) solid var(--color-primary);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .first-encounter__sentence {
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .first-encounter__gap {
    color: var(--color-primary);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.06em;
  }

  .first-encounter__answer-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .first-encounter__attempt {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .first-encounter__feedback {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .first-encounter__reveal-answer {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .first-encounter__reveal-text {
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .first-encounter__report-confirm {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
  }

  .first-encounter__report-title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .first-encounter__report-text {
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .first-encounter__report-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .first-encounter__report-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .first-encounter__report-actions :global(.button) {
    flex: 1 1 auto;
  }

  /* H-307 · corrección de la frase propia (estado `sentence_feedback`). */
  .first-encounter__sentence-feedback {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
  }

  .first-encounter__sentence-feedback:focus-visible,
  .first-encounter__sf-reported:focus-visible,
  .first-encounter__sf-report-error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .first-encounter__sf-sentence {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .first-encounter__sf-loading {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
  }

  .first-encounter__sf-verdict {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .first-encounter__sf-verdict--correct {
    border-inline-start-color: var(--color-success);
    color: var(--color-success);
  }

  .first-encounter__sf-verdict--minor {
    border-inline-start-color: var(--color-primary);
    color: var(--color-primary-strong);
  }

  .first-encounter__sf-verdict--incorrect {
    border-inline-start-color: var(--color-danger);
    color: var(--color-danger);
  }

  .first-encounter__sf-verdict-icon {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
  }

  .first-encounter__sf-verdict-text {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .first-encounter__sf-explanation {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .first-encounter__sf-example {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .first-encounter__sf-example-label {
    font-weight: var(--font-weight-semibold);
  }

  .first-encounter__sf-fallback {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .first-encounter__sf-consent {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
  }

  .first-encounter__sf-consent-text,
  .first-encounter__sf-consent-link {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .first-encounter__sf-tip {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
  }

  .first-encounter__sf-tip-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .first-encounter__sf-tip-fragment,
  .first-encounter__sf-tip-note {
    margin: 0;
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .first-encounter__sf-tip-fragment {
    font-weight: var(--font-weight-semibold);
  }

  .first-encounter__sf-retry {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .first-encounter__sf-retry-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .first-encounter__sf-retry-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .first-encounter__sf-retry-actions :global(.button) {
    flex: 1 1 auto;
  }

  .first-encounter__sf-retry-error :global(.alert) {
    margin: 0;
  }

  .first-encounter__sf-report-row {
    display: flex;
    flex-wrap: wrap;
  }

  .first-encounter__sf-report-error :global(.alert) {
    margin: 0;
  }

  .first-encounter__sf-reported {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-success);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .first-encounter__sf-report-confirm {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .first-encounter__sf-report-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .first-encounter__sf-report-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .first-encounter__sf-report-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .first-encounter__sf-report-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .first-encounter__sf-report-actions :global(.button) {
    flex: 1 1 auto;
  }

  .first-encounter__sf-actions {
    display: flex;
    flex-wrap: wrap;
  }
</style>

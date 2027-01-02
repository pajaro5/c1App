<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { deserialize } from '$app/forms';
  import { onDestroy, onMount, tick } from 'svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import { copy } from '$lib/i18n';
  import type { PageData } from './$types';

  // Nota DEV 44 · Speaking P1 en la app (H-807/CU-62): grabar 1 min, escuchar,
  // subir a H-412, feedback de contenido (speaking-practice-v1) y una
  // repetición/comparación. Sin nota/banda/estimación; Done siempre disponible.
  let { data }: { data: PageData } = $props();

  type Stage =
    | 'consent_voice'
    | 'consent_llm'
    | 'ready'
    | 'recording'
    | 'recorded'
    | 'uploading'
    | 'pending'
    | 'feedback'
    | 'repeat_ready'
    | 'comparing'
    | 'error'
    | 'no_mic'
    | 'voice_budget';

  type Pronunciation = {
    accuracy: number | null;
    fluency: number | null;
    completeness: number | null;
    prosody: number | null;
    prosodyScored: boolean;
    prosodyNotice: string | null;
  };

  const c = copy.speakingPractice;
  const task = $derived(data.task);
  const MAX_SECONDS = 60;
  const CONSENT_VOICE_HREF = $derived(
    `${resolve('/consent/voice')}?returnTo=${encodeURIComponent('/app/speaking/' + data.task.id)}`
  );
  const CONSENT_LLM_HREF = $derived(
    `${resolve('/consent/llm')}?returnTo=${encodeURIComponent('/app/speaking/' + data.task.id)}`
  );

  // svelte-ignore state_referenced_locally
  let attempts = $state(data.attempts);
  // svelte-ignore state_referenced_locally
  let round = $state<1 | 2>(data.attempts.some((attempt) => attempt.round === 2) ? 2 : 1);

  function firstOf(which: 1 | 2) {
    return attempts.find((attempt) => attempt.round === which) ?? null;
  }

  function initialStage(): Stage {
    if (!data.voiceConsent) return 'consent_voice';
    if (data.budget.exceeded) return 'voice_budget';
    const one = firstOf(1);
    const two = firstOf(2);
    // La ronda 2 manda si existe: pending se reanuda; failed/unavailable van a
    // error con retry; con feedback se compara. Nunca se ofrece repetir si ya
    // hay r2.
    if (two) {
      if (two.feedback) return one?.feedback ? 'comparing' : 'comparing';
      if (two.status === 'unavailable' || two.status === 'failed') return 'error';
      return 'pending';
    }
    if (one?.feedback) return 'repeat_ready';
    if (one) {
      if (one.status === 'unavailable' || one.status === 'failed') return 'error';
      return 'pending';
    }
    return data.llmConsent ? 'ready' : 'consent_llm';
  }

  let stage = $state<Stage>(initialStage());
  let error = $state<string | null>(null);
  let errorKind = $state<'submit' | 'voice' | 'feedback' | 'unavailable' | 'llm' | 'mic' | null>(null);
  let recordingBlob = $state<Blob | null>(null);
  let recordingUrl = $state<string | null>(null);
  let secondsLeft = $state(MAX_SECONDS);
  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let chunks: Blob[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;
  let currentAssessmentId = $state<string | null>(null);
  let currentAttemptId = $state<string | null>(null);
  let currentTranscript = $state<string | null>(null);
  let retryKind = $state<'feedback' | 'assessment' | null>(null);
  let repeatSkipped = $state(false);
  let reRecordUsed = $state(false);
  let lastAssessment = $state<{
    transcript: string | null;
    pronunciation: Pronunciation | null;
  } | null>(null);
  // svelte-ignore state_referenced_locally
  let reflection = $state(data.task.reflection ?? '');
  let doneError = $state<string | null>(null);
  let donePending = $state(false);

  const attempt1 = $derived(firstOf(1));
  const attempt2 = $derived(firstOf(2));
  const canRecord = $derived(data.voiceConsent && !data.budget.exceeded);
  const canCheck = $derived(Boolean(recordingBlob) && stage === 'recorded' && !data.budget.exceeded);

  function pronunciationFromView(view: {
    status?: string;
    accuracy?: number | null;
    fluency?: number | null;
    completeness?: number | null;
    prosody?: number | null;
    prosodyScored?: boolean;
    prosodyNotice?: string | null;
  } | null): Pronunciation | null {
    if (!view || view.status !== 'done') return null;
    const hasMetrics =
      view.accuracy != null ||
      view.fluency != null ||
      view.completeness != null ||
      (view.prosodyScored && view.prosody != null);
    if (!hasMetrics) return null;
    return {
      accuracy: view.accuracy ?? null,
      fluency: view.fluency ?? null,
      completeness: view.completeness ?? null,
      prosody: view.prosodyScored ? (view.prosody ?? null) : null,
      prosodyScored: view.prosodyScored === true,
      prosodyNotice: view.prosodyNotice ?? null
    };
  }

  function clearRecording(): void {
    if (recordingUrl) URL.revokeObjectURL(recordingUrl);
    recordingUrl = null;
    recordingBlob = null;
    secondsLeft = MAX_SECONDS;
  }

  function stopTracks(): void {
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
  }

  function stopTimer(): void {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function finishRecording(): void {
    stopTimer();
    stopTracks();
    recorder = null;
    if (chunks.length > 0) {
      const blob = new Blob(chunks, { type: chunks[0]?.type || 'audio/webm' });
      recordingBlob = blob;
      if (recordingUrl) URL.revokeObjectURL(recordingUrl);
      recordingUrl = URL.createObjectURL(blob);
    }
    chunks = [];
    stage = 'recorded';
  }

  function stopRecording(): void {
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      finishRecording();
    }
  }

  async function startRecording(): Promise<void> {
    error = null;
    errorKind = null;
    if (!data.voiceConsent) {
      stage = 'consent_voice';
      return;
    }
    if (data.budget.exceeded) {
      stage = 'voice_budget';
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      stage = 'no_mic';
      error = c.errors.noMic;
      errorKind = 'mic';
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      stage = 'no_mic';
      error = c.errors.noMic;
      errorKind = 'mic';
      return;
    }
    clearRecording();
    chunks = [];
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
    } catch {
      stopTracks();
      stage = 'no_mic';
      error = c.errors.noMic;
      errorKind = 'mic';
      return;
    }
    const active = recorder;
    active.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };
    active.onstop = () => finishRecording();
    secondsLeft = MAX_SECONDS;
    stage = 'recording';
    active.start();
    const started = Date.now();
    timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - started) / 1000);
      const left = Math.max(0, MAX_SECONDS - elapsed);
      secondsLeft = left;
      if (left <= 0) {
        stopRecording();
      }
    }, 250);
  }

  function reRecord(): void {
    if (stage === 'recording' || reRecordUsed) return;
    // Patrón H-403: una sola regrabación local antes de enviar; no crea fila
    // ni assessment H-412 ni consume la ronda 2 (`-repeat` es tras feedback).
    reRecordUsed = true;
    clearRecording();
    error = null;
    errorKind = null;
    stage = 'ready';
    void tick().then(() => document.getElementById('speaking-guided-record')?.focus());
  }

  function errorText(code: string | undefined): string {
    switch (code) {
      case 'voice_consent_required':
        return c.errors.voiceConsent;
      case 'voice_budget':
        return c.errors.voiceBudget;
      case 'round_used':
        return c.errors.roundUsed;
      case 'round_required':
        return c.errors.roundRequired;
      case 'audio_too_large':
      case 'unsupported_audio':
      case 'audio_required':
      case 'abort':
      case 'not_supported':
        return c.errors.audio;
      case 'invalid_attempt_id':
        return c.errors.audio;
      default:
        return c.errors.audio;
    }
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolveLater) => setTimeout(resolveLater, ms));
  }

  function applyFeedback(dataValue: {
    round?: number;
    feedback?: { strengths: string[]; nextSteps: string[] } | null;
    transcript?: string | null;
    pronunciation?: Pronunciation | null;
    state?: string;
    failureCode?: string | null;
  }): void {
    if (dataValue.state !== 'feedback' || !dataValue.feedback) return;
    const which: 1 | 2 = dataValue.round === 2 ? 2 : 1;
    const existing = firstOf(which);
    const updated = {
      round: which,
      attemptId: currentAttemptId,
      speechAssessmentId: currentAssessmentId,
      transcript: dataValue.transcript ?? currentTranscript ?? existing?.transcript ?? null,
      feedback: dataValue.feedback,
      status: 'feedback' as const,
      pronunciation: dataValue.pronunciation ?? existing?.pronunciation ?? null,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    attempts = existing
      ? attempts.map((attempt) => (attempt.round === which ? updated : attempt))
      : [...attempts, updated];
    currentTranscript = updated.transcript;
    error = null;
    errorKind = null;
    retryKind = null;
    if (which === 2 || (firstOf(2)?.feedback && firstOf(1)?.feedback)) {
      stage = 'comparing';
    } else {
      stage = 'repeat_ready';
    }
  }

  async function requestFeedback(assessmentId: string, which: 1 | 2): Promise<void> {
    currentAssessmentId = assessmentId;
    const body = new FormData();
    body.set('assessmentId', assessmentId);
    body.set('round', String(which));
    error = null;
    errorKind = null;
    retryKind = null;
    stage = 'pending';
    try {
      const response = await fetch('?/feedback', {
        method: 'POST',
        body,
        headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
      });
      const result = deserialize(await response.text());
      if (result.type === 'failure') {
        const failure = (result.data ?? {}) as { errorCode?: string };
        errorKind = failure.errorCode === 'not_found' ? 'llm' : 'llm';
        error = failure.errorCode === 'not_found' ? c.errors.notFound : c.errors.llm;
        retryKind = failure.errorCode === 'not_found' ? null : 'feedback';
        stage = 'error';
        return;
      }
      if (result.type !== 'success') {
        error = c.errors.llm;
        errorKind = 'llm';
        retryKind = 'feedback';
        stage = 'error';
        return;
      }
      const value = result.data as {
        success?: boolean;
        state?: string;
        round?: number;
        feedback?: { strengths: string[]; nextSteps: string[] } | null;
        transcript?: string | null;
        pronunciation?: Pronunciation | null;
        failureCode?: string | null;
      };
      if (value.state === 'feedback') {
        applyFeedback(value);
        const target = document.getElementById(
          which === 2 ? 'speaking-guided-compare' : 'speaking-guided-feedback'
        );
        void tick().then(() => target?.focus());
        return;
      }
      if (value.state === 'consent') {
        // Sin llm_transfer: no hay feedback ni llamada/ledger; se conserva la
        // pronunciación/transcript de H-412 para que el aprendiz pueda verlos.
        try {
          const viewResponse = await fetch(`/api/v1/voice/assessments/${assessmentId}`, {
            headers: { accept: 'application/json' }
          });
          if (viewResponse.ok) {
            const view = (await viewResponse.json()) as {
              status?: string;
              transcript?: string | null;
              accuracy?: number | null;
              fluency?: number | null;
              completeness?: number | null;
              prosody?: number | null;
              prosodyScored?: boolean;
              prosodyNotice?: string | null;
            };
            lastAssessment = {
              transcript: view.transcript ?? currentTranscript,
              pronunciation: pronunciationFromView(view)
            };
          }
        } catch {
          // La ausencia de vista no bloquea: queda el aviso de consentimiento.
        }
        stage = 'consent_llm';
        return;
      }
      if (value.state === 'pending') {
        stage = 'pending';
        return;
      }
      if (value.state === 'unavailable') {
        error = c.errors.unavailable;
        errorKind = 'unavailable';
        retryKind = 'assessment';
        stage = 'error';
        return;
      }
      if (value.state === 'failed') {
        error = c.errors.llm;
        errorKind = 'llm';
        retryKind = 'feedback';
        currentTranscript = value.transcript ?? currentTranscript;
        stage = 'error';
        return;
      }
      error = c.errors.llm;
      errorKind = 'llm';
      stage = 'error';
    } catch {
      error = c.errors.llm;
      errorKind = 'llm';
      retryKind = 'feedback';
      stage = 'error';
    }
  }

  async function pollAssessment(assessmentId: string, which: 1 | 2): Promise<void> {
    currentAssessmentId = assessmentId;
    const deadline = Date.now() + 90_000;
    stage = 'pending';
    while (Date.now() < deadline) {
      let response: Response;
      try {
        response = await fetch(`/api/v1/voice/assessments/${assessmentId}`, {
          headers: { accept: 'application/json' }
        });
      } catch {
        await sleep(1500);
        continue;
      }
      if (response.status === 404) {
        error = c.errors.notFound;
        errorKind = 'llm';
        stage = 'error';
        return;
      }
      if (!response.ok) {
        await sleep(1500);
        continue;
      }
      const view = (await response.json()) as {
        status?: string;
        transcript?: string | null;
        failureCode?: string | null;
        accuracy?: number | null;
        fluency?: number | null;
        completeness?: number | null;
        prosody?: number | null;
        prosodyScored?: boolean;
        prosodyNotice?: string | null;
      };
      if (view.status === 'done') {
        currentTranscript = view.transcript ?? null;
        lastAssessment = {
          transcript: view.transcript ?? null,
          pronunciation: pronunciationFromView(view)
        };
        await requestFeedback(assessmentId, which);
        return;
      }
      if (view.status === 'unavailable') {
        error = c.errors.unavailable;
        errorKind = 'unavailable';
        retryKind = 'assessment';
        stage = 'error';
        return;
      }
      await sleep(1500);
    }
    error = c.errors.pending;
    errorKind = null;
    retryKind = null;
    stage = 'pending';
  }

  async function checkAnswer(): Promise<void> {
    if (!recordingBlob || stage !== 'recorded') return;
    error = null;
    errorKind = null;
    stage = 'uploading';
    const attemptId = crypto.randomUUID();
    currentAttemptId = attemptId;
    const body = new FormData();
    const mime = recordingBlob.type || 'audio/webm';
    body.set('audio', new File([recordingBlob], `speak-01-round-${round}.webm`, { type: mime }));
    body.set('round', String(round));
    body.set('attemptId', attemptId);
    try {
      const response = await fetch('?/submit', {
        method: 'POST',
        body,
        headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
      });
      const result = deserialize(await response.text());
      if (result.type === 'failure') {
        const failure = (result.data ?? {}) as { errorCode?: string };
        const code = failure.errorCode;
        if (code === 'voice_consent_required') {
          stage = 'consent_voice';
          return;
        }
        if (code === 'voice_budget') {
          stage = 'voice_budget';
          return;
        }
        error = errorText(code);
        errorKind = 'submit';
        // Se conserva el clip local: se vuelve a `recorded` (Check my answer
        // reintenta) o a `ready` si no hay audio; nunca se queda sin salida.
        stage = recordingBlob ? 'recorded' : 'ready';
        return;
      }
      if (result.type !== 'success') {
        error = c.errors.audio;
        errorKind = 'submit';
        stage = recordingBlob ? 'recorded' : 'ready';
        return;
      }
      const value = result.data as {
        success?: boolean;
        assessmentId?: string;
        round?: number;
      };
      if (!value.success || !value.assessmentId) {
        error = c.errors.audio;
        errorKind = 'submit';
        stage = recordingBlob ? 'recorded' : 'ready';
        return;
      }
      currentAssessmentId = value.assessmentId;
      await pollAssessment(value.assessmentId, value.round === 2 ? 2 : round);
    } catch {
      error = c.errors.audio;
      errorKind = 'submit';
      stage = recordingBlob ? 'recorded' : 'ready';
    }
  }

  async function retry(): Promise<void> {
    if (retryKind === 'feedback' && currentAssessmentId) {
      await requestFeedback(currentAssessmentId, round);
      return;
    }
    if (retryKind === 'assessment' && currentAssessmentId) {
      const body = new FormData();
      body.set('assessmentId', currentAssessmentId);
      try {
        const response = await fetch('?/retry', {
          method: 'POST',
          body,
          headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
        });
        const result = deserialize(await response.text());
        if (result.type !== 'success') {
          error = c.errors.unavailable;
          errorKind = 'unavailable';
          return;
        }
        await pollAssessment(currentAssessmentId, round);
      } catch {
        error = c.errors.unavailable;
        errorKind = 'unavailable';
      }
      return;
    }
    if (errorKind === 'submit' && recordingBlob) {
      error = null;
      errorKind = null;
      stage = 'recorded';
      return;
    }
    if (errorKind === 'submit') {
      error = null;
      errorKind = null;
      stage = 'ready';
      return;
    }
    if (stage === 'recorded') await checkAnswer();
  }

  function repeatRound(): void {
    if (round === 2 || firstOf(2)) return;
    round = 2;
    repeatSkipped = false;
    reRecordUsed = false;
    lastAssessment = null;
    clearRecording();
    error = null;
    errorKind = null;
    stage = data.llmConsent ? 'ready' : 'consent_llm';
    void tick().then(() => document.getElementById('speaking-guided-record')?.focus());
  }

  function skipRepeat(): void {
    repeatSkipped = true;
    error = null;
    errorKind = null;
    stage = 'feedback';
    void tick().then(() => document.getElementById('speaking-guided-reflect')?.focus());
  }

  async function markDone(): Promise<void> {
    if (donePending) return;
    doneError = null;
    const value = reflection.replace(/[\r\n]+/g, ' ').trim();
    if (value === '') {
      doneError = c.errors.reflectionRequired;
      void tick().then(() => document.getElementById('speaking-guided-reflect')?.focus());
      return;
    }
    if (value.length > 280) {
      doneError = c.errors.reflectionTooLong;
      void tick().then(() => document.getElementById('speaking-guided-reflect')?.focus());
      return;
    }
    donePending = true;
    try {
      const body = new FormData();
      body.set('reflection', reflection);
      const response = await fetch('?/done', {
        method: 'POST',
        body,
        headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
      });
      const result = deserialize(await response.text());
      if (result.type === 'success') {
        // eslint-disable-next-line svelte/no-navigation-without-resolve -- query ?saved=1 sobre ruta resuelta
        await goto(`${resolve('/app/today')}?saved=1`);
        return;
      }
      if (result.type === 'failure') {
        const failure = (result.data ?? {}) as { errorCode?: string };
        doneError =
          failure.errorCode === 'reflection_required'
            ? c.errors.reflectionRequired
            : failure.errorCode === 'reflection_too_long'
              ? c.errors.reflectionTooLong
              : failure.errorCode === 'not_available'
                ? c.errors.notAvailable
                : c.errors.save;
      } else {
        doneError = c.errors.save;
      }
      void tick().then(() => document.getElementById('speaking-guided-reflect')?.focus());
    } catch {
      doneError = c.errors.save;
    } finally {
      donePending = false;
    }
  }

  function timerLabel(): string {
    const s = Math.max(0, secondsLeft);
    return `0:${String(s).padStart(2, '0')}`;
  }

  // Al recargar: reanuda el polling de un intento `pending` (r1 o r2) y
  // reconstruye error/retry/assessment de un intento `unavailable`/`failed`.
  onMount(() => {
    const one = firstOf(1);
    const two = firstOf(2);
    const pending = two?.status === 'pending' ? two : one?.status === 'pending' ? one : null;
    if (pending?.speechAssessmentId) {
      round = pending.round;
      currentAssessmentId = pending.speechAssessmentId;
      currentAttemptId = pending.attemptId;
      currentTranscript = pending.transcript;
      void pollAssessment(pending.speechAssessmentId, pending.round);
      return;
    }
    const failed =
      two && (two.status === 'unavailable' || two.status === 'failed')
        ? two
        : one && (one.status === 'unavailable' || one.status === 'failed')
          ? one
          : null;
    if (failed) {
      round = failed.round;
      currentAssessmentId = failed.speechAssessmentId;
      currentAttemptId = failed.attemptId;
      currentTranscript = failed.transcript;
      error =
        failed.status === 'unavailable'
          ? c.errors.unavailable
          : failed.transcript
            ? c.errors.llm
            : c.errors.unavailable;
      errorKind = failed.status === 'unavailable' ? 'unavailable' : 'llm';
      retryKind = failed.status === 'unavailable' ? 'assessment' : 'feedback';
      stage = 'error';
    }
  });

  onDestroy(() => {
    stopTimer();
    stopTracks();
    if (recordingUrl) URL.revokeObjectURL(recordingUrl);
  });
</script>

<svelte:head>
  <title>{c.pageTitle}</title>
</svelte:head>

<AppShell variant="learner">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}

  <div class="speaking-guided" id="speaking-guided" data-state={stage}>
    <a class="speaking-guided__back" href={resolve('/app/today')}>← {c.back}</a>
    <header class="speaking-guided__head">
      <p class="speaking-guided__eyebrow">{c.eyebrow}</p>
      <h1 class="speaking-guided__title" id="speaking-guided-title">{task.title}</h1>
      <p class="speaking-guided__lead">{c.lead}</p>
    </header>

    <section class="speaking-guided__card" aria-labelledby="speaking-guided-question-label">
      <p class="speaking-guided__label" id="speaking-guided-question-label">{c.questionLabel}</p>
      <p class="speaking-guided__question" id="speaking-guided-question">{task.question}</p>
      <p class="speaking-guided__hint">{c.recordHint}</p>
    </section>

    {#if stage === 'consent_voice'}
      <section class="speaking-guided__notice" id="speaking-guided-consent-voice">
        <p>{c.consentVoice}</p>
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- ruta resuelta + returnTo -->
        <a class="speaking-guided__link" href={CONSENT_VOICE_HREF}>{c.consentVoiceLink}</a>
      </section>
    {:else if stage === 'voice_budget'}
      <section class="speaking-guided__notice" id="speaking-guided-error" role="alert" tabindex="-1">
        <p>{c.voiceBudget}</p>
        <a class="speaking-guided__link" href={resolve('/account')}>{c.consentVoiceLink.replace('Turn on voice recording', 'Account')}</a>
      </section>
    {:else}
      {#if error}
        <div class="speaking-guided__error" id="speaking-guided-error" role="alert" tabindex="-1">
          <p>{error}</p>
          {#if retryKind || errorKind === 'submit'}
            <Button id="speaking-guided-retry" type="button" variant="secondary" onclick={() => void retry()}>
              Try again
            </Button>
          {/if}
        </div>
      {/if}
      {#if stage === 'no_mic'}
        <div class="speaking-guided__error" id="speaking-guided-no-mic" role="alert" tabindex="-1">
          <p>{c.noMic}</p>
        </div>
      {/if}

      {#if !data.llmConsent || stage === 'consent_llm'}
        <section class="speaking-guided__notice" id="speaking-guided-consent-llm">
          <p>{c.consentLlm}</p>
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- ruta resuelta + returnTo -->
          <a class="speaking-guided__link" href={CONSENT_LLM_HREF}>{c.consentLlmLink}</a>
        </section>
        {#if stage === 'consent_llm' && (recordingUrl || lastAssessment?.pronunciation || lastAssessment?.transcript)}
          <section class="speaking-guided__recorder" aria-labelledby="speaking-guided-consent-llm-result">
            <h2 class="speaking-guided__section-title" id="speaking-guided-consent-llm-result">
              {c.playbackLabel}
            </h2>
            {#if recordingUrl}
              <audio
                class="speaking-guided__audio"
                id="speaking-guided-playback"
                controls
                src={recordingUrl}
                aria-label={c.playbackLabel}
              ></audio>
            {/if}
            {#if lastAssessment?.pronunciation}
              <div class="speaking-guided__pronunciation" id="speaking-guided-pronunciation">
                <h2 class="speaking-guided__section-title">{c.pronunciation}</h2>
                <p class="speaking-guided__hint">{c.notOfficial}</p>
                <dl class="speaking-guided__metrics">
                  {#if lastAssessment.pronunciation.accuracy !== null}
                    <div><dt>Accuracy</dt><dd>{lastAssessment.pronunciation.accuracy}</dd></div>
                  {/if}
                  {#if lastAssessment.pronunciation.fluency !== null}
                    <div><dt>Fluency</dt><dd>{lastAssessment.pronunciation.fluency}</dd></div>
                  {/if}
                  {#if lastAssessment.pronunciation.completeness !== null}
                    <div><dt>Completeness</dt><dd>{lastAssessment.pronunciation.completeness}</dd></div>
                  {/if}
                  {#if lastAssessment.pronunciation.prosodyScored && lastAssessment.pronunciation.prosody !== null}
                    <div><dt>Prosody</dt><dd>{lastAssessment.pronunciation.prosody}</dd></div>
                  {:else if !lastAssessment.pronunciation.prosodyScored}
                    <p class="speaking-guided__hint">{c.prosodyNotice}</p>
                  {/if}
                </dl>
              </div>
            {/if}
            {#if lastAssessment?.transcript}
              <details class="speaking-guided__transcript" id="speaking-guided-transcript">
                <summary>{c.transcript}</summary>
                <p>{lastAssessment.transcript}</p>
              </details>
            {/if}
          </section>
        {/if}
      {/if}

      <section class="speaking-guided__recorder" aria-labelledby="speaking-guided-recorder-title">
        <h2 class="speaking-guided__section-title" id="speaking-guided-recorder-title">
          {c.recordLimit}
        </h2>
        <p class="speaking-guided__timer" id="speaking-guided-timer" role="timer" aria-live="off">
          {timerLabel()}
        </p>
        <p class="speaking-guided__record-hint">{c.recordHint}</p>

        {#if stage === 'recording'}
          <Button id="speaking-guided-stop" type="button" variant="primary" fullWidth onclick={stopRecording}>
            {c.stop}
          </Button>
        {:else if stage === 'ready' || stage === 'consent_llm'}
          <Button
            id="speaking-guided-record"
            type="button"
            variant="primary"
            fullWidth
            disabled={!canRecord}
            onclick={() => void startRecording()}
          >
            {c.record}
          </Button>
        {:else if stage === 'recorded' || stage === 'uploading'}
          {#if recordingUrl}
            <audio
              class="speaking-guided__audio"
              id="speaking-guided-playback"
              controls
              src={recordingUrl}
              aria-label={c.playbackLabel}
            ></audio>
          {/if}
          <div class="speaking-guided__actions">
            <Button
              id="speaking-guided-re-record"
              type="button"
              variant="secondary"
              fullWidth
              disabled={stage === 'uploading' || reRecordUsed}
              onclick={reRecord}
            >
              {c.reRecord}
            </Button>
            <Button
              id="speaking-guided-submit"
              type="button"
              variant="primary"
              fullWidth
              loading={stage === 'uploading'}
              disabled={!canCheck && stage !== 'uploading'}
              onclick={() => void checkAnswer()}
            >
              {c.check}
            </Button>
          </div>
          {#if stage === 'uploading'}
            <p class="speaking-guided__status" id="speaking-guided-uploading" role="status">
              {c.uploading}
            </p>
          {/if}
        {:else if stage === 'pending'}
          {#if recordingUrl}
            <audio
              class="speaking-guided__audio"
              id="speaking-guided-playback"
              controls
              src={recordingUrl}
              aria-label={c.playbackLabel}
            ></audio>
          {/if}
          <p class="speaking-guided__status" id="speaking-guided-pending" role="status">
            {c.pending}
          </p>
          <p class="speaking-guided__hint">{c.pendingHint}</p>
        {/if}
        {#if recordingUrl && (stage === 'feedback' || stage === 'repeat_ready' || stage === 'comparing')}
          <audio
            class="speaking-guided__audio"
            id="speaking-guided-playback"
            controls
            src={recordingUrl}
            aria-label={c.playbackLabel}
          ></audio>
        {/if}
      </section>

      {#if stage === 'feedback' || stage === 'repeat_ready'}
        {#if attempt1?.feedback}
          <section
            class="speaking-guided__feedback"
            id="speaking-guided-feedback"
            tabindex="-1"
            aria-labelledby="speaking-guided-feedback-title"
          >
            <h2 class="speaking-guided__section-title" id="speaking-guided-feedback-title">
              {c.whatWentWell}
            </h2>
            <ul class="speaking-guided__list" id="speaking-guided-strengths">
              {#each attempt1.feedback.strengths as item (item)}
                <li>{item}</li>
              {/each}
            </ul>
            <h2 class="speaking-guided__section-title">{c.whatToTryNext}</h2>
            <ul class="speaking-guided__list" id="speaking-guided-next-steps">
              {#each attempt1.feedback.nextSteps as item (item)}
                <li>{item}</li>
              {/each}
            </ul>
            {#if attempt1.pronunciation}
              <div class="speaking-guided__pronunciation" id="speaking-guided-pronunciation">
                <h2 class="speaking-guided__section-title">{c.pronunciation}</h2>
                <p class="speaking-guided__hint">{c.notOfficial}</p>
                <dl class="speaking-guided__metrics">
                  {#if attempt1.pronunciation.accuracy !== null}
                    <div><dt>Accuracy</dt><dd>{attempt1.pronunciation.accuracy}</dd></div>
                  {/if}
                  {#if attempt1.pronunciation.fluency !== null}
                    <div><dt>Fluency</dt><dd>{attempt1.pronunciation.fluency}</dd></div>
                  {/if}
                  {#if attempt1.pronunciation.completeness !== null}
                    <div><dt>Completeness</dt><dd>{attempt1.pronunciation.completeness}</dd></div>
                  {/if}
                  {#if attempt1.pronunciation.prosodyScored && attempt1.pronunciation.prosody !== null}
                    <div><dt>Prosody</dt><dd>{attempt1.pronunciation.prosody}</dd></div>
                  {:else if !attempt1.pronunciation.prosodyScored}
                    <p class="speaking-guided__hint">{c.prosodyNotice}</p>
                  {/if}
                </dl>
              </div>
            {/if}
            {#if attempt1.transcript}
              <details class="speaking-guided__transcript" id="speaking-guided-transcript">
                <summary>{c.transcript}</summary>
                <p>{attempt1.transcript}</p>
              </details>
            {/if}
          </section>
        {/if}
      {/if}

      {#if stage === 'repeat_ready' && !firstOf(2) && !repeatSkipped}
        <section class="speaking-guided__repeat" aria-labelledby="speaking-guided-repeat-title">
          <h2 class="speaking-guided__section-title" id="speaking-guided-repeat-title">{c.recordAgainHint}</h2>
          <div class="speaking-guided__actions">
            <Button id="speaking-guided-repeat" type="button" variant="secondary" fullWidth onclick={repeatRound}>
              {c.repeat}
            </Button>
            <Button id="speaking-guided-skip-repeat" type="button" variant="ghost" fullWidth onclick={skipRepeat}>
              {c.skipRepeat}
            </Button>
          </div>
        </section>
      {/if}

      {#if stage === 'comparing'}
        <section
          class="speaking-guided__compare"
          id="speaking-guided-compare"
          tabindex="-1"
          aria-labelledby="speaking-guided-compare-title"
        >
          <h2 class="speaking-guided__section-title" id="speaking-guided-compare-title">{c.compareTitle}</h2>
          <div class="speaking-guided__compare-grid">
            {#each [attempt1, attempt2] as attempt, index (index)}
              <article class="speaking-guided__attempt" data-round={index + 1}>
                <h3 class="speaking-guided__attempt-title">{index === 0 ? c.attempt1 : c.attempt2}</h3>
                {#if attempt?.feedback}
                  <p class="speaking-guided__mini-label">{c.whatWentWell}</p>
                  <ul class="speaking-guided__list">
                    {#each attempt.feedback.strengths as item (item)}<li>{item}</li>{/each}
                  </ul>
                  <p class="speaking-guided__mini-label">{c.whatToTryNext}</p>
                  <ul class="speaking-guided__list">
                    {#each attempt.feedback.nextSteps as item (item)}<li>{item}</li>{/each}
                  </ul>
                {:else}
                  <p class="speaking-guided__hint">{c.pending}</p>
                {/if}
                {#if attempt?.pronunciation}
                  <p class="speaking-guided__mini-label">{c.pronunciation}</p>
                  <ul class="speaking-guided__list">
                    {#if attempt.pronunciation.accuracy !== null}<li>Accuracy: {attempt.pronunciation.accuracy}</li>{/if}
                    {#if attempt.pronunciation.fluency !== null}<li>Fluency: {attempt.pronunciation.fluency}</li>{/if}
                    {#if attempt.pronunciation.completeness !== null}<li>Completeness: {attempt.pronunciation.completeness}</li>{/if}
                    {#if attempt.pronunciation.prosodyScored && attempt.pronunciation.prosody !== null}
                      <li>Prosody: {attempt.pronunciation.prosody}</li>
                    {:else if !attempt.pronunciation.prosodyScored}
                      <li>{c.prosodyNotice}</li>
                    {/if}
                  </ul>
                {/if}
                {#if attempt?.transcript}
                  <details class="speaking-guided__transcript">
                    <summary>{c.transcript}</summary>
                    <p>{attempt.transcript}</p>
                  </details>
                {/if}
              </article>
            {/each}
          </div>
          <div class="speaking-guided__pronunciation" id="speaking-guided-compare-pronunciation">
            <p class="speaking-guided__hint">{c.notOfficial} · {c.prosodyNotice}</p>
          </div>
        </section>
      {/if}
    {/if}

    <section class="speaking-guided__finish" aria-labelledby="speaking-guided-finish-title">
      <h2 class="speaking-guided__section-title" id="speaking-guided-finish-title">
        {task.done ? c.updateReflection : c.done}
      </h2>
      <p class="speaking-guided__hint">{task.reflectionPrompt}</p>
      <label class="speaking-guided__label" for="speaking-guided-reflect">{c.reflectionLabel}</label>
      <textarea
        class="speaking-guided__textarea"
        id="speaking-guided-reflect"
        rows="2"
        maxlength="280"
        placeholder={c.reflectionHint}
        bind:value={reflection}
        oninput={() => {
          if (doneError) doneError = null;
        }}
      ></textarea>
      {#if doneError}
        <p class="speaking-guided__error-text" role="alert">{doneError}</p>
      {/if}
      <Button
        id="speaking-guided-done"
        type="button"
        variant="primary"
        fullWidth
        loading={donePending}
        onclick={() => void markDone()}
      >
        {task.done ? c.updateReflection : c.done}
      </Button>
      <a class="speaking-guided__link" id="speaking-guided-external" href={resolve('/app/today')}>
        {c.external}
      </a>
    </section>
  </div>
</AppShell>

<style>
  .speaking-guided {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-inline-size: 0;
    max-inline-size: var(--learner-main-max);
  }

  .speaking-guided__back {
    align-self: flex-start;
    color: var(--color-primary);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    text-decoration: none;
  }

  .speaking-guided__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .speaking-guided__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .speaking-guided__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .speaking-guided__lead,
  .speaking-guided__hint,
  .speaking-guided__record-hint,
  .speaking-guided__notice p {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .speaking-guided__card,
  .speaking-guided__recorder,
  .speaking-guided__feedback,
  .speaking-guided__repeat,
  .speaking-guided__compare,
  .speaking-guided__finish {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
  }

  .speaking-guided__label,
  .speaking-guided__mini-label {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .speaking-guided__question {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .speaking-guided__section-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    line-height: var(--leading-snug);
  }

  .speaking-guided__timer {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    font-variant-numeric: tabular-nums;
    font-weight: var(--font-weight-bold);
  }

  .speaking-guided__actions {
    display: grid;
    gap: var(--space-2);
  }

  .speaking-guided__audio {
    inline-size: 100%;
    max-inline-size: 100%;
  }

  .speaking-guided__status {
    margin: 0;
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
  }

  .speaking-guided__notice,
  .speaking-guided__error {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }

  .speaking-guided__error {
    border-inline-start-color: var(--color-danger, var(--color-primary));
  }

  .speaking-guided__error p,
  .speaking-guided__error-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }

  .speaking-guided__link {
    color: var(--color-primary);
    font-weight: var(--font-weight-semibold);
  }

  .speaking-guided__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding-inline-start: var(--space-5);
    color: var(--color-text);
    line-height: var(--leading-relaxed);
  }

  .speaking-guided__metrics {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
    margin: 0;
  }

  .speaking-guided__metrics div {
    display: flex;
    gap: var(--space-1);
  }

  .speaking-guided__metrics dt {
    color: var(--color-text-muted);
  }

  .speaking-guided__metrics dd {
    margin: 0;
    font-weight: var(--font-weight-semibold);
  }

  .speaking-guided__compare-grid {
    display: grid;
    gap: var(--space-4);
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
  }

  .speaking-guided__attempt {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .speaking-guided__attempt-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
  }

  .speaking-guided__transcript {
    color: var(--color-text);
    font-size: var(--text-sm);
  }

  .speaking-guided__transcript p {
    margin: var(--space-2) 0 0;
    overflow-wrap: anywhere;
  }

  .speaking-guided__textarea {
    inline-size: 100%;
    min-block-size: var(--target-min);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    resize: vertical;
  }

  .speaking-guided__textarea:focus-visible,
  .speaking-guided__back:focus-visible,
  .speaking-guided__link:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
  }
</style>

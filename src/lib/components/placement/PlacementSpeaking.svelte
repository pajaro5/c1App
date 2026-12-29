<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { goto, invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import {
    SPEAKING_CRITERIA,
    type PlacementSpeakingView,
    type SpeakingTask,
    type SpeakingTaskKey
  } from '$lib/client/placement-speaking';

  // H-403 · PlacementSpeaking (`/app/placement/speaking`, bloque 3):
  // consentimiento voice_recording → 3 clips (PS-2 + 2 PS-4) con MediaRecorder,
  // revisión local, Re-record (una vez/clip), `?/submit` multipart al servidor
  // (que sube a H-412 y crea la evaluación H-410), pending/feedback/retry,
  // skip 5a sin micrófono, cierre del bloque 3 y CTA a H-404. El audio local
  // solo se sube al enviar; nunca al LLM/URL/logs/HTML; sin transcript antes.
  let { view, errorCode = null }: { view: PlacementSpeakingView; errorCode?: string | null } = $props();

  const c = copy.placement.speaking;
  const criteriaLabels = c.criteria as Record<string, string>;
  const postStates = ['pending', 'feedback', 'not_authorized', 'no_mic'] as const;
  const isPost = $derived((postStates as readonly string[]).includes(view.state));
  const hasTasks = $derived(view.tasks.length > 0);

  // ---- Estado local de grabación (solo cliente; no se persiste) -----------
  type Clip = {
    key: SpeakingTaskKey;
    blob: Blob;
    url: string;
    durationMs: number;
    attemptId: string;
    mime: string;
    rerecorded: boolean;
  };
  let clips = $state<Partial<Record<SpeakingTaskKey, Clip>>>({});
  let currentIndex = $state(0);
  let finalReview = $state(false);
  let recording = $state(false);
  let recordingKey = $state<SpeakingTaskKey | null>(null);
  let remainingMs = $state(60_000);
  let rerecordedKeys = $state<Record<string, boolean>>({});
  let localError = $state<string | null>(null);
  let actionError = $state<string | null>(null);
  let micError = $state<string | null>(null);
  let submitting = $state(false);
  let consentPending = $state(false);
  let skipPending = $state(false);
  let skipConfirmOpen = $state(false);

  let mediaRecorder: MediaRecorder | null = null;
  let mediaStream: MediaStream | null = null;
  let chunks: Blob[] = [];
  let recordingStartedAt = 0;
  let recordingLimitMs = 60_000;

  // Inputs `type=file` ocultos: SvelteKit `enhance` solo serializa el envío como
  // multipart si el formulario tiene archivos reales; los rellenamos con los
  // blobs locales antes de enviar (además de `formData.set` en el callback).
  let fileLongTurn = $state<HTMLInputElement | null>(null);
  let filePart4Q1 = $state<HTMLInputElement | null>(null);
  let filePart4Q2 = $state<HTMLInputElement | null>(null);

  const currentTask = $derived<SpeakingTask | null>(view.tasks[currentIndex] ?? null);
  // H-405: C-10 aún no tiene las 3 fotos de Speaking. Si la tarea solo trae
  // descripciones, se muestra un aviso honesto y no se inventa ninguna URL.
  const picturesWithoutImages = $derived(
    Boolean(currentTask && currentTask.pictures.length > 0) &&
      Boolean(currentTask?.pictures.every((picture) => !picture.imageUrl))
  );
  const currentKey = $derived<SpeakingTaskKey | null>(currentTask?.key ?? null);
  const currentClip = $derived<Clip | null>(currentKey ? (clips[currentKey] ?? null) : null);
  // H-403 · el <audio> de la pregunta se enlaza para poder pausarlo al cambiar.
  let playbackEl = $state<HTMLAudioElement | null>(null);
  let lastQuestionKey: SpeakingTaskKey | null = null;
  // Cualquier cambio de pregunta empieza limpio: sin audio sonando, sin
  // grabación/errores heredados y con el reloj del límite de la NUEVA tarea.
  // El efecto corre después de que `currentTask`/`currentKey` se actualicen;
  // por eso `currentLimit()` ya lee la pregunta nueva.
  $effect(() => {
    const key = currentKey;
    if (key === lastQuestionKey) return;
    lastQuestionKey = key;
    stopPlayback();
    if (recording) stopRecording();
    recording = false;
    recordingKey = null;
    micError = null;
    localError = null;
    actionError = null;
    remainingMs = currentLimit();
  });
  const allRecorded = $derived(
    view.tasks.length > 0 && view.tasks.every((task) => Boolean(clips[task.key]))
  );
  const reviewClips = $derived(
    view.tasks
      .map((task) => ({ task, clip: clips[task.key] ?? null }))
      .filter((entry): entry is { task: SpeakingTask; clip: Clip } => Boolean(entry.clip))
  );
  const rootState = $derived.by(() => {
    if (view.state === 'consent') return 'consent';
    if (view.state === 'error' || (view.state === 'record' && !hasTasks)) return 'error';
    if (isPost) return view.state;
    if (localError) return 'error';
    if (submitting) return 'submitting';
    if (finalReview && allRecorded) return 'review';
    return 'record';
  });
  const showFooter = $derived(isPost && view.block3Saved && view.continueHref !== null);
  const pendingStatus = $derived.by(() => {
    if (view.evaluation?.status === 'pending') return c.pendingRetry;
    return c.pendingQueued;
  });
  const showRetry = $derived(
    (rootState === 'pending' || rootState === 'feedback' || rootState === 'not_authorized') &&
      view.evaluation?.canRetry === true
  );
  const bandRows = $derived.by(() =>
    SPEAKING_CRITERIA.map((criterion) => {
      const band = view.evaluation?.bands.find((entry) => entry.criterion === criterion) ?? null;
      return {
        criterion,
        value: band?.band ?? null,
        noEvidence: band ? band.noEvidence : true
      };
    })
  );
  const errorText = $derived.by(() => {
    if (localError) return localError;
    if (actionError) return actionError;
    if (!errorCode) {
      if (rootState === 'error' && !hasTasks) return c.errors.load;
      if (view.state === 'error' && hasTasks) return c.errors.load;
      return null;
    }
    return c.errors.save;
  });
  const micErrorText = $derived(micError ?? null);
  const timerText = $derived(`Time left: ${formatTime(remainingMs)}`);

  // Todas las acciones post-envío hacen 303 a ESTA misma ruta. Se refresca con
  // un único `goto(..., { invalidateAll: true })` en lugar de combinar
  // `update()` + `invalidateAll()` (que podía solaparse con el polling y dejar
  // dos raíces `#placement-speaking` durante la navegación).
  async function refreshRoute(): Promise<void> {
    await goto(resolve('/app/placement/speaking'), {
      invalidateAll: true,
      replaceState: true,
      noScroll: true
    });
  }

  function formatTime(ms: number): string {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  function focusById(id: string) {
    void tick().then(() => document.getElementById(id)?.focus());
  }

  function currentLimit(): number {
    return Math.max(1, Math.trunc((currentTask?.seconds ?? 60) * 1000));
  }

  /** Pausa y reinicia el reproductor de la pregunta; el DOM puede ser reutilizado. */
  function stopPlayback(): void {
    const player = playbackEl;
    if (!player) return;
    try {
      player.pause();
      player.currentTime = 0;
    } catch {
      // El elemento ya se desmontó; no hay nada que pausar.
    }
    playbackEl = null;
  }

  function clipAudioId(key: SpeakingTaskKey): string {
    return `placement-speaking-playback-${key}`;
  }

  function pickMimeType(): string | undefined {
    if (typeof MediaRecorder === 'undefined') return undefined;
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4'
    ];
    for (const candidate of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(candidate)) return candidate;
      } catch {
        // Sigue con el siguiente candidato.
      }
    }
    return undefined;
  }

  function releaseClip(clip: Clip | null | undefined): void {
    if (clip?.url) URL.revokeObjectURL(clip.url);
  }

  function stopStream(): void {
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) track.stop();
      mediaStream = null;
    }
  }

  function cleanupRecorder(): void {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      try {
        mediaRecorder.onstop = null;
        mediaRecorder.stop();
      } catch {
        // Ya estaba detenido.
      }
    }
    mediaRecorder = null;
    chunks = [];
    stopStream();
    recording = false;
    recordingKey = null;
  }

  function cleanupClips(): void {
    stopPlayback();
    cleanupRecorder();
    for (const clip of Object.values(clips)) releaseClip(clip);
    clips = {};
    rerecordedKeys = {};
    finalReview = false;
    currentIndex = 0;
  }

  onDestroy(() => {
    cleanupClips();
  });

  // Auto-stop al agotar el minuto del clip actual. El timer pinta el restante y
  // no anuncia cada segundo (role=timer, sin aria-live).
  $effect(() => {
    if (!recording || recordingKey === null) return;
    const limit = recordingLimitMs;
    const base = recordingStartedAt;
    const id = setInterval(() => {
      const next = Math.max(0, limit - (performance.now() - base));
      remainingMs = next;
      if (next <= 0) {
        stopRecording();
      }
    }, 200);
    return () => clearInterval(id);
  });

  // Polling suave mientras el worker evalúa (queued/running/pending).
  $effect(() => {
    if (rootState !== 'pending' || view.evaluation?.polling !== true || submitting) {
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (stopped) return;
      try {
        await invalidateAll();
      } catch {
        // Se reintenta en el siguiente ciclo.
      }
      if (!stopped) timer = setTimeout(() => void poll(), 2000);
    };
    timer = setTimeout(() => void poll(), 2000);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  });

  // Tras enviar/saltar se liberan los clips locales y no se puede re-grabar.
  $effect(() => {
    if (isPost) cleanupClips();
  });

  $effect(() => {
    if (skipConfirmOpen) {
      void tick().then(() => document.getElementById('placement-speaking-no-mic-cancel')?.focus());
    }
  });

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && skipConfirmOpen && !skipPending) {
      event.preventDefault();
      skipConfirmOpen = false;
      focusById('placement-speaking-skip');
    }
  }

  async function startRecording(): Promise<void> {
    if (recording || currentClip || !currentTask || !currentKey) return;
    stopPlayback();
    localError = null;
    actionError = null;
    micError = null;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      micError = c.micError;
      focusById('placement-speaking-mic-error');
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      micError = c.micError;
      focusById('placement-speaking-mic-error');
      return;
    }
    mediaStream = stream;
    const mime = pickMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch {
      stopStream();
      micError = c.micError;
      focusById('placement-speaking-mic-error');
      return;
    }
    const key = currentKey;
    recordingKey = key;
    recordingLimitMs = currentLimit();
    recordingStartedAt = performance.now();
    remainingMs = recordingLimitMs;
    chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = () => {
      cleanupRecorder();
      micError = c.micError;
      focusById('placement-speaking-mic-error');
      remainingMs = recordingLimitMs;
    };
    recorder.onstop = () => {
      const durationMs = Math.min(
        recordingLimitMs,
        Math.max(0, Math.round(performance.now() - recordingStartedAt))
      );
      const recordedChunks = chunks;
      chunks = [];
      recording = false;
      recordingKey = null;
      stopStream();
      mediaRecorder = null;
      if (recordedChunks.length === 0 || durationMs <= 0) {
        clientSaveError();
        remainingMs = currentLimit();
        return;
      }
      const blob = new Blob(recordedChunks, {
        type: recorder.mimeType || mime || 'audio/webm'
      });
      if (blob.size === 0) {
        clientSaveError();
        remainingMs = currentLimit();
        return;
      }
      const attemptId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `clip-${Date.now()}`;
      const previous = clips[key] ?? null;
      releaseClip(previous);
      const clip: Clip = {
        key,
        blob,
        url: URL.createObjectURL(blob),
        durationMs,
        attemptId,
        mime: blob.type || 'audio/webm',
        rerecorded: rerecordedKeys[key] === true
      };
      clips = { ...clips, [key]: clip };
      remainingMs = Math.max(0, recordingLimitMs - durationMs);
    };
    mediaRecorder = recorder;
    recording = true;
    try {
      recorder.start(250);
    } catch {
      cleanupRecorder();
      micError = c.micError;
      focusById('placement-speaking-mic-error');
    }
  }

  function stopRecording(): void {
    if (!recording) return;
    recording = false;
    const recorder = mediaRecorder;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        cleanupRecorder();
      }
    }
  }

  function clientSaveError(): void {
    localError = c.errors.save;
    focusById('placement-speaking-error');
  }

  function reRecord(): void {
    if (recording || !currentClip || !currentKey || currentClip.rerecorded) return;
    stopPlayback();
    rerecordedKeys = { ...rerecordedKeys, [currentKey]: true };
    releaseClip(currentClip);
    const next = { ...clips };
    delete next[currentKey];
    clips = next;
    remainingMs = currentLimit();
    micError = null;
    localError = null;
    actionError = null;
  }

  async function continueClip(): Promise<void> {
    // Solo se avanza con el clip de ESTA pregunta y sin grabación en curso; así
    // no se puede saltar una pregunta vacía ni arrastrar el clip anterior.
    if (
      recording ||
      recordingKey !== null ||
      !currentClip ||
      !currentKey ||
      currentClip.key !== currentKey
    ) {
      return;
    }
    stopPlayback();
    if (currentIndex < view.tasks.length - 1) {
      currentIndex += 1;
      await tick();
      // Después del tick `currentTask` ya es la siguiente pregunta.
      remainingMs = currentLimit();
      micError = null;
      localError = null;
      actionError = null;
      document.getElementById('placement-speaking-record-button')?.focus();
    } else if (allRecorded) {
      finalReview = true;
      await tick();
      document.getElementById('placement-speaking-review')?.focus();
    }
  }

  function fileFor(clip: Clip, key: SpeakingTaskKey): File {
    const extension = clip.mime.includes('mp4') ? 'm4a' : 'webm';
    return new File([clip.blob], `${key}.${extension}`, { type: clip.mime || 'audio/webm' });
  }

  function assignFileInput(input: HTMLInputElement | null, clip: Clip | null, key: SpeakingTaskKey): void {
    if (!input || !clip) return;
    try {
      const transfer = new DataTransfer();
      transfer.items.add(fileFor(clip, key));
      input.files = transfer.files;
    } catch {
      // Si el navegador no permite DataTransfer, el callback de enhance
      // intentará adjuntar los archivos igualmente.
    }
  }

  function syncFileInputs(): void {
    assignFileInput(fileLongTurn, clips.long_turn ?? null, 'long_turn');
    assignFileInput(filePart4Q1, clips.part4_1 ?? null, 'part4_1');
    assignFileInput(filePart4Q2, clips.part4_2 ?? null, 'part4_2');
  }

  // Mantiene los inputs de archivo sincronizados con los clips locales; el
  // botón Submit también los sincroniza en su click (antes del submit event).
  $effect(() => {
    const current = clips;
    const ready = allRecorded;
    const review = finalReview;
    void current;
    void ready;
    void review;
    void fileLongTurn;
    void filePart4Q1;
    void filePart4Q2;
    syncFileInputs();
  });

  function clientError(): string {
    localError = c.errors.save;
    focusById('placement-speaking-error');
    return c.errors.save;
  }

  // `?/consent`: idempotente; crea voice_recording y 303 a esta ruta.
  const submitConsent: SubmitFunction = ({ cancel }) => {
    if (consentPending) {
      cancel();
      return;
    }
    actionError = null;
    consentPending = true;
    return async ({ result }) => {
      try {
        if (result.type === 'failure' || result.type === 'error') {
          actionError = c.errors.save;
          focusById('placement-speaking-error');
        } else {
          await refreshRoute();
        }
      } finally {
        consentPending = false;
      }
    };
  };
  const consentForm = enhancedForm(submitConsent);

  // `?/submit`: multipart con los 3 audios locales y sus attemptIds estables;
  // el servidor los sube a H-412 y crea la evaluación Speaking (H-410).
  const submitRecordings: SubmitFunction = ({ cancel, formData }) => {
    if (submitting || !allRecorded) {
      cancel();
      return;
    }
    const required: SpeakingTaskKey[] = ['long_turn', 'part4_1', 'part4_2'];
    const missing = required.some((key) => !clips[key]);
    if (missing) {
      cancel();
      clientError();
      return;
    }
    localError = null;
    actionError = null;
    submitting = true;
    const names: Record<SpeakingTaskKey, { audio: string; attempt: string; duration: string }> = {
      long_turn: {
        audio: 'audioLongTurn',
        attempt: 'attemptIdLongTurn',
        duration: 'durationLongTurn'
      },
      part4_1: {
        audio: 'audioPart4Q1',
        attempt: 'attemptIdPart4Q1',
        duration: 'durationPart4Q1'
      },
      part4_2: {
        audio: 'audioPart4Q2',
        attempt: 'attemptIdPart4Q2',
        duration: 'durationPart4Q2'
      }
    };
    for (const key of required) {
      const clip = clips[key];
      if (!clip) continue;
      const base = names[key];
      const extension = clip.mime.includes('mp4') ? 'm4a' : 'webm';
      formData.set(base.audio, clip.blob, `${key}.${extension}`);
      formData.set(base.attempt, clip.attemptId);
      formData.set(base.duration, String(clip.durationMs));
    }
    return async ({ result }) => {
      try {
        if (result.type === 'failure' || result.type === 'error') {
          localError = c.errors.save;
          focusById('placement-speaking-error');
        } else {
          // 303 a la misma ruta: recargar load (pending/feedback/not_authorized).
          cleanupClips();
          localError = null;
          await refreshRoute();
        }
      } finally {
        submitting = false;
      }
    };
  };
  const submitForm = enhancedForm(submitRecordings);

  // `?/retry-evaluation` es un POST nativo (sin enhance): el 303 hace carga
  // completa de esta ruta → una sola raíz `#placement-speaking`, sin polling ni
  // navegaciones SPA solapadas al pasar de not_authorized/pending a pending.

  // `?/skip-speaking`: salta el bloque (5a) sin grabar/subir; estado no_mic.
  const submitSkip: SubmitFunction = ({ cancel }) => {
    if (skipPending) {
      cancel();
      return;
    }
    actionError = null;
    skipPending = true;
    return async ({ result }) => {
      try {
        if (result.type === 'failure' || result.type === 'error') {
          actionError = c.errors.save;
          skipConfirmOpen = false;
          focusById('placement-speaking-error');
        } else {
          skipConfirmOpen = false;
          cleanupClips();
          await refreshRoute();
        }
      } finally {
        skipPending = false;
      }
    };
  };
  const skipForm = enhancedForm(submitSkip);

  function taskTitle(task: SpeakingTask): string {
    if (task.title && task.title !== task.key && task.title !== 'long_turn') return task.title;
    if (task.key === 'long_turn') return c.longTurn;
    if (task.key === 'part4_1') return c.part4Q1;
    return c.part4Q2;
  }

  function openSkip(): void {
    actionError = null;
    skipConfirmOpen = true;
  }

  function cancelSkip(): void {
    skipConfirmOpen = false;
    focusById('placement-speaking-skip');
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<AppShell variant="focus" wide="reading">
  {#snippet topbar()}
    <Link href={resolve('/app')} standalone id="placement-speaking-back">{c.back}</Link>
  {/snippet}

  <div
    class="speaking"
    id="placement-speaking"
    data-state={rootState}
    data-evaluation-status={rootState === 'pending'
      ? view.evaluation?.status === 'pending'
        ? 'pending'
        : 'queued'
      : undefined}
  >
    <header class="speaking__header">
      <ExamTag label={c.eyebrow} />
      <h1 id="placement-speaking-title" tabindex="-1">
        {rootState === 'consent' ? c.consentTitle : rootState === 'feedback' ? c.feedbackTitle : c.title}
      </h1>
    </header>

    {#if errorText && rootState !== 'consent'}
      <div id="placement-speaking-error" role="alert" tabindex="-1" class="speaking__error">
        <Alert tone="error">{errorText}</Alert>
      </div>
    {/if}

    {#if rootState === 'consent'}
      {#if actionError}
        <div id="placement-speaking-error" role="alert" tabindex="-1" class="speaking__error">
          <Alert tone="error">{actionError}</Alert>
        </div>
      {/if}
      <section class="speaking__card" id="placement-speaking-consent" aria-labelledby="placement-speaking-consent-title">
        <h2 class="speaking__h2" id="placement-speaking-consent-title">{c.consentTitle}</h2>
        <p class="speaking__text">{c.consentText}</p>
        <p class="speaking__text">
          <Link href={resolve('/account')} standalone id="placement-speaking-consent-account">
            {c.accountLink}
          </Link>
        </p>
        <form class="speaking__form" method="POST" action="?/consent" {@attach consentForm} novalidate>
          <Button
            id="placement-speaking-consent-accept"
            type="submit"
            fullWidth
            loading={consentPending}
          >
            {c.agree}
          </Button>
        </form>
        <div class="speaking__actions">
          <Link href={resolve('/app')} standalone id="placement-speaking-consent-decline">
            {c.decline}
          </Link>
        </div>
      </section>
    {:else if rootState === 'pending'}
      <section class="speaking__card" id="placement-speaking-pending" aria-labelledby="placement-speaking-pending-title">
        <h2 class="speaking__h2" id="placement-speaking-pending-title">{c.title}</h2>
        <p class="speaking__status" id="placement-speaking-status" role="status" aria-live="polite">
          {pendingStatus}
        </p>
        {#if showRetry}
          <form class="speaking__form" method="post" action="?/retry-evaluation">
            <Button id="placement-speaking-retry" type="submit" variant="secondary">
              {c.retry}
            </Button>
          </form>
        {/if}
      </section>
    {:else if rootState === 'feedback' || rootState === 'not_authorized'}
      <section
        class="speaking__card"
        id={rootState === 'feedback' ? 'placement-speaking-feedback' : 'placement-speaking-not-authorized'}
        aria-labelledby="placement-speaking-feedback-title"
      >
        <h2 class="speaking__h2" id="placement-speaking-feedback-title">{c.feedbackTitle}</h2>

        {#if rootState === 'not_authorized'}
          <Alert tone="info">{c.notAuthorized}</Alert>
        {:else}
          <p class="speaking__ai-label" id="placement-speaking-ai-label">{c.aiLabel}</p>
          {#if view.evaluation?.lowConfidence}
            <p class="speaking__low" id="placement-speaking-low-confidence">{c.lowConfidence}</p>
          {/if}
          <ul class="speaking__bands" id="placement-speaking-bands">
            {#each bandRows as row (row.criterion)}
              <li
                class="speaking__band"
                data-criterion={row.criterion}
                data-band={row.value !== null ? String(row.value) : undefined}
                data-no-evidence={row.value === null ? 'true' : 'false'}
              >
                <span class="speaking__band-name">{criteriaLabels[row.criterion] ?? row.criterion}</span>
                {#if row.value !== null}
                  <strong class="speaking__band-value" data-band={row.value}>{row.value}</strong>
                {:else}
                  <span class="speaking__band-none">{c.noEvidence}</span>
                {/if}
              </li>
            {/each}
          </ul>
          {#if view.evaluation?.partial}
            <p class="speaking__partial" id="placement-speaking-partial-note">{c.partialNote}</p>
          {/if}
        {/if}

        {#if showRetry}
          <form class="speaking__form" method="post" action="?/retry-evaluation">
            <Button id="placement-speaking-retry" type="submit" variant="secondary">
              {c.retry}
            </Button>
          </form>
        {/if}
      </section>
    {:else if rootState === 'no_mic'}
      <section class="speaking__card" id="placement-speaking-no-mic" aria-labelledby="placement-speaking-no-mic-title">
        <h2 class="speaking__h2" id="placement-speaking-no-mic-title">{c.title}</h2>
        <p class="speaking__text" id="placement-speaking-no-mic-note">{c.noMicNote}</p>
      </section>
    {:else if rootState === 'error' && (view.state === 'error' || !hasTasks)}
      <section class="speaking__card">
        <p class="speaking__text">{c.errors.load}</p>
      </section>
    {:else}
      {#if micErrorText}
        <div id="placement-speaking-mic-error" role="alert" tabindex="-1" class="speaking__error">
          <Alert tone="error">{micErrorText}</Alert>
        </div>
      {/if}

      {#if rootState === 'submitting'}
        <p class="speaking__status" id="placement-speaking-status" role="status" aria-live="polite">
          {c.saving}
        </p>
      {/if}

      {#if (rootState === 'review' || rootState === 'submitting' || (rootState === 'error' && finalReview)) && allRecorded}
        <section
          class="speaking__card"
          id="placement-speaking-review"
          tabindex="-1"
          aria-labelledby="placement-speaking-review-title"
        >
          <h2 class="speaking__h2" id="placement-speaking-review-title">{c.reviewTitle}</h2>
          <ul class="speaking__clips">
            {#each reviewClips as entry (entry.task.key)}
              <li class="speaking__clip" data-clip={entry.task.key}>
                <h3 class="speaking__h3">{taskTitle(entry.task)}</h3>
                <audio
                  id={clipAudioId(entry.task.key)}
                  class="speaking__audio"
                  controls
                  preload="metadata"
                  src={entry.clip.url}
                  data-task={entry.task.key}
                ></audio>
              </li>
            {/each}
          </ul>

          <form
            class="speaking__form"
            id="placement-speaking-submit-form"
            method="POST"
            action="?/submit"
            enctype="multipart/form-data"
            {@attach submitForm}
            novalidate
          >
            <input
              bind:this={fileLongTurn}
              id="placement-speaking-file-long-turn"
              type="file"
              name="audioLongTurn"
              accept="audio/*"
              data-clip="long_turn"
              hidden
              aria-hidden="true"
            />
            <input
              bind:this={filePart4Q1}
              id="placement-speaking-file-part4-1"
              type="file"
              name="audioPart4Q1"
              accept="audio/*"
              data-clip="part4_1"
              hidden
              aria-hidden="true"
            />
            <input
              bind:this={filePart4Q2}
              id="placement-speaking-file-part4-2"
              type="file"
              name="audioPart4Q2"
              accept="audio/*"
              data-clip="part4_2"
              hidden
              aria-hidden="true"
            />
            <Button
              id="placement-speaking-submit"
              type="submit"
              fullWidth
              loading={submitting}
              disabled={rootState === 'submitting' || !allRecorded}
              onclick={syncFileInputs}
            >
              {c.submit}
            </Button>
          </form>
          {#if rootState !== 'submitting' && !skipConfirmOpen}
            <div class="speaking__skip-row">
              <Button id="placement-speaking-skip" type="button" variant="ghost" onclick={openSkip}>
                {c.skip}
              </Button>
            </div>
          {/if}
        </section>
      {:else if currentTask}
        {#key currentKey}
        <section
          class="speaking__card"
          id="placement-speaking-task"
          data-task={currentTask.key}
          aria-labelledby="placement-speaking-task-title"
        >
          <div class="speaking__task-head">
            <h2 class="speaking__h2" id="placement-speaking-task-title">{taskTitle(currentTask)}</h2>
            <span class="speaking__progress" id="placement-speaking-clip-progress">
              {formatMessage(c.clipProgress, { current: currentIndex + 1 })}
            </span>
          </div>

          <div class="speaking__prompt" id="placement-speaking-prompt">
            {#if currentTask.instructions}
              <p class="speaking__text">{currentTask.instructions}</p>
            {/if}
            {#if currentTask.prompt && currentTask.prompt !== currentTask.instructions}
              <p class="speaking__text">{currentTask.prompt}</p>
            {/if}
            {#if currentTask.questions.length > 0 && !(currentTask.questions.length === 1 && currentTask.questions[0] === currentTask.prompt)}
              <ul class="speaking__questions">
                {#each currentTask.questions as question, index (index)}
                  <li>{question}</li>
                {/each}
              </ul>
            {/if}
          </div>

          {#if currentTask.pictures.length > 0}
            {#if picturesWithoutImages}
              <p class="speaking__text" id="placement-speaking-picture-note" role="status">
                {c.pictureUnavailable}
              </p>
            {/if}
            <div class="speaking__pictures" id="placement-speaking-pictures">
              {#each currentTask.pictures as picture, index (picture.id)}
                <figure class="speaking__picture" data-picture-id={picture.id}>
                  {#if picture.imageUrl}
                    <img
                      id={index === 0 ? 'placement-speaking-picture' : `placement-speaking-picture-${index + 1}`}
                      src={picture.imageUrl}
                      alt={picture.description}
                      loading="lazy"
                      decoding="async"
                    />
                  {/if}
                  {#if picture.description}
                    <figcaption>{picture.description}</figcaption>
                  {/if}
                </figure>
              {/each}
            </div>
          {/if}

          <div class="speaking__recorder">
            <span
              class="speaking__timer"
              id="placement-speaking-timer"
              role="timer"
              aria-label={timerText}
              data-remaining-ms={remainingMs}
              data-state={recording ? 'recording' : currentClip ? 'stopped' : 'idle'}
            >
              {timerText}
            </span>

            <div class="speaking__recorder-actions">
              <Button
                id="placement-speaking-record-button"
                type="button"
                variant="primary"
                loading={recording}
                disabled={recording || Boolean(currentClip)}
                onclick={() => void startRecording()}
              >
                {c.record}
              </Button>
              <Button
                id="placement-speaking-stop-button"
                type="button"
                variant="secondary"
                disabled={!recording}
                onclick={() => stopRecording()}
              >
                {c.stop}
              </Button>
            </div>

            {#if currentClip}
              {#key currentClip.attemptId}
                <audio
                  id="placement-speaking-playback"
                  class="speaking__audio"
                  controls
                  preload="metadata"
                  src={currentClip.url}
                  data-task={currentClip.key}
                  bind:this={playbackEl}
                ></audio>
              {/key}
            {/if}
            <div class="speaking__clip-actions">
              {#if currentClip && !currentClip.rerecorded}
                <Button
                  id="placement-speaking-rerecord"
                  type="button"
                  variant="secondary"
                  disabled={recording}
                  onclick={reRecord}
                >
                  {c.rerecord}
                </Button>
              {/if}
              <Button
                id="placement-speaking-continue"
                type="button"
                variant="secondary"
                disabled={!currentClip || recording || recordingKey !== null || currentClip.key !== currentKey}
                onclick={() => void continueClip()}
              >
                {c.continue}
              </Button>
            </div>
          </div>

          {#if rootState !== 'submitting' && !skipConfirmOpen}
            <div class="speaking__skip-row">
              <Button id="placement-speaking-skip" type="button" variant="ghost" onclick={openSkip}>
                {c.skip}
              </Button>
            </div>
          {/if}
        </section>
        {/key}
      {/if}

      {#if skipConfirmOpen}
        <section
          class="speaking__card speaking__confirm"
          id="placement-speaking-no-mic"
          role="group"
          aria-labelledby="placement-speaking-no-mic-title"
        >
          <h2 class="speaking__h2" id="placement-speaking-no-mic-title">{c.skipTitle}</h2>
          <p class="speaking__text">{c.skipText}</p>
          <form class="speaking__form" method="POST" action="?/skip-speaking" {@attach skipForm} novalidate>
            <Button
              id="placement-speaking-no-mic-confirm"
              type="submit"
              variant="secondary"
              loading={skipPending}
            >
              {c.skipConfirm}
            </Button>
          </form>
          <div class="speaking__actions">
            <Button
              id="placement-speaking-no-mic-cancel"
              type="button"
              variant="ghost"
              disabled={skipPending}
              onclick={cancelSkip}
            >
              {c.skipCancel}
            </Button>
          </div>
        </section>
      {/if}
    {/if}

    {#if showFooter && rootState !== 'consent'}
      <section class="speaking__closing">
        <p class="speaking__saved" id="placement-speaking-block3-saved" role="status">
          {c.block3Saved}
        </p>
        <div class="speaking__closing-actions">
          <Link id="placement-speaking-continue" href={resolve((view.continueHref ?? '/app/placement/result') as '/app')} standalone>
            {c.continueResult}
          </Link>
        </div>
      </section>
    {/if}
  </div>
</AppShell>

<style>
  .speaking {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .speaking__header {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .speaking h1 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .speaking h1:focus-visible,
  .speaking__card:focus-visible,
  .speaking__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .speaking__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .speaking__h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .speaking__h3 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .speaking__text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .speaking__error :global(.alert) {
    margin: 0;
  }

  .speaking__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .speaking__actions,
  .speaking__closing-actions,
  .speaking__skip-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .speaking__task-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    align-items: baseline;
    justify-content: space-between;
  }

  .speaking__progress {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .speaking__prompt {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .speaking__questions {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding-inline-start: 1.25rem;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .speaking__pictures {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .speaking__picture {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    min-inline-size: 0;
  }

  .speaking__picture img {
    display: block;
    inline-size: 100%;
    block-size: auto;
    aspect-ratio: 4 / 3;
    object-fit: cover;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .speaking__picture figcaption {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .speaking__recorder {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .speaking__timer {
    display: inline-flex;
    align-self: flex-start;
    align-items: center;
    min-block-size: var(--target-min);
    padding-inline: var(--space-3);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    font-variant-numeric: tabular-nums;
    line-height: var(--leading-snug);
  }

  .speaking__recorder-actions,
  .speaking__clip-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .speaking__audio {
    inline-size: 100%;
    max-inline-size: 100%;
    min-block-size: var(--target-min);
  }

  .speaking__clips {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .speaking__clip {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .speaking__status {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .speaking__ai-label {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .speaking__low {
    margin: 0;
    align-self: flex-start;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .speaking__bands {
    display: grid;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .speaking__band {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    align-items: baseline;
    justify-content: space-between;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .speaking__band-name {
    font-weight: var(--font-weight-semibold);
  }

  .speaking__band-value {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: 2rem;
    min-block-size: 2rem;
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    font-size: var(--text-md);
  }

  .speaking__band-none {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-style: italic;
  }

  .speaking__partial {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .speaking__closing {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .speaking__saved {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .speaking__confirm {
    border-color: var(--color-primary);
  }

  @media (min-width: 48rem) {
    .speaking__bands {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>

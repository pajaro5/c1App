<script lang="ts">
  import { tick } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import {
    TRIAGE_VALUES,
    chunkAction,
    chunkProposalPending,
    isTriageReason,
    isTriageValue,
    normalizeSenseCandidates,
    overloadVisible,
    retriageNoteVisible,
    senseChoiceAction,
    senseSelectorVisible,
    triageChoiceAction,
    triageLabelKey,
    triagePending,
    triageReasonVisible,
    type TriageCaptureState,
    type TriageUpdateFields,
    type TriageValue
  } from '$lib/client/triage';
  import { formatPhaveDefinition } from '$lib/shared/phave-definition';
  import { copy, formatMessage } from '$lib/i18n';

  // H-303 · Controles de triage de una captura en el rail del Reader.
  // - La sugerencia se muestra como "Suggested: …" + razón; las opciones son
  //   botones reales y solo la que coincide con `triage_final` lleva
  //   aria-pressed="true" (ninguna al sugerir).
  // - Un toque en una opción confirma/cambia: high_value con varias acepciones
  //   abre el selector (ninguna marcada) y al elegir una se envía
  //   high_value + senseId; con una candidata se manda su senseId; sin
  //   candidatas (no PHaVE) se manda high_value sin sentido (content crea la
  //   acepción runtime al confirmar). low/book no llevan sentido.
  // - Propuesta de chunk (si `proposedChunk` y `chunkAccepted` null):
  //   aceptar/rechazar envía `chunkAccepted`; la selección nueva llega del pull.
  // - RN-14 se muestra solo en la captura recién confirmada (prop `overload`),
  //   no en todas las high_value del capítulo.
  // - La nota de re-triage sale si final low/book y queda `learnerItemId`.
  let {
    capture,
    overload = false,
    saving = false,
    error = null,
    onSend
  }: {
    capture: TriageCaptureState;
    overload?: boolean;
    saving?: boolean;
    error?: string | null;
    onSend: (fields: TriageUpdateFields) => void;
  } = $props();

  const readerCopy = copy.reader;
  const triageCopy = readerCopy.triage;

  let senseOpen = $state(false);

  // Al cambiar la captura (pull/sync) se cierra el selector local; si sigue
  // high sin sentido, `senseSelectorVisible` lo vuelve a abrir solo.
  $effect(() => {
    const id = capture.id;
    const final = capture.triageFinal;
    const sense = capture.senseId;
    void id;
    void final;
    void sense;
    senseOpen = false;
  });

  const candidates = $derived(normalizeSenseCandidates(capture.senseCandidates));
  const suggested = $derived<TriageValue | null>(
    isTriageValue(capture.triageSuggested) ? capture.triageSuggested : null
  );
  const final = $derived<TriageValue | null>(
    isTriageValue(capture.triageFinal) ? capture.triageFinal : null
  );
  const pending = $derived(triagePending(capture));
  const showOptions = $derived(!pending && (suggested !== null || final !== null));
  const showSenses = $derived(!saving && senseSelectorVisible(capture, senseOpen));
  const reasonText = $derived(
    isTriageReason(capture.triageReason) && triageReasonVisible(capture)
      ? (triageCopy.reasons[capture.triageReason] ?? '')
      : ''
  );
  const statusLabel = $derived.by(() => {
    if (!final && !suggested) return triageCopy.pending;
    const value = final ?? suggested!;
    const label = labelFor(value);
    return final ? label : formatMessage(triageCopy.suggested, { label });
  });
  const showChunk = $derived(chunkProposalPending(capture) && !saving);
  const showOverload = $derived(overload && overloadVisible(capture, capture.id));
  const showRetriage = $derived(retriageNoteVisible(capture));

  function labelFor(value: TriageValue): string {
    const key = triageLabelKey(value).replace('options.', '');
    return (triageCopy.options as Record<string, string>)[key] ?? value;
  }

  function chooseTriage(value: TriageValue): void {
    if (saving) return;
    const action = triageChoiceAction(value, capture);
    if (action.kind === 'open-senses') {
      senseOpen = true;
      // Al abrir el selector, el foco va a la primera acepción (sin marcar).
      void tick().then(() => {
        document
          .querySelector<HTMLElement>(
            `#reader-triage-${capture.id} .reader-sense-option`
          )
          ?.focus();
      });
      return;
    }
    senseOpen = false;
    onSend(action.fields);
  }

  function chooseSense(senseId: string): void {
    if (saving) return;
    const action = senseChoiceAction(senseId, capture);
    if (!action || action.kind !== 'send') return;
    senseOpen = false;
    onSend(action.fields);
  }

  function decideChunk(accept: boolean): void {
    if (saving) return;
    const action = chunkAction(accept);
    if (action.kind !== 'send') return;
    onSend(action.fields);
  }
</script>

<div
  class="reader-triage reader-capture__triage"
  id={`reader-triage-${capture.id}`}
  data-triage={suggested ?? final ?? ''}
  aria-busy={saving ? 'true' : undefined}
>
  <p class="reader-triage__legend" id={`reader-triage-legend-${capture.id}`}>
    {triageCopy.legend}
  </p>

  <p class="reader-triage__status" id={`reader-triage-status-${capture.id}`}>
    {statusLabel}
  </p>
  {#if reasonText}
    <p class="reader-capture__triage-reason" id={`reader-triage-reason-${capture.id}`}>
      {reasonText}
    </p>
  {/if}

  {#if showOptions}
    <div
      class="reader-triage__options"
      role="group"
      aria-labelledby={`reader-triage-legend-${capture.id}`}
    >
      {#each TRIAGE_VALUES as value (value)}
        <button
          type="button"
          class={`reader-triage-option${final === value ? ' reader-triage-option--active' : ''}`}
          data-triage={value}
          aria-pressed={final === value ? 'true' : 'false'}
          disabled={saving}
          onclick={() => chooseTriage(value)}
        >
          {labelFor(value)}
        </button>
      {/each}
    </div>
  {/if}

  {#if showSenses}
    <div
      class="reader-sense-selector"
      role="group"
      aria-labelledby={`reader-sense-heading-${capture.id}`}
    >
      <p class="reader-triage__label" id={`reader-sense-heading-${capture.id}`}>
        {triageCopy.senseHeading}
      </p>
      <p class="reader-triage__hint">{triageCopy.senseHint}</p>
      {#each candidates as candidate (candidate.senseId)}
        <button
          type="button"
          class="reader-sense-option"
          data-sense-id={candidate.senseId}
          disabled={saving}
          onclick={() => chooseSense(candidate.senseId)}
        >
          {formatPhaveDefinition(candidate.definition)}
        </button>
      {/each}
    </div>
  {/if}

  {#if showChunk}
    <div class="reader-chunk-proposal">
      <p class="reader-triage__label">{triageCopy.chunkHeading}</p>
      <p class="reader-chunk-proposal__text">{capture.proposedChunk}</p>
      <div class="reader-chunk-proposal__actions">
        <button
          type="button"
          class="reader-chunk-accept"
          disabled={saving}
          onclick={() => decideChunk(true)}
        >
          {triageCopy.chunkAccept}
        </button>
        <button
          type="button"
          class="reader-chunk-reject"
          disabled={saving}
          onclick={() => decideChunk(false)}
        >
          {triageCopy.chunkReject}
        </button>
      </div>
    </div>
  {/if}

  {#if showOverload}
    <p class="reader-overload" role="status">{triageCopy.overload}</p>
  {/if}

  {#if showRetriage}
    <p class="reader-retriage-note">{triageCopy.retriageNote}</p>
  {/if}

  {#if saving}
    <p class="reader-triage__saving" role="status">{triageCopy.saving}</p>
  {/if}

  {#if error}
    <div class="reader-triage__error" role="alert">
      <Alert tone="error">{error}</Alert>
    </div>
  {/if}
</div>

<style>
  .reader-triage {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .reader-triage__legend {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-transform: uppercase;
  }

  .reader-triage__status {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader-capture__triage-reason {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader-triage__options {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .reader-triage-option,
  .reader-sense-option,
  .reader-chunk-accept,
  .reader-chunk-reject {
    display: flex;
    align-items: center;
    justify-content: center;
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-align: center;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  .reader-sense-option {
    justify-content: flex-start;
    text-align: start;
    font-size: var(--text-sm);
    font-weight: var(--font-weight-medium);
    padding-inline: var(--space-3);
  }

  .reader-triage-option:hover,
  .reader-sense-option:hover,
  .reader-chunk-accept:hover,
  .reader-chunk-reject:hover {
    background: var(--color-surface-alt);
  }

  .reader-triage-option--active,
  .reader-triage-option--active:hover {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
  }

  .reader-sense-selector {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }

  .reader-triage__label {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader-triage__hint {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader-chunk-proposal {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    min-inline-size: 0;
  }

  .reader-chunk-proposal__text {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader-chunk-proposal__actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-1);
  }

  .reader-chunk-accept {
    border-color: var(--color-primary);
    background: var(--color-primary);
    color: var(--color-bg);
  }

  .reader-chunk-accept:hover {
    background: var(--color-primary-strong);
  }

  .reader-overload {
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-exam);
    border-radius: var(--radius-md);
    background: var(--color-exam-soft);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader-retriage-note {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader-triage__saving {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .reader-triage__error {
    min-inline-size: 0;
  }

  .reader-triage-option:disabled,
  .reader-sense-option:disabled,
  .reader-chunk-accept:disabled,
  .reader-chunk-reject:disabled {
    opacity: var(--opacity-disabled);
    cursor: not-allowed;
  }
</style>

<script lang="ts">
  import { tick } from 'svelte';
  import type { SubmitFunction } from '@sveltejs/kit';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy } from '$lib/i18n';
  import {
    canReprocessVoice,
    voiceAdminAttrs,
    voicePendingAttrs,
    type VoiceAdminView,
    type VoicePendingAssessment
  } from '$lib/client/voice';

  // H-412 · bloque admin de voz: gasto agregado del mes (sin PII), avisos
  // 80 %/100 %, cola de assessments pendientes y reproceso (`?/reprocess-speech`).
  // Nunca muestra audio, transcripción, texto ni datos del aprendiz.
  let {
    voice,
    saved = false,
    errorCode = null
  }: {
    voice: VoiceAdminView;
    saved?: boolean;
    errorCode?: string | null;
  } = $props();

  const v = copy.admin.voice;

  let retryingId = $state<string | null>(null);
  let localSaved = $state(false);
  let localError = $state<string | null>(null);
  let acknowledged = $state<string | null>(null);

  const showSaved = $derived(saved || localSaved);
  const errorText = $derived.by(() => {
    if (localError) return localError;
    if (!errorCode || acknowledged === errorCode) return null;
    return errorFor(errorCode);
  });

  function errorFor(code: string | null): string {
    const value = (code ?? '').toLowerCase();
    if (value.includes('not_retryable') || value.includes('not retryable')) return v.errorNotRetryable;
    if (value.includes('invalid_assessment') || value.includes('not_found')) return v.errorInvalid;
    return v.errorGeneric;
  }

  function focusById(id: string) {
    void tick().then(() => {
      document.getElementById(id)?.focus();
    });
  }

  function formatUsd(value: number): string {
    return `$${value.toFixed(2)}`;
  }

  function pendingLabel(item: VoicePendingAssessment): string {
    const context =
      item.context === 'shadowing'
        ? v.contextShadowing
        : item.context === 'speaking_eval'
          ? v.contextSpeaking
          : (item.context ?? '');
    const retries = item.retryCount !== null ? String(item.retryCount) : '—';
    return v.pendingMeta
      .replace('{status}', item.status)
      .replace('{context}', context)
      .replace('{retries}', retries);
  }

  const submitReprocess: SubmitFunction = ({ cancel, formData }) => {
    if (retryingId) {
      cancel();
      return;
    }
    const raw = formData.get('assessmentId');
    const assessmentId = typeof raw === 'string' ? raw.trim() : '';
    if (!assessmentId) {
      cancel();
      return;
    }
    localError = null;
    localSaved = false;
    acknowledged = null;
    retryingId = assessmentId;
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          localError = v.errorGeneric;
          await update({ reset: false });
          focusById('admin-voice-error');
        } else {
          localSaved = true;
          await update();
          focusById('admin-voice-status');
        }
      } finally {
        retryingId = null;
      }
    };
  };

  const reprocessForm = enhancedForm(submitReprocess);
</script>

<section
  id="admin-voice-usage"
  class="voice-admin"
  aria-labelledby="admin-voice-usage-title"
  {...voiceAdminAttrs(voice)}
>
  <header class="voice-admin__head">
    <h2 id="admin-voice-usage-title" tabindex="-1">{v.title}</h2>
    <p class="voice-admin__intro">{v.intro}</p>
    {#if voice.month}
      <p class="voice-admin__month">{v.monthLabel}: <strong>{voice.month}</strong></p>
    {/if}
  </header>

  {#if errorText}
    <div id="admin-voice-error" role="alert" tabindex="-1" class="voice-admin__error">
      <Alert tone="error">{errorText}</Alert>
    </div>
  {/if}

  {#if showSaved}
    <p id="admin-voice-status" role="status" aria-live="polite" tabindex="-1" class="voice-admin__saved">
      {v.reprocessed}
    </p>
  {/if}

  {#if voice.state === 'warning'}
    <div class="voice-admin__warning" id="admin-voice-warning" role="status">
      <Alert tone="info" title={v.warningTitle}>{v.warning}</Alert>
    </div>
  {:else if voice.state === 'exhausted'}
    <div class="voice-admin__warning" id="admin-voice-exhausted" role="status">
      <Alert tone="error" title={v.exhaustedTitle}>{v.exhausted}</Alert>
    </div>
  {/if}

  <dl class="voice-admin__stats">
    <div class="voice-admin__stat">
      <dt>{v.spentLabel}</dt>
      <dd id="admin-voice-spend">
        {formatUsd(voice.spentUsd)} <span>{v.ofLimit.replace('{limit}', formatUsd(voice.limitUsd))}</span>
      </dd>
    </div>
    <div class="voice-admin__stat">
      <dt>{v.budgetLabel}</dt>
      <dd id="admin-voice-percent">
        {v.percent.replace('{percent}', String(voice.percent))}
      </dd>
    </div>
    <div class="voice-admin__stat">
      <dt>{v.learnersLabel}</dt>
      <dd>
        {v.learners.replace('{count}', String(voice.learnersWithUsage))}
        {#if voice.learnersAt80 > 0}
          <span>{v.learnersAt80.replace('{count}', String(voice.learnersAt80))}</span>
        {/if}
        {#if voice.learnersExceeded > 0}
          <span>{v.learnersExceeded.replace('{count}', String(voice.learnersExceeded))}</span>
        {/if}
      </dd>
    </div>
  </dl>

  {#if voice.byProvider.length > 0 || voice.byType.length > 0 || voice.byWeek.length > 0}
    <div class="voice-admin__breakdowns">
      {#if voice.byProvider.length > 0}
        <div class="voice-admin__breakdown">
          <h3 class="voice-admin__h3">{v.providers}</h3>
          <ul class="voice-admin__rows" id="admin-voice-providers">
            {#each voice.byProvider as row (row.key)}
              <li data-voice-provider={row.key}>
                <span>{row.key}</span>
                <strong>{formatUsd(row.costUsd)}</strong>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
      {#if voice.byType.length > 0}
        <div class="voice-admin__breakdown">
          <h3 class="voice-admin__h3">{v.types}</h3>
          <ul class="voice-admin__rows" id="admin-voice-types">
            {#each voice.byType as row (row.key)}
              <li data-voice-type={row.key}>
                <span>{row.key}</span>
                <strong>{formatUsd(row.costUsd)}</strong>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
      {#if voice.byWeek.length > 0}
        <div class="voice-admin__breakdown">
          <h3 class="voice-admin__h3">{v.weeks}</h3>
          <ul class="voice-admin__rows" id="admin-voice-weeks">
            {#each voice.byWeek as row (row.key)}
              <li data-voice-week={row.key}>
                <span>{row.key}</span>
                <strong>{formatUsd(row.costUsd)}</strong>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    </div>
  {:else}
    <p class="voice-admin__none">{v.none}</p>
  {/if}

  <section class="voice-admin__pending" aria-labelledby="admin-voice-pending-title">
    <h3 class="voice-admin__h3" id="admin-voice-pending-title">{v.pendingTitle}</h3>
    <div id="admin-voice-pending">
      {#if voice.pending.length === 0}
        <p class="voice-admin__none">{v.pendingEmpty}</p>
      {:else}
        <ul class="voice-admin__pending-list">
          {#each voice.pending as item (item.assessmentId)}
            <li
              class="voice-admin__pending-item"
              {...voicePendingAttrs(item)}
            >
              <div class="voice-admin__pending-meta">
                <code class="voice-admin__id">{item.assessmentId}</code>
                <p>{pendingLabel(item)}</p>
                {#if item.failureCode}
                  <p class="voice-admin__failure">{v.failureLabel}: {item.failureCode}</p>
                {/if}
                {#if item.dlq}
                  <p class="voice-admin__dlq">{v.dlqLabel}</p>
                {/if}
              </div>
              {#if canReprocessVoice(item)}
                <form
                  class="voice-admin__retry-form"
                  method="POST"
                  action="?/reprocess-speech"
                  {@attach reprocessForm}
                  novalidate
                >
                  <input type="hidden" name="assessmentId" value={item.assessmentId} />
                  <Button
                    id={`admin-voice-retry-${item.assessmentId}`}
                    type="submit"
                    variant="secondary"
                    loading={retryingId === item.assessmentId}
                    disabled={retryingId !== null && retryingId !== item.assessmentId}
                  >
                    {retryingId === item.assessmentId ? v.retrying : v.retry}
                  </Button>
                </form>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </section>
</section>

<style>
  .voice-admin {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding-block-start: var(--space-4);
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .voice-admin__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .voice-admin h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .voice-admin h2:focus-visible,
  .voice-admin__saved:focus-visible,
  .voice-admin__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .voice-admin__intro,
  .voice-admin__month {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .voice-admin__saved {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: 600;
    line-height: var(--leading-snug);
  }

  .voice-admin__stats {
    display: grid;
    gap: var(--space-3);
    margin: 0;
  }

  .voice-admin__stat {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .voice-admin__stat dt {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .voice-admin__stat dd {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-2);
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: 600;
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .voice-admin__stat dd span {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: 400;
  }

  .voice-admin__h3 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .voice-admin__breakdowns {
    display: grid;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .voice-admin__breakdown {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .voice-admin__rows,
  .voice-admin__pending-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .voice-admin__rows li {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    align-items: baseline;
    justify-content: space-between;
    padding-block: var(--space-1);
    border-block-end: var(--border-width) solid var(--color-border);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .voice-admin__none {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .voice-admin__pending {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .voice-admin__pending-item {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2) var(--space-3);
    align-items: center;
    justify-content: space-between;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .voice-admin__pending-meta {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .voice-admin__pending-meta p {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .voice-admin__id {
    color: var(--color-text);
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
    word-break: break-all;
  }

  .voice-admin__failure {
    color: var(--color-text) !important;
  }

  .voice-admin__dlq {
    color: var(--color-text) !important;
    font-weight: 600;
  }

  .voice-admin__retry-form {
    display: flex;
  }

  .voice-admin__warning :global(.alert) {
    margin: 0;
  }

  @media (min-width: 48rem) {
    .voice-admin__stats {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .voice-admin__breakdowns {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>

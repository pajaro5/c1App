<script lang="ts">
  import { tick } from 'svelte';
  import type { SubmitFunction } from '@sveltejs/kit';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import {
    calibrationDataAttributes,
    calibrationLowConfidence,
    canDecideCalibration,
    criterionLabelKey,
    decisionReasonError,
    metricsPass,
    triggerLabelKey,
    type AdminCalibrationView,
    type CalibrationMetrics
  } from '$lib/client/calibration';
  import { copy, formatMessage } from '$lib/i18n';

  // H-410 · Sección Calibration de `/admin` (solo admin + capacidad platform;
  // el guard vive en /admin). Pinta las métricas de `pnpm calibrate` y recoge
  // la decisión de la puerta (aprobar/rechazar) con confirmación y motivo.
  // - No decide ni calcula bandas: `passes`/`lowConfidence` y la decisión son
  //   del servidor; aquí solo se muestran y se envía la decisión del admin.
  // - Sin claves, emails, textos de anclas ni ítems: solo métricas, versiones,
  //   fecha, notas y el motivo de la decisión (auditado sin PII por auth).
  // - `lowConfidence` se mantiene true mientras la puerta no esté aprobada, la
  //   corrida no pase o falte la referencia externa.
  let {
    calibration,
    formError = null
  }: {
    calibration: AdminCalibrationView;
    formError?: string | null;
  } = $props();

  const calCopy = copy.admin.calibration;
  // La decisión actualiza el load (acción de página + `update()`); `view` es
  // la vista normalizada de ese load.
  const view = $derived(calibration);

  const run = $derived(view.run);
  const loadError = $derived(view.error);
  const empty = $derived(!loadError && (!run || view.state === 'empty'));
  const isLow = $derived(view.lowConfidence || calibrationLowConfidence(view.state, run));
  const attrs = $derived(calibrationDataAttributes(view));
  const canDecide = $derived(canDecideCalibration(view));

  let pendingDecision = $state<'approved' | 'rejected' | null>(null);
  let reason = $state('');
  let reasonError = $state<string | null>(null);
  let apiError = $state<string | null>(null);
  let saving = $state(false);
  let lastFormError = $state<string | null>(null);

  // Error de la acción de página: se muestra en la confirmación y se enfoca.
  $effect(() => {
    const error = formError;
    if (!error) {
      lastFormError = null;
      return;
    }
    if (error !== lastFormError) {
      lastFormError = error;
      apiError = errorText(error);
      focusId('admin-calibration-error');
    }
  });

  // Si la acción se completó (el load ya trae decisión), se cierra la
  // confirmación y el foco pasa al estado anunciado.
  $effect(() => {
    if (pendingDecision && view.decision && view.state !== 'pending') {
      pendingDecision = null;
      reason = '';
      reasonError = null;
      apiError = null;
      lastFormError = null;
      focusId('admin-calibration-status');
    }
  });

  const gateText = $derived(
    (calCopy.gate as Record<string, string>)[view.state] ?? calCopy.gate.empty
  );
  const decisionText = $derived.by(() => {
    if (!view.decision) return '';
    const key = view.decision.decision === 'approved' ? 'approved' : 'rejected';
    return formatMessage(calCopy.decision[key], { date: formatDate(view.decision.decidedAt) });
  });
  const statusText = $derived.by(() => {
    if (!view.decision) return '';
    return view.decision.decision === 'approved' ? calCopy.status.approved : calCopy.status.rejected;
  });

  type MetricRow = {
    key: 'within1' | 'exact' | 'bias' | 'kappa' | 'reliability';
    value: number | null;
    text: string;
    raw: string;
    target: string;
    pass: boolean;
  };

  function pctText(value: number | null): string {
    if (value === null) return '—';
    const rounded = Math.round(value * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} %`;
  }

  function biasText(value: number | null): string {
    if (value === null) return '—';
    const formatted = Math.abs(value).toFixed(1);
    return `${value > 0 ? '+' : value < 0 ? '-' : ''}${formatted}`;
  }

  function numberText(value: number | null, digits = 2): string {
    if (value === null) return '—';
    return value.toFixed(digits);
  }

  function formatDate(iso: string | null): string {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    try {
      return `${new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'UTC'
      }).format(date)} UTC`;
    } catch {
      return iso;
    }
  }

  function metricsRows(metrics: CalibrationMetrics, mode: 'total' | 'criterion'): MetricRow[] {
    const within1Value = metrics.within1Pct;
    const none = mode === 'criterion';
    const rows: MetricRow[] = [
      {
        key: 'within1',
        value: within1Value,
        text: pctText(within1Value),
        raw: within1Value === null ? '' : String(within1Value),
        target: calCopy.target.within1,
        pass: within1Value !== null && within1Value >= 80
      },
      {
        key: 'exact',
        value: metrics.exactPct,
        text: pctText(metrics.exactPct),
        raw: metrics.exactPct === null ? '' : String(metrics.exactPct),
        target: calCopy.target.exact,
        pass: metrics.exactPct !== null && metrics.exactPct >= 50
      },
      {
        key: 'bias',
        value: metrics.meanBias,
        text: biasText(metrics.meanBias),
        raw: metrics.meanBias === null ? '' : String(metrics.meanBias),
        target: calCopy.target.bias,
        pass: metrics.meanBias !== null && metrics.meanBias >= -0.5 && metrics.meanBias <= 0.5
      },
      {
        key: 'kappa',
        value: metrics.kappa,
        text: numberText(metrics.kappa),
        raw: metrics.kappa === null ? '' : String(metrics.kappa),
        target: calCopy.target.kappa,
        pass: metrics.kappa !== null && metrics.kappa >= 0.6
      },
      {
        key: 'reliability',
        value: metrics.reliabilityPct,
        text: pctText(metrics.reliabilityPct),
        raw: metrics.reliabilityPct === null ? '' : String(metrics.reliabilityPct),
        target: calCopy.target.reliability,
        pass: metrics.reliabilityPct !== null && metrics.reliabilityPct >= 90
      }
    ];
    return rows.filter((row) => !none || row.value !== null);
  }

  const totalRows = $derived(run ? metricsRows(run.total, 'total') : []);

  function criterionLabel(code: string): string {
    const key = criterionLabelKey(code);
    if (key) {
      const label = (calCopy.criterion as Record<string, string>)[key];
      if (label) return label;
    }
    const humanized = code.replace(/_/g, ' ').trim();
    return humanized ? humanized[0].toUpperCase() + humanized.slice(1) : code;
  }

  const triggerText = $derived.by(() => {
    if (!run) return '';
    if (!run.autoTrigger) return calCopy.trigger.manual;
    const reasonKey = triggerLabelKey(run.autoTrigger.reason);
    const label = (calCopy.trigger as Record<string, string>)[reasonKey] ?? calCopy.trigger.unknown;
    return formatMessage(calCopy.triggerPrefix, { reason: label });
  });

  function errorText(code: string | null | undefined, status = 0): string {
    if (status === 409) return calCopy.error.alreadyDecided;
    if (status === 403 || status === 401) return calCopy.error.forbidden;
    const value = (code ?? '').toLowerCase();
    if (value.includes('already') || value.includes('decided')) return calCopy.error.alreadyDecided;
    if (value === 'stale' || value.includes('stale')) return calCopy.error.stale;
    if (value === 'no_run' || value.includes('no_run') || value.includes('no run')) return calCopy.error.noRun;
    if (value.includes('content_unavailable')) return calCopy.error.contentUnavailable;
    if (value.includes('forbidden') || value.includes('role')) return calCopy.error.forbidden;
    if (value.includes('reason') && value.includes('required')) return calCopy.error.reasonRequired;
    if (value.includes('reason') || value.includes('too_long') || value.includes('invalid')) {
      return calCopy.error.invalidReason;
    }
    return calCopy.error.generic;
  }

  function focusId(id: string): void {
    void tick().then(() => document.getElementById(id)?.focus());
  }

  async function openDecision(decision: 'approved' | 'rejected'): Promise<void> {
    if (!canDecide || saving || pendingDecision) return;
    pendingDecision = decision;
    reason = '';
    reasonError = null;
    apiError = null;
    focusId('admin-calibration-confirm-title');
  }

  async function cancelDecision(): Promise<void> {
    if (saving || !pendingDecision) return;
    const decision = pendingDecision;
    pendingDecision = null;
    reason = '';
    reasonError = null;
    apiError = null;
    focusId(decision === 'approved' ? 'admin-calibration-approve' : 'admin-calibration-reject');
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && pendingDecision && !saving) {
      event.preventDefault();
      void cancelDecision();
    }
  }

  // La decisión va por las acciones de `/admin` (`?/approveCalibration` /
  // `?/rejectCalibration`), como el resto de la consola: el servidor valida
  // rol, motivo, 409 y auditoría; aquí solo se hace la validación cliente y se
  // enfoca el error/estado. `form.calibrationError` llega por `formError`.
  const submitDecision: SubmitFunction = ({ cancel, formData }) => {
    if (saving || !pendingDecision) {
      cancel();
      return;
    }
    const decision = pendingDecision;
    const rawReason = formData.get('reason');
    const text = typeof rawReason === 'string' ? rawReason.trim() : '';
    const problem = decisionReasonError(decision, text);
    if (problem) {
      cancel();
      reasonError =
        problem === 'reject_reason_required' ? calCopy.reasonError.required : calCopy.reasonError.tooLong;
      focusId('admin-calibration-reason');
      return;
    }
    reasonError = null;
    apiError = null;
    saving = true;
    return async ({ update }) => {
      try {
        await update();
      } finally {
        saving = false;
      }
    };
  };

  const decisionForm = enhancedForm(submitDecision);

  function onReasonInput(): void {
    if (reasonError) reasonError = null;
    if (apiError) apiError = null;
  }

  function reloadSection(): void {
    if (typeof window !== 'undefined') window.location.reload();
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<section
  class="calibration"
  id="admin-calibration"
  aria-labelledby="admin-calibration-title"
  {...attrs}
  data-low-confidence={isLow ? 'true' : 'false'}
  data-total-within1={run ? (run.total.within1Pct ?? '') : ''}
  data-total-bias={run ? (run.total.meanBias ?? '') : ''}
>
  <header class="calibration__head">
    <div class="calibration__heading">
      <h2 id="admin-calibration-title">{calCopy.title}</h2>
      {#if run}
        <span
          class="calibration__gate"
          id="admin-calibration-gate"
          data-state={view.state}
        >
          {gateText}
        </span>
      {/if}
    </div>
    <p class="calibration__intro">{calCopy.intro}</p>
  </header>

  {#if loadError}
    <div
      class="calibration__error"
      id="admin-calibration-error"
      role="alert"
      tabindex="-1"
    >
      <Alert tone="error">{calCopy.error.load}</Alert>
    </div>
    <div class="calibration__actions">
      <Button id="admin-calibration-retry" type="button" variant="secondary" onclick={reloadSection}>
        {calCopy.retry}
      </Button>
    </div>
  {:else if empty}
    {#if isLow}
      <div class="calibration__low" id="admin-calibration-low-confidence" role="status">
        <strong>{calCopy.lowConfidenceShort}.</strong>
        {calCopy.lowConfidence}
      </div>
    {/if}
    <div class="calibration__empty" id="admin-calibration-empty" data-empty="true">
      <p class="calibration__empty-title">{calCopy.empty}</p>
      <p class="calibration__empty-hint">{calCopy.emptyHint}</p>
    </div>
  {:else if run}
    {#if isLow}
      <div class="calibration__low" id="admin-calibration-low-confidence" role="status">
        <strong>{calCopy.lowConfidenceShort}.</strong>
        {calCopy.lowConfidence}
      </div>
    {/if}
    {#if !view.current}
      <div class="calibration__recalibrate" id="admin-calibration-recalibrate" role="status">
        {calCopy.recalibrate}
      </div>
    {/if}

    <dl class="calibration__meta" id="admin-calibration-meta">
      <div class="calibration__meta-item" id="admin-calibration-date">
        <dt>{calCopy.dateLabel}</dt>
        <dd>
          {#if run.createdAt}
            <time datetime={run.createdAt} data-iso={run.createdAt}>{formatDate(run.createdAt)}</time>
          {:else}
            —
          {/if}
        </dd>
      </div>
      <div class="calibration__meta-item">
        <dt>{calCopy.triggerTitle}</dt>
        <dd>
          <span
            class="calibration__trigger"
            id="admin-calibration-trigger"
            data-reason={run.autoTrigger?.reason ?? ''}
          >
            {triggerText}
          </span>
          {#if run.autoTrigger?.at}
            <span class="calibration__trigger-date">· {formatDate(run.autoTrigger.at)}</span>
          {/if}
        </dd>
      </div>
      <div class="calibration__meta-item">
        <dt>{calCopy.externalTitle}</dt>
        <dd>
          <span
            class="calibration__external"
            id="admin-calibration-external"
            data-present={run.externalReference.present ? 'true' : 'false'}
          >
            {run.externalReference.present ? calCopy.external.present : calCopy.external.absent}
          </span>
          {#if run.externalReference.present && run.externalReference.current === false}
            <span class="calibration__external-note">{calCopy.external.notCurrent}</span>
          {:else if run.externalReference.present && run.externalReference.currentPassing === false}
            <span class="calibration__external-note">{calCopy.external.notPassing}</span>
          {/if}
          {#if run.externalReference.note}
            <span class="calibration__external-note">
              {calCopy.external.noteLabel}: {run.externalReference.note}
            </span>
          {/if}
          <span class="calibration__external-help">{calCopy.external.note}</span>
        </dd>
      </div>
      {#if run.id}
        <div class="calibration__meta-item">
          <dt>{calCopy.decisionTitle}</dt>
          <dd><span class="calibration__run-id">{formatMessage(calCopy.runId, { id: run.id })}</span></dd>
        </div>
      {/if}
    </dl>

    <dl class="calibration__versions" id="admin-calibration-versions">
      <div class="calibration__version" data-version="prompt">
        <dt>{calCopy.version.prompt}</dt>
        <dd>{run.promptVersion}</dd>
      </div>
      <div class="calibration__version" data-version="rubric">
        <dt>{calCopy.version.rubric}</dt>
        <dd>{run.rubricVersion}</dd>
      </div>
      <div class="calibration__version" data-version="anchors">
        <dt>{calCopy.version.anchors}</dt>
        <dd>{run.anchorSetVersion}</dd>
      </div>
      <div class="calibration__version" data-version="model">
        <dt>{calCopy.version.model}</dt>
        <dd>{run.model}</dd>
      </div>
    </dl>

    <section class="calibration__metrics" id="admin-calibration-metrics" aria-labelledby="admin-calibration-metrics-title">
      <h3 id="admin-calibration-metrics-title">{calCopy.metricsTitle}</h3>
      <h4 class="calibration__subhead">{calCopy.totalTitle}</h4>
      <ul class="calibration__metric-list" aria-label={calCopy.totalTitle}>
        {#each totalRows as row (row.key)}
          <li
            class="calibration-metric"
            data-metric={row.key}
            data-value={row.raw}
            data-pass={row.pass ? 'true' : 'false'}
          >
            <span class="calibration-metric__label">
              {(calCopy.metric as Record<string, string>)[row.key]}
            </span>
            <strong class="calibration-metric__value">{row.text}</strong>
            <span class="calibration-metric__target">{calCopy.target[`${row.key}`] ?? row.target}</span>
            <span class="calibration-metric__pass">
              {row.pass ? calCopy.pass : calCopy.below}
            </span>
          </li>
        {/each}
      </ul>

      {#if run.criteria.length > 0}
        <h4 class="calibration__subhead" id="admin-calibration-criteria-title">{calCopy.criteriaTitle}</h4>
        <ul
          class="calibration__criteria"
          id="admin-calibration-criteria"
          aria-labelledby="admin-calibration-criteria-title"
        >
          {#each run.criteria as criterion (criterion.code)}
            <li
              class="calibration-criterion"
              data-criterion={criterion.code}
              data-within1={criterion.metrics.within1Pct ?? ''}
              data-exact={criterion.metrics.exactPct ?? ''}
              data-bias={criterion.metrics.meanBias ?? ''}
              data-pass={metricsPass(criterion.metrics) ? 'true' : 'false'}
            >
              <p class="calibration-criterion__name">{criterionLabel(criterion.code)}</p>
              <ul class="calibration-criterion__metrics">
                {#each metricsRows(criterion.metrics, 'criterion') as row (row.key)}
                  <li class="calibration-criterion__metric" data-metric={row.key} data-value={row.raw}>
                    <span>{(calCopy.metric as Record<string, string>)[row.key]}</span>
                    <strong>{row.text}</strong>
                  </li>
                {/each}
              </ul>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    {#if view.decision}
      <div
        class="calibration__decision"
        id="admin-calibration-decision"
        data-decision={view.decision.decision}
      >
        <h3 id="admin-calibration-decision-title">{calCopy.decisionTitle}</h3>
        <p class="calibration__decision-text">{decisionText}</p>
        {#if view.decision.reason}
          <p class="calibration__decision-note">
            {formatMessage(calCopy.decision.note, { note: view.decision.reason })}
          </p>
        {/if}
        <p
          class="calibration__status"
          id="admin-calibration-status"
          role="status"
          aria-live="polite"
          tabindex="-1"
        >
          {statusText}
        </p>
      </div>
    {:else if view.state === 'pending'}
      <div class="calibration__decision">
        <h3 id="admin-calibration-decision-title">{calCopy.decisionTitle}</h3>
        {#if pendingDecision && canDecide}
          <div
            class="calibration__confirm"
            id="admin-calibration-confirm"
            data-decision={pendingDecision}
            aria-busy={saving ? 'true' : 'false'}
          >
            <h4 id="admin-calibration-confirm-title" tabindex="-1">
              {pendingDecision === 'approved' ? calCopy.confirm.approveTitle : calCopy.confirm.rejectTitle}
            </h4>
            <p class="calibration__confirm-lead">
              {pendingDecision === 'approved' ? calCopy.confirm.approveLead : calCopy.confirm.rejectLead}
            </p>
            <form
              class="calibration__confirm-form"
              method="POST"
              action={pendingDecision === 'approved' ? '?/approveCalibration' : '?/rejectCalibration'}
              novalidate
              {@attach decisionForm}
            >
              <label class="calibration__reason-label" for="admin-calibration-reason">
                {calCopy.confirm.reasonLabel}
              </label>
              <textarea
                class="calibration__reason"
                id="admin-calibration-reason"
                name="reason"
                rows="3"
                maxlength="500"
                required={pendingDecision === 'rejected'}
                aria-required={pendingDecision === 'rejected' ? 'true' : 'false'}
                aria-describedby="admin-calibration-reason-hint"
                aria-invalid={reasonError ? 'true' : 'false'}
                bind:value={reason}
                oninput={onReasonInput}
                disabled={saving}
              ></textarea>
              <p class="calibration__reason-hint" id="admin-calibration-reason-hint">
                {calCopy.confirm.reasonHint}
              </p>
              {#if reasonError}
                <p
                  class="calibration__reason-error"
                  id="admin-calibration-reason-error"
                  role="alert"
                >
                  {reasonError}
                </p>
              {/if}
              {#if apiError}
                <div
                  class="calibration__error"
                  id="admin-calibration-error"
                  role="alert"
                  tabindex="-1"
                >
                  <Alert tone="error">{apiError}</Alert>
                </div>
              {/if}
              <div class="calibration__confirm-actions">
                <Button
                  id="admin-calibration-confirm-submit"
                  type="submit"
                  disabled={saving}
                  aria-busy={saving ? 'true' : 'false'}
                >
                  {saving
                    ? calCopy.saving
                    : pendingDecision === 'approved'
                      ? calCopy.confirm.approveSubmit
                      : calCopy.confirm.rejectSubmit}
                </Button>
                <Button
                  id="admin-calibration-confirm-cancel"
                  type="button"
                  variant="secondary"
                  disabled={saving}
                  onclick={() => void cancelDecision()}
                >
                  {calCopy.confirm.cancel}
                </Button>
              </div>
            </form>
          </div>
        {:else}
          <p class="calibration__decision-lead">{calCopy.intro}</p>
          {#if !canDecide}
            <p class="calibration__recalibrate" id="admin-calibration-decision-blocked">
              {calCopy.recalibrate}
            </p>
          {/if}
          <div class="calibration__actions">
            <Button
              id="admin-calibration-approve"
              type="button"
              disabled={!canDecide || saving}
              onclick={() => void openDecision('approved')}
            >
              {calCopy.approve}
            </Button>
            <Button
              id="admin-calibration-reject"
              type="button"
              variant="secondary"
              disabled={!canDecide || saving}
              onclick={() => void openDecision('rejected')}
            >
              {calCopy.reject}
            </Button>
          </div>
        {/if}
      </div>
    {/if}

    <p class="calibration__footnote">{calCopy.note}</p>
  {/if}
</section>

<style>
  .calibration {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
    scroll-margin-block-start: var(--space-5);
  }

  .calibration__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .calibration__heading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .calibration__heading h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
  }

  .calibration__gate {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-full);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .calibration__intro,
  .calibration__decision-lead {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .calibration__low {
    padding-block: var(--space-3);
    padding-inline: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-exam);
    border-radius: var(--radius-md);
    background: var(--color-exam-soft);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .calibration__recalibrate {
    padding-block: var(--space-3);
    padding-inline: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .calibration__empty {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .calibration__empty-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .calibration__empty-hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .calibration__meta {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
    gap: var(--space-3);
    margin: 0;
    min-inline-size: 0;
  }

  .calibration__meta-item {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .calibration__meta dt,
  .calibration__version dt {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-transform: uppercase;
  }

  .calibration__meta dd,
  .calibration__version dd {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .calibration__trigger,
  .calibration__external {
    font-weight: var(--font-weight-semibold);
  }

  .calibration__trigger-date,
  .calibration__external-note,
  .calibration__external-help,
  .calibration__run-id {
    display: block;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .calibration__versions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
    gap: var(--space-3);
    margin: 0;
    padding-block: var(--space-3);
    border-block: var(--border-width) solid var(--color-border);
    min-inline-size: 0;
  }

  .calibration__version {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .calibration__metrics {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .calibration__metrics h3,
  .calibration__decision h3 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .calibration__subhead {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-transform: uppercase;
  }

  .calibration__metric-list {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
    min-inline-size: 0;
  }

  .calibration-metric {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }

  .calibration-metric__label {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .calibration-metric__value {
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
  }

  .calibration-metric__target,
  .calibration-metric__pass {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .calibration__criteria {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
    min-inline-size: 0;
  }

  .calibration-criterion {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }

  .calibration-criterion__name {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .calibration-criterion__metrics {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2) var(--space-4);
    margin: 0;
    padding: 0;
    list-style: none;
    min-inline-size: 0;
  }

  .calibration-criterion__metric {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-1);
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .calibration-criterion__metric strong {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .calibration__decision {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding-block-start: var(--space-4);
    border-block-start: var(--border-width) solid var(--color-border);
    min-inline-size: 0;
  }

  .calibration__actions,
  .calibration__confirm-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .calibration__confirm {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }

  .calibration__confirm h4 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .calibration__confirm h4:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .calibration__confirm-lead {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .calibration__confirm-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .calibration__reason-label {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .calibration__reason {
    inline-size: 100%;
    min-block-size: 6rem;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    resize: vertical;
  }

  .calibration__reason:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .calibration__reason-hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .calibration__reason-error {
    margin: 0;
    color: var(--color-danger);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .calibration__error {
    min-inline-size: 0;
  }

  #admin-calibration-error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .calibration__decision-text,
  .calibration__decision-note {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .calibration__decision-note {
    color: var(--color-text-muted);
  }

  .calibration__status {
    margin: 0;
    color: var(--color-success);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .calibration__status:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .calibration__footnote {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }
</style>

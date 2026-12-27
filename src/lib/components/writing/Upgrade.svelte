<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import {
    UPGRADE_CRITERIA,
    type UpgradeMetrics,
    type UpgradeState,
    type UpgradeSuggestion,
    type UpgradeView
  } from '$lib/client/upgrade';

  // H-504 · pasada de mejora (CU-44; lectura-escritura.md §4.4). Pantalla propia
  // `/app/writing/upgrade`, entrada desde H-503 o directa. Muestra 3 frases del
  // borrador con rasgo C1 + marco y un ejemplo de OTRO contenido; nunca una
  // frase reescrita del alumno. Pistas máx. 2, descartar, v2 con autosave y
  // comparación v1→v2. Sin tutor/pass/fail; sin texto del libro ni ítems/claves.
  let { view }: { view: UpgradeView } = $props();

  const c = copy.upgrade;
  const criteriaLabels = c.criteria as Record<string, string>;
  const metricLabels = c.metrics as Record<string, string>;

  const v1 = $derived(view.v1);
  const v2 = $derived(view.v2);
  const comparison = $derived(view.comparison);
  const suggestions = $derived(view.suggestions);
  // `v2` también existe con el autosave de `?/save` antes de enviar: el envío
  // se decide por el estado del servidor (`submitted`/`comparing`), nunca por
  // la mera presencia de v2_text.
  const submitted = $derived(
    view.state === 'submitted' || view.state === 'comparing'
  );
  const v1Pending = $derived(
    view.state === 'pending' ||
      (!submitted &&
        ['queued', 'running', 'pending', 'not_authorized'].includes(v1.status))
  );
  const v2Pending = $derived(
    view.state === 'comparing' ||
      (submitted &&
        v2 !== null &&
        ['queued', 'running', 'pending', 'not_authorized'].includes(v2.status))
  );
  const comparisonPending = $derived(submitted && (v2Pending || comparison === null));
  const showGenerate = $derived(
    !submitted && suggestions.length === 0 && view.state === 'ready'
  );
  const showSuggestions = $derived(
    !submitted && view.state === 'ready' && suggestions.length > 0
  );

  let generationError = $state(false);
  let localGenerating = $state(false);
  let localSubmitting = $state(false);
  let formError = $state<string | null>(null);
  let draftText = $state(untrack(() => view.v2?.text || view.v1.text));
  let attemptId = $state('');
  let saveState = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSaved = untrack(() => view.v2?.text || view.v1.text);

  const wordCount = $derived(countWords(draftText));
  const rootState = $derived<UpgradeState>(generationError ? 'error' : view.state);
  const errorText = $derived(
    formError ?? (rootState === 'error' ? c.error : null)
  );
  const lowConfidence = $derived(
    comparison?.lowConfidence === true ||
      v1.lowConfidence === true ||
      v2?.lowConfidence === true
  );
  const metricsRows = $derived.by(() => {
    const comp = comparison;
    if (!comp) return [];
    const keys: Array<keyof UpgradeMetrics> = [
      'words',
      'sentences',
      'avgSentenceLength',
      'longSentencePct',
      'contentLemmaDiversity'
    ];
    return keys.map((key) => ({
      key,
      label: metricLabels[key] ?? key,
      v1: formatMetric(key, comp.metrics.v1?.[key] ?? null),
      v2: formatMetric(key, comp.metrics.v2?.[key] ?? null)
    }));
  });

  function countWords(value: string): number {
    const trimmed = value.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }

  function formatMetric(key: keyof UpgradeMetrics, value: number | null): string {
    if (value === null) return '—';
    if (key === 'longSentencePct') return `${value}%`;
    if (key === 'avgSentenceLength') {
      return Number.isInteger(value) ? String(value) : value.toFixed(1);
    }
    if (key === 'contentLemmaDiversity') {
      return Number.isInteger(value) ? String(value) : value.toFixed(2);
    }
    return String(value);
  }

  function focusError(): void {
    void tick().then(() => document.getElementById('upgrade-error')?.focus());
  }

  function storageKey(): string {
    return `c1.upgrade.draft.${view.weekStart || 'current'}`;
  }
  function readLocal(): string {
    try {
      return window.localStorage.getItem(storageKey()) ?? '';
    } catch {
      return '';
    }
  }
  function writeLocal(value: string): void {
    try {
      if (value) window.localStorage.setItem(storageKey(), value);
      else window.localStorage.removeItem(storageKey());
    } catch {
      // sin almacenamiento local
    }
  }
  function clearLocal(): void {
    try {
      window.localStorage.removeItem(storageKey());
    } catch {
      // nada
    }
  }
  function clearTimer(): void {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
  }

  function scheduleSave(): void {
    if (submitted || view.state !== 'ready') return;
    clearTimer();
    saveState = 'saving';
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void saveDraft();
    }, 900);
  }

  async function saveDraft(force = false): Promise<void> {
    if (submitted || view.state !== 'ready' || localSubmitting) return;
    const value = draftText;
    if (!force && value === lastSaved) {
      saveState = 'saved';
      return;
    }
    if (!navigator.onLine) {
      saveState = 'error';
      return;
    }
    saveState = 'saving';
    try {
      const body = new FormData();
      body.set('text', value);
      const response = await fetch('?/save', {
        method: 'POST',
        body,
        headers: { 'x-sveltekit-action': 'true', accept: 'application/json' }
      });
      const json = (await response.json().catch(() => null)) as
        | { type?: string; data?: { saved?: boolean; wordCount?: number } | null; saved?: boolean }
        | null;
      if (!response.ok || json?.type === 'failure') throw new Error('save failed');
      const payload = json?.type === 'success' ? json.data : json;
      if (payload && payload.saved === false) throw new Error('save failed');
      lastSaved = value;
      if (draftText === value) saveState = 'saved';
      else {
        saveState = 'saving';
        scheduleSave();
      }
    } catch {
      if (draftText === value) saveState = 'error';
    }
  }

  function flushSave(): void {
    if (submitted || view.state !== 'ready') return;
    clearTimer();
    void saveDraft(true);
  }

  function onDraftInput(value: string): void {
    draftText = value;
    formError = null;
    if (submitted) return;
    writeLocal(value);
    scheduleSave();
  }

  onMount(() => {
    const local = readLocal();
    if (local && !submitted) {
      if (!navigator.onLine && local !== draftText) {
        draftText = local;
        saveState = 'error';
      } else if (!draftText.trim()) {
        draftText = local;
        if (navigator.onLine) scheduleSave();
      }
    }
    const onOnline = () => flushSave();
    window.addEventListener('online', onOnline);
    if (view.state === 'ready' && suggestions.length > 0) {
      void tick().then(() => document.getElementById('upgrade-suggestions-title')?.focus());
    }
    return () => {
      window.removeEventListener('online', onOnline);
      clearTimer();
    };
  });

  const submitGenerate: SubmitFunction = ({ cancel }) => {
    if (localGenerating || localSubmitting) {
      cancel();
      return;
    }
    formError = null;
    generationError = false;
    localGenerating = true;
    return async ({ result }) => {
      try {
        if (result.type === 'failure' || result.type === 'error') {
          generationError = true;
          focusError();
        } else {
          generationError = false;
          await goto(resolve('/app/writing/upgrade'), {
            invalidateAll: true,
            replaceState: true,
            noScroll: true
          });
          // Foco al generar: la misma ruta no remonta el componente, así que
          // `onMount` no basta; se enfoca el título de sugerencias si ya están.
          await tick();
          document.getElementById('upgrade-suggestions-title')?.focus();
        }
      } finally {
        localGenerating = false;
      }
    };
  };
  const generateForm = enhancedForm(submitGenerate);

  const submitHint: SubmitFunction = ({ cancel, formData }) => {
    if (localSubmitting || localGenerating) {
      cancel();
      return;
    }
    const rawId = formData.get('suggestionId');
    const suggestionId = typeof rawId === 'string' ? rawId : '';
    if (!suggestionId) {
      cancel();
      return;
    }
    formError = null;
    return async ({ result }) => {
      if (result.type === 'failure') {
        const data = (result.data ?? {}) as { error?: unknown };
        const code = typeof data.error === 'string' ? data.error : null;
        formError = code === 'no_more_hints' ? c.noMoreHints : c.error;
        focusError();
      } else if (result.type === 'error') {
        formError = c.error;
        focusError();
      } else {
        formError = null;
        await goto(resolve('/app/writing/upgrade'), {
          invalidateAll: true,
          replaceState: true,
          noScroll: true
        });
      }
    };
  };
  const hintForm = enhancedForm(submitHint);

  const submitDismiss: SubmitFunction = ({ cancel, formData }) => {
    if (localSubmitting || localGenerating) {
      cancel();
      return;
    }
    if (!formData.get('suggestionId')) {
      cancel();
      return;
    }
    formError = null;
    return async ({ result }) => {
      if (result.type === 'failure') {
        const data = (result.data ?? {}) as { error?: unknown };
        formError = typeof data.error === 'string' ? c.error : c.error;
        focusError();
      } else if (result.type === 'error') {
        formError = c.error;
        focusError();
      } else {
        formError = null;
        await goto(resolve('/app/writing/upgrade'), {
          invalidateAll: true,
          replaceState: true,
          noScroll: true
        });
      }
    };
  };
  const dismissForm = enhancedForm(submitDismiss);

  function submitErrorFor(code: string | null): string {
    if (code === 'too_short') return c.tooShort;
    if (code === 'invalid_v2') return c.invalidV2;
    if (code === 'no_suggestions') return c.error;
    return c.submitError;
  }

  const submitV2: SubmitFunction = ({ cancel, formData }) => {
    if (localSubmitting || localGenerating || submitted || view.state !== 'ready') {
      cancel();
      return;
    }
    if (wordCount < 180) {
      cancel();
      formError = c.tooShort;
      focusError();
      return;
    }
    if (draftText.trim() === v1.text.trim()) {
      cancel();
      formError = c.invalidV2;
      focusError();
      return;
    }
    formError = null;
    clearTimer();
    localSubmitting = true;
    if (!attemptId) attemptId = newId();
    formData.set('attemptId', attemptId);
    formData.set('text', draftText);
    return async ({ result }) => {
      try {
        if (result.type === 'failure') {
          const data = (result.data ?? {}) as { error?: unknown };
          formError = submitErrorFor(typeof data.error === 'string' ? data.error : null);
          focusError();
        } else if (result.type === 'error') {
          formError = c.submitError;
          focusError();
        } else {
          formError = null;
          clearLocal();
          await goto(resolve('/app/writing/upgrade'), {
            invalidateAll: true,
            replaceState: true,
            noScroll: true
          });
        }
      } finally {
        localSubmitting = false;
      }
    };
  };
  const v2Form = enhancedForm(submitV2);

  const submitRetry: SubmitFunction = ({ cancel, formData }) => {
    if (localSubmitting || localGenerating) {
      cancel();
      return;
    }
    formError = null;
    if (!formData.get('evaluationId')) {
      const id = v2?.evaluationId || v1.evaluationId;
      if (id) formData.set('evaluationId', id);
    }
    return async ({ result }) => {
      if (result.type === 'failure') {
        const data = (result.data ?? {}) as { error?: unknown };
        formError = typeof data.error === 'string' ? c.error : c.error;
        focusError();
      } else if (result.type === 'error') {
        formError = c.error;
        focusError();
      } else {
        formError = null;
        await goto(resolve('/app/writing/upgrade'), {
          invalidateAll: true,
          replaceState: true,
          noScroll: true
        });
      }
    };
  };
  const retryForm = enhancedForm(submitRetry);

  function newId(): string {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
    } catch {
      // sin Web Crypto
    }
    return `v2-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function showDismissed(suggestion: UpgradeSuggestion): boolean {
    return suggestion.dismissed;
  }

  function hintDisabled(suggestion: UpgradeSuggestion): boolean {
    return suggestion.hintCount >= suggestion.maxHints;
  }

  function comparisonBand(criteria: 'v1' | 'v2', criterion: string): number | null {
    const bands = comparison?.bands;
    if (!bands) return null;
    const set = bands[criteria];
    if (!set) return null;
    return set[criterion as keyof typeof set] ?? null;
  }

  function featureValue(feature: { v1: boolean | null; v2: boolean | null; pending: boolean }, key: 'v1' | 'v2'): string {
    const value = feature[key];
    if (value === null) return 'pending';
    return value ? 'true' : 'false';
  }

  function featureText(feature: { v1: boolean | null; v2: boolean | null; pending: boolean }, key: 'v1' | 'v2'): string {
    if (feature.pending && feature[key] === null) return '…';
    return feature[key] === true ? c.present : c.absent;
  }

</script>

<svelte:head>
  <title>{c.pageTitle}</title>
</svelte:head>

<AppShell variant="learner" wide="wide">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbar()}
    <Link href={resolve('/app')} standalone id="upgrade-back">{c.back}</Link>
  {/snippet}

  <div class="upgrade" id="upgrade" data-state={rootState}>
    <header class="upgrade__intro">
      <h1 id="upgrade-title" tabindex="-1">{c.title}</h1>
    </header>

    {#if errorText}
      <div class="upgrade__error" id="upgrade-error" role="alert" tabindex="-1">
        <p>{errorText}</p>
      </div>
    {/if}

    {#if v1.text}
      <section class="upgrade__section" id="upgrade-v1" aria-labelledby="upgrade-v1-title">
        <h2 class="upgrade__h2" id="upgrade-v1-title">{c.version1}</h2>
        <p class="upgrade__v1-text">{v1.text}</p>
      </section>
    {/if}

    {#if rootState === 'not_authorized'}
      <section class="upgrade__state" id="upgrade-not-authorized">
        <p>{c.notAuthorized}</p>
        <p><Link href="/account" standalone>{c.accountLink}</Link></p>
      </section>
    {:else if rootState === 'pending' || v1Pending}
      <section class="upgrade__state" id="upgrade-pending" role="status">
        <p>{c.pending}</p>
      </section>
      {#if view.retryable && !submitted}
        <form method="POST" action="?/retry-evaluation" {@attach retryForm} novalidate>
          <input type="hidden" name="evaluationId" value={v1.evaluationId} />
          <Button id="upgrade-retry-evaluation" type="submit" variant="secondary">
            {c.retry}
          </Button>
        </form>
      {/if}
    {:else if rootState === 'insufficient' || (rootState === 'error' && suggestions.length === 0)}
      {#if rootState === 'insufficient'}
        <section class="upgrade__state" id="upgrade-insufficient">
          <p>{c.insufficient}</p>
        </section>
      {/if}
      <form method="POST" action="?/generate" {@attach generateForm} novalidate>
        <Button id="upgrade-generate" type="submit" loading={localGenerating} disabled={localSubmitting}>
          {c.retry}
        </Button>
      </form>
    {:else if showSuggestions || (rootState === 'error' && suggestions.length > 0)}
      {#if suggestions.length === 0}
        <section class="upgrade__state" id="upgrade-empty" role="status">
          <p>{c.insufficient}</p>
        </section>
        <form method="POST" action="?/generate" {@attach generateForm} novalidate>
          <Button id="upgrade-generate" type="submit" loading={localGenerating} disabled={localSubmitting}>
            {c.retry}
          </Button>
        </form>
      {:else}
        <section class="upgrade__section" aria-labelledby="upgrade-suggestions-title">
          <h2 class="upgrade__h2" id="upgrade-suggestions-title" tabindex="-1">
            {c.threeSentences}
          </h2>
          <div class="upgrade__suggestions" id="upgrade-suggestions">
            {#each suggestions as suggestion (suggestion.id)}
              <article
                class="upgrade__suggestion"
                data-suggestion-id={suggestion.id}
                data-dismissed={suggestion.dismissed ? 'true' : 'false'}
                id={`upgrade-suggestion-${suggestion.id}`}
                aria-labelledby={`upgrade-sentence-${suggestion.id}`}
              >
                <h3 class="upgrade__sentence" id={`upgrade-sentence-${suggestion.id}`}>
                  {suggestion.sentence}
                </h3>

                <p class="upgrade__feature" id={`upgrade-feature-${suggestion.id}`}>
                  <span class="upgrade__feature-name">{suggestion.feature.name}</span>
                  {#if suggestion.feature.frame}
                    <span class="upgrade__frame"> · {c.frame}: {suggestion.feature.frame}</span>
                  {/if}
                </p>

                {#if suggestion.example}
                  <p class="upgrade__example" id={`upgrade-example-${suggestion.id}`}>
                    {c.example}: {suggestion.example}
                  </p>
                {/if}

                {#if suggestion.why}
                  <p class="upgrade__why">
                    <strong>{c.why}:</strong> {suggestion.why}
                  </p>
                {/if}
                {#if suggestion.hint}
                  <p class="upgrade__hint-text">{suggestion.hint}</p>
                {/if}

                {#if suggestion.hints.length > 0}
                  <ul class="upgrade__hint-list" id={`upgrade-hints-${suggestion.id}`}>
                    {#each suggestion.hints as hint, index (index)}
                      <li class="upgrade__hint-item">
                        <p>{hint.text}</p>
                        {#if hint.example}
                          <p class="upgrade__hint-example">{c.example}: {hint.example}</p>
                        {/if}
                      </li>
                    {/each}
                  </ul>
                {/if}

                {#if showDismissed(suggestion)}
                  <p class="upgrade__dismissed" id={`upgrade-dismissed-${suggestion.id}`}>
                    {c.dismissed}
                  </p>
                {:else}
                  <p class="upgrade__hint-count" id={`upgrade-hint-count-${suggestion.id}`}>
                    {formatMessage(c.hintCount, {
                      n: suggestion.hintCount,
                      max: suggestion.maxHints
                    })}
                  </p>
                  {#if hintDisabled(suggestion)}
                    <p class="upgrade__no-more" id={`upgrade-no-more-hints-${suggestion.id}`}>
                      {c.noMoreHints}
                    </p>
                  {/if}
                  <div class="upgrade__suggestion-actions">
                    <form
                      method="POST"
                      action="?/hint"
                      {@attach hintForm}
                      novalidate
                      class="upgrade__hint-form"
                    >
                      <input type="hidden" name="suggestionId" value={suggestion.id} />
                      <Button
                        id={`upgrade-hint-${suggestion.id}`}
                        type="submit"
                        variant="secondary"
                        disabled={hintDisabled(suggestion) || localSubmitting || localGenerating}
                      >
                        {c.hint}
                      </Button>
                    </form>
                    <form method="POST" action="?/dismiss" {@attach dismissForm} novalidate>
                      <input type="hidden" name="suggestionId" value={suggestion.id} />
                      <Button
                        id={`upgrade-dismiss-${suggestion.id}`}
                        type="submit"
                        variant="ghost"
                        disabled={localSubmitting || localGenerating}
                      >
                        {c.dismiss}
                      </Button>
                    </form>
                  </div>
                {/if}
              </article>
            {/each}
          </div>
        </section>

        <form
          class="upgrade__form"
          id="upgrade-form"
          method="POST"
          action="?/submit-v2"
          {@attach v2Form}
          novalidate
        >
          <input type="hidden" name="attemptId" value={attemptId} />
          <div class="upgrade__editor">
            <label class="upgrade__label" for="upgrade-draft">{c.writeNew}</label>
            <textarea
              id="upgrade-draft"
              class="upgrade__textarea"
              name="text"
              rows="12"
              spellcheck="true"
              aria-describedby="upgrade-wordcount"
              value={draftText}
              oninput={(event) => {
                onDraftInput(event.currentTarget.value);
              }}
            ></textarea>
            <div class="upgrade__meta">
              <p class="upgrade__wordcount" id="upgrade-wordcount" aria-live="polite">
                {formatMessage(c.wordCount, { n: wordCount })}
              </p>
              <p
                class="upgrade__save"
                id="upgrade-save"
                role="status"
                aria-live="polite"
                data-save-state={saveState}
              >
                {saveState === 'saving'
                  ? c.saving
                  : saveState === 'error'
                    ? c.saveError
                    : saveState === 'saved'
                      ? c.saved
                      : ''}
              </p>
            </div>
          </div>
          <div class="upgrade__actions">
            <Button id="upgrade-submit" type="submit" loading={localSubmitting}>
              {c.submit}
            </Button>
            {#if saveState === 'error'}
              <Button
                id="upgrade-retry-save"
                type="button"
                variant="ghost"
                disabled={localSubmitting}
                onclick={() => {
                  saveState = 'saving';
                  flushSave();
                }}
              >
                {c.retry}
              </Button>
            {/if}
          </div>
        </form>
      {/if}
    {:else if submitted}
      {#if v2?.text}
        <section class="upgrade__section" id="upgrade-v2" aria-labelledby="upgrade-v2-title">
          <h2 class="upgrade__h2" id="upgrade-v2-title">{c.version2}</h2>
          <p class="upgrade__v2-text">{v2.text}</p>
        </section>
      {/if}

      {#if comparisonPending || v2Pending}
        <section class="upgrade__state" id="upgrade-pending" role="status">
          <p>{c.comparisonPending}</p>
        </section>
        {#if view.retryable && v2Pending}
          <form method="POST" action="?/retry-evaluation" {@attach retryForm} novalidate>
            <input type="hidden" name="evaluationId" value={v2?.evaluationId || ''} />
            <Button id="upgrade-retry-evaluation" type="submit" variant="secondary">
              {c.retry}
            </Button>
          </form>
        {/if}
      {/if}

      {#if comparison}
        <section class="upgrade__section" id="upgrade-comparison" aria-labelledby="upgrade-comparison-title">
          <h2 class="upgrade__h2" id="upgrade-comparison-title">{c.comparisonTitle}</h2>

          {#if lowConfidence}
            <p class="upgrade__low" id="upgrade-low-confidence">{c.lowConfidence}</p>
          {/if}
          <p class="upgrade__ai-label" id="upgrade-ai-label">{c.aiLabel}</p>

          <div class="upgrade__compare-block" id="upgrade-target-features">
            <h3 class="upgrade__h3">{c.targetStructures}</h3>
            <ul class="upgrade__feature-list">
              {#each comparison.targetFeatures as feature (feature.code)}
                <li
                  class="upgrade__feature-row"
                  data-feature-code={feature.code}
                  data-v1={featureValue(feature, 'v1')}
                  data-v2={featureValue(feature, 'v2')}
                  data-pending={feature.pending ? 'true' : 'false'}
                >
                  <span class="upgrade__feature-row-name">{feature.name}</span>
                  <span class="upgrade__feature-row-values">
                    {c.version1}: {featureText(feature, 'v1')} · {c.version2}: {featureText(feature, 'v2')}
                  </span>
                </li>
              {/each}
            </ul>
          </div>

          <div class="upgrade__compare-block" id="upgrade-metrics">
            <h3 class="upgrade__h3">{c.complexity}</h3>
            <table class="upgrade__table">
              <thead>
                <tr>
                  <th scope="col"><span class="visually-hidden">{c.complexity}</span></th>
                  <th scope="col">{c.version1}</th>
                  <th scope="col">{c.version2}</th>
                </tr>
              </thead>
              <tbody>
                {#each metricsRows as row (row.key)}
                  <tr data-metric={row.key} data-v1={row.v1} data-v2={row.v2}>
                    <th scope="row">{row.label}</th>
                    <td>{row.v1}</td>
                    <td>{row.v2}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>

          <div class="upgrade__compare-block" id="upgrade-bands">
            <h3 class="upgrade__h3">{c.bands}</h3>
            <ul class="upgrade__band-list">
              {#each UPGRADE_CRITERIA as criterion (criterion)}
                <li
                  class="upgrade__band-row"
                  data-criterion={criterion}
                  data-v1-band={comparisonBand('v1', criterion) !== null ? String(comparisonBand('v1', criterion)) : undefined}
                  data-v2-band={comparisonBand('v2', criterion) !== null ? String(comparisonBand('v2', criterion)) : undefined}
                >
                  <span class="upgrade__band-name">{criteriaLabels[criterion] ?? criterion}</span>
                  <span class="upgrade__band-values">
                    {c.version1}: <strong>{comparisonBand('v1', criterion) ?? '—'}</strong>
                    · {c.version2}: <strong>{comparisonBand('v2', criterion) ?? '—'}</strong>
                  </span>
                </li>
              {/each}
            </ul>
          </div>
        </section>
      {/if}
    {:else if showGenerate}
      <form method="POST" action="?/generate" {@attach generateForm} novalidate>
        <Button id="upgrade-generate" type="submit" loading={localGenerating} disabled={localSubmitting}>
          {c.getSuggestions}
        </Button>
      </form>
    {/if}
  </div>
</AppShell>

<style>
  .upgrade {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .upgrade__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .upgrade h1 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .upgrade h1:focus-visible,
  .upgrade__h2:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .upgrade__error,
  .upgrade__state {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    margin: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .upgrade__error {
    border-color: var(--color-danger);
    background: var(--color-bg);
    color: var(--color-danger);
  }

  .upgrade__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .upgrade__error p,
  .upgrade__state p {
    margin: 0;
  }

  .upgrade__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .upgrade__h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .upgrade__h3 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .upgrade__v1-text,
  .upgrade__v2-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .upgrade__v1-text {
    color: var(--color-text-muted);
  }

  .upgrade__suggestions {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .upgrade__suggestion {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  /* Una sugerencia descartada se marca con borde discontinuo y el texto
     "Dismissed"; no se baja la opacidad para no reducir el contraste de
     ejemplos/pistas por debajo de 4.5:1. */
  .upgrade__suggestion[data-dismissed='true'] {
    border-style: dashed;
  }

  .upgrade__sentence {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .upgrade__feature,
  .upgrade__example,
  .upgrade__why,
  .upgrade__hint-text,
  .upgrade__hint-example {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .upgrade__feature-name {
    font-weight: var(--font-weight-semibold);
  }

  .upgrade__frame,
  .upgrade__example,
  .upgrade__hint-example {
    color: var(--color-text-muted);
  }

  .upgrade__hint-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .upgrade__hint-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-inline-size: 0;
    padding: var(--space-2);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-sm);
    background: var(--color-bg);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .upgrade__hint-item p {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .upgrade__hint-count,
  .upgrade__no-more,
  .upgrade__dismissed {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .upgrade__suggestion-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .upgrade__hint-form {
    display: contents;
  }

  .upgrade__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .upgrade__editor {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .upgrade__label {
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .upgrade__textarea {
    inline-size: 100%;
    min-block-size: 16rem;
    padding: var(--space-3);
    border: var(--border-width-strong) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    resize: vertical;
  }

  .upgrade__textarea:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .upgrade__meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    align-items: baseline;
    min-inline-size: 0;
  }

  .upgrade__wordcount,
  .upgrade__save {
    margin: 0;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .upgrade__wordcount {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
    font-variant-numeric: tabular-nums;
  }

  .upgrade__save {
    color: var(--color-text-muted);
  }

  .upgrade__save[data-save-state='error'] {
    color: var(--color-danger);
  }

  .upgrade__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .upgrade__low {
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

  .upgrade__ai-label {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .upgrade__compare-block {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding-block-start: var(--space-2);
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .upgrade__feature-list,
  .upgrade__band-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .upgrade__feature-row,
  .upgrade__band-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-2);
    align-items: baseline;
    justify-content: space-between;
    min-inline-size: 0;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .upgrade__feature-row-name,
  .upgrade__band-name {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
    overflow-wrap: anywhere;
  }

  .upgrade__feature-row-values,
  .upgrade__band-values {
    color: var(--color-text-muted);
    overflow-wrap: anywhere;
  }

  .upgrade__table {
    inline-size: 100%;
    border-collapse: collapse;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .upgrade__table th,
  .upgrade__table td {
    padding: var(--space-2);
    border-block-end: var(--border-width) solid var(--color-border);
    text-align: start;
    vertical-align: top;
    overflow-wrap: anywhere;
  }

  .upgrade__table thead th {
    color: var(--color-text-muted);
    font-weight: var(--font-weight-semibold);
  }

  .upgrade__table tbody th {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
  }

  .upgrade__table td {
    color: var(--color-text);
    font-variant-numeric: tabular-nums;
  }
</style>

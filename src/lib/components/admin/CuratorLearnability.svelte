<script lang="ts">
  import { resolve } from '$app/paths';
  import { copy, formatMessage } from '$lib/i18n';

  // H-614 · CuratorLearnability (`/admin/content`). Muestra la evidencia
  // agregada de todos los aprendices (solo cifras; nunca textos ni PII), la
  // etiqueta vigente con autor/fecha/motivo y el formulario de cambio con
  // motivo obligatorio. La regla asigna por `system`; el curador puede
  // cambiarla (autor admin). Solo afecta a siembras futuras.
  type Label = 'directional' | 'aspectual' | 'idiomatic';

  interface EvidenceView {
    students: number;
    productiveAttempts: number;
    firstTrySuccesses: number;
    firstTrySuccessPct: string;
    itemsReachedWithCue: number;
    reviewsToWithCueTotal: number;
    avgReviewsToWithCue: string;
  }

  interface SenseView {
    senseId: string;
    rank: number;
    sense: number;
    band: number;
    verb: string;
    definition: string;
    learnability: Label | null;
    authorKind: 'system' | 'admin' | null;
    setAt: string | null;
    reason: string | null;
    evidence: EvidenceView | null;
    suggestion: { learnability: Label; reason: string } | null;
  }

  interface View {
    senses: SenseView[];
    selected: SenseView | null;
    selectedEvidence: EvidenceView | null;
    selectedSuggestion: { learnability: Label; reason: string } | null;
    bandAverage: {
      firstTrySuccessPct: string;
      avgReviewsToWithCue: string;
      productiveAttempts: number;
    } | null;
  }

  let {
    view,
    formError = null,
    saved = false,
    recalculated = false
  }: {
    view: View;
    formError?: 'invalid_input' | 'not_found' | null;
    saved?: boolean;
    recalculated?: boolean;
  } = $props();

  const c = copy.admin.learnability;
  const labels: readonly Label[] = ['directional', 'aspectual', 'idiomatic'];

  const selected = $derived(view.selected);
  const evidence = $derived(view.selectedEvidence);
  const suggestion = $derived(view.selectedSuggestion);
  const bandAverage = $derived(view.bandAverage);

  let chosen = $state<Label>('directional');
  let reason = $state('');

  // Al cambiar de acepción se precarga la etiqueta vigente (o la sugerida) y se
  // limpia el motivo; el usuario puede cambiarla y escribir el motivo.
  $effect(() => {
    chosen = selected?.learnability ?? suggestion?.learnability ?? 'directional';
    reason = '';
  });

  const currentAuthorText = $derived(
    selected?.learnability === null || selected === null
      ? ''
      : selected.authorKind === 'system'
        ? c.setBySystem
        : c.setByCurator
  );
  const currentDate = $derived(selected?.setAt ? selected.setAt.slice(0, 10) : '');
  const errorText = $derived(
    formError === 'not_found'
      ? c.notFound
      : formError === 'invalid_input'
        ? c.invalid
        : null
  );
</script>

<div class="learnability">
  <header class="learnability__header">
    <p class="learnability__eyebrow">Admin · Content</p>
    <h1>{c.title}</h1>
    <p class="learnability__intro">{c.intro}</p>
    <p class="learnability__future">{c.onlyFuture}</p>
    {#if saved}
      <p class="learnability__notice" role="status">{c.saved}</p>
    {/if}
    {#if recalculated}
      <p class="learnability__notice" role="status">{c.ruleRun}</p>
    {/if}
    {#if errorText}
      <p class="learnability__error" role="alert">{errorText}</p>
    {/if}
  </header>

  <div class="learnability__grid">
    <section class="learnability__card learnability__list" aria-labelledby="learnability-list-title">
      <h2 id="learnability-list-title">{c.listTitle}</h2>
      {#if view.senses.length === 0}
        <p class="learnability__muted">{c.empty}</p>
      {:else}
        <p class="learnability__muted">{c.chooseHint}</p>
        <nav aria-label={c.listLabel}>
          <ul class="learnability__items">
            {#each view.senses as sense (sense.senseId)}
              <li>
                <!-- El href sale de resolve(); el lint no lo detecta con query. -->
                <!-- eslint-disable svelte/no-navigation-without-resolve -->
                <a
                  class={`learnability__item${selected?.senseId === sense.senseId ? ' learnability__item--active' : ''}`}
                  href={`${resolve('/admin/content')}?sense=${sense.senseId}`}
                  aria-current={selected?.senseId === sense.senseId ? 'page' : undefined}
                >
                  <span class="learnability__item-main">
                    <span class="learnability__item-verb">{sense.verb}</span>
                    <span class="learnability__item-meta">band {sense.band} · sense {sense.sense}</span>
                  </span>
                  <span class="learnability__item-label">
                    {sense.learnability ? c.labels[sense.learnability] : c.unset}
                  </span>
                </a>
                <!-- eslint-enable svelte/no-navigation-without-resolve -->
              </li>
            {/each}
          </ul>
        </nav>
      {/if}
    </section>

    <section class="learnability__detail" aria-labelledby={selected ? 'learnability-sense-title' : undefined}>
      {#if selected}
        <div class="learnability__card learnability__evidence">
          <p class="learnability__eyebrow">
            Admin · Content · PHaVE band {selected.band} · {selected.verb} sense {selected.sense}
          </p>
          <h2 id="learnability-sense-title">{selected.verb}</h2>
          <p class="learnability__definition">{selected.definition}</p>

          <div class="learnability__current">
            <h3>{c.currentTitle}</h3>
            {#if selected.learnability}
              <p class="learnability__current-label">{c.labels[selected.learnability]}</p>
              <p class="learnability__meta">
                {currentAuthorText}{#if currentDate}
                  · {formatMessage(c.setAt, { date: currentDate })}{/if}
              </p>
              {#if selected.reason}
                <p class="learnability__meta">{c.storedReason}: {selected.reason}</p>
              {:else}
                <p class="learnability__meta">{c.noReason}</p>
              {/if}
            {:else}
              <p class="learnability__current-label">{c.unset}</p>
            {/if}
          </div>

          {#if suggestion}
            <div class="learnability__suggestion">
              <p>
                <strong>
                  {formatMessage(c.suggested, { label: c.labels[suggestion.learnability] })}
                </strong>
              </p>
              <p class="learnability__meta">{suggestion.reason}</p>
            </div>
          {/if}

          <h3>{c.evidenceTitle}</h3>
          {#if evidence}
            <table class="learnability__table">
              <thead>
                <tr>
                  <th scope="col">{c.students}</th>
                  <th scope="col">{c.attempts}</th>
                  <th scope="col">{c.firstTry}</th>
                  <th scope="col">{c.reviews}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{evidence.students}</td>
                  <td>{evidence.productiveAttempts}</td>
                  <td>{evidence.firstTrySuccessPct}</td>
                  <td>{evidence.avgReviewsToWithCue}</td>
                </tr>
              </tbody>
            </table>
            {#if bandAverage}
              <p class="learnability__meta">
                {formatMessage(c.bandAverage, {
                  firstTry: bandAverage.firstTrySuccessPct,
                  reviews: bandAverage.avgReviewsToWithCue
                })}
              </p>
            {/if}
          {:else}
            <p class="learnability__muted">{c.noEvidence}</p>
          {/if}
          <p class="learnability__meta">{c.aggregated}</p>

          <fieldset class="learnability__form">
            <legend>{c.formTitle}</legend>
            {#if formError === 'invalid_input'}
              <p class="learnability__error" role="alert">{c.invalid}</p>
            {/if}
            <form method="POST" action="?/learnability">
              <input type="hidden" name="senseId" value={selected.senseId} />
              <div class="learnability__options">
                {#each labels as label (label)}
                  <label class="learnability__option">
                    <input type="radio" name="learnability" value={label} bind:group={chosen} />
                    <span>
                      <strong>{c.labels[label]}</strong>
                      <span class="learnability__hint">{c.hints[label]}</span>
                    </span>
                  </label>
                {/each}
              </div>
              <label class="learnability__reason-label" for="learnability-reason">
                {c.reasonLabel}
              </label>
              <textarea
                id="learnability-reason"
                name="reason"
                rows="3"
                maxlength="500"
                required
                bind:value={reason}
                aria-describedby="learnability-reason-hint"
              ></textarea>
              <p id="learnability-reason-hint" class="learnability__meta">{c.reasonHint}</p>
              <button class="learnability__save" type="submit">{c.save}</button>
            </form>
          </fieldset>
        </div>
      {:else}
        <div class="learnability__card">
          <p class="learnability__muted">{c.empty}</p>
        </div>
      {/if}

      <div class="learnability__card learnability__rule">
        <h2>{c.ruleLabel}</h2>
        <p class="learnability__meta">{c.ruleHelp}</p>
        <form method="POST" action="?/recalculate">
          <button class="learnability__rule-button" type="submit">{c.ruleButton}</button>
        </form>
      </div>
    </section>
  </div>
</div>

<style>
  .learnability {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
    color: var(--color-text);
  }

  .learnability__header h1 {
    margin: var(--space-1) 0 0;
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
  }

  .learnability__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
  }

  .learnability__intro,
  .learnability__future,
  .learnability__muted,
  .learnability__meta,
  .learnability__hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .learnability__intro {
    margin-block-start: var(--space-2);
  }

  .learnability__future {
    margin-block-start: var(--space-1);
  }

  .learnability__notice {
    margin: var(--space-2) 0 0;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    font-size: var(--text-sm);
  }

  .learnability__error {
    margin: var(--space-2) 0 0;
    color: var(--color-danger);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .learnability__grid {
    display: grid;
    gap: var(--space-4);
    align-items: start;
    min-inline-size: 0;
  }

  @media (min-width: 64rem) {
    .learnability__grid {
      grid-template-columns: minmax(16rem, 1fr) minmax(0, 2fr);
    }
  }

  .learnability__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .learnability__card h2,
  .learnability__card h3 {
    margin: 0;
    font-size: var(--text-lg);
    line-height: var(--leading-snug);
  }

  .learnability__list {
    min-inline-size: 0;
  }

  .learnability__items {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    max-block-size: 32rem;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }

  .learnability__item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    color: var(--color-text);
    text-decoration: none;
  }

  .learnability__item:hover {
    background: var(--color-surface-alt);
  }

  .learnability__item--active {
    background: var(--color-surface-alt);
    outline: var(--border-width) solid var(--color-primary-strong);
  }

  .learnability__item-main {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .learnability__item-verb {
    font-weight: var(--font-weight-semibold);
  }

  .learnability__item-meta {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
  }

  .learnability__item-label {
    flex: 0 0 auto;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
  }

  .learnability__detail {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .learnability__definition {
    margin: 0;
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
  }

  .learnability__current,
  .learnability__suggestion {
    padding-block: var(--space-2);
    border-block: var(--border-width) solid var(--color-border);
  }

  .learnability__current-label {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: var(--font-weight-bold);
  }

  .learnability__suggestion p {
    margin: 0 0 var(--space-1);
    font-size: var(--text-sm);
  }

  .learnability__table {
    inline-size: 100%;
    border-collapse: collapse;
    font-size: var(--text-sm);
  }

  .learnability__table th,
  .learnability__table td {
    padding: var(--space-2) var(--space-2) var(--space-2) 0;
    border-block-end: var(--border-width) solid var(--color-border);
    text-align: start;
    vertical-align: top;
  }

  .learnability__table th {
    color: var(--color-text-muted);
    font-weight: var(--font-weight-semibold);
  }

  .learnability__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .learnability__form legend {
    margin-block-end: var(--space-2);
    padding: 0;
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
  }

  .learnability__form form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .learnability__options {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .learnability__option {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    cursor: pointer;
  }

  .learnability__option input {
    inline-size: 1.25rem;
    block-size: 1.25rem;
    margin-block-start: 0.15rem;
    flex: 0 0 auto;
    accent-color: var(--color-primary-strong);
  }

  .learnability__hint {
    display: block;
  }

  .learnability__reason-label {
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .learnability__form textarea {
    inline-size: 100%;
    min-block-size: var(--target-min);
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-md);
  }

  .learnability__save,
  .learnability__rule-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-block-size: var(--target-min);
    padding: var(--space-2) var(--space-4);
    border: 0;
    border-radius: var(--radius-md);
    background: var(--color-primary-strong);
    color: var(--color-bg);
    font: inherit;
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    cursor: pointer;
  }

  .learnability__rule-button {
    background: var(--color-surface-alt);
    color: var(--color-text);
    border: var(--border-width) solid var(--color-border);
  }

  .learnability__save:hover,
  .learnability__rule-button:hover {
    filter: brightness(0.96);
  }

  .learnability__rule {
    gap: var(--space-3);
  }

  .learnability__rule h2 {
    font-size: var(--text-md);
  }
</style>

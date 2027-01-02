<script lang="ts">
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import WriteSteps from './WriteSteps.svelte';
  import WritingGuide from './WritingGuide.svelte';
  import type {
    WritingPlanChunk,
    WritingPlanParagraph,
    WritingPlanTemplate,
    WritingPlanView
  } from '$lib/client/writing-plan';

  // H-502 · Planificar antes de escribir (CU-15b; lectura-escritura.md §4.1).
  // Pantalla propia `/app/writing/plan`; no toca `/app/writing` (H-411) ni
  // `/app/placement/writing` (H-402). Una plantilla del género, 2–3 marcos
  // C-07 del repertorio propio (máx. 6) y una estructura C1 que encaja en el
  // registro de la plantilla. Sin LLM, sin texto del alumno y sin auto-guardado.
  let { plan }: { plan: WritingPlanView } = $props();

  const c = copy.writingPlan;
  const cw = copy.write;

  function humanize(value: string): string {
    const cleaned = value.replace(/[_-]+/g, ' ').trim();
    if (!cleaned) return '';
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }

  function clearError(): void {
    error = null;
  }

  function initialChunks(): string[] {
    const saved = plan.savedPlan?.chunkIds ?? [];
    return saved.filter((id) => plan.chunks.some((chunk) => chunk.id === id));
  }

  function initialStructure(): string {
    const saved = plan.savedPlan?.structureId ?? '';
    return plan.templates.some((template) => template.id === saved) ? saved : '';
  }

  function initialC1(): string {
    const saved = plan.savedPlan?.c1?.code ?? '';
    if (!saved) return '';
    const template = plan.templates.find((entry) => entry.id === initialStructure());
    return template?.c1Structures.some((entry) => entry.code === saved) ? saved : '';
  }

  let structureId = $state(initialStructure());
  let selectedChunkIds = $state<string[]>(initialChunks());
  let c1Code = $state(initialC1());
  let error = $state<string | null>(null);
  let saving = $state(false);
  let skipping = $state(false);
  let skipOpen = $state(false);

  const activeTemplate = $derived<WritingPlanTemplate | null>(
    plan.templates.find((template) => template.id === structureId) ?? null
  );
  const paragraphs = $derived<WritingPlanParagraph[]>(activeTemplate?.paragraphs ?? []);
  const c1Options = $derived(activeTemplate?.c1Structures ?? []);
  const minChunks = $derived(plan.requiredChunks.min);
  const maxChunks = $derived(plan.requiredChunks.max);
  const selectedCount = $derived(selectedChunkIds.length);
  const notEnoughChunks = $derived(plan.chunks.length < minChunks);
  const saved = $derived(plan.saved && plan.savedPlan !== null);
  const rootState = $derived(error ? 'error' : saved ? 'saved' : 'plan');
  const c1Value = $derived(
    c1Code && c1Options.some((entry) => entry.code === c1Code) ? c1Code : ''
  );
  const chunkRows = $derived(
    plan.chunks.map((chunk) => ({
      chunk,
      checked: selectedChunkIds.includes(chunk.id)
    }))
  );

  function focusError(): void {
    void tick().then(() => document.getElementById('writing-plan-error')?.focus());
  }

  function showError(message: string): void {
    error = message;
    focusError();
  }

  function chooseStructure(id: string): void {
    structureId = id;
    const template = plan.templates.find((entry) => entry.id === id);
    if (!template || !template.c1Structures.some((entry) => entry.code === c1Code)) {
      c1Code = '';
    }
    clearError();
  }

  function toggleChunk(chunk: WritingPlanChunk, checked: boolean): void {
    if (checked) {
      if (selectedChunkIds.includes(chunk.id)) return;
      if (selectedChunkIds.length >= maxChunks) return;
      selectedChunkIds = [...selectedChunkIds, chunk.id];
    } else {
      selectedChunkIds = selectedChunkIds.filter((id) => id !== chunk.id);
    }
    clearError();
  }

  function chooseC1(code: string): void {
    c1Code = code;
    clearError();
  }

  function openSkip(): void {
    clearError();
    skipOpen = true;
    void tick().then(() => document.getElementById('writing-plan-skip-confirm')?.focus());
  }

  function closeSkip(): void {
    skipOpen = false;
    void tick().then(() => document.getElementById('writing-plan-skip')?.focus());
  }

  function validate(): string | null {
    if (!structureId || !plan.templates.some((template) => template.id === structureId)) {
      return c.errors.structure;
    }
    if (
      selectedChunkIds.length < minChunks ||
      selectedChunkIds.length > maxChunks ||
      selectedChunkIds.some((id) => !plan.chunks.some((chunk) => chunk.id === id))
    ) {
      return c.errors.chunks;
    }
    if (c1Options.length > 0 && !c1Options.some((entry) => entry.code === c1Value)) {
      return c.errors.c1;
    }
    return null;
  }

  function saveErrorFor(code: string | null): string {
    switch (code) {
      case 'invalid_structure':
        return c.errors.structure;
      case 'invalid_chunks':
      case 'not_enough_chunks':
        return c.errors.chunks;
      case 'invalid_c1':
        return c.errors.c1;
      default:
        return c.errors.save;
    }
  }

  const submitSave: SubmitFunction = ({ cancel, formData }) => {
    if (saving || skipping || notEnoughChunks) {
      cancel();
      return;
    }
    const validation = validate();
    if (validation) {
      cancel();
      showError(validation);
      return;
    }
    error = null;
    saving = true;
    // Los controles reales ya envían los valores; se refuerzan desde el estado
    // para que un cambio de plantilla/C1 no deje datos obsoletos.
    formData.set('structureId', structureId);
    formData.delete('chunkIds');
    for (const id of selectedChunkIds) formData.append('chunkIds', id);
    if (c1Value) formData.set('c1Code', c1Value);
    else formData.delete('c1Code');
    return async ({ result }) => {
      try {
        if (result.type === 'failure') {
          const data = (result.data ?? {}) as { error?: unknown };
          showError(saveErrorFor(typeof data.error === 'string' ? data.error : null));
        } else if (result.type === 'error') {
          showError(c.errors.save);
        } else {
          error = null;
          await goto(resolve('/app/writing/plan'), {
            invalidateAll: true,
            replaceState: true,
            noScroll: true
          });
        }
      } finally {
        saving = false;
      }
    };
  };
  const saveForm = enhancedForm(submitSave);

  const submitSkip: SubmitFunction = ({ cancel, formData }) => {
    if (skipping || saving) {
      cancel();
      return;
    }
    error = null;
    skipping = true;
    formData.set('confirmed', 'true');
    return async ({ result }) => {
      try {
        if (result.type === 'failure') {
          const data = (result.data ?? {}) as { error?: unknown };
          showError(c.errors.skip);
          void data;
        } else if (result.type === 'error') {
          showError(c.errors.skip);
        } else {
          error = null;
          skipOpen = false;
          // 56 · tras saltar se sigue en el paso 3 (escribir), no en Today.
          await goto(resolve('/app/writing/creative'), {
            invalidateAll: true,
            replaceState: true,
            noScroll: true
          });
        }
      } finally {
        skipping = false;
      }
    };
  };
  const skipForm = enhancedForm(submitSkip);
</script>

<svelte:window
  onkeydown={(event: KeyboardEvent) => {
    if (skipOpen && event.key === 'Escape') {
      event.preventDefault();
      closeSkip();
    }
  }}
/>

<svelte:head>
  <title>{c.pageTitle}</title>
</svelte:head>

<AppShell variant="learner" wide="full">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbar()}
    <Link href={resolve('/app')} standalone id="writing-plan-back">{c.back}</Link>
  {/snippet}

  <div
    id="write"
    data-step="2"
    data-has-plan={plan.savedPlan ? 'true' : 'false'}
    data-plan-skipped={plan.skipped ? 'true' : 'false'}
    data-guide-open="true"
  >
  <div
    class="writing-plan"
    id="writing-plan"
    data-state={rootState}
    data-genre={plan.genre}
  >
    <header class="writing-plan__intro">
      <h1 id="writing-plan-title" tabindex="-1">{c.title}</h1>
      <p class="writing-plan__genre" id="writing-plan-genre">
        {formatMessage(c.genre, { genre: plan.genreLabel })}
      </p>
    </header>

    <WriteSteps step={2} />
    <div class="writing-plan__step" id="write-step-2">
      <p class="writing-plan__step-note" id="write-step-2-note">{cw.step2.note}</p>

    {#if error}
      <div class="writing-plan__error" id="writing-plan-error" role="alert" tabindex="-1">
        <p>{error}</p>
      </div>
    {/if}
    {#if saved}
      <p class="writing-plan__status" id="writing-plan-status" role="status">
        {c.saved}
      </p>
      <div class="writing-plan__continue">
        <LinkButton id="write-continue" href={resolve('/app/writing/creative')} variant="primary" fullWidth>
          {cw.step2.continue}
        </LinkButton>
      </div>
    {/if}

    <div class="writing-plan__layout">
    <form
      class="writing-plan__form"
      id="writing-plan-form"
      method="POST"
      action="?/save"
      {@attach saveForm}
      novalidate
    >
      <fieldset class="writing-plan__section" id="writing-plan-structure">
        <legend class="writing-plan__legend">{c.chooseStructure}</legend>
        <div class="writing-plan__options">
          {#each plan.templates as template (template.id)}
            <label class="writing-plan__option" for={`writing-plan-structure-${template.id}`}>
              <input
                class="writing-plan__radio"
                type="radio"
                id={`writing-plan-structure-${template.id}`}
                name="structureId"
                value={template.id}
                data-structure-id={template.id}
                checked={structureId === template.id}
                onchange={() => chooseStructure(template.id)}
              />
              <span class="writing-plan__option-label">{template.label}</span>
            </label>
          {/each}
        </div>

        {#if activeTemplate}
          <div class="writing-plan__paragraphs" id="writing-plan-paragraphs">
            <h2 class="writing-plan__subhead">{c.paragraphsLabel}</h2>
            <ol class="writing-plan__paragraph-list">
              {#each paragraphs as paragraph, index (index)}
                <li
                  class="writing-plan__paragraph"
                  data-paragraph={paragraph.function}
                  id={`writing-plan-paragraph-${index + 1}`}
                >
                  <p class="writing-plan__paragraph-function">
                    {index + 1} · {humanize(paragraph.function)}
                  </p>
                  <p class="writing-plan__paragraph-guide">{paragraph.guide}</p>
                </li>
              {/each}
            </ol>
          </div>
        {/if}
      </fieldset>

      <fieldset class="writing-plan__section" id="writing-plan-chunks">
        <legend class="writing-plan__legend">{c.chooseChunks}</legend>
        {#if notEnoughChunks}
          <p class="writing-plan__empty" id="writing-plan-chunks-empty">
            {c.notEnoughChunks}
          </p>
        {:else}
          <p
            class="writing-plan__count"
            id="writing-plan-chunk-count"
            aria-live="polite"
            data-count={selectedCount}
          >
            {formatMessage(c.chunkCount, {
              n: selectedCount,
              min: minChunks,
              max: maxChunks
            })}
          </p>
          <ul class="writing-plan__chunk-list">
            {#each chunkRows as row (row.chunk.id)}
              <li class="writing-plan__chunk">
                <label class="writing-plan__chunk-option" for={`writing-plan-chunk-${row.chunk.id}`}>
                  <input
                    class="writing-plan__checkbox"
                    type="checkbox"
                    id={`writing-plan-chunk-${row.chunk.id}`}
                    name="chunkIds"
                    value={row.chunk.id}
                    data-chunk-id={row.chunk.id}
                    checked={row.checked}
                    disabled={!row.checked && selectedCount >= maxChunks}
                    onchange={(event) => toggleChunk(row.chunk, event.currentTarget.checked)}
                  />
                  <span class="writing-plan__chunk-body">
                    <span class="writing-plan__chunk-frame">{row.chunk.frame}</span>
                    <span class="writing-plan__chunk-meta">
                      <span>{c.function}: {humanize(row.chunk.function)}</span>
                      {#if row.chunk.register.length > 0}
                        <span>· {c.register}: {row.chunk.register.join(' / ')}</span>
                      {/if}
                    </span>
                    {#if row.chunk.meaning}
                      <span class="writing-plan__chunk-meaning">{row.chunk.meaning}</span>
                    {/if}
                  </span>
                </label>
              </li>
            {/each}
          </ul>
        {/if}
      </fieldset>

      {#if activeTemplate}
        <fieldset class="writing-plan__section" id="writing-plan-c1">
          <legend class="writing-plan__legend">{c.chooseC1}</legend>
          {#if c1Options.length === 0}
            <p class="writing-plan__empty" id="writing-plan-c1-empty">{c.noC1}</p>
          {:else}
            <div class="writing-plan__options">
              {#each c1Options as structure (structure.code)}
                <label class="writing-plan__option" for={`writing-plan-c1-${structure.code}`}>
                  <input
                    class="writing-plan__radio"
                    type="radio"
                    id={`writing-plan-c1-${structure.code}`}
                    name="c1Code"
                    value={structure.code}
                    data-c1-code={structure.code}
                    checked={c1Value === structure.code}
                    onchange={() => chooseC1(structure.code)}
                  />
                  <span class="writing-plan__option-label">
                    {structure.name}
                    {#if structure.group}
                      <span class="writing-plan__c1-group">· {humanize(structure.group)}</span>
                    {/if}
                  </span>
                </label>
              {/each}
            </div>
          {/if}
        </fieldset>
      {/if}

      <div class="writing-plan__actions">
        <Button
          id="writing-plan-save"
          type="submit"
          loading={saving}
          disabled={notEnoughChunks || skipping}
        >
          {c.save}
        </Button>
        {#if !saved}
          <span class="writing-plan__skip-wrap" id="write-skip-plan">
            <Button
              id="writing-plan-skip"
              type="button"
              variant="ghost"
              aria-expanded={skipOpen ? 'true' : 'false'}
              aria-controls="writing-plan-skip-panel"
              disabled={saving || skipping}
              onclick={openSkip}
            >
              {c.skip}
            </Button>
          </span>
        {/if}
      </div>
    </form>

    {#if plan.scaffolding}
      <WritingGuide
        guide={plan.scaffolding}
        templateId={structureId}
        idPrefix="writing-plan"
      />
    {/if}
    </div>

    {#if !saved && skipOpen}
      <div
        class="writing-plan__skip"
        id="writing-plan-skip-panel"
        role="group"
        aria-labelledby="writing-plan-skip-question"
        tabindex="-1"
      >
        <p class="writing-plan__skip-question" id="writing-plan-skip-question">
          {c.skipQuestion}
        </p>
        <form
          class="writing-plan__skip-form"
          method="POST"
          action="?/skip"
          {@attach skipForm}
          novalidate
        >
          <input type="hidden" name="confirmed" value="true" />
          <Button
            id="writing-plan-skip-confirm"
            type="submit"
            variant="secondary"
            loading={skipping}
            disabled={saving}
          >
            {c.skipConfirm}
          </Button>
          <Button
            id="writing-plan-skip-cancel"
            type="button"
            variant="ghost"
            disabled={skipping}
            onclick={closeSkip}
          >
            {c.cancel}
          </Button>
        </form>
      </div>
    {/if}
    </div>
  </div>
  </div>
</AppShell>

<style>
  .writing-plan {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .writing-plan__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .writing-plan h1 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .writing-plan h1:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .writing-plan__genre {
    margin: 0;
    align-self: flex-start;
    padding-block: var(--space-1);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .writing-plan__status {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .writing-plan__error {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-danger);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-danger);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .writing-plan__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .writing-plan__error p {
    margin: 0;
  }

  .writing-plan__layout {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .writing-plan__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  @media (min-width: 64rem) {
    .writing-plan__layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 22rem;
      align-items: start;
    }
  }

  .writing-plan__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    margin: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .writing-plan__legend {
    padding: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .writing-plan__options {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .writing-plan__option,
  .writing-plan__chunk-option {
    display: flex;
    gap: var(--space-2);
    align-items: flex-start;
    min-block-size: var(--target-min);
    min-inline-size: 0;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    cursor: pointer;
  }

  .writing-plan__option:has(input:checked),
  .writing-plan__chunk-option:has(input:checked) {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
  }

  .writing-plan__option:has(input:focus-visible),
  .writing-plan__chunk-option:has(input:focus-visible) {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .writing-plan__radio,
  .writing-plan__checkbox {
    flex: 0 0 auto;
    inline-size: 1.25rem;
    block-size: 1.25rem;
    margin: 0.15rem 0 0;
    accent-color: var(--color-primary);
  }

  .writing-plan__option-label {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .writing-plan__c1-group {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .writing-plan__paragraphs {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding-block-start: var(--space-3);
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .writing-plan__subhead {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .writing-plan__paragraph-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .writing-plan__paragraph {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-2) var(--space-3);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
  }

  .writing-plan__paragraph-function {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .writing-plan__paragraph-guide {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .writing-plan__empty,
  .writing-plan__count {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .writing-plan__count {
    align-self: flex-start;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
    font-variant-numeric: tabular-nums;
  }

  .writing-plan__chunk-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .writing-plan__chunk {
    min-inline-size: 0;
  }

  .writing-plan__chunk-option {
    inline-size: 100%;
  }

  .writing-plan__chunk-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .writing-plan__chunk-frame {
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .writing-plan__chunk-meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .writing-plan__chunk-meaning {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .writing-plan__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .writing-plan__skip {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
  }

  .writing-plan__skip:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .writing-plan__skip-question {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .writing-plan__skip-form {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .writing-plan__step {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .writing-plan__step-note {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .writing-plan__continue {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
  }

  .writing-plan__skip-wrap {
    display: inline-flex;
    min-inline-size: 0;
  }

  /* 53/56 · paso 2 en ancho real: formulario + guía con aire, sin columna
     estrecha ni huecos muertos. */
  @media (min-width: 100rem) {
    .writing-plan__layout {
      grid-template-columns: minmax(0, 1fr) 24rem;
      gap: var(--space-6);
    }
  }
</style>

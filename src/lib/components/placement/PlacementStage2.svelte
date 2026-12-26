<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import type { Stage2View } from '$lib/client/placement-block2';

  // H-401 · PlacementStage2 (C-02 partes 1–5: UoE 1–4 + Reading 5; Reading 7
  // fuera). Una parte a la vez, sin timer/score/review. `?/save` guarda
  // `part` + `answers` JSON (vacías permitidas) y avanza; la última parte va a
  // Listening. `?/pause` guarda lo respondido y vuelve a `/app`.
  let { stage2, errorCode = null }: { stage2: Stage2View; errorCode?: string | null } = $props();

  const s = copy.placement.stage2;
  const part = $derived(
    stage2.parts.find((entry) => entry.part === stage2.currentPart) ?? stage2.parts[stage2.currentIndex] ?? null
  );
  const currentItems = $derived(part?.items ?? []);
  const currentIndex = $derived(
    Math.max(
      0,
      stage2.parts.findIndex((entry) => entry.part === (part?.part ?? ''))
    )
  );
  const totalParts = $derived(stage2.parts.length || 1);
  const partNumber = $derived(currentIndex + 1);

  function initialAnswers(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const item of currentItems) {
      const saved = stage2.savedAnswers[item.id];
      if (saved !== undefined) out[item.id] = saved;
    }
    return out;
  }

  // `$state` solo lee el load al montar; al cambiar de parte se recarga desde
  // `savedAnswers` (o vacío) con el efecto de abajo.
  let answers = $state<Record<string, string>>(untrack(initialAnswers));
  let lastPart = '';
  let saving = $state(false);
  let pausing = $state(false);
  let clientError = $state<string | null>(null);
  let dismissed = $state<string | null>(null);

  $effect(() => {
    const key = part?.part ?? '';
    if (key && key !== lastPart) {
      lastPart = key;
      answers = initialAnswers();
      clientError = null;
      dismissed = errorCode;
    }
  });

  function setAnswer(itemId: string, value: string) {
    answers = { ...answers, [itemId]: value };
    clientError = null;
    dismissed = errorCode;
  }

  function errorFor(code: string | null): string {
    const value = (code ?? '').toLowerCase();
    if (value.includes('stale')) return s.errors.stale;
    return s.errors.generic;
  }

  const errorText = $derived.by(() => {
    if (clientError) return clientError;
    if (!errorCode || dismissed === errorCode) return null;
    return errorFor(errorCode);
  });
  const stage2State = $derived(saving || pausing ? 'saving' : errorText ? 'error' : 'stage2');

  // Solo se envían respuestas no vacías; el servidor acepta `answers` vacío y
  // guarda por `itemId` (las vacías no cuentan).
  const answersJson = $derived.by(() => {
    const out: Record<string, string> = {};
    for (const item of currentItems) {
      const value = (answers[item.id] ?? '').trim();
      if (value.length > 0) out[item.id] = value;
    }
    return JSON.stringify(out);
  });

  function focusById(id: string) {
    void tick().then(() => {
      document.getElementById(id)?.focus();
    });
  }

  const submitSave: SubmitFunction = ({ cancel, formData }) => {
    if (saving || pausing || !part) {
      cancel();
      return;
    }
    clientError = null;
    dismissed = null;
    saving = true;
    formData.set('part', part.part);
    formData.set('answers', answersJson);
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          await update({ reset: false });
          focusById('stage2-error');
        } else if (result.type === 'error') {
          // Fallo de red: no se pierde lo escrito; se queda en la parte actual
          // y se puede reintentar con `#stage2-save`.
          clientError = s.errors.generic;
          dismissed = null;
          focusById('stage2-error');
        } else {
          // El 303 puede volver a la MISMA ruta (`/app/placement/stage2`); en
          // ese caso `update()` no recarga el load y la parte no avanzaría.
          await update();
          await invalidateAll();
          focusById('placement-part-title');
        }
      } finally {
        saving = false;
      }
    };
  };

  const submitPause: SubmitFunction = ({ cancel, formData }) => {
    if (saving || pausing || !part) {
      cancel();
      return;
    }
    clientError = null;
    dismissed = null;
    pausing = true;
    formData.set('part', part.part);
    formData.set('answers', answersJson);
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          await update({ reset: false });
          focusById('stage2-error');
        } else if (result.type === 'error') {
          clientError = s.errors.generic;
          dismissed = null;
          focusById('stage2-error');
        } else {
          await update();
        }
      } finally {
        pausing = false;
      }
    };
  };

  const saveForm = enhancedForm(submitSave);
  const pauseForm = enhancedForm(submitPause);
</script>

<AppShell variant="focus" wide="reading">
  {#snippet topbar()}
    <form class="stage2__pause-form" method="POST" action="?/pause" {@attach pauseForm} novalidate>
      <input type="hidden" name="part" value={part?.part ?? ''} />
      <input type="hidden" name="answers" value={answersJson} />
      <Button id="stage2-pause" type="submit" variant="ghost" loading={pausing}>
        {s.pause}
      </Button>
    </form>
    {#if stage2.parts.length > 0}
      <span class="stage2__topbar">
        {formatMessage(s.partCount, { current: partNumber, total: totalParts })}
      </span>
    {/if}
  {/snippet}

  <div class="stage2" id="placement-stage2" data-part={part?.part ?? ''} data-state={stage2State}>
    <div
      class="stage2__progress"
      id="stage2-progress"
      role="progressbar"
      aria-label={s.progressLabel}
      aria-valuemin={1}
      aria-valuemax={totalParts}
      aria-valuenow={partNumber}
    >
      {#each stage2.parts as entry, index (entry.part)}
        <span
          class={[index < partNumber - 1 ? 'on' : '', index === partNumber - 1 ? 'now' : '']
            .filter(Boolean)
            .join(' ')}
          aria-hidden="true"
        ></span>
      {/each}
    </div>

    <header class="stage2__header">
      <ExamTag label={s.eyebrow} />
      <h1 id="placement-stage2-title" tabindex="-1">{s.title}</h1>
      <p class="stage2__intro">{s.intro}</p>
    </header>

    {#if part}
      <section class="stage2__card" aria-labelledby="placement-part-title">
        <div class="stage2__part-head">
          <h2 id="placement-part-title" tabindex="-1">
            {part.title || s.title}
          </h2>
          <span class="stage2__count">
            {formatMessage(s.partCount, { current: partNumber, total: totalParts })}
          </span>
        </div>
        {#if part.instructions}
          <p class="stage2__instructions">{part.instructions}</p>
        {/if}

        {#if errorText}
          <div id="stage2-error" role="alert" tabindex="-1" class="stage2__error">
            <Alert tone="error">{errorText}</Alert>
          </div>
        {/if}

        <form
          class="stage2__form"
          id="stage2-form"
          method="POST"
          action="?/save"
          {@attach saveForm}
          novalidate
        >
          <input type="hidden" name="part" value={part.part} />
          <input type="hidden" name="answers" value={answersJson} />

          {#each currentItems as item (item.id)}
            <fieldset
              class="stage2__item"
              data-item-id={item.id}
              data-item-type={item.kind}
              aria-describedby={item.instructions ? `stage2-instructions-${item.id}` : undefined}
            >
              <legend class="stage2__prompt">{item.prompt}</legend>
              {#if item.passage}
                <p class="stage2__passage">{item.passage}</p>
              {/if}
              {#if item.instructions}
                <p class="stage2__item-instructions" id={`stage2-instructions-${item.id}`}>
                  {item.instructions}
                </p>
              {/if}

              {#if item.kind === 'choice'}
                <div class="stage2__options">
                  {#each item.options as option, index (index)}
                    <label class="option" for={`answer-${item.id}-${index}`}>
                      <input
                        id={`answer-${item.id}-${index}`}
                        type="radio"
                        name={`answer-${item.id}`}
                        value={String(index)}
                        checked={answers[item.id] === String(index)}
                        onchange={() => setAnswer(item.id, String(index))}
                      />
                      <span class="option__text">{option}</span>
                    </label>
                  {/each}
                </div>
              {:else}
                <label class="stage2__answer-label" for={`answer-${item.id}`}>
                  {s.answerLabel}
                </label>
                <input
                  id={`answer-${item.id}`}
                  class="stage2__input"
                  type="text"
                  name={`answer-${item.id}`}
                  value={answers[item.id] ?? ''}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck="false"
                  oninput={(event) => setAnswer(item.id, event.currentTarget.value)}
                />
              {/if}
            </fieldset>
          {/each}

          <div class="stage2__actions">
            <Button id="stage2-save" type="submit" fullWidth loading={saving}>
              {s.save}
            </Button>
          </div>
          <p class="stage2__saving" id="stage2-saving" role="status" aria-live="polite">
            {#if saving}
              {s.saving}
            {/if}
          </p>
        </form>
      </section>
    {:else}
      <Alert tone="error">{copy.placement.errors.generic}</Alert>
      <div><Link href={resolve('/app')} standalone>{s.pause}</Link></div>
    {/if}
  </div>
</AppShell>

<style>
  .stage2 {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .stage2__pause-form {
    display: inline-flex;
  }

  .stage2__topbar {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .stage2__progress {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    gap: 6px;
  }

  .stage2__progress span {
    block-size: 6px;
    border-radius: 3px;
    background: var(--color-border);
  }

  .stage2__progress span.on {
    background: var(--color-primary);
  }

  .stage2__progress span.now {
    background: var(--color-primary-soft);
    outline: var(--border-width) solid var(--color-primary);
  }

  .stage2__header {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .stage2 h1 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .stage2__intro {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .stage2__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .stage2__part-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    align-items: baseline;
    justify-content: space-between;
  }

  .stage2__part-head h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .stage2__count {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .stage2__instructions,
  .stage2__passage,
  .stage2__item-instructions {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .stage2__passage {
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    white-space: pre-wrap;
  }

  .stage2__item-instructions {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .stage2__error :global(.alert) {
    margin: 0;
  }

  .stage2__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .stage2__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .stage2__item {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .stage2__prompt {
    padding: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: 600;
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .stage2__options {
    display: grid;
    gap: var(--space-1);
  }

  .stage2__answer-label {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .stage2__input {
    inline-size: 100%;
    min-block-size: var(--target-large, 2.75rem);
    padding: var(--space-2) var(--space-3);
    border: var(--border-width-strong) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .stage2__input:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
  }

  .stage2__actions {
    display: flex;
  }

  .stage2__saving {
    margin: 0;
    min-block-size: 1.25rem;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  @media (min-width: 48rem) {
    .stage2__options {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>

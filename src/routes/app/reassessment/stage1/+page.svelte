<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import ActivityRail from '$lib/components/ui/ActivityRail.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import ProgressBar from '$lib/components/ui/ProgressBar.svelte';
  import TextField from '$lib/components/ui/TextField.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage, stage1ErrorText } from '$lib/i18n';
  import type { Stage1Data, Stage1Item } from '$lib/components/placement/types';

  // Contrato con src/routes/app/placement/stage1/+page.server.ts (placement-dev):
  // load → { progress: { current, total }, item: { id, part, kind, prompt,
  // passage?, options?, instructions? } }, sin respuestas ni claves.
  // Acción ?/answer con itemId + answer; éxito 303 a esta ruta (o al resultado
  // tras la 12.ª); fallo fail(400, { error }). El progreso vive en el servidor.
  interface Stage1ActionData {
    error?: string;
  }

  let { data, form }: { data: Stage1Data; form: Stage1ActionData | null } = $props();

  const item = $derived<Stage1Item | null>(data.item ?? null);
  const progress = $derived(data.progress ?? null);
  const itemId = $derived(item?.id ?? '');
  const part = $derived(item?.part ?? null);
  const current = $derived(progress?.current ?? 1);
  const total = $derived(progress?.total ?? 12);
  const isLast = $derived(current >= total);
  const isChoice = $derived(item?.kind === 'choice');
  const passage = $derived(item?.passage ?? null);
  const options = $derived(item?.options ?? []);

  const examTags = copy.placement.stage1.examTags as Record<string, string>;
  const partInstructions = copy.placement.stage1.instructions as Record<string, string>;
  const examTag = $derived(part ? (examTags[String(part)] ?? '') : '');
  // #233 · panel de actividad solo con pregunta y progreso cargados.
  const hasRail = $derived(Boolean(item && progress));
  const instruction = $derived(
    item?.instructions?.trim() || (part ? (partInstructions[String(part)] ?? '') : '')
  );

  let selected = $state('');
  let openAnswer = $state('');
  let clientError = $state<string | null>(null);
  let pending = $state(false);

  // Cada pregunta nueva empieza sin respuesta seleccionada ni error de cliente.
  // Si el servidor devuelve un fallo con el mismo ítem, se conserva lo escrito.
  $effect(() => {
    const id = itemId;
    if (id) {
      selected = '';
      openAnswer = '';
      clientError = null;
    }
  });

  const errorMessage = $derived(
    pending ? null : (clientError ?? stage1ErrorText(form?.error ?? null) ?? null)
  );
  const fieldError = $derived(!isChoice ? (errorMessage ?? undefined) : undefined);

  function validate(): string | null {
    if (!item) return null;
    if (item.kind === 'choice') {
      if (selected === '' || !/^\d+$/.test(selected) || Number(selected) >= options.length) {
        return copy.placement.stage1.errors.choose;
      }
      return null;
    }
    if (openAnswer.trim() === '') return copy.placement.stage1.errors.write;
    return null;
  }

  function markEdited() {
    if (clientError) clientError = null;
  }

  function focusFirstInvalid() {
    void tick().then(() => {
      const target = isChoice
        ? document.querySelector<HTMLInputElement>('input[name="answer"]')
        : document.getElementById('answer');
      target?.focus();
    });
  }

  const submit: SubmitFunction = ({ cancel }) => {
    if (pending || !item) {
      cancel();
      return;
    }
    const problem = validate();
    if (problem) {
      clientError = problem;
      focusFirstInvalid();
      cancel();
      return;
    }
    clientError = null;
    pending = true;
    return async ({ result, update }) => {
      try {
        if (result.type === 'redirect') {
          await update();
          // Si seguimos en stage1, el foco va a la pregunta nueva; si ya hemos
          // navegado al resultado, el id no existe y no se fuerza nada.
          void tick().then(() => {
            document.getElementById('stage1-prompt')?.focus();
          });
        } else if (result.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
        }
      } finally {
        pending = false;
      }
    };
  };

  const answerForm = enhancedForm(submit);
</script>

<svelte:head>
  <title>Use of English and Reading · C1 Advanced</title>
</svelte:head>

  {#snippet activityRail()}
    <ActivityRail
      examLabel={examTag || null}
      instruction={instruction || null}
      {current}
      {total}
    />
  {/snippet}

<AppShell variant="focus" wide={hasRail ? 'wide' : 'reading'} rail={hasRail ? activityRail : undefined}>
  {#snippet topbar()}
    <Link href={resolve('/app')} standalone>{copy.placement.stage1.pause}</Link>
    {#if progress}
      <span class="stage1__topbar">
        {formatMessage(copy.placement.stage1.blockCount, { current, total })}
      </span>
    {/if}
  {/snippet}


  {#if item && progress}
    <div class="stage1">
      <ProgressBar
        label={copy.placement.stage1.progressLabel}
        value={current}
        max={total}
        compact
      />

      <div class="stage1__intro">
        {#if examTag}
          <ExamTag label={examTag} />
        {/if}
        <h1 class="stage1__instruction">{instruction}</h1>
      </div>

      <div class="stage1__card" id="stage1-prompt" tabindex="-1">
        <span class="visually-hidden">
          {formatMessage(copy.placement.stage1.blockCount, { current, total })}.
        </span>
        {#if passage}
          <section class="stage1__passage" aria-labelledby="stage1-passage-label">
            <h2 class="stage1__passage-label" id="stage1-passage-label">
              {copy.placement.stage1.passageLabel}
            </h2>
            <p class="stage1__passage-text">{passage}</p>
          </section>
        {/if}
        <p class="stage1__prompt">{item.prompt}</p>
      </div>

      <form class="stage1__form" method="POST" action="?/answer" novalidate {@attach answerForm}>
        <input type="hidden" name="itemId" value={itemId} />

        {#if isChoice}
          <fieldset class="stage1__options">
            <legend class="visually-hidden">{copy.placement.stage1.optionsLabel}</legend>
            {#each options as option, index (index)}
              <label class="option">
                <input
                  type="radio"
                  name="answer"
                  value={String(index)}
                  bind:group={selected}
                  onchange={markEdited}
                  required
                />
                <span class="option__text">{option}</span>
              </label>
            {/each}
          </fieldset>
        {:else}
          <TextField
            id="answer"
            name="answer"
            label={copy.placement.stage1.answerLabel}
            hint={copy.placement.stage1.answerHint}
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            bind:value={openAnswer}
            error={fieldError}
            oninput={markEdited}
            required
          />
        {/if}

        {#if errorMessage}
          <Alert tone="error">{errorMessage}</Alert>
        {/if}

        <Button type="submit" fullWidth loading={pending}>
          {isLast ? copy.placement.stage1.finish : copy.placement.stage1.next}
        </Button>
      </form>

      <p class="stage1__footer">{copy.placement.stage1.footer}</p>
    </div>
  {:else}
    <div class="stage1">
      <Alert tone="error">{copy.placement.errors.generic}</Alert>
      <div>
        <Link href={resolve('/app')} standalone>{copy.placement.profile.back}</Link>
      </div>
    </div>
  {/if}
</AppShell>

<style>
  .stage1 {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .stage1__topbar {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    white-space: nowrap;
  }

  .stage1__intro {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
  }

  .stage1__instruction {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .stage1__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .stage1__passage {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-block-end: var(--space-4);
    border-block-end: var(--border-width) solid var(--color-border);
  }

  .stage1__passage-label {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  /* El pasaje y las frases de lectura usan Source Serif 4 (design-system §2.2). */
  .stage1__passage-text {
    color: var(--color-text);
    font-family: var(--font-serif);
    font-size: var(--text-lg);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
    white-space: pre-line;
  }

  .stage1__prompt {
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-medium);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
    white-space: pre-line;
  }

  .stage1__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .stage1__options {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .option {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    cursor: pointer;
    transition:
      background-color var(--duration-fast) var(--ease-standard),
      border-color var(--duration-fast) var(--ease-standard);
  }

  .option:hover {
    background: var(--color-surface-alt);
  }

  .option input {
    flex: 0 0 auto;
    inline-size: var(--text-md);
    block-size: var(--text-md);
    margin: 0;
    accent-color: var(--color-primary);
  }

  .option input:focus-visible {
    outline: none;
  }

  .option:has(input:focus-visible) {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
  }

  .option:has(input:checked) {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
  }

  .option__text {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .stage1__footer {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
    text-align: center;
  }
</style>

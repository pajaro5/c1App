<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import ActivityRail from '$lib/components/ui/ActivityRail.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import ProgressBar from '$lib/components/ui/ProgressBar.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage, vocabErrorText } from '$lib/i18n';
  import { formatPhaveDefinition } from '$lib/shared/phave-definition';
  import { hasVocabEstimate } from '$lib/shared/vocab-result';
  import type {
    VocabPageData,
    VocabPhrasalItem,
    VocabResult,
    VocabWordItem
  } from '$lib/components/placement/types';

  // Contrato con src/routes/app/placement/vocab/+page.server.ts (placement-dev):
  // load directo por fases (words/phrases/result); acción única ?/answer con
  // itemId + answer; éxito 303 a esta ruta; fallo fail(400, { error }).
  interface VocabActionData {
    error?: string;
  }

  let { data, form }: { data: VocabPageData; form: VocabActionData | null } = $props();

  const phase = $derived(data.phase ?? null);
  const progress = $derived(data.progress ?? null);
  const wordItem = $derived<VocabWordItem | null>(
    phase === 'words' ? ((data.item as VocabWordItem | null | undefined) ?? null) : null
  );
  const phrasalItem = $derived<VocabPhrasalItem | null>(
    phase === 'phrases' ? ((data.item as VocabPhrasalItem | null | undefined) ?? null) : null
  );
  const result = $derived<VocabResult | null>(
    phase === 'result' ? (data.result ?? null) : null
  );
  // #233 · panel de actividad solo en las fases de preguntas (no en el resultado).
  const hasRail = $derived(
    Boolean(progress) &&
      ((phase === 'words' && Boolean(wordItem)) || (phase === 'phrases' && Boolean(phrasalItem)))
  );

  /** Valor de `answer` del botón que está enviando (`yes`, `no` o índice). */
  let pending = $state<string | null>(null);

  // Mientras se envía se oculta el error anterior.
  const errorCode = $derived(pending ? null : (form?.error ?? null));
  const errorMessage = $derived(vocabErrorText(errorCode));

  const title = $derived(
    phase === 'result'
      ? copy.placement.vocab.result.title
      : phase === 'phrases'
        ? 'Phrasal verbs'
        : 'Vocabulary check'
  );

  const countText = $derived(
    progress
      ? formatMessage(copy.placement.vocab.blockCount, {
          current: progress.current,
          total: progress.total
        })
      : ''
  );

  // Punto 57 · con 0–0 (todo «No») no hay estimación que enseñar; el resto de
  // rangos (incluidos unreliable) se pintan exactamente como antes.
  const hasEstimate = $derived(result ? hasVocabEstimate(result.range) : false);
  const rangeText = $derived.by(() => {
    if (!result || !hasVocabEstimate(result.range)) return '';
    const formatter = new Intl.NumberFormat('en-GB');
    return formatMessage(copy.placement.vocab.result.vocabRange, {
      min: formatter.format(result.range.min),
      max: formatter.format(result.range.max)
    });
  });

  /** Tras avanzar, el foco va al ítem nuevo (o al título del resultado): con el
      botón pulsado enfocado, pulsar Enter otra vez respondería sin leer. */
  function focusPrompt() {
    void tick().then(() => {
      const prompt = document.getElementById('vocab-prompt');
      if (prompt instanceof HTMLElement) prompt.focus();
    });
  }

  const answerSubmit: SubmitFunction = ({ formData, cancel }) => {
    if (pending) {
      cancel();
      return;
    }
    const rawAnswer = formData.get('answer');
    const answer = typeof rawAnswer === 'string' ? rawAnswer : '';
    if (!answer) {
      cancel();
      return;
    }
    pending = answer;
    return async ({ result: actionResult, update }) => {
      try {
        if (actionResult.type === 'redirect') {
          await update();
          focusPrompt();
        } else if (actionResult.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
        }
      } finally {
        pending = null;
      }
    };
  };

  const answerForm = enhancedForm(answerSubmit);

  function loading(answer: string): boolean {
    return pending === answer;
  }

  function otherDisabled(answer: string): boolean {
    return pending !== null && pending !== answer;
  }
</script>

<svelte:head>
  <title>{title} · C1 Advanced</title>
</svelte:head>

<!-- Lectura: en escritorio se queda en columna de ~40rem (608 px de contenido),
     nunca en los 416 px de móvil; la barra superior usa el mismo ancho. -->
  {#snippet activityRail()}
    {#if progress}
      <ActivityRail
        examLabel={phase === 'words'
          ? copy.placement.vocab.examTagWords
          : phase === 'phrases'
            ? copy.placement.vocab.examTagPhrases
            : null}
        instruction={phase === 'words' ? copy.placement.vocab.wordHelp : null}
        current={progress.current}
        total={progress.total}
      />
    {/if}
  {/snippet}

<AppShell variant="focus" wide={hasRail ? 'wide' : 'reading'} rail={hasRail ? activityRail : undefined}>
  {#snippet topbar()}
    {#if phase === 'words' || phase === 'phrases'}
      <Link href={resolve('/app')} standalone>{copy.placement.vocab.pause}</Link>
      {#if countText}
        <span class="vocab__topbar">{countText}</span>
      {/if}
    {:else}
      <!-- En el resultado ya no hay nada que pausar: barra de marca como en /app. -->
      <span class="vocab__brand">{copy.app.name}</span>
    {/if}
  {/snippet}


  {#if phase === 'words' && wordItem && progress}
    <div class="vocab">
      <ProgressBar
        label={copy.placement.vocab.wordProgress}
        value={progress.current}
        max={progress.total}
        compact
      />

      <div class="vocab__intro">
        <ExamTag label={copy.placement.vocab.examTagWords} />
        <h1>{copy.placement.vocab.wordQuestion}</h1>
        <p class="vocab__help">{copy.placement.vocab.wordHelp}</p>
      </div>

      {#if errorMessage}
        <Alert tone="error">{errorMessage}</Alert>
      {/if}

      <div class="vocab__prompt" id="vocab-prompt" tabindex="-1">
        <span class="visually-hidden">
          {formatMessage(copy.placement.vocab.questionCount, {
            current: progress.current,
            total: progress.total
          })}
        </span>
        <p class="vocab__word">{wordItem.word}</p>
      </div>

      <form method="POST" action="?/answer" {@attach answerForm}>
        <input type="hidden" name="itemId" value={wordItem.id} />
        <div class="vocab__answers">
          <Button
            type="submit"
            name="answer"
            value="no"
            variant="secondary"
            size="lg"
            fullWidth
            loading={loading('no')}
            disabled={otherDisabled('no')}
          >
            {copy.placement.vocab.no}
          </Button>
          <Button
            type="submit"
            name="answer"
            value="yes"
            variant="primary"
            size="lg"
            fullWidth
            loading={loading('yes')}
            disabled={otherDisabled('yes')}
          >
            {copy.placement.vocab.yes}
          </Button>
        </div>
      </form>

      <div class="vocab__footer">
        <p>{copy.placement.vocab.thenPhrasal}</p>
        <p>{copy.placement.vocab.footer}</p>
      </div>
    </div>
  {:else if phase === 'phrases' && phrasalItem && progress}
    <div class="vocab">
      <ProgressBar
        label={copy.placement.vocab.phrasalProgress}
        value={progress.current}
        max={progress.total}
        compact
      />

      <div class="vocab__intro">
        <ExamTag label={copy.placement.vocab.examTagPhrases} />
        <h1>{copy.placement.vocab.phrasalQuestion}</h1>
        <p class="vocab__help">{copy.placement.vocab.phrasalHelp}</p>
      </div>

      {#if errorMessage}
        <Alert tone="error">{errorMessage}</Alert>
      {/if}

      <div class="vocab__prompt" id="vocab-prompt" tabindex="-1">
        <span class="visually-hidden">
          {formatMessage(copy.placement.vocab.questionCount, {
            current: progress.current,
            total: progress.total
          })}
        </span>
        <!-- #192: encabezado con la forma completa (`displayVerb`); el verbo
             base de 2 palabras queda como dato. Fallback a `verb` si un ítem
             antiguo no trae el campo. -->
        <p class="vocab__verb">
          <span class="vocab__verb-label">{copy.placement.vocab.phrasalVerbLabel}:</span>
          {phrasalItem.displayVerb ?? phrasalItem.verb}
        </p>
        <p class="vocab__context">{phrasalItem.context}</p>
      </div>

      <form method="POST" action="?/answer" {@attach answerForm}>
        <input type="hidden" name="itemId" value={phrasalItem.id} />
        <div class="vocab__options" role="group" aria-label={copy.placement.vocab.optionsLabel}>
          {#each phrasalItem.options as option, index (index)}
            <Button
              type="submit"
              name="answer"
              value={String(index)}
              variant="secondary"
              size="lg"
              align="start"
              fullWidth
              loading={loading(String(index))}
              disabled={otherDisabled(String(index))}
            >
              {formatPhaveDefinition(option)}
            </Button>
          {/each}
        </div>
      </form>

      <div class="vocab__footer">
        <p>{copy.placement.vocab.footer}</p>
      </div>
    </div>
  {:else if phase === 'result' && result}
    <div class="vocab-result">
      <header class="vocab-result__intro">
        <h1 id="vocab-prompt" tabindex="-1">{copy.placement.vocab.result.title}</h1>
        <p class="vocab-result__lead">{copy.placement.vocab.result.intro}</p>
      </header>

      <Card>
        <p class="vocab-result__label">{copy.placement.vocab.result.vocabLabel}</p>
        {#if hasEstimate}
          <p class="vocab-result__value">{rangeText}</p>
          <p class="vocab-result__caption">{copy.placement.vocab.result.vocabCaption}</p>
        {:else}
          <!-- Punto 57: sin cifra, sin «Between 0 and 0 words» y sin «solid». -->
          <p class="vocab-result__unavailable" id="vocab-result-unavailable">
            {copy.placement.vocab.result.vocabUnavailable}
          </p>
          <p class="vocab-result__caption" id="vocab-result-unavailable-note">
            {copy.placement.vocab.result.vocabUnavailableNote}
          </p>
        {/if}
      </Card>

      {#if hasEstimate}
        {#if result.reliable}
          <p class="vocab-result__note">{copy.placement.vocab.result.reliable}</p>
        {:else}
          <Alert tone="info" title={copy.placement.vocab.result.lowReliabilityTitle}>
            {copy.placement.vocab.result.lowReliabilityText}
          </Alert>
        {/if}
      {/if}

      <Card>
        <p class="vocab-result__label">{copy.placement.vocab.result.phrasalLabel}</p>
        {#if result.phaveBand !== null && result.phaveBand !== undefined}
          <p class="vocab-result__value">
            {formatMessage(copy.placement.vocab.result.phrasalBand, {
              band: result.phaveBand
            })}
          </p>
          <p class="vocab-result__caption">
            {formatMessage(copy.placement.vocab.result.phrasalNote, {
              band: result.phaveBand
            })}
          </p>
        {:else}
          <p class="vocab-result__caption">{copy.placement.vocab.result.phrasalFallback}</p>
        {/if}
      </Card>

      <div class="vocab-result__actions">
        <LinkButton href={resolve('/app/placement/stage1')} fullWidth>
          {copy.placement.vocab.result.continueCta}
        </LinkButton>
        <div class="vocab-result__back">
          <Link href={resolve('/app')} standalone>{copy.placement.vocab.result.backCta}</Link>
        </div>
      </div>
    </div>
  {:else}
    <div class="vocab">
      <Alert tone="error">{copy.placement.errors.generic}</Alert>
      <div>
        <Link href={resolve('/app')} standalone>{copy.placement.vocab.result.backCta}</Link>
      </div>
    </div>
  {/if}
</AppShell>

<style>
  .vocab {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .vocab__topbar {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    white-space: nowrap;
  }

  .vocab__brand {
    color: var(--color-primary);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .vocab__intro {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
  }

  .vocab__help {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  /* Zona que recibe el foco tras cada respuesta: se lee la palabra o el
     contexto nuevos antes de volver a los botones. */
  .vocab__prompt {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    min-block-size: var(--prompt-min-block);
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    text-align: center;
  }

  .vocab__word {
    color: var(--color-text);
    font-size: var(--text-2xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .vocab__verb {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .vocab__verb-label {
    display: block;
    margin-block-end: var(--space-1);
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
  }

  .vocab__context {
    color: var(--color-text);
    font-size: var(--text-lg);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .vocab__answers {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
  }

  .vocab__options {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .vocab__footer {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
    text-align: center;
  }

  .vocab-result {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .vocab-result__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .vocab-result__lead {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .vocab-result__label {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .vocab-result__value {
    margin-block: var(--space-1);
    color: var(--color-text);
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
  }

  .vocab-result__unavailable {
    margin-block: var(--space-1);
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .vocab-result__caption,
  .vocab-result__note {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .vocab-result__actions {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .vocab-result__back {
    display: flex;
    justify-content: center;
  }
</style>

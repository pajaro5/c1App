<script lang="ts">
  import { resolve } from '$app/paths';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import ProgressBar from '$lib/components/ui/ProgressBar.svelte';
  import ReadingNow from '$lib/components/reading/ReadingNow.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import type { PlacementNextStep, PlacementStartData } from '$lib/components/placement/types';
  import type { PlacementBlock2Hub } from '$lib/components/placement/types';
  import type { ReadingActionResult, ReadingData } from '$lib/components/reading/types';

  // Contrato con src/routes/app/+page.server.ts (placement-dev + content-dev):
  // load → { displayName, completedBlocks, nextStep, reading? }. `/app` es el
  // hub de la evaluación (H-104); no redirige. `nextStep`: 'profile' → 'vocab'
  // → 'stage1' (H-107) → 'result' (H-108, bloque 1 completo); `null` si no
  // queda nada. H-301: `reading = { books }` solo con bloque 1 completo (lo
  // decide el load); los formularios son acciones `?/addBook` / `?/addChapter`.
  let {
    data,
    form = null
  }: {
    data: PlacementStartData & { reading?: ReadingData | null };
    form?: ReadingActionResult | null;
  } = $props();

  type BlockStatus = 'done' | 'current' | 'later';

  const displayName = $derived(data.displayName ?? null);
  const completedBlocks = $derived(Math.max(0, data.completedBlocks ?? 0));
  // H-301: el load solo manda `reading` con bloque 1 completo; sin él no se
  // pinta "Reading now" (Main intacto para la evaluación inicial).
  const reading = $derived(data.reading ?? null);
  // Sin load (desarrollo) se comporta como primera entrada.
  const nextStep = $derived<PlacementNextStep>(
    data.nextStep === undefined ? 'profile' : data.nextStep
  );
  const hasPlacementCta = $derived(
    nextStep === 'profile' || nextStep === 'vocab' || nextStep === 'stage1'
  );
  const nextHref = $derived(
    nextStep === 'profile'
      ? resolve('/app/placement/profile')
      : nextStep === 'vocab'
        ? resolve('/app/placement/vocab')
        : resolve('/app/placement/stage1')
  );

  // H-401 · bloque 2 (Stage 2 → Listening → review) y CTA de bloque 3. El
  // load añade `placementBlock2`; sin él el hub conserva H-104/H-108 intactos.
  const block2 = $derived<PlacementBlock2Hub | null>(data.placementBlock2 ?? null);
  const block2State = $derived(block2?.state ?? null);
  const block2Done = $derived(
    block2State === 'review' || completedBlocks >= 2
  );
  const block2Current = $derived(
    block2 !== null && !block2Done && (completedBlocks >= 1 || block2State !== 'not_started')
  );
  // H-403 · bloque 3 deja de estar "current" cuando completedBlocks=3; el hub
  // pasa a nextStep='result' (H-404 no implementado; href a su ruta).
  const block3Current = $derived(
    (completedBlocks >= 2 && completedBlocks < 3) ||
      (completedBlocks < 2 && block2State === 'review')
  );
  const block2Label = $derived(
    block2State === 'review'
      ? copy.placement.start.block2.review
      : block2State === 'not_started'
        ? copy.placement.start.block2.start
        : copy.placement.start.block2.continue
  );
  const block2Href = $derived(
    resolve((block2?.href ?? '/app/placement/stage2') as '/app')
  );

  // H-405: entrada a la reevaluación de la semana 3. Solo aparece cuando la
  // evaluación inicial está completa; el hub `/app/reassessment` explica la
  // elegibilidad (21 días) y muestra el siguiente paso.
  const reassessment = $derived(data.reassessment ?? null);
  const reassessmentTarget = $derived.by(() => {
    if (!reassessment) return '/app/reassessment';
    if (reassessment.status === 'completed') return '/app/reassessment/result';
    if (
      reassessment.status === 'in_progress' &&
      reassessment.nextStep
    ) {
      return `/app/reassessment/${reassessment.nextStep}`;
    }
    if (reassessment.status === 'eligible') return '/app/reassessment/stage1';
    return '/app/reassessment';
  });
  const reassessmentLabel = $derived.by(() => {
    const r = copy.placement.reassessment;
    if (!reassessment) return r.title;
    if (reassessment.status === 'completed') return r.viewResult;
    if (reassessment.status === 'in_progress') return r.continue;
    if (reassessment.status === 'eligible') return r.start;
    return r.title;
  });
  const reassessmentStatus = $derived.by(() => {
    const r = copy.placement.reassessment;
    if (!reassessment) return '';
    if (reassessment.status === 'completed') return r.completed;
    if (reassessment.status === 'in_progress') return r.inProgress;
    if (reassessment.status === 'eligible') return r.eligible;
    return '';
  });

  const blocks = $derived<
    Array<{
      number: number;
      title: string;
      description: string;
      tags: readonly string[];
      status: BlockStatus;
    }>
  >([
    {
      number: 1,
      title: copy.placement.start.blocks.block1.title,
      description: copy.placement.start.blocks.block1.description,
      tags: copy.placement.start.tags.block1,
      status: (completedBlocks >= 1 ? 'done' : 'current') as BlockStatus
    },
    {
      number: 2,
      title: copy.placement.start.blocks.block2.title,
      description: copy.placement.start.blocks.block2.description,
      tags: copy.placement.start.tags.block2,
      status: block2Done ? 'done' : block2Current ? 'current' : 'later'
    },
    {
      number: 3,
      title: copy.placement.start.blocks.block3.title,
      description: copy.placement.start.blocks.block3.description,
      tags: copy.placement.start.tags.block3,
      status: completedBlocks >= 3 ? 'done' : block3Current ? 'current' : 'later'
    }
  ]);

  function statusText(status: BlockStatus): string {
    if (status === 'done') return copy.placement.start.statusDone;
    if (status === 'later') return copy.placement.start.statusLater;
    const inProgress =
      nextStep === 'stage1' ||
      nextStep === 'stage2' ||
      nextStep === 'listening';
    return inProgress
      ? copy.placement.start.statusInProgress
      : copy.placement.start.statusNow;
  }
</script>

<svelte:head>
  <title>Find your starting point · C1 Advanced</title>
</svelte:head>

<!-- #233 · Con el bloque 1 completo el hub es una página del aprendiz con
     menú lateral; antes de completarlo se queda en `focus` sin navegación
     (primera vez, §4.1). La sidebar solo se pinta en ≥64rem. -->
<AppShell
  variant={completedBlocks >= 1 ? 'learner' : 'focus'}
  wide={completedBlocks >= 1 ? 'dashboard' : 'wide'}
>
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbarEnd()}
    <Link href={resolve('/account')} standalone>{copy.placement.start.accountLink}</Link>
  {/snippet}

  <div class="start">
    <header class="start__intro">
      <p class="start__welcome">
        {displayName
          ? formatMessage(copy.placement.start.welcomeName, { name: displayName })
          : copy.placement.start.welcome}
      </p>
      <h1>{copy.placement.start.title}</h1>
      <p class="start__lead">{copy.placement.start.intro}</p>
    </header>

    <ProgressBar
      label={copy.placement.start.progressLabel}
      value={completedBlocks}
      max={3}
      segments={3}
      current={hasPlacementCta ? completedBlocks + 1 : null}
    />

    <ol class="blocks">
      {#each blocks as block (block.number)}
        <li class={['block', `block--${block.status}`].join(' ')}>
          <div class="block__head">
            <span class="block__marker" aria-hidden="true">
              {block.status === 'done' ? '✓' : block.number}
            </span>
            <div class="block__body">
              <div class="block__heading">
                <h2 class="block__title">{block.title}</h2>
                <span class="block__status">{statusText(block.status)}</span>
              </div>
              <p class="block__description">{block.description}</p>
              <div class="block__tags">
                {#each block.tags as tag (tag)}
                  <ExamTag label={tag} />
                {/each}
              </div>
            </div>
          </div>

          {#if block.number === 1 && hasPlacementCta}
            <div class="block__cta">
              <LinkButton href={nextHref} fullWidth>
                {nextStep === 'profile'
                  ? copy.placement.start.startBlock1
                  : copy.placement.start.continueBlock1}
              </LinkButton>
            </div>
          {/if}

          {#if block.number === 2 && block2 && (completedBlocks >= 1 || block2State !== 'not_started')}
            <div class="block__cta">
              <LinkButton
                id="placement-block2-cta"
                dataBlock="block2"
                href={block2Href}
                fullWidth
              >
                {block2Label}
              </LinkButton>
            </div>
          {/if}

          {#if block.number === 3 && block3Current}
            <div class="block__cta">
              <LinkButton
                id="placement-block3-cta"
                dataBlock="block3"
                href={resolve('/app/placement/writing' as '/app')}
                fullWidth
              >
                {copy.placement.start.block2.continueBlock3}
              </LinkButton>
            </div>
          {/if}
        </li>
      {/each}
    </ol>

    {#if nextStep === 'result'}
      <Alert tone="success">{copy.placement.start.blockComplete}</Alert>
      <LinkButton href={resolve('/app/placement/result')} class="start__cta">
        {copy.placement.start.viewResult}
      </LinkButton>
    {:else if nextStep === null}
      <Alert tone="success">{copy.placement.start.complete}</Alert>
      <LinkButton href={resolve('/account')} class="start__cta">
        {copy.placement.start.accountCta}
      </LinkButton>
    {/if}

    {#if hasPlacementCta}
      <p class="start__note">{copy.placement.start.pauseNote}</p>
    {/if}

    {#if reassessment && completedBlocks >= 3}
      <section
        class="reassessment-card"
        id="reassessment-card"
        data-status={reassessment.status}
        aria-labelledby="reassessment-card-title"
      >
        <p class="reassessment-card__eyebrow">{copy.placement.reassessment.eyebrow}</p>
        <h2 class="reassessment-card__title" id="reassessment-card-title">
          {copy.placement.reassessment.title}
        </h2>
        {#if reassessmentStatus}
          <p class="reassessment-card__status">{reassessmentStatus}</p>
        {/if}
        <LinkButton
          id="reassessment-cta"
          href={resolve(reassessmentTarget as '/app')}
          variant={reassessment.status === 'eligible' || reassessment.status === 'in_progress' ? 'primary' : 'secondary'}
        >
          {reassessmentLabel}
        </LinkButton>
      </section>
    {/if}

    <!-- H-301 · Reading now: solo con bloque 1 completo (reading del load). -->
    {#if completedBlocks >= 1 && reading}
      <ReadingNow books={reading.books} result={form} />
    {/if}
  </div>
</AppShell>

<style>
  .start {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .start__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    max-inline-size: var(--content-max);
  }

  .start__welcome {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .start__lead {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .blocks {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .block {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .block--current {
    border-color: var(--color-primary);
    border-width: var(--border-width-strong);
  }

  .block__head {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
  }

  .block__marker {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    inline-size: var(--space-7);
    block-size: var(--space-7);
    border-radius: var(--radius-round);
    background: var(--color-surface-alt);
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-bold);
    line-height: 1;
  }

  .block--current .block__marker {
    background: var(--color-primary);
    color: var(--color-bg);
  }

  .block--done .block__marker {
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
  }

  .block__body {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .block__heading {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .block__title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .block__status {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .block--current .block__status,
  .block--done .block__status {
    color: var(--color-primary-strong);
  }

  .block__description {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .block__tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }

  .block__cta {
    display: flex;
    /* En la fila de 3 tarjetas de escritorio, el CTA queda al pie de la tarjeta. */
    margin-block-start: auto;
  }

  .start__note {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
    text-align: center;
  }

  /* CTA de cuenta bajo los bloques: ancho completo en móvil/tablet; natural en
     escritorio para no convertir 1100 px en un botón. */
  :global(.start__cta) {
    inline-size: 100%;
  }

  /* Escritorio (≥64rem): los 3 bloques en una fila, con la misma altura. */
  @media (min-width: 64rem) {
    .blocks {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: var(--space-4);
      align-items: stretch;
    }

    .block {
      block-size: 100%;
    }

    :global(.start__cta) {
      inline-size: auto;
      align-self: flex-start;
      min-inline-size: var(--auth-max);
    }
  }
  .reassessment-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
  }

  .reassessment-card__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .reassessment-card__title {
    margin: 0;
    font-size: var(--text-lg);
  }

  .reassessment-card__status {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }
</style>

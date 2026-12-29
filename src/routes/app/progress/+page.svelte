<script lang="ts">
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import KnowledgeMap from '$lib/components/progress/KnowledgeMap.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import { skillToneClass } from '$lib/skill-tone';
  import type { PageData } from './$types';

  // H-206 · Repertoire: solo el conteo por estado del aprendiz. Orden de la
  // escala de dominio (srs.md §1); los seis estados se muestran siempre que
  // haya algún ítem, con 0 donde corresponda y `data-state` estable para QA.
  //
  // #233 · Progress de escritorio: cinco tarjetas de destreza con las
  // estimaciones del Result (H-108; `estimates` del load, solo lectura), el
  // mapa de conocimiento real (H-703 · MyMap, `knowledgeMap` del load) y el
  // repertorio debajo.
  const states = [
    'captured',
    'noticed',
    'recognized',
    'produced_cued',
    'produced_free',
    'transferred'
  ] as const;

  const SKILL_ORDER = ['reading', 'use_of_english', 'writing', 'listening', 'speaking'] as const;
  const SKILL_LABELS = copy.placement.result.skills as Record<string, string>;

  let { data }: { data: PageData } = $props();

  const total = $derived(states.reduce((sum, state) => sum + (data.counts[state] ?? 0), 0));

  // Una tarjeta por destreza, en orden fijo; si no hay estimación, se muestra
  // "Not enough evidence yet" (sin inventar rangos).
  const skillCards = $derived(
    SKILL_ORDER.map((skill) => {
      const estimate = (data.estimates ?? []).find((row) => row.skill === skill) ?? null;
      return {
        skill,
        label: SKILL_LABELS[skill] ?? skill,
        tone: skillToneClass(skill),
        estimate: estimate
          ? {
              lo: Math.floor(estimate.lo),
              hi: Math.ceil(estimate.hi),
              provisional: Boolean(estimate.provisional)
            }
          : null
      };
    })
  );
</script>

<svelte:head>
  <title>{copy.progress.title} · C1 Advanced</title>
</svelte:head>

<AppShell variant="learner" wide="dashboard">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbarEnd()}
    <Link href={resolve('/account')} standalone>{copy.progress.accountLink}</Link>
  {/snippet}

  <div class="progress">
    <header class="progress__intro">
      <h1>{copy.progress.title}</h1>
    </header>

    <section class="progress__skills" aria-labelledby="progress-skills-title">
      <div class="progress__section-head">
        <h2 class="progress__h2" id="progress-skills-title">{copy.progress.skillsTitle}</h2>
        <p class="progress__note">{copy.progress.skillsNote}</p>
      </div>
      <ul class="skill-cards" id="progress-estimates" data-readonly="true">
        {#each skillCards as card (card.skill)}
          <li class={`skill-card ${card.tone}`} data-skill={card.skill}>
            <span class="skill-card__name">{card.label}</span>
            {#if card.estimate}
              <span class="skill-card__range">
                <span class="visually-hidden">
                  {formatMessage(copy.placement.result.rangeAria, {
                    lo: card.estimate.lo,
                    hi: card.estimate.hi
                  })}
                </span>
                <span aria-hidden="true">{card.estimate.lo}–{card.estimate.hi}</span>
              </span>
              {#if card.estimate.provisional}
                <span class="skill-card__tag">{copy.placement.result.provisionalTag}</span>
              {/if}
            {:else}
              <span class="skill-card__empty">{copy.progress.notEnough}</span>
            {/if}
          </li>
        {/each}
      </ul>
    </section>

    <KnowledgeMap map={data.knowledgeMap ?? null} />

    <section class="progress__repertoire" aria-labelledby="repertoire-title">
      <h2 id="repertoire-title">{copy.progress.repertoireTitle}</h2>
      {#if total === 0}
        <div class="progress__empty" data-empty="true">
          <p class="progress__empty-title">{copy.progress.emptyTitle}</p>
          <p class="progress__empty-text">{copy.progress.emptyText}</p>
        </div>
      {:else}
        <ul class="progress__list">
          {#each states as state (state)}
            <li class="progress__row" data-state={state} data-count={data.counts[state]}>
              {formatMessage(copy.progress.count, {
                count: data.counts[state],
                state: copy.practice.states[state]
              })}
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  </div>
</AppShell>

<style>
  .progress {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
    min-inline-size: 0;
  }

  .progress__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .progress__skills,
  .progress__repertoire {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .progress__section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .progress__h2 {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .progress__note {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .skill-cards {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .skill-card {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-block-start: var(--border-width-accent) solid var(--skill-accent);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .skill-card__name {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .skill-card__range {
    color: var(--color-text);
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .skill-card__tag {
    align-self: flex-start;
    padding-block: 0.1rem;
    padding-inline: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--skill-soft);
    color: var(--color-text);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .skill-card__empty {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .progress__list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .progress__row {
    display: flex;
    align-items: center;
    min-block-size: 44px;
    padding: var(--space-3) var(--space-4);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .progress__row + .progress__row {
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .progress__empty {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .progress__empty-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .progress__empty-text {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  /* ≥64rem: cinco tarjetas de destreza en una fila; mapa y repertorio a ancho
     completo (H-703 necesita filas por parte con varias celdas). */
  @media (min-width: 64rem) {
    .skill-cards {
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: var(--space-2);
    }

    .skill-card {
      padding: var(--space-3);
    }

    .skill-card__range {
      font-size: var(--text-lg);
    }
  }
</style>

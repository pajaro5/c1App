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

  // H-704 · trayectoria/intervalo/meta. La alerta Off trajectory viene de la
  // última revisión semanal de H-611 (`signals.trajectory`); Progreso no
  // recalcula una revisión ni emite N-L7. El foco sugerido es la subdestreza
  // con menor p del mapa H-703 para esa destreza (si hay evidencia).
  const trajectory = $derived(data.trajectory ?? null);

  function focusFor(skill: string): string | null {
    const section = data.knowledgeMap?.sections.find((item) => item.skill === skill);
    if (!section) return null;
    const cells = section.rows
      .flatMap((row) => row.cells)
      .filter((cell) => cell.evidenceCount > 0);
    if (cells.length === 0) return null;
    const weakest = [...cells].sort((a, b) => a.p - b.p || a.code.localeCompare(b.code))[0];
    return weakest?.name ?? null;
  }

  // Barra de rango (142–210): estimación + intervalo + meta 193 + esperada.
  // El texto de la tarjeta sigue siendo la fuente accesible; la barra es apoyo visual.
  const SCALE_MIN = 142;
  const SCALE_MAX = 210;
  function scorePct(value: number): number {
    return Math.max(0, Math.min(100, ((value - SCALE_MIN) / (SCALE_MAX - SCALE_MIN)) * 100));
  }

  function focusMessage(skill: string): string {
    const focus = focusFor(skill);
    return focus
      ? formatMessage(copy.progress.trajectory.focus, { focus })
      : copy.progress.trajectory.focusFallback;
  }

  const alerts = $derived(
    (trajectory?.alerts ?? []).map((item) => ({
      ...item,
      label: SKILL_LABELS[item.skill] ?? item.skill,
      focusText: focusMessage(item.skill)
    }))
  );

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
              <span class="skill-card__official">{copy.progress.trajectory.notOfficial}</span>
            {:else}
              <span class="skill-card__empty">{copy.progress.notEnough}</span>
            {/if}
          </li>
        {/each}
      </ul>
    </section>

    <section class="progress__trajectory" id="progress-trajectory" aria-labelledby="progress-trajectory-title">
      <div class="progress__section-head">
        <h2 class="progress__h2" id="progress-trajectory-title">{copy.progress.trajectory.title}</h2>
        <p class="progress__note">{copy.progress.trajectory.intro}</p>
      </div>
      <p class="progress__note" id="progress-not-official">{copy.progress.trajectory.notOfficial}</p>

      {#if trajectory}
        {#if alerts.length > 0}
          <div class="trajectory-alerts" id="progress-off-track" role="region" aria-label={copy.progress.trajectory.offTrajectory}>
            <h3 class="trajectory-alerts__title">{copy.progress.trajectory.offTrajectory}</h3>
            {#each alerts as alert (alert.skill)}
              <div
                class="trajectory-alert"
                data-off-track="true"
                data-skill={alert.skill}
                data-weeks={alert.offTrackWeeks}
              >
                <p class="trajectory-alert__badge">
                  <span aria-hidden="true">▼</span>
                  {copy.progress.trajectory.offTrajectory}
                </p>
                <p class="trajectory-alert__detail">
                  {formatMessage(copy.progress.trajectory.offTrajectoryDetail, { skill: alert.label })}
                </p>
                <p class="trajectory-alert__focus">{alert.focusText}</p>
                {#if alert.alertReviewWeek}
                  <p class="trajectory-alert__week">
                    {formatMessage(copy.progress.trajectory.fromReview, { week: alert.alertReviewWeek })}
                  </p>
                {/if}
              </div>
            {/each}
          </div>
        {:else}
          <p class="progress__note" id="progress-review-note">{copy.progress.trajectory.reviewNote}</p>
        {/if}

        <div class="trajectory-goal" id="progress-grade">
          <p class="trajectory-goal__goal">
            {formatMessage(copy.progress.trajectory.goal, { goal: trajectory.goal })}
          </p>
          {#if trajectory.global}
            <p class="trajectory-goal__grade">
              {formatMessage(copy.progress.trajectory.likelyGrade, { grade: trajectory.global.gradeRange })}
            </p>
            <p class="progress__note">{copy.progress.trajectory.gradeNote}</p>
          {:else}
            <p class="progress__note">{copy.progress.trajectory.gradePending}</p>
          {/if}
          <p class="progress__note">{copy.progress.trajectory.goalNote}</p>
        </div>

        <ul class="trajectory-grid" id="progress-trajectory-skills">
          {#each trajectory.skills as item (item.skill)}
            <li
              class={`trajectory-card ${skillToneClass(item.skill)}`}
              data-skill={item.skill}
              data-has-estimate={item.hasEstimate ? 'true' : 'false'}
              data-has-path={item.hasPath ? 'true' : 'false'}
              data-off-track={item.offTrack ? 'true' : 'false'}
            >
              <h3 class="trajectory-card__name">{SKILL_LABELS[item.skill] ?? item.skill}</h3>
              {#if item.hasEstimate && item.mean !== null}
                <p class="trajectory-card__current">
                  {formatMessage(copy.progress.trajectory.current, { mean: item.mean.toFixed(1) })}
                </p>
                <p class="trajectory-card__interval">
                  {formatMessage(copy.progress.trajectory.interval, {
                    lo: item.lo === null ? '—' : Math.floor(item.lo),
                    hi: item.hi === null ? '—' : Math.ceil(item.hi)
                  })}
                </p>
                <div
                  class="trajectory-bar"
                  role="img"
                  aria-label={`Estimate ${item.mean.toFixed(1)}, interval ${item.lo === null ? '—' : Math.floor(item.lo)} to ${item.hi === null ? '—' : Math.ceil(item.hi)}, goal ${item.goal}${item.hasPath && item.expected !== null ? `, expected today ${item.expected.toFixed(1)}` : ''}`}
                >
                  <span
                    class="trajectory-bar__band"
                    style={`left: ${scorePct(item.lo ?? SCALE_MIN)}%; width: ${Math.max(0, scorePct(item.hi ?? SCALE_MIN) - scorePct(item.lo ?? SCALE_MIN))}%`}
                  ></span>
                  <span
                    class="trajectory-bar__estimate"
                    style={`left: ${scorePct(item.mean)}%`}
                  ></span>
                  {#if item.hasPath && item.expected !== null}
                    <span
                      class="trajectory-bar__expected"
                      style={`left: ${scorePct(item.expected)}%`}
                    ></span>
                  {/if}
                  <span
                    class="trajectory-bar__goal"
                    style={`left: ${scorePct(item.goal)}%`}
                  ></span>
                </div>
                {#if item.provisional}
                  <span class="skill-card__tag">{copy.placement.result.provisionalTag}</span>
                {/if}
                <p class="trajectory-card__goal">
                  {formatMessage(copy.progress.trajectory.goal, { goal: item.goal })}
                </p>
                {#if item.hasPath && item.expected !== null && item.gap !== null}
                  <p class="trajectory-card__expected">
                    {formatMessage(copy.progress.trajectory.expected, {
                      expected: item.expected.toFixed(1)
                    })}
                  </p>
                  <p class="trajectory-card__gap">
                    {formatMessage(copy.progress.trajectory.gap, { gap: item.gap.toFixed(1) })}
                  </p>
                {:else}
                  <p class="trajectory-card__no-path">{copy.progress.trajectory.noPath}</p>
                {/if}
                {#if item.offTrack}
                  <p class="trajectory-card__off">
                    <span class="trajectory-alert__badge">
                      <span aria-hidden="true">▼</span>
                      {copy.progress.trajectory.offTrajectory}
                    </span>
                  </p>
                  <p class="trajectory-card__focus">{focusMessage(item.skill)}</p>
                  {#if item.alertReviewWeek}
                    <p class="trajectory-card__week">
                      {formatMessage(copy.progress.trajectory.fromReview, {
                        week: item.alertReviewWeek
                      })}
                    </p>
                  {/if}
                {/if}
                <p class="trajectory-card__official">{copy.progress.trajectory.notOfficial}</p>
              {:else}
                <p class="trajectory-card__empty">{copy.progress.trajectory.notEnough}</p>
                <p class="trajectory-card__goal">
                  {formatMessage(copy.progress.trajectory.goal, { goal: item.goal })}
                </p>
              {/if}
            </li>
          {/each}
        </ul>
        <p class="progress__note" id="progress-part-practice-note">{copy.progress.trajectory.partPracticeNote}</p>
      {:else}
        <p class="progress__note">{copy.progress.trajectory.notEnough}</p>
      {/if}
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

  .skill-card__official,
  .trajectory-card__official {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .progress__trajectory {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .trajectory-alerts {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-danger);
    border-inline-start-width: 0.375rem;
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .trajectory-alerts__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-bold);
  }

  .trajectory-alert {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding-block: var(--space-2);
    border-block-start: var(--border-width) dashed var(--color-border);
  }

  .trajectory-alert:first-of-type {
    border-block-start: 0;
    padding-block-start: 0;
  }

  .trajectory-alert__badge {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    align-self: flex-start;
    margin: 0;
    padding-block: 0.1rem;
    padding-inline: var(--space-2);
    border: var(--border-width) dashed var(--color-danger);
    border-radius: var(--radius-sm);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-snug);
  }

  .trajectory-alert__detail,
  .trajectory-alert__focus,
  .trajectory-alert__week {
    margin: 0;
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .trajectory-alert__focus {
    font-weight: var(--font-weight-semibold);
  }

  .trajectory-alert__week {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .trajectory-goal {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .trajectory-goal__goal,
  .trajectory-goal__grade {
    margin: 0;
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .trajectory-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .trajectory-card {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-block-start: var(--border-width-accent) solid var(--skill-accent, var(--color-border));
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .trajectory-card[data-off-track='true'] {
    border-block-start-style: dashed;
    border-block-start-color: var(--color-danger);
  }

  .trajectory-card__name {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .trajectory-card__current {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .trajectory-bar {
    position: relative;
    block-size: 12px;
    margin-block: var(--space-1);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
    overflow: hidden;
  }

  .trajectory-bar__band {
    position: absolute;
    inset-block: 0;
    background: var(--skill-soft, var(--color-primary-soft));
  }

  .trajectory-bar__estimate {
    position: absolute;
    top: 50%;
    inline-size: 0.1875rem;
    block-size: 16px;
    margin-inline-start: -0.09375rem;
    transform: translateY(-50%);
    border-radius: 1px;
    background: var(--color-text);
  }

  .trajectory-bar__expected {
    position: absolute;
    top: 0;
    bottom: 0;
    inline-size: 0;
    border-inline-start: 2px dashed var(--color-text-muted);
  }

  .trajectory-bar__goal {
    position: absolute;
    inset-block: 0;
    inline-size: 2px;
    margin-inline-start: -1px;
    background: var(--color-exam);
  }

  .trajectory-card__interval,
  .trajectory-card__goal,
  .trajectory-card__expected,
  .trajectory-card__gap,
  .trajectory-card__no-path,
  .trajectory-card__empty,
  .trajectory-card__off,
  .trajectory-card__focus,
  .trajectory-card__week {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .trajectory-card__gap {
    font-weight: var(--font-weight-semibold);
  }

  .trajectory-card__no-path,
  .trajectory-card__empty,
  .trajectory-card__week {
    color: var(--color-text-muted);
  }

  .trajectory-card__off {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }

  .trajectory-card__focus {
    font-weight: var(--font-weight-semibold);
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

    .trajectory-grid {
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: var(--space-2);
    }

    .trajectory-card {
      padding: var(--space-3);
    }

    .trajectory-card__current {
      font-size: var(--text-md);
    }
  }
</style>

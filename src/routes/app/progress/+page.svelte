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
  const goal = $derived(trajectory?.goal ?? 193);
  const likelyGrade = $derived(trajectory?.global?.gradeRange ?? null);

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
  // El texto de la fila sigue siendo la fuente accesible; la barra es apoyo visual.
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

  type ProgressRow = {
    skill: string;
    label: string;
    tone: string;
    hasEstimate: boolean;
    estimate: number | null;
    estimateText: string | null;
    lo: number | null;
    hi: number | null;
    provisional: boolean;
    expected: number | null;
    gap: number | null;
    gapText: string | null;
    hasPath: boolean;
    offTrack: boolean;
    offTrackWeeks: number;
    alertReviewWeek: string | null;
    goal: number;
  };

  // Punto 16 · una sola fila por destreza: la trayectoria H-704 ya trae media,
  // intervalo, provisional y esperada de las estimaciones actuales. Si la
  // trayectoria no se pudo leer, se conserva una fila honesta con el rango de
  // las estimaciones del Result (sin inventar media ni trayectoria).
  const rows = $derived.by<ProgressRow[]>(() => {
    const trajectoryRows = trajectory?.skills ?? [];
    const fallbackRows = data.estimates ?? [];
    return SKILL_ORDER.map((skill) => {
      const label = SKILL_LABELS[skill] ?? skill;
      const item = trajectoryRows.find((row) => row.skill === skill);
      if (item) {
        const hasMean = item.hasEstimate && item.mean !== null;
        const gap = item.hasPath && item.gap !== null ? item.gap : null;
        const lo = item.lo === null ? null : Math.floor(item.lo);
        const hi = item.hi === null ? null : Math.ceil(item.hi);
        return {
          skill,
          label,
          tone: skillToneClass(skill),
          hasEstimate: item.hasEstimate,
          estimate: hasMean && item.mean !== null ? Math.round(item.mean) : null,
          estimateText: hasMean && item.mean !== null ? String(Math.round(item.mean)) : null,
          lo,
          hi,
          provisional: item.provisional,
          expected: item.hasPath && item.expected !== null ? Math.round(item.expected) : null,
          gap,
          gapText: gapMessage(gap),
          hasPath: item.hasPath,
          offTrack: item.offTrack,
          offTrackWeeks: item.offTrackWeeks,
          alertReviewWeek: item.alertReviewWeek,
          goal: item.goal
        };
      }
      const estimate = fallbackRows.find((row) => row.skill === skill);
      if (!estimate) {
        return {
          skill,
          label,
          tone: skillToneClass(skill),
          hasEstimate: false,
          estimate: null,
          estimateText: null,
          lo: null,
          hi: null,
          provisional: false,
          expected: null,
          gap: null,
          gapText: null,
          hasPath: false,
          offTrack: false,
          offTrackWeeks: 0,
          alertReviewWeek: null,
          goal
        };
      }
      const lo = Math.floor(estimate.lo);
      const hi = Math.ceil(estimate.hi);
      return {
        skill,
        label,
        tone: skillToneClass(skill),
        hasEstimate: true,
        estimate: null,
        estimateText: `${lo}–${hi}`,
        lo,
        hi,
        provisional: Boolean(estimate.provisional),
        expected: null,
        gap: null,
        gapText: null,
        hasPath: false,
        offTrack: false,
        offTrackWeeks: 0,
        alertReviewWeek: null,
        goal
      };
    });
  });

  function gapMessage(gap: number | null): string | null {
    if (gap === null) return null;
    const points = Math.round(Math.abs(gap));
    if (points === 0) return copy.progress.trajectory.onExpected;
    return formatMessage(gap < 0 ? copy.progress.trajectory.gapBelow : copy.progress.trajectory.gapAbove, {
      points
    });
  }

  function barAria(row: ProgressRow): string {
    return formatMessage(copy.progress.trajectory.barAria, {
      skill: row.label,
      estimate: row.estimate ?? '—',
      lo: row.lo ?? '—',
      hi: row.hi ?? '—',
      goal: row.goal,
      expected: row.expected ?? '—'
    });
  }
</script>

<svelte:head>
  <title>{copy.progress.title} · C1 Advanced</title>
</svelte:head>

<AppShell variant="learner" wide="full">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbarEnd()}
    <Link href={resolve('/account')} standalone>{copy.progress.accountLink}</Link>
  {/snippet}

  <div class="progress">
    <header class="progress__intro">
      <p class="progress__kicker">{copy.progress.eyebrow}</p>
      <h1>{copy.progress.title}</h1>
      <p class="progress__lede">{copy.progress.lede}</p>
    </header>

    <section class="progress__goal" id="progress-grade" aria-labelledby="progress-goal-title">
      <div class="progress__goal-main">
        <h2 class="progress__label" id="progress-goal-title">{copy.progress.goalStripTitle}</h2>
        <p class="progress__goal-value">
          {formatMessage(copy.progress.goalStripValue, { target: goal })}
        </p>
        <p class="progress__note">{copy.progress.trajectory.goalNote}</p>
      </div>
      <div class="progress__grade">
        <h2 class="progress__label">{copy.progress.likelyGradeLabel}</h2>
        {#if likelyGrade}
          <p class="progress__grade-value">{likelyGrade}</p>
        {:else}
          <p class="progress__grade-pending">{copy.progress.trajectory.gradePending}</p>
        {/if}
        <p class="progress__note" id="progress-not-official">{copy.progress.trajectory.notOfficial}</p>
      </div>
    </section>

    <section class="progress__notebook" id="progress-notebook" aria-labelledby="progress-notebook-title">
      <div class="progress__notebook-copy">
        <h2 class="progress__label" id="progress-notebook-title">{copy.notebook.cardTitle}</h2>
        <p class="progress__note">{copy.notebook.cardBody}</p>
      </div>
      <Link href={resolve('/app/notebook')} standalone id="progress-notebook-link">
        {copy.notebook.cardCta}
      </Link>
    </section>

    <section class="progress__skills" aria-labelledby="progress-skills-title">
      <div class="progress__section-head">
        <div class="progress__section-intro">
          <p class="progress__kicker">{copy.progress.skillsEyebrow}</p>
          <h2 id="progress-skills-title">{copy.progress.skillsHeading}</h2>
        </div>
        <p class="progress__meta">{formatMessage(copy.progress.skillsMeta, { goal })}</p>
      </div>

      <ul class="skill-rows" id="progress-estimates" data-readonly="true">
        {#each rows as row (row.skill)}
          <li
            class={`skill-row ${row.tone}`}
            data-skill={row.skill}
            data-has-estimate={row.hasEstimate ? 'true' : 'false'}
            data-has-path={row.hasPath ? 'true' : 'false'}
            data-provisional={row.provisional ? 'true' : 'false'}
            data-off-track={row.offTrack ? 'true' : 'false'}
          >
            <div class="skill-row__top">
              <div class="skill-row__identity">
                <span class="skill-row__bar" aria-hidden="true"></span>
                <h3 class="skill-row__name">{row.label}</h3>
                {#if row.hasEstimate && row.provisional}
                  <span class="skill-row__pill">{copy.placement.result.provisionalTag}</span>
                {/if}
              </div>

              <div class="skill-row__estimate">
                {#if row.hasEstimate && row.estimateText}
                  <span class="skill-row__estimate-value">{row.estimateText}</span>
                  {#if row.lo !== null && row.hi !== null}
                    <span class="skill-row__interval">
                      {formatMessage(copy.progress.trajectory.interval, { lo: row.lo, hi: row.hi })}
                    </span>
                  {/if}
                {:else}
                  <span class="skill-row__empty">{copy.progress.notEnough}</span>
                {/if}
              </div>

              <div class="skill-row__goal">
                <span class="skill-row__label">{copy.progress.trajectory.goalLabel}</span>
                <span class="skill-row__goal-value">{row.goal}</span>
              </div>

              <div class="skill-row__path">
                {#if row.hasEstimate}
                  {#if row.expected !== null}
                    <p class="skill-row__expected">
                      {formatMessage(copy.progress.trajectory.expected, { expected: row.expected })}
                    </p>
                  {/if}
                  {#if row.gapText}
                    <p class="skill-row__gap">{row.gapText}</p>
                  {/if}
                  {#if row.expected === null}
                    <p class="skill-row__no-path">{copy.progress.trajectory.noPath}</p>
                  {/if}
                {:else}
                  <p class="skill-row__no-path">{copy.progress.notEnough}</p>
                {/if}
              </div>
            </div>

            {#if row.hasEstimate && row.lo !== null && row.hi !== null}
              <div class="skill-row__track">
                <div class="skill-bar" role="img" aria-label={barAria(row)}>
                  <span
                    class="skill-bar__band"
                    style={`left: ${scorePct(row.lo)}%; width: ${Math.max(0, scorePct(row.hi) - scorePct(row.lo))}%`}
                  ></span>
                  {#if row.estimate !== null}
                    <span
                      class="skill-bar__estimate"
                      style={`left: ${scorePct(row.estimate)}%`}
                    ></span>
                  {/if}
                  {#if row.expected !== null}
                    <span
                      class="skill-bar__expected"
                      style={`left: ${scorePct(row.expected)}%`}
                    ></span>
                  {/if}
                  <span class="skill-bar__goal" style={`left: ${scorePct(row.goal)}%`}></span>
                </div>
                <p class="skill-row__legend">
                  <span><i class="legend-swatch legend-swatch--band" aria-hidden="true"></i>{copy.progress.trajectory.barInterval}</span>
                  <span><i class="legend-swatch legend-swatch--estimate" aria-hidden="true"></i>{copy.progress.trajectory.barEstimate}</span>
                  {#if row.expected !== null}
                    <span><i class="legend-swatch legend-swatch--expected" aria-hidden="true"></i>{copy.progress.trajectory.barExpected}</span>
                  {/if}
                  <span><i class="legend-swatch legend-swatch--goal" aria-hidden="true"></i>{copy.progress.trajectory.barGoal}</span>
                </p>
              </div>
            {/if}

            {#if row.offTrack}
              <div
                class="skill-row__alert"
                id={`progress-off-track-${row.skill}`}
                data-off-track="true"
                data-skill={row.skill}
                data-weeks={row.offTrackWeeks}
              >
                <p class="skill-row__badge">
                  <span aria-hidden="true">▼</span>
                  {copy.progress.trajectory.offTrajectory}
                </p>
                <p class="skill-row__focus">{focusMessage(row.skill)}</p>
                {#if row.alertReviewWeek}
                  <p class="skill-row__week">
                    {formatMessage(copy.progress.trajectory.fromReview, {
                      week: row.alertReviewWeek
                    })}
                  </p>
                {/if}
              </div>
            {/if}
          </li>
        {/each}
      </ul>
      <p class="progress__note" id="progress-part-practice-note">
        {copy.progress.trajectory.partPracticeNote}
      </p>
    </section>

    <div class="progress-lower">
      <KnowledgeMap map={data.knowledgeMap ?? null} />

      <section class="progress__repertoire" aria-labelledby="repertoire-title">
        <p class="progress__kicker">{copy.progress.repertoireEyebrow}</p>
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
                <span class="progress__row-label">{copy.practice.states[state]}</span>
                <span class="progress__row-count">{data.counts[state]}</span>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    </div>
  </div>
</AppShell>

<style>
  .progress {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-inline-size: 0;
  }

  .progress__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .progress__kicker {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .progress h1 {
    margin: 0;
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .progress h2 {
    margin: 0;
    font-size: var(--text-xl);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .progress__lede {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
  }

  .progress__label {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .progress__goal {
    display: grid;
    gap: var(--space-4);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    box-shadow: var(--shadow-card);
    min-inline-size: 0;
  }

  @media (min-width: 48rem) {
    .progress__goal {
      grid-template-columns: minmax(0, 1fr) minmax(0, auto);
      align-items: start;
      gap: var(--space-8);
    }

    .progress__grade {
      min-inline-size: 11rem;
    }
  }

  .progress__goal-main,
  .progress__grade {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .progress__goal-value {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-snug);
  }

  .progress__grade-value {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-snug);
  }

  .progress__grade-pending {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .progress__note {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .progress__skills {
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

  .progress__section-intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .progress__meta {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .skill-rows {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    box-shadow: var(--shadow-card);
    list-style: none;
    min-inline-size: 0;
  }

  .skill-row {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border-block-end: var(--border-width) solid var(--color-border);
  }

  .skill-row:last-child {
    border-block-end: 0;
  }

  .skill-row__top {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
    min-inline-size: 0;
  }

  @media (min-width: 48rem) {
    .skill-row__top {
      grid-template-columns: minmax(10rem, 1.2fr) minmax(8rem, 1fr) minmax(4.5rem, 0.55fr) minmax(11rem, 1.1fr);
      align-items: start;
      gap: var(--space-4);
    }
  }

  .skill-row__identity {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .skill-row__bar {
    inline-size: 0.25rem;
    block-size: 1.5rem;
    border-radius: var(--radius-sm);
    background: var(--skill-accent, var(--color-primary));
    flex: 0 0 auto;
  }

  .skill-row__name {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .skill-row__pill {
    display: inline-flex;
    align-items: center;
    padding-block: 0.1rem;
    padding-inline: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    white-space: nowrap;
  }

  .skill-row__estimate {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    min-inline-size: 0;
  }

  .skill-row__estimate-value {
    font-size: var(--text-2xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
  }

  .skill-row__interval {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .skill-row__empty {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .skill-row__goal {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    min-inline-size: 0;
  }

  .skill-row__label {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .skill-row__goal-value {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-snug);
  }

  .skill-row__path {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    min-inline-size: 0;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .skill-row__expected {
    margin: 0;
  }

  .skill-row__gap {
    margin: 0;
    color: var(--color-text-muted);
  }

  .skill-row__no-path {
    margin: 0;
    color: var(--color-text-muted);
  }

  .skill-row__track {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .skill-bar {
    position: relative;
    block-size: 0.75rem;
    border-radius: var(--radius-round);
    background: var(--color-surface-alt);
  }

  .skill-bar__band {
    position: absolute;
    inset-block: 0;
    border-radius: var(--radius-round);
    background: var(--skill-soft, var(--color-primary-soft));
  }

  .skill-bar__estimate {
    position: absolute;
    inset-block-start: -0.2rem;
    inline-size: 0.25rem;
    block-size: 1.15rem;
    margin-inline-start: -0.125rem;
    border-radius: var(--radius-sm);
    background: var(--skill-accent, var(--color-primary));
  }

  .skill-bar__expected {
    position: absolute;
    inset-block: -0.15rem;
    inline-size: 0.125rem;
    margin-inline-start: -0.0625rem;
    background: var(--color-text-strong, var(--color-text));
  }

  .skill-bar__goal {
    position: absolute;
    inset-block: -0.15rem;
    inline-size: 0.125rem;
    margin-inline-start: -0.0625rem;
    background: var(--color-exam, var(--color-text-muted));
  }

  .skill-row__legend {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .skill-row__legend span {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
  }

  .legend-swatch {
    display: inline-block;
    inline-size: 0.5rem;
    block-size: 0.5rem;
    flex: 0 0 auto;
  }

  .legend-swatch--band {
    border-radius: var(--radius-sm);
    background: var(--skill-soft, var(--color-primary-soft));
  }

  .legend-swatch--estimate {
    border-radius: var(--radius-sm);
    background: var(--skill-accent, var(--color-primary));
  }

  .legend-swatch--expected {
    inline-size: 0.125rem;
    block-size: 0.75rem;
    background: var(--color-text-strong, var(--color-text));
  }

  .legend-swatch--goal {
    inline-size: 0.125rem;
    block-size: 0.75rem;
    background: var(--color-exam, var(--color-text-muted));
  }

  .skill-row__alert {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-exam-soft, var(--color-surface-alt));
    color: var(--color-text);
  }

  .skill-row__badge {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    align-self: flex-start;
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-snug);
  }

  .skill-row__focus,
  .skill-row__week {
    margin: 0;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .skill-row__focus {
    font-weight: var(--font-weight-semibold);
  }

  .skill-row__week {
    color: var(--color-text-muted);
  }

  .progress-lower {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-4);
    align-items: start;
    min-inline-size: 0;
  }

  @media (min-width: 64rem) {
    .progress-lower {
      grid-template-columns: minmax(0, 1.55fr) minmax(17rem, 0.85fr);
    }
  }

  .progress__repertoire {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    box-shadow: var(--shadow-card);
  }

  .progress__repertoire h2 {
    font-size: var(--text-lg);
  }

  .progress__list {
    display: flex;
    flex-direction: column;
    margin: var(--space-1) 0 0;
    padding: 0;
    list-style: none;
  }

  .progress__row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
    padding-block: var(--space-2);
    border-block-end: var(--border-width) solid var(--color-border);
    font-size: var(--text-sm);
  }

  .progress__row:last-child {
    border-block-end: 0;
  }

  .progress__row-label {
    color: var(--color-text);
  }

  .progress__row-count {
    font-weight: var(--font-weight-bold);
  }

  .progress__empty {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding-block: var(--space-2);
  }

  .progress__empty-title {
    margin: 0;
    font-weight: var(--font-weight-semibold);
  }

  .progress__empty-text {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .progress__notebook {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface);
  }

  .progress__notebook-copy {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }
</style>

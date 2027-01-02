<script lang="ts">
  import { resolve } from '$app/paths';
  import { planExplanationForDisplay } from '$lib/shared/plan-copy';
  import { hasVocabEstimate } from '$lib/shared/vocab-result';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import PlacementResultInitial from '$lib/components/placement/PlacementResultInitial.svelte';
  import { normalizePlacementResultInitial } from '$lib/client/placement-result';
  import { copy, formatMessage } from '$lib/i18n';
  import { skillToneClass } from '$lib/skill-tone';
  import type {
    ResultData,
    ResultEstimate,
    ResultSlot,
    SkillKey
  } from '$lib/components/placement/types';

  // Contrato con src/routes/app/placement/result/+page.server.ts (auth-dev):
  // load → { plan, estimates: [{ skill, lo, hi, provisional, basis }],
  // vocabulary, phaveBand, goal }. Sin medias únicas ni "pass"/"fail";
  // el servidor redirige a /app si el bloque 1 no está completo.
  let { data }: { data: ResultData } = $props();

  // H-404 · misma ruta que H-108: con bloque 3 completado el load trae
  // `mode:'initial'` y se pinta el punto de partida completo; si solo está el
  // bloque 1, `normalizePlacementResultInitial` devuelve null y se conserva
  // H-108 provisional intacto (mismas clases/tests).
  const initialResult = $derived(normalizePlacementResultInitial(data));

  const SKILL_ORDER: SkillKey[] = [
    'reading',
    'use_of_english',
    'writing',
    'listening',
    'speaking'
  ];
  const SKILL_LABELS = copy.placement.result.skills as Record<string, string>;
  const DAY_LABELS = copy.placement.result.days as Record<string, string>;

  // Escala Cambridge English para dibujar el rango (puntuacion.md §4.1).
  const SCALE_MIN = 142;
  const SCALE_MAX = 210;

  const plan = $derived(data.plan ?? null);
  const estimates = $derived(data.estimates ?? []);
  const goalTarget = $derived(data.goal?.target ?? 193);
  const goalExamDate = $derived(data.goal?.examDate ?? null);
  const vocabulary = $derived(data.vocabulary ?? null);
  const phaveBand = $derived(data.phaveBand ?? plan?.phaveBand ?? null);

  /** Una fila por destreza, en orden fijo, con su rango. */
  const skills = $derived(
    SKILL_ORDER.map((skill) => {
      const found = estimates.find((estimate) => estimate.skill === skill);
      return found ? { ...found, skill } : null;
    }).filter((row): row is ResultEstimate & { skill: SkillKey } => row !== null)
  );

  // El intervalo llega con decimales (Kalman); en pantalla se muestra como
  // rango entero y nunca más estrecho que el dato: se redondea hacia fuera.
  const skillRows = $derived(
    skills.map((row) => {
      const lo = Math.floor(row.lo);
      const hi = Math.ceil(row.hi);
      return { ...row, lo, hi, band: rangeBand(lo, hi) };
    })
  );

  const hasData = $derived(Boolean(plan) && skills.length > 0);
  const hasSelfAssessment = $derived(
    skills.some((row) => row.basis === 'self_assessment')
  );

  const goalText = $derived.by(() => {
    if (!data.goal) return '';
    if (goalExamDate) {
      return formatMessage(copy.placement.result.goalWithDate, {
        target: goalTarget,
        date: formatDate(goalExamDate, 'long')
      });
    }
    return formatMessage(copy.placement.result.goal, { target: goalTarget });
  });
  const subtitleText = $derived(
    goalText
      ? `${goalText} · ${copy.placement.result.subtitle}`
      : copy.placement.result.subtitle
  );

  const allocation = $derived(
    SKILL_ORDER.map((skill) => ({
      skill,
      label: SKILL_LABELS[skill] ?? skill,
      value: Math.max(0, plan?.allocation?.[skill] ?? 0)
    })).filter((row) => row.value > 0)
  );
  const allocationTotal = $derived(
    allocation.reduce((sum, row) => sum + row.value, 0) || 1
  );
  const allocationAria = $derived(
    formatMessage(copy.placement.result.allocationLabel, {
      items: allocation.map((row) => `${row.label} ${formatPercent(row.value)}`).join(', ')
    })
  );

  const weeks = $derived.by(() => {
    const slots = plan?.slots ?? [];
    const starts: string[] = [];
    for (const start of plan?.weekStarts ?? []) {
      if (start && !starts.includes(start)) starts.push(start);
    }
    for (const slot of slots) {
      if (slot.weekStart && !starts.includes(slot.weekStart)) starts.push(slot.weekStart);
    }
    starts.sort();
    return starts.map((weekStart, index) => {
      const weekSlots = slots
        .filter((slot) => slot.weekStart === weekStart)
        .sort(
          (a, b) =>
            (a.day ?? 99) - (b.day ?? 99) ||
            skillIndex(a.skill) - skillIndex(b.skill)
        );
      const totalMinutes = weekSlots.reduce((sum, slot) => sum + (slot.minutes ?? 0), 0);
      return {
        weekStart,
        label: formatMessage(copy.placement.result.weekLabel, {
          number: index + 1,
          date: formatDate(weekStart, 'short')
        }),
        totalMinutes,
        slots: weekSlots
      };
    });
  });

  function skillIndex(skill: string): number {
    const index = SKILL_ORDER.indexOf(skill as SkillKey);
    return index === -1 ? SKILL_ORDER.length : index;
  }

  function formatPercent(value: number): string {
    return Number.isInteger(value) ? `${value}%` : `${value.toFixed(1)}%`;
  }

  function formatDate(iso: string, style: 'short' | 'long'): string {
    const date = new Date(`${iso}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return iso;
    return new Intl.DateTimeFormat(
      'en-GB',
      style === 'short'
        ? { day: 'numeric', month: 'short', timeZone: 'UTC' }
        : { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }
    ).format(date);
  }

  function capitalize(value: string): string {
    return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
  }

  function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
  }

  /** Posición del rango [lo, hi] en la escala 142–210, en porcentaje. */
  function rangeBand(lo: number, hi: number): { start: number; width: number } {
    const span = SCALE_MAX - SCALE_MIN;
    const start = ((clamp(lo, SCALE_MIN, SCALE_MAX) - SCALE_MIN) / span) * 100;
    const end = ((clamp(hi, SCALE_MIN, SCALE_MAX) - SCALE_MIN) / span) * 100;
    const width = Math.min(Math.max(end - start, 2), 100 - start);
    return { start, width };
  }

  const goalMarker = $derived(
    ((clamp(goalTarget, SCALE_MIN, SCALE_MAX) - SCALE_MIN) / (SCALE_MAX - SCALE_MIN)) * 100
  );

  function slotDay(slot: ResultSlot): string {
    if (slot.day === null || slot.day === undefined) {
      return copy.placement.result.slotThisWeek;
    }
    return DAY_LABELS[String(slot.day)] ?? String(slot.day);
  }

  function slotKindNote(slot: ResultSlot): string {
    if (slot.kind === 'self_reported') return copy.placement.result.slotGuided;
    if (slot.kind === 'weekly_writing') return copy.placement.result.slotWeeklyWriting;
    return '';
  }

  function slotKey(slot: ResultSlot, index: number): string {
    return slot.slotKey ?? `${slot.weekStart}-${slot.day ?? 'w'}-${slot.skill}-${index}`;
  }
</script>

<svelte:head>
  <title>Your starting point · C1 Advanced</title>
</svelte:head>

{#if initialResult}
  <PlacementResultInitial result={initialResult} />
{:else}
<AppShell variant="learner" wide="dashboard">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbar()}
    <Link href={resolve('/app')} standalone>{copy.placement.result.back}</Link>
    <span class="result__topbar">{copy.placement.result.topbar}</span>
  {/snippet}

  {#if hasData && plan}
    <div class="result">
      <header class="result__intro">
        <h1>{copy.placement.result.title}</h1>
        <p class="result__subtitle">{subtitleText}</p>
      </header>

      <Alert tone="info" title={copy.placement.result.provisionalTitle}>
        {copy.placement.result.provisionalText}
      </Alert>

      <div class="result__grid">
        <section class="result__section result__skills" aria-labelledby="skills-title">
            <h2 class="result__h2" id="skills-title">{copy.placement.result.skillsTitle}</h2>
            <ul class="skills">
                {#each skillRows as row (row.skill)}
                  <li class={`skill ${skillToneClass(row.skill)}`} data-skill={row.skill}>
                    <div class="skill__row">
                      <span class="skill__name">{SKILL_LABELS[row.skill] ?? row.skill}</span>
                      {#if row.provisional}
                        <span class="skill__tag">{copy.placement.result.provisionalTag}</span>
                      {/if}
                      <span class="skill__range">
                        <span class="visually-hidden">
                          {formatMessage(copy.placement.result.rangeAria, {
                            lo: row.lo,
                            hi: row.hi
                          })}
                        </span>
                        <span aria-hidden="true">{row.lo}–{row.hi}</span>
                      </span>
                    </div>
                    <div class="skill__bar" aria-hidden="true">
                      <span
                        class="skill__band"
                        style="inset-inline-start: {row.band.start}%; inline-size: {row.band.width}%"
                      ></span>
                      <span
                        class="skill__goal"
                        style="inset-inline-start: {goalMarker}%"
                      ></span>
                    </div>
                  </li>
                {/each}
              </ul>
              <p class="result__note">{copy.placement.result.wideRangesNote}</p>
              {#if hasSelfAssessment}
                <p class="result__note">{copy.placement.result.selfAssessmentNote}</p>
              {/if}
              {#if data.goal}
                <p class="result__note">
                  {formatMessage(copy.placement.result.goalMarkerNote, { target: goalTarget })}
                </p>
              {/if}
          </section>

          {#if vocabulary || phaveBand !== null}
            <div class="result__tiles">
              {#if vocabulary}
                <Card>
                  <p class="tile__label">{copy.placement.result.vocabLabel}</p>
                  {#if hasVocabEstimate(vocabulary.range)}
                    <p class="tile__value">
                      {formatMessage(copy.placement.result.vocabRange, {
                        min: new Intl.NumberFormat('en-GB').format(vocabulary.range.min),
                        max: new Intl.NumberFormat('en-GB').format(vocabulary.range.max)
                      })}
                    </p>
                    <p class="tile__caption">
                      {vocabulary.reliable === false
                        ? copy.placement.result.vocabLowReliability
                        : copy.placement.result.vocabCaption}
                    </p>
                  {:else}
                    <!-- Punto 57: sin cifra ni «solid» cuando no hubo estimación. -->
                    <p class="tile__unavailable" id="result-vocab-unavailable">
                      {copy.placement.result.vocabUnavailable}
                    </p>
                    <p class="tile__caption" id="result-vocab-unavailable-note">
                      {copy.placement.result.vocabUnavailableNote}
                    </p>
                  {/if}
                </Card>
              {/if}
              {#if phaveBand !== null}
                <Card>
                  <p class="tile__label">{copy.placement.result.phrasalLabel}</p>
                  <p class="tile__value">
                    {formatMessage(copy.placement.result.phrasalBand, { band: phaveBand })}
                  </p>
                  <p class="tile__caption">
                    {formatMessage(copy.placement.result.phrasalNote, { band: phaveBand })}
                  </p>
                </Card>
              {/if}
            </div>
          {/if}

          <section class="plan-card" aria-labelledby="plan-title">
            <h2 class="result__h2" id="plan-title">{copy.placement.result.planTitle}</h2>

            {#if allocation.length > 0}
              <div class="alloc">
                <p class="alloc__title">{copy.placement.result.allocationTitle}</p>
                <div class="alloc__bar" role="img" aria-label={allocationAria}>
                  {#each allocation as row (row.skill)}
                    <span
                      class={`alloc__segment ${skillToneClass(row.skill)}`}
                      style="inline-size: {(row.value / allocationTotal) * 100}%"
                    ></span>
                  {/each}
                </div>
                <ul class="alloc__legend">
                  {#each allocation as row (row.skill)}
                    <li class="alloc__item">
                      <span class={`alloc__mark ${skillToneClass(row.skill)}`} aria-hidden="true"></span>
                      <span class="alloc__skill">{row.label}</span>
                      <span class="alloc__percent">{formatPercent(row.value)}</span>
                    </li>
                  {/each}
                </ul>
              </div>
            {/if}

            {#each plan.explanations ?? [] as explanation, index (index)}
              <p class="plan-card__text">{planExplanationForDisplay(explanation)}</p>
            {/each}

            <ul class="plan-card__facts">
              {#if plan.writingGenre}
                <li>{formatMessage(copy.placement.result.planGenre, { genre: capitalize(plan.writingGenre) })}</li>
              {/if}
              {#if plan.sessionTargetMinutes && plan.sessionsPerWeek}
                <li>
                  {formatMessage(copy.placement.result.planTime, {
                    minutes: plan.sessionTargetMinutes,
                    days: plan.sessionsPerWeek
                  })}
                </li>
              {/if}
              {#if plan.newItemsPerDay}
                <li>{formatMessage(copy.placement.result.planNewItems, { count: plan.newItemsPerDay })}</li>
              {/if}
              {#if phaveBand !== null}
                <li>{formatMessage(copy.placement.result.planPhrasal, { band: phaveBand })}</li>
              {/if}
            </ul>

            {#if weeks.length > 0}
              <div class="weeks">
                {#each weeks as week (week.weekStart)}
                  <section class="week" aria-labelledby={`week-${week.weekStart}`}>
                    <div class="week__head">
                      <h3 class="week__title" id={`week-${week.weekStart}`}>{week.label}</h3>
                      <span class="week__total">
                        {formatMessage(copy.placement.result.weekTotal, {
                          minutes: week.totalMinutes
                        })}
                      </span>
                    </div>
                    <ul class="week__slots">
                      {#each week.slots as slot, index (slotKey(slot, index))}
                        <li class="slot">
                          <span class="slot__day">{slotDay(slot)}</span>
                          <span class={`slot__dot ${skillToneClass(slot.skill)}`} aria-hidden="true"></span>
                          <span class="slot__skill">
                            {SKILL_LABELS[slot.skill] ?? slot.skill}
                            {#if slotKindNote(slot)}
                              <span class="slot__kind">· {slotKindNote(slot)}</span>
                            {/if}
                          </span>
                          <span class="slot__minutes">
                            {formatMessage(copy.app.minutes, { minutes: slot.minutes ?? 0 })}
                          </span>
                        </li>
                      {/each}
                    </ul>
                  </section>
                {/each}
              </div>
            {/if}
          </section>

          <div class="result__actions">
            <LinkButton href={resolve('/app/today')} fullWidth>
              {copy.placement.result.startCta}
            </LinkButton>
            <LinkButton href={resolve('/account')} variant="ghost" fullWidth>
              {copy.placement.result.accountCta}
            </LinkButton>
          </div>
      </div>
    </div>
  {:else}
    <div class="result">
      <Alert tone="error">{copy.placement.result.errors.generic}</Alert>
      <div>
        <Link href={resolve('/app')} standalone>{copy.placement.result.errors.back}</Link>
      </div>
    </div>
  {/if}
</AppShell>
{/if}

<style>
  .result {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .result__topbar {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    text-align: end;
  }

  .result__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .result__subtitle {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .result__grid {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .result__main,
  .result__aside {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-inline-size: 0;
  }

  .result__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .result__h2 {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
  }

  .result__note {
    margin-block-start: var(--space-2);
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .skills {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .skill {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-block-start: var(--border-width-accent) solid var(--skill-accent);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .skill__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .skill__name {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .skill__tag {
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--skill-soft);
    color: var(--color-text);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .skill__range {
    margin-inline-start: auto;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-bold);
    font-variant-numeric: tabular-nums;
    line-height: var(--leading-snug);
  }

  .skill__bar {
    position: relative;
    block-size: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
  }

  .skill__band {
    position: absolute;
    inset-block: 0;
    border-radius: var(--radius-sm);
    background: var(--skill-accent-strong);
    box-shadow: inset 0 0 0 var(--border-width) var(--skill-accent-strong);
  }

  .skill__goal {
    position: absolute;
    inset-block: calc(var(--space-1) * -1);
    inline-size: var(--border-width-strong);
    margin-inline-start: calc(var(--border-width-strong) / -2);
    border-radius: var(--border-width);
    background: var(--color-exam);
  }

  .result__tiles {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
  }

  .tile__label {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .tile__value {
    margin-block: var(--space-1);
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .tile__caption {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .tile__unavailable {
    margin-block: var(--space-1);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .plan-card {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-4);
    border: var(--border-width-strong) solid var(--color-primary);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .alloc {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .alloc__title {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .alloc__bar {
    display: flex;
    overflow: hidden;
    block-size: var(--space-5);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
  }

  .alloc__segment {
    block-size: 100%;
    border-inline-end: var(--border-width) solid var(--color-bg);
    background: var(--skill-accent);
  }

  .alloc__segment:last-child {
    border-inline-end: 0;
  }

  .alloc__legend {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr));
    gap: var(--space-2) var(--space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .alloc__item {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-inline-size: 0;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .alloc__mark {
    flex: 0 0 auto;
    inline-size: var(--space-2);
    block-size: var(--space-2);
    border-radius: var(--radius-round);
    background: var(--skill-accent);
  }

  .alloc__skill {
    color: var(--color-text);
    min-inline-size: 0;
  }

  .alloc__percent {
    margin-inline-start: auto;
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
    font-variant-numeric: tabular-nums;
  }

  .plan-card__text {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .plan-card__facts {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .plan-card__facts li {
    padding-inline-start: var(--space-3);
    position: relative;
  }

  .plan-card__facts li::before {
    content: '';
    position: absolute;
    inset-inline-start: 0;
    inset-block-start: calc((var(--leading-snug) * var(--text-sm) - var(--space-1)) / 2);
    inline-size: var(--space-1);
    block-size: var(--space-1);
    border-radius: var(--radius-round);
    background: var(--color-primary);
  }

  .weeks {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding-block-start: var(--space-4);
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .week {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .week__head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .week__title {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .week__total {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .week__slots {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .slot {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    padding-block: var(--space-1);
    border-block-end: var(--border-width) solid var(--color-border);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .slot:last-child {
    border-block-end: 0;
  }

  .slot__dot {
    flex: 0 0 auto;
    inline-size: 0.5rem;
    block-size: 0.5rem;
    border-radius: var(--radius-round);
    background: var(--skill-accent);
  }

  .slot__day {
    flex: 0 0 auto;
    min-inline-size: var(--space-8);
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
  }

  .slot__skill {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  .slot__kind {
    color: var(--color-text-muted);
    font-weight: var(--font-weight-regular);
  }

  .slot__minutes {
    flex: 0 0 auto;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
  }

  .result__actions {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  /* ≥64rem: cinco tarjetas de destreza en una fila. */
  @media (min-width: 64rem) {
    .skills {
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: var(--space-2);
    }

    .skill {
      gap: var(--space-1);
      padding: var(--space-3);
    }

    .skill__name {
      font-size: var(--text-xs);
    }

    .skill__range {
      font-size: var(--text-lg);
    }

    .skill__tag {
      padding-block: 0;
    }
  }

  /* ≥80rem: plan (40rem, 2/3) + vocabulario y phrasal verbs (20rem, 1/3). */
  @media (min-width: 80rem) {
    .result__grid {
      display: grid;
      grid-template-columns: minmax(0, var(--content-max)) minmax(0, var(--rail-width));
      grid-template-areas:
        'skills skills'
        'plan tiles'
        'plan actions';
      gap: var(--space-5) var(--space-8);
      align-items: start;
    }

    .result__skills {
      grid-area: skills;
    }

    .plan-card {
      grid-area: plan;
    }

    .result__tiles {
      grid-area: tiles;
      grid-template-columns: minmax(0, 1fr);
    }

    .result__actions {
      grid-area: actions;
    }
  }
</style>

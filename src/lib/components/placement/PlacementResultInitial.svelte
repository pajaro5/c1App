<script lang="ts">
  import { resolve } from '$app/paths';
  import { planExplanationForDisplay } from '$lib/shared/plan-copy';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import { skillToneClass } from '$lib/skill-tone';
  import type { InitialSkill, PlacementResultInitialView } from '$lib/client/placement-result';

  // H-404 · punto de partida resumido cuando el bloque 3 está completado
  // (`mode='initial'`) y variante reassessment (misma familia, H-405).
  // Punto 16 del encargo: cabecera breve + nivel C1 Advanced + 2 prioridades
  // (dos medias más bajas de las estimaciones disponibles, incluidas las
  // provisionales) + This week + See details nativo cerrado por defecto.
  // H-108 (solo bloque 1) NO usa este componente y queda como está.
  let {
    result,
    variant = 'initial'
  }: { result: PlacementResultInitialView; variant?: 'initial' | 'reassessment' } = $props();

  const SKILL_ORDER = ['use_of_english', 'reading', 'listening', 'writing', 'speaking'] as const;

  const c = $derived(
    variant === 'reassessment' ? copy.placement.resultReassessment : copy.placement.resultInitial
  );
  const skillLabels = $derived(c.skills as Record<string, string>);
  const rootId = $derived(variant === 'reassessment' ? 'reassessment-result' : 'placement-result');

  const goalTarget = $derived(result.goal.target);
  const goalExamDate = $derived(result.goal.examDate);
  const goalExamDateText = $derived(goalExamDate ? formatDate(goalExamDate, 'long') : '');

  const pendingSkills = $derived(result.skills.filter((skill) => skill.status === 'pending'));
  const hasPending = $derived(pendingSkills.length > 0);

  const skillRows = $derived(
    result.skills.map((skill) => ({
      skill,
      label: labelFor(skill),
      interval: intervalFor(skill),
      note: noteFor(skill),
      ai: showsAiLabel(skill),
      low: showsLowConfidence(skill)
    }))
  );

  // Dos prioridades = medias más bajas de las estimaciones disponibles (sin
  // inventar: solo las que tienen `mean`; si hay menos de dos, las que haya).
  const prioritySkills = $derived.by<InitialSkill[]>(() => {
    const withMean = result.skills.filter(
      (skill) =>
        skill.estimate !== null &&
        typeof skill.estimate.mean === 'number' &&
        Number.isFinite(skill.estimate.mean)
    );
    return [...withMean]
      .sort((a, b) => {
        const diff = (a.estimate?.mean ?? 0) - (b.estimate?.mean ?? 0);
        if (diff !== 0) return diff;
        return skillOrder(a.key) - skillOrder(b.key);
      })
      .slice(0, 2);
  });
  const priorityRows = $derived(
    prioritySkills.map((skill, index) => ({
      skill,
      index,
      range: intervalFor(skill)
    }))
  );
  const priorityCount = $derived(prioritySkills.length);
  const prioritiesTitle = $derived(
    priorityCount === 2
      ? c.prioritiesTitleTwo
      : priorityCount === 1
        ? c.prioritiesTitleOne
        : c.prioritiesTitleNone
  );
  const prioritiesNote = $derived(
    priorityCount === 2
      ? c.prioritiesNoteTwo
      : priorityCount === 1
        ? c.prioritiesNoteOne
        : c.prioritiesNoteNone
  );

  type WeekRow = {
    week: 1 | 2;
    start: string;
    date: string;
    slots: PlacementResultInitialView['plan']['slots'];
    focus: string;
    part: string;
  };

  // Dos semanas del plan vigente (H-108 `plan.weekStarts`/`plan.slots`): foco y
  // parte de examen (C-09) por semana, sin regenerar ni inventar plan.
  const weeks = $derived.by<WeekRow[]>(() => {
    const starts = result.plan.weekStarts;
    const allSlots = result.plan.slots;
    return ([1, 2] as const).map((weekNumber) => {
      const start = starts[weekNumber - 1] ?? '';
      const slots = start
        ? allSlots
            .filter((slot) => slot.weekStart === start)
            .sort(
              (a, b) =>
                (a.day ?? 99) - (b.day ?? 99) || skillOrder(a.skill) - skillOrder(b.skill)
            )
        : weekNumber === 1 && starts.length === 0
          ? allSlots
          : [];
      const focus = uniqueStrings(slots.map((slot) => slot.focus)).join(' · ');
      const part = uniqueStrings(
        slots.map((slot) => {
          if (slot.examLabel) return slot.examLabel;
          if (slot.examPart !== null) return `Part ${slot.examPart}`;
          return '';
        })
      ).join(' · ');
      return {
        week: weekNumber,
        start,
        date: start ? formatDate(start, 'short') : '',
        slots,
        focus,
        part
      };
    });
  });

  // This week = primera semana del plan (semana en que se crea el punto de
  // partida). Las actividades se agrupan por destreza; los colores acompañan
  // siempre al nombre (nunca solo color).
  const currentWeek = $derived(weeks[0]);
  const thisWeekFocus = $derived.by(() => {
    const priorityLabels = prioritySkills.map((skill) => labelFor(skill));
    if (priorityLabels.length > 0) return joinList(priorityLabels);
    const labels = uniqueStrings(
      (currentWeek?.slots ?? []).map((slot) => skillLabels[slot.skill] ?? slot.skill)
    );
    return joinList(labels);
  });
  const weekActivities = $derived.by(() => {
    const slots = currentWeek?.slots ?? [];
    const bySkill: Record<string, PlacementResultInitialView['plan']['slots']> = {};
    for (const slot of slots) {
      bySkill[slot.skill] ??= [];
      bySkill[slot.skill].push(slot);
    }
    const priorityKeys = prioritySkills.map((skill) => skill.key as string);
    const order = [
      ...priorityKeys,
      ...SKILL_ORDER.filter((skill) => !priorityKeys.includes(skill))
    ];
    return order
      .filter((skill) => Boolean(bySkill[skill]))
      .map((skill) => ({
        skill,
        label: skillLabels[skill] ?? skill,
        tone: skillToneClass(skill),
        text: activityText(skill, bySkill[skill] ?? [])
      }));
  });

  function skillOrder(skill: string): number {
    const index = SKILL_ORDER.indexOf(skill as (typeof SKILL_ORDER)[number]);
    return index === -1 ? SKILL_ORDER.length : index;
  }

  function labelFor(skill: InitialSkill): string {
    return skill.label || skillLabels[skill.key] || skill.key;
  }

  function intervalFor(skill: InitialSkill): { lo: number; hi: number } | null {
    if (!skill.estimate) return null;
    // Como H-108: se redondea hacia fuera para no estrechar el intervalo.
    return {
      lo: Math.floor(skill.estimate.lo),
      hi: Math.ceil(skill.estimate.hi)
    };
  }

  function activityText(
    skill: string,
    slots: PlacementResultInitialView['plan']['slots']
  ): string {
    if (slots.some((slot) => slot.kind === 'weekly_writing')) return c.activityWeeklyEssay;
    if (skill === 'use_of_english') return c.activityReview;
    if (skill === 'writing') return c.activityWriting;
    if (skill === 'reading') return c.activityReading;
    if (skill === 'speaking') return c.activitySpeaking;
    const parts = [
      ...new Set(
        slots
          .map((slot) => slot.examPart)
          .filter((part): part is number => typeof part === 'number' && Number.isFinite(part))
      )
    ].sort((a, b) => a - b);
    if (skill === 'listening' && parts.length > 0) {
      return formatMessage(c.activityParts, { parts: formatPartList(parts) });
    }
    return c.activityReview;
  }

  function formatPartList(parts: number[]): string {
    const values = parts.map(String);
    if (values.length <= 1) return values[0] ?? '';
    if (values.length === 2) return `${values[0]} and ${values[1]}`;
    return `${values.slice(0, -1).join(', ')} and ${values[values.length - 1]}`;
  }

  function joinList(values: string[]): string {
    if (values.length <= 1) return values[0] ?? '';
    if (values.length === 2) return `${values[0]} and ${values[1]}`;
    return `${values.slice(0, -1).join(', ')} and ${values[values.length - 1]}`;
  }

  function uniqueStrings(values: string[]): string[] {
    const out: string[] = [];
    for (const value of values) {
      const trimmed = value.trim();
      if (trimmed && !out.includes(trimmed)) out.push(trimmed);
    }
    return out;
  }

  function formatDate(iso: string, style: 'short' | 'long'): string {
    const date = new Date(`${iso}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return iso;
    try {
      return new Intl.DateTimeFormat(
        'en-GB',
        style === 'short'
          ? { day: 'numeric', month: 'short', timeZone: 'UTC' }
          : { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }
      ).format(date);
    } catch {
      return iso;
    }
  }

  function noteFor(skill: InitialSkill): string {
    if (skill.note) return skill.note;
    const notes = c.notes;
    if (skill.status === 'self_assessment_only') return notes.speakingNoMic;
    if (skill.status === 'pending') {
      if (skill.key === 'writing') return notes.writingPending;
      if (skill.key === 'speaking') return notes.speakingPending;
      return notes.notAvailable;
    }
    if (skill.status === 'not_authorized') {
      if (skill.key === 'writing') return notes.writingNotAuthorized;
      if (skill.key === 'speaking') return notes.speakingNotAuthorized;
      return notes.notAvailable;
    }
    if (skill.status === 'partial') {
      if (skill.key === 'writing') return notes.writingPending;
      if (skill.key === 'speaking') return notes.speakingPending;
      return notes.notAvailable;
    }
    return skill.estimate ? '' : notes.notAvailable;
  }

  function showsAiLabel(skill: InitialSkill): boolean {
    return skill.aiLabel && (skill.key === 'writing' || skill.key === 'speaking');
  }

  function showsLowConfidence(skill: InitialSkill): boolean {
    return skill.lowConfidence && (skill.key === 'writing' || skill.key === 'speaking');
  }
</script>

<svelte:head>
  <title>{c.title} · C1 Advanced</title>
</svelte:head>

<AppShell variant="learner" wide="dashboard">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}
  {#snippet topbar()}
    <Link href={resolve('/app/progress')} standalone id="placement-result-back">{c.back}</Link>
  {/snippet}

  <div
    class="result-summary"
    id={rootId}
    data-mode={variant}
    data-completed-blocks="3"
  >
    <header class="result-summary__intro">
      <p class="result-summary__kicker">{c.kicker}</p>
      <h1 id="placement-result-title" tabindex="-1">{c.title}</h1>
      <p class="result-summary__subtitle">{c.subtitle}</p>
      <p class="result-summary__provisional" id="placement-result-provisional">
        {result.provisionalText || c.provisional}
      </p>
    </header>

    {#if hasPending}
      <p class="result-summary__pending" id="placement-result-pending-note" role="status">
        {c.pendingNote}
      </p>
    {/if}

    <div class="result-summary__grid">
      <section
        class="result-summary__card result-summary__level"
        aria-labelledby="placement-result-level-title"
      >
        <h2 class="result-summary__card-title" id="placement-result-level-title">{c.levelTitle}</h2>
        <p class="result-summary__level-value">
          <span class="result-summary__level-code">{c.levelValue}</span>
          <span class="result-summary__level-name">{c.levelLabel}</span>
        </p>
        <p class="result-summary__level-note">{c.levelNote}</p>
        <div
          class="result-summary__goal"
          id="placement-result-goal"
          data-target={goalTarget}
          data-exam-date={goalExamDate ?? undefined}
        >
          <div class="result-summary__goal-item">
            <h3 class="result-summary__label" id="placement-result-goal-title">{c.goalLabel}</h3>
            <p class="result-summary__goal-value">
              {formatMessage(c.goalInEach, { target: goalTarget })}
            </p>
          </div>
          {#if goalExamDateText}
            <div class="result-summary__goal-item">
              <h3 class="result-summary__label">{c.examDateLabel}</h3>
              <p class="result-summary__goal-value">{goalExamDateText}</p>
            </div>
          {/if}
        </div>
      </section>

      <section
        class="result-summary__card result-summary__priorities"
        id="placement-result-priorities"
        aria-labelledby="placement-result-priorities-title"
      >
        <p class="result-summary__kicker">{c.prioritiesKicker}</p>
        <h2 class="result-summary__h2" id="placement-result-priorities-title">{prioritiesTitle}</h2>
        <p class="result-summary__priority-note">{prioritiesNote}</p>
        {#if priorityCount > 0}
          <ol class="result-summary__priority-list">
            {#each priorityRows as row (row.skill.key)}
              <li
                class={`result-summary__priority ${skillToneClass(row.skill.key)}`}
                id={`placement-result-priority-${row.index + 1}`}
                data-skill={row.skill.key}
                data-priority={row.index + 1}
              >
                <p class="result-summary__priority-eyebrow">
                  {formatMessage(c.priorityLabel, { n: row.index + 1 })}
                </p>
                <h3 class="result-summary__priority-skill">{labelFor(row.skill)}</h3>
                {#if row.range}
                  <p class="result-summary__priority-range">{row.range.lo}–{row.range.hi}</p>
                {:else}
                  <p class="result-summary__priority-range">{c.notes.notAvailable}</p>
                {/if}
                <p class="result-summary__priority-meta">
                  {#if row.skill.estimate?.provisional}
                    <span class="result-summary__pill">{c.provisionalTag}</span>
                  {/if}
                  {formatMessage(c.startingEstimateGoal, { goal: goalTarget })}
                </p>
              </li>
            {/each}
          </ol>
        {:else}
          <p class="result-summary__empty">{c.prioritiesEmpty}</p>
        {/if}
      </section>
    </div>

    <section
      class="result-summary__card result-summary__week"
      id="placement-result-week"
      aria-labelledby="placement-result-week-title"
    >
      {#if currentWeek?.start}
        <p class="result-summary__kicker">
          {formatMessage(c.weekKicker, {
            week: currentWeek.week,
            date: formatDate(currentWeek.start, 'long')
          })}
        </p>
      {/if}
      <h2 class="result-summary__h2" id="placement-result-week-title">{c.thisWeekTitle}</h2>
      {#if thisWeekFocus}
        <p class="result-summary__focus-line">
          {formatMessage(c.focusLine, { focus: thisWeekFocus })}
        </p>
      {/if}
      {#if weekActivities.length > 0}
        <ul class="result-summary__activities" id="placement-result-week-activities">
          {#each weekActivities as activity (activity.skill)}
            <li class={`result-summary__activity ${activity.tone}`}>
              <span class="result-summary__dot" aria-hidden="true"></span>
              <span class="result-summary__activity-skill">{activity.label}</span>
              <span class="result-summary__activity-text">· {activity.text}</span>
            </li>
          {/each}
        </ul>
      {/if}
      <div class="result-summary__cta">
        <LinkButton
          id="placement-result-continue"
          href={resolve(result.todayHref as '/app/today')}
        >
          {c.continue}
        </LinkButton>
      </div>
    </section>

    <details class="result-summary__card result-summary__details" id="placement-result-details">
      <summary class="result-summary__summary">
        <span class="result-summary__summary-text">
          <span class="result-summary__summary-title">{c.detailsSummary}</span>
          <span class="result-summary__summary-desc">{c.detailsDescription}</span>
        </span>
        <span class="result-summary__chevron" aria-hidden="true">▸</span>
      </summary>
      <div class="result-summary__details-body">
        <section aria-labelledby="placement-result-skills-title">
          <h2 class="result-summary__h2" id="placement-result-skills-title">{c.skillsTitle}</h2>
          <ul class="result-summary__skills" id="placement-result-skills">
            {#each skillRows as row (row.skill.key)}
              <li
                class="result-summary__skill"
                data-skill={row.skill.key}
                data-status={row.skill.status}
                data-no-mic={row.skill.noMic ? 'true' : undefined}
              >
                <div class="result-summary__skill-head">
                  <h3 class="result-summary__skill-name">{row.label}</h3>
                  {#if row.interval}
                    <p
                      class="result-summary__skill-range"
                      id={`placement-result-interval-${row.skill.key}`}
                      data-lo={row.interval.lo}
                      data-hi={row.interval.hi}
                    >
                      <span id={`placement-result-estimate-${row.skill.key}`}>
                        {row.interval.lo}–{row.interval.hi}
                      </span>
                    </p>
                  {:else}
                    <p
                      class="result-summary__skill-range"
                      id={`placement-result-interval-${row.skill.key}`}
                    >
                      <span id={`placement-result-estimate-${row.skill.key}`}>
                        {c.notes.notAvailable}
                      </span>
                    </p>
                  {/if}
                </div>
                <div class="result-summary__skill-tags">
                  {#if row.skill.estimate?.provisional}
                    <span
                      class="result-summary__pill"
                      id={`placement-result-provisional-${row.skill.key}`}
                      data-provisional="true"
                    >
                      {c.provisionalTag}
                    </span>
                  {/if}
                  {#if row.ai}
                    <span class="result-summary__tag" id={`placement-result-ai-label-${row.skill.key}`}>
                      {c.aiLabel}
                    </span>
                  {/if}
                  {#if row.low}
                    <span
                      class="result-summary__tag"
                      id={`placement-result-low-confidence-${row.skill.key}`}
                    >
                      {c.lowConfidence}
                    </span>
                  {/if}
                </div>
                {#if row.note}
                  <p class="result-summary__skill-note" id={`placement-result-note-${row.skill.key}`}>
                    {row.note}
                  </p>
                {/if}
              </li>
            {/each}
          </ul>
        </section>

        <section id="placement-result-plan" aria-labelledby="placement-result-plan-title">
          <h2 class="result-summary__h2" id="placement-result-plan-title">{c.planTitle}</h2>
          <div class="result-summary__weeks">
            {#each weeks as week (week.week)}
              <section
                class="result-summary__week-item"
                id={`placement-result-week-${week.week}`}
                data-week={week.week}
                data-focus={week.focus}
                data-part={week.part}
                aria-labelledby={`placement-result-week-${week.week}-title`}
              >
                <div class="result-summary__week-head">
                  <h3
                    class="result-summary__week-title"
                    id={`placement-result-week-${week.week}-title`}
                  >
                    {formatMessage(c.weekLabel, { week: week.week })}
                  </h3>
                  {#if week.date}
                    <span class="result-summary__week-date">{week.date}</span>
                  {/if}
                </div>
                {#if week.focus}
                  <p class="result-summary__week-line">
                    <span class="result-summary__week-label">{c.focusLabel}:</span>
                    {week.focus}
                  </p>
                {/if}
                {#if week.part}
                  <p class="result-summary__week-line">
                    <span class="result-summary__week-label">{c.partLabel}:</span>
                    {week.part}
                  </p>
                {/if}
              </section>
            {/each}
          </div>
        </section>

        <section aria-labelledby="placement-result-how-title">
          <h2 class="result-summary__h2" id="placement-result-how-title">{c.howTitle}</h2>
          {#each result.plan.explanations as explanation, index (index)}
            <p class="result-summary__explanation">{planExplanationForDisplay(explanation)}</p>
          {/each}
        </section>

        <p class="result-summary__official">{c.officialNote}</p>
      </div>
    </details>
  </div>
</AppShell>

<style>
  .result-summary {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
    color: var(--color-text);
  }

  .result-summary__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .result-summary__kicker {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .result-summary h1 {
    margin: 0;
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .result-summary h1:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
    border-radius: var(--radius-sm);
  }

  .result-summary__subtitle {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
  }

  .result-summary__provisional {
    margin: var(--space-2) 0 0;
    padding-block: var(--space-3);
    padding-inline: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary-strong);
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .result-summary__pending {
    margin: 0;
    padding: var(--space-3) var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-sm);
  }

  .result-summary__grid {
    display: grid;
    gap: var(--space-4);
    align-items: stretch;
    min-inline-size: 0;
  }

  @media (min-width: 64rem) {
    .result-summary__grid {
      grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
    }
  }

  .result-summary__card {
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    box-shadow: var(--shadow-card);
  }

  .result-summary__card-title,
  .result-summary__h2 {
    margin: 0;
    font-size: var(--text-lg);
    line-height: var(--leading-snug);
  }

  .result-summary__card-title {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .result-summary__level {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .result-summary__level-value {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    margin: var(--space-1) 0 0;
  }

  .result-summary__level-code {
    font-size: 2.75rem;
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
    letter-spacing: -0.02em;
  }

  .result-summary__level-name {
    font-size: var(--text-xl);
    font-weight: var(--font-weight-semibold);
  }

  .result-summary__level-note {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .result-summary__goal {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
    gap: var(--space-3);
    margin-block-start: auto;
    padding-block-start: var(--space-3);
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .result-summary__label {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .result-summary__goal-value {
    margin: var(--space-1) 0 0;
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
  }

  .result-summary__priorities {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .result-summary__priority-note {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .result-summary__priority-list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
    margin: var(--space-1) 0 0;
    padding: 0;
    list-style: none;
  }

  @media (min-width: 30rem) {
    .result-summary__priority-list {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .result-summary__priority {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-block-start: var(--border-width-accent) solid var(--skill-accent, var(--color-primary));
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .result-summary__priority-eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .result-summary__priority-skill {
    margin: 0;
    font-size: var(--text-lg);
    line-height: var(--leading-snug);
  }

  .result-summary__priority-range {
    margin: 0;
    font-size: var(--text-2xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .result-summary__priority-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .result-summary__pill {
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

  .result-summary__empty {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .result-summary__week {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .result-summary__focus-line {
    margin: 0;
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
  }

  .result-summary__activities {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: var(--space-1) 0 0;
    padding: 0;
    list-style: none;
  }

  .result-summary__activity {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .result-summary__dot {
    inline-size: 0.55rem;
    block-size: 0.55rem;
    margin-inline-end: var(--space-1);
    border-radius: var(--radius-round);
    background: var(--skill-accent, var(--color-primary));
    flex: 0 0 auto;
  }

  .result-summary__activity-skill {
    font-weight: var(--font-weight-semibold);
  }

  .result-summary__activity-text {
    color: var(--color-text-muted);
  }

  .result-summary__cta {
    display: flex;
    margin-block-start: var(--space-2);
  }

  .result-summary__details {
    display: block;
    padding: 0;
    overflow: hidden;
  }

  .result-summary__summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    min-block-size: var(--target-min);
    padding: var(--space-4);
    cursor: pointer;
    list-style: none;
  }

  .result-summary__summary::-webkit-details-marker {
    display: none;
  }

  .result-summary__summary:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: calc(var(--focus-ring-width) * -1);
    border-radius: var(--radius-lg);
  }

  .result-summary__summary-text {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .result-summary__summary-title {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .result-summary__summary-desc {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .result-summary__chevron {
    flex: 0 0 auto;
    color: var(--color-text-muted);
    font-size: var(--text-lg);
    line-height: 1;
    transition: transform var(--duration-fast) var(--ease-standard);
  }

  .result-summary__details[open] .result-summary__chevron {
    transform: rotate(90deg);
  }

  .result-summary__details-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    padding: var(--space-4);
    padding-block-start: var(--space-4);
    border-block-start: var(--border-width) solid var(--color-border);
    min-inline-size: 0;
  }

  .result-summary__skills {
    display: flex;
    flex-direction: column;
    gap: 0;
    margin: var(--space-2) 0 0;
    padding: 0;
    list-style: none;
  }

  .result-summary__skill {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding-block: var(--space-3);
    border-block-end: var(--border-width) solid var(--color-border);
  }

  .result-summary__skill:last-child {
    border-block-end: 0;
  }

  .result-summary__skill-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .result-summary__skill-name {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
  }

  .result-summary__skill-range {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: var(--font-weight-bold);
  }

  .result-summary__skill-tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .result-summary__tag {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .result-summary__skill-note,
  .result-summary__explanation {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .result-summary__weeks {
    display: grid;
    gap: var(--space-3);
    margin: var(--space-2) 0 0;
  }

  @media (min-width: 48rem) {
    .result-summary__weeks {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .result-summary__week-item {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .result-summary__week-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .result-summary__week-title {
    margin: 0;
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
  }

  .result-summary__week-date {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
  }

  .result-summary__week-line {
    margin: 0;
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .result-summary__week-label {
    color: var(--color-text-muted);
    font-weight: var(--font-weight-semibold);
  }

  .result-summary__official {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
  }

  .result-summary__details-body > section {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  @media (max-width: 40rem) {
    .result-summary__cta :global(a) {
      inline-size: 100%;
      justify-content: center;
    }
  }
</style>

<script lang="ts">
  import { resolve } from '$app/paths';
  import { planExplanationForDisplay } from '$lib/shared/plan-copy';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import type { InitialSkill, PlacementResultInitialView } from '$lib/client/placement-result';

  // H-404 · punto de partida completo cuando el bloque 3 está completado
  // (`mode='initial'`). Misma ruta que H-108; H-108 sigue pintándose cuando
  // solo el bloque 1 está completo. Sin media/score global, sin bandas por
  // criterio y sin `trajectory`; intervalos lo–hi, meta y plan de 2 semanas.
  // La primera revisión semanal la crea el load y no se pinta aquí (H-612).
  let {
    result,
    variant = 'initial'
  }: { result: PlacementResultInitialView; variant?: 'initial' | 'reassessment' } = $props();

  const c = $derived(
    variant === 'reassessment' ? copy.placement.resultReassessment : copy.placement.resultInitial
  );
  const skillLabels = $derived(c.skills as Record<string, string>);
  const backHref = $derived(variant === 'reassessment' ? '/app/reassessment' : '/app');
  const rootId = $derived(variant === 'reassessment' ? 'reassessment-result' : 'placement-result');

  const goalTarget = $derived(result.goal.target);
  const goalExamDate = $derived(result.goal.examDate);
  const goalText = $derived.by(() => {
    if (goalExamDate) {
      return formatMessage(c.goalWithDate, {
        target: goalTarget,
        date: formatDate(goalExamDate, 'long')
      });
    }
    return formatMessage(c.goal, { target: goalTarget });
  });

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
        ? allSlots.filter((slot) => slot.weekStart === start)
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
      return new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: style === 'long' ? 'long' : 'short',
        year: style === 'long' ? 'numeric' : undefined,
        timeZone: 'UTC'
      }).format(date);
    } catch {
      return iso;
    }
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
    <Link href={resolve(backHref as '/app')} standalone id="placement-result-back">{c.back}</Link>
  {/snippet}

  <div
    class="result-initial"
    id={rootId}
    data-mode={variant}
    data-completed-blocks="3"
  >
    <header class="result-initial__intro">
      <h1 id="placement-result-title" tabindex="-1">{c.title}</h1>
      <p class="result-initial__provisional" id="placement-result-provisional">
        {result.provisionalText || c.provisional}
      </p>
    </header>

    {#if hasPending}
      <p class="result-initial__pending" id="placement-result-pending-note" role="status">
        {c.pendingNote}
      </p>
    {/if}

    <div class="result-initial__grid">
      <section
        class="result-initial__section result-initial__skills"
        aria-labelledby="placement-result-skills-title"
      >
        <h2 class="result-initial__h2" id="placement-result-skills-title">{c.skillsTitle}</h2>
        <ul class="result-initial__skill-list" id="placement-result-skills">
          {#each skillRows as row (row.skill.key)}
            <li
              class="result-initial__skill"
              data-skill={row.skill.key}
              data-status={row.skill.status}
              data-no-mic={row.skill.noMic ? 'true' : undefined}
            >
              <div class="result-initial__skill-head">
                <h3 class="result-initial__skill-name">{row.label}</h3>
                {#if row.interval}
                  <p class="result-initial__estimate" id={`placement-result-estimate-${row.skill.key}`}>
                    <span
                      class="result-initial__interval"
                      id={`placement-result-interval-${row.skill.key}`}
                      data-lo={row.interval.lo}
                      data-hi={row.interval.hi}
                    >
                      {row.interval.lo}–{row.interval.hi}
                    </span>
                  </p>
                {/if}
              </div>

              {#if row.ai}
                <p
                  class="result-initial__ai-label"
                  id={`placement-result-ai-label-${row.skill.key}`}
                >
                  {c.aiLabel}
                </p>
              {/if}
              {#if row.low}
                <p
                  class="result-initial__low"
                  id={`placement-result-low-confidence-${row.skill.key}`}
                >
                  {c.lowConfidence}
                </p>
              {/if}
              {#if row.note}
                <p class="result-initial__note" id={`placement-result-note-${row.skill.key}`}>
                  {row.note}
                </p>
              {/if}
              {#if variant === 'reassessment' && row.skill.estimate?.provisional}
                <p
                  class="result-initial__low"
                  id={`placement-result-provisional-${row.skill.key}`}
                  data-provisional="true"
                >
                  {c.provisionalTag}
                </p>
              {/if}
            </li>
          {/each}
        </ul>
      </section>

      <div class="result-initial__side">
        <section
          class="result-initial__section result-initial__goal"
          id="placement-result-goal"
          aria-labelledby="placement-result-goal-title"
          data-target={goalTarget}
          data-exam-date={goalExamDate ?? undefined}
        >
          <h2 class="result-initial__h2" id="placement-result-goal-title">{c.goalTitle}</h2>
          <p class="result-initial__goal-text">{goalText}</p>
        </section>

        <section
          class="result-initial__section result-initial__plan"
          id="placement-result-plan"
          aria-labelledby="placement-result-plan-title"
        >
          <h2 class="result-initial__h2" id="placement-result-plan-title">{c.planTitle}</h2>
          {#each result.plan.explanations as explanation, index (index)}
            <p class="result-initial__plan-text">{planExplanationForDisplay(explanation)}</p>
          {/each}

          <div class="result-initial__weeks">
            {#each weeks as week (week.week)}
              <section
                class="result-initial__week"
                id={`placement-result-week-${week.week}`}
                data-week={week.week}
                data-focus={week.focus}
                data-part={week.part}
                aria-labelledby={`placement-result-week-${week.week}-title`}
              >
                <div class="result-initial__week-head">
                  <h3
                    class="result-initial__week-title"
                    id={`placement-result-week-${week.week}-title`}
                  >
                    {formatMessage(c.weekLabel, { week: week.week })}
                  </h3>
                  {#if week.date}
                    <span class="result-initial__week-date">{week.date}</span>
                  {/if}
                </div>
                {#if week.focus}
                  <p class="result-initial__week-line">
                    <span class="result-initial__week-label">{c.focusLabel}:</span>
                    {week.focus}
                  </p>
                {/if}
                {#if week.part}
                  <p class="result-initial__week-line">
                    <span class="result-initial__week-label">{c.partLabel}:</span>
                    {week.part}
                  </p>
                {/if}
                {#if week.slots.length > 0}
                  <ul class="result-initial__slots">
                    {#each week.slots as slot, index (index)}
                      <li class="result-initial__slot">
                        {slot.focus || slot.examLabel || slot.skill}
                      </li>
                    {/each}
                  </ul>
                {/if}
              </section>
            {/each}
          </div>
        </section>
      </div>
    </div>

    <div class="result-initial__actions">
      <LinkButton
        id="placement-result-continue"
        href={resolve(result.todayHref as '/app')}
        fullWidth
      >
        {c.continue}
      </LinkButton>
    </div>
  </div>
</AppShell>

<style>
  .result-initial {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .result-initial__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .result-initial h1 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .result-initial h1:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .result-initial__provisional {
    margin: 0;
    align-self: flex-start;
    padding-block: var(--space-1);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .result-initial__pending {
    margin: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .result-initial__grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .result-initial__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .result-initial__h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .result-initial__skill-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .result-initial__skill {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .result-initial__skill-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    align-items: baseline;
    justify-content: space-between;
  }

  .result-initial__skill-name {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .result-initial__estimate {
    margin: 0;
  }

  .result-initial__interval {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    padding-inline: var(--space-3);
    border-radius: var(--radius-md);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    font-variant-numeric: tabular-nums;
    line-height: var(--leading-snug);
  }

  .result-initial__ai-label,
  .result-initial__low {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .result-initial__low {
    align-self: flex-start;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
  }

  .result-initial__note {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .result-initial__side {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .result-initial__goal-text,
  .result-initial__plan-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .result-initial__plan-text {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }

  .result-initial__weeks {
    display: grid;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .result-initial__week {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .result-initial__week-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-2);
    align-items: baseline;
    justify-content: space-between;
  }

  .result-initial__week-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .result-initial__week-date {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .result-initial__week-line {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .result-initial__week-label {
    font-weight: var(--font-weight-semibold);
  }

  .result-initial__slots {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: var(--space-1) 0 0;
    padding-inline-start: 1.25rem;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .result-initial__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  @media (min-width: 64rem) {
    .result-initial__grid {
      grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
      align-items: start;
    }
  }
</style>

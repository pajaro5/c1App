<script lang="ts">
  import { tick } from 'svelte';
  import { resolve } from '$app/paths';
  import Button from '$lib/components/ui/Button.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import { skillToneClass } from '$lib/skill-tone';

  /**
   * H-703 · MyMap (`Progress` · `#knowledge-map`; `practica-examen.md` §4,
   * `puntuacion.md` §6). Datos ya agregados por `getKnowledgeMap` (mastery-v1,
   * últimos 20 intentos por subdestreza); la UI no calcula niveles ni inventa
   * evidencia: solo pinta el nivel con texto + patrón + color, la tendencia y
   * el número de evidencias, y abre la evidencia de la celda (CU-57a).
   */
  interface Evidence {
    id: string;
    occurredAt: string;
    dateLabel: string;
    activity: string;
    score: number;
    scoreLabel: string;
    source: 'attempt' | 'band';
    question: string | null;
    answer: string | null;
    examItemId: string | null;
  }

  interface Cell {
    code: string;
    name: string;
    description: string;
    level: 'insufficient' | 'emerging' | 'developing' | 'secure';
    trend: 'up' | 'down' | 'stable';
    evidenceCount: number;
    p: number;
    evidence: Evidence[];
  }

  interface Row {
    key: string;
    paper: string;
    part: number | null;
    taskType: string;
    cells: Cell[];
  }

  interface Section {
    skill: 'reading' | 'use_of_english' | 'writing' | 'listening' | 'speaking';
    rows: Row[];
  }

  interface KnowledgeMapData {
    model: 'mastery-v1';
    generatedAt: string;
    basedOn: 20;
    halfLifeDays: 45;
    trendDays: 14;
    totalEvidence: number;
    sections: Section[];
  }

  let { map }: { map: KnowledgeMapData | null } = $props();

  const p = copy.progress;
  const SKILL_LABELS = copy.placement.result.skills as Record<string, string>;
  let selectedCode = $state<string | null>(null);
  let evidenceEl = $state<HTMLElement | null>(null);

  const allCells = $derived(
    map ? map.sections.flatMap((section) => section.rows.flatMap((row) => row.cells)) : []
  );
  const selectedCell = $derived(
    selectedCode ? (allCells.find((cell) => cell.code === selectedCode) ?? null) : null
  );
  const selectedRow = $derived.by(() => {
    if (!map || !selectedCode) return null;
    for (const section of map.sections) {
      for (const row of section.rows) {
        if (row.cells.some((cell) => cell.code === selectedCode)) return row;
      }
    }
    return null;
  });
  const mapState = $derived(map && map.totalEvidence > 0 ? 'ready' : 'insufficient');

  function levelLabel(level: Cell['level']): string {
    return p.mapLevels[level] ?? level;
  }

  function trendLabel(trend: Cell['trend']): string {
    return p.mapTrends[trend] ?? trend;
  }

  /** Patrón del nivel (RN-41): distinto por nivel, además de texto y color. */
  function levelPattern(level: Cell['level']): string {
    if (level === 'emerging') return '○';
    if (level === 'developing') return '◐';
    if (level === 'secure') return '●';
    return '';
  }

  function trendPattern(trend: Cell['trend']): string {
    if (trend === 'up') return '▲';
    if (trend === 'down') return '▼';
    return '■';
  }

  function showTrend(cell: Cell): boolean {
    return cell.level !== 'insufficient';
  }

  function humanizeActivity(activity: string): string {
    const label = activity.replace(/_/g, ' ').trim();
    return label.length > 0 ? label.charAt(0).toUpperCase() + label.slice(1) : activity;
  }

  function activityLabel(activity: string): string {
    const activities = p.mapActivities as Record<string, string>;
    return activities[activity] ?? humanizeActivity(activity);
  }

  function rowLabel(row: Row): string {
    return row.part === null
      ? formatMessage(p.mapAllParts, { task: row.taskType })
      : formatMessage(p.mapPart, { part: row.part, task: row.taskType });
  }

  function attemptsLabel(count: number): string {
    return count === 1
      ? p.mapAttemptOne
      : formatMessage(p.mapAttempts, { count });
  }

  function cellAria(cell: Cell): string {
    if (cell.level === 'insufficient') {
      return `${cell.name}: ${levelLabel(cell.level)}, ${attemptsLabel(cell.evidenceCount)}`;
    }
    return `${cell.name}: ${levelLabel(cell.level)}, ${trendLabel(cell.trend)}, ${attemptsLabel(cell.evidenceCount)}`;
  }

  async function toggleCell(cell: Cell): Promise<void> {
    if (selectedCode === cell.code) {
      selectedCode = null;
      return;
    }
    selectedCode = cell.code;
    await tick();
    evidenceEl?.focus();
  }

  function closeEvidence(): void {
    const code = selectedCode;
    selectedCode = null;
    void tick().then(() => {
      if (!code) return;
      document
        .querySelector<HTMLButtonElement>(`[data-subskill="${code}"]`)
        ?.focus();
    });
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && selectedCode) {
      event.preventDefault();
      closeEvidence();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#snippet mapCell(cell: Cell)}
  <li>
    <button
      type="button"
      class={`map-cell${selectedCode === cell.code ? ' map-cell--selected' : ''}`}
      data-subskill={cell.code}
      data-level={cell.level}
      data-trend={cell.trend}
      data-evidence-count={cell.evidenceCount}
      data-p={cell.p}
      aria-expanded={selectedCode === cell.code ? 'true' : 'false'}
      aria-controls={selectedCode === cell.code ? 'knowledge-map-evidence' : undefined}
      aria-label={cellAria(cell)}
      onclick={() => void toggleCell(cell)}
    >
      <span class="map-cell__name">{cell.name}</span>
      <span class="map-cell__meta">
        {#if showTrend(cell)}
          <span class={`map-cell__trend map-cell__trend--${cell.trend}`} aria-hidden="true">
            {trendPattern(cell.trend)}
          </span>
        {/if}
        <span class={`map-cell__level map-cell__level--${cell.level}`}>
          {#if levelPattern(cell.level)}
            <span class="map-cell__pattern" aria-hidden="true">
              {levelPattern(cell.level)}
            </span>
          {/if}
          {levelLabel(cell.level)}
        </span>
        <span class="map-cell__count">({cell.evidenceCount})</span>
      </span>
    </button>
  </li>
{/snippet}

<section
  class="knowledge-map"
  id="knowledge-map"
  data-state={mapState}
  data-model={map?.model ?? 'mastery-v1'}
  aria-labelledby="map-title"
>
  <h2 class="knowledge-map__title" id="map-title">{p.mapTitle}</h2>

  {#if !map}
    <div class="knowledge-map__empty" data-empty="true">
      <p class="knowledge-map__empty-title">{p.mapEmpty}</p>
    </div>
  {:else}
    <div class="knowledge-map__meta">
      <p class="knowledge-map__based" id="map-based-on">{p.mapBasedOn}</p>
      <p class="knowledge-map__legend">{p.mapLegend}</p>
    </div>
    {#if map.totalEvidence === 0}
      <p class="knowledge-map__no-evidence" id="map-no-evidence">{p.mapNoEvidence}</p>
    {/if}

    <div class="knowledge-map__sections" id="knowledge-map-grid">
      {#each map.sections as section (section.skill)}
        <section
          class={`knowledge-map__skill ${skillToneClass(section.skill)}`}
          data-skill={section.skill}
          aria-labelledby={`map-skill-${section.skill}`}
        >
          <h3 class="knowledge-map__skill-title" id={`map-skill-${section.skill}`}>
            {SKILL_LABELS[section.skill] ?? section.skill}
          </h3>
          <table class="knowledge-map__table">
            <thead>
              <tr>
                <th scope="col" class="knowledge-map__col-part">{p.mapPartColumn}</th>
                <th scope="col" class="knowledge-map__col-subskills">{p.mapSubskillsColumn}</th>
              </tr>
            </thead>
            <tbody>
              {#each section.rows as row (row.key)}
                <tr data-part={row.part ?? 'criteria'}>
                  <th scope="row" class="knowledge-map__row-head">{rowLabel(row)}</th>
                  <td class="knowledge-map__row-cells">
                    {#if row.cells.some((cell) => cell.evidenceCount > 0)}
                      <ul class="knowledge-map__cells">
                        {#each row.cells.filter((cell) => cell.evidenceCount > 0) as cell (cell.code)}
                          {@render mapCell(cell)}
                        {/each}
                      </ul>
                    {/if}
                    {#if row.cells.some((cell) => cell.evidenceCount === 0)}
                      <details class="knowledge-map__more">
                        <summary class="knowledge-map__more-summary">
                          {formatMessage(p.mapEmptyGroup, {
                            count: row.cells.filter((cell) => cell.evidenceCount === 0).length
                          })}
                        </summary>
                        <ul class="knowledge-map__cells knowledge-map__cells--more">
                          {#each row.cells.filter((cell) => cell.evidenceCount === 0) as cell (cell.code)}
                            {@render mapCell(cell)}
                          {/each}
                        </ul>
                      </details>
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </section>
      {/each}
    </div>
  {/if}

  {#if selectedCell}
    <section
      class="map-evidence"
      id="knowledge-map-evidence"
      aria-labelledby="knowledge-map-evidence-title"
      tabindex="-1"
      bind:this={evidenceEl}
    >
      <div class="map-evidence__head">
        <div>
          <p class="map-evidence__eyebrow">{p.mapEvidenceTitle}</p>
          <h3 class="map-evidence__title" id="knowledge-map-evidence-title">
            {selectedCell.name}
            <span class="map-evidence__code">{selectedCell.code}</span>
          </h3>
          {#if selectedRow}
            <p class="map-evidence__context">{rowLabel(selectedRow)}</p>
          {/if}
        </div>
        <Button id="map-evidence-close" type="button" variant="secondary" onclick={closeEvidence}>
          {p.mapClose}
        </Button>
      </div>
      <p class="map-evidence__based">{p.mapBasedOn}</p>
      {#if selectedCell.evidence.length === 0}
        <p class="map-evidence__empty">{p.mapEvidenceEmpty}</p>
      {:else}
        <ol class="map-evidence__list">
          {#each selectedCell.evidence as item (item.id)}
            <li class="map-evidence__item" data-attempt-id={item.id} data-source={item.source}>
              <p class="map-evidence__meta">
                <time datetime={item.occurredAt}>{item.dateLabel}</time>
                <span class="map-evidence__dot" aria-hidden="true">·</span>
                <span class="map-evidence__activity">{activityLabel(item.activity)}</span>
                <span class="map-evidence__dot" aria-hidden="true">·</span>
                <span class="map-evidence__score">
                  {formatMessage(p.mapScore, { score: item.scoreLabel })}
                </span>
              </p>
              {#if item.question}
                <p class="map-evidence__question">
                  <span class="map-evidence__label">{p.mapQuestion}:</span>
                  <span>{item.question}</span>
                </p>
              {/if}
              {#if item.answer}
                <p class="map-evidence__answer">
                  <span class="map-evidence__label">{p.mapAnswer}:</span>
                  <span>{item.answer}</span>
                </p>
              {/if}
              {#if item.examItemId}
                <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
                <a href={`${resolve('/app/practice/session')}?item=${encodeURIComponent(item.examItemId)}`} class="map-evidence__link" data-bank-item={item.examItemId}>
                  {p.mapBankItem}
                </a>
              {/if}
            </li>
          {/each}
        </ol>
      {/if}
    </section>
  {/if}
</section>

<style>
  .knowledge-map {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .knowledge-map__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .knowledge-map__meta {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .knowledge-map__based,
  .knowledge-map__legend,
  .knowledge-map__no-evidence {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .knowledge-map__based {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
  }

  .knowledge-map__empty {
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .knowledge-map__empty-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .knowledge-map__sections {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .knowledge-map__skill {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding-inline-start: var(--space-3);
    border-inline-start: var(--border-width-accent) solid var(--skill-accent);
  }

  .knowledge-map__skill-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .knowledge-map__table {
    inline-size: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    min-inline-size: 0;
  }

  .knowledge-map__table th,
  .knowledge-map__table td {
    padding: var(--space-2) var(--space-2) var(--space-2) 0;
    border-block-end: var(--border-width) solid var(--color-border);
    text-align: start;
    vertical-align: top;
    min-inline-size: 0;
  }

  .knowledge-map__col-part,
  .knowledge-map__row-head {
    inline-size: 30%;
  }

  .knowledge-map__col-part,
  .knowledge-map__col-subskills {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .knowledge-map__row-head {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .knowledge-map__cells {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .map-cell {
    display: inline-flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: var(--space-1);
    min-block-size: var(--target-min);
    max-inline-size: 100%;
    padding: var(--space-2);
    border: var(--border-width-strong) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    text-align: start;
    cursor: pointer;
  }

  .map-cell:hover {
    background: var(--color-surface-alt);
  }

  .map-cell--selected {
    background: var(--color-surface-alt);
    border-color: var(--color-primary-strong);
  }

  .map-cell:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
  }

  .map-cell__name {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
    text-align: start;
  }

  .map-cell__meta {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    max-inline-size: 100%;
  }

  .map-cell__trend {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: 1;
  }

  .map-cell__level {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    font-weight: var(--font-weight-semibold);
  }

  .map-cell__pattern {
    font-size: var(--text-xs);
    line-height: 1;
  }

  .map-cell__level--insufficient {
    color: var(--color-text-muted);
  }

  .map-cell__level--emerging {
    padding-inline: var(--space-1);
    border-radius: var(--radius-sm);
    background: var(--color-exam-soft);
    color: var(--color-exam);
  }

  .map-cell__level--developing {
    padding-inline: var(--space-1);
    border-radius: var(--radius-sm);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
  }

  .map-cell__level--secure {
    padding-inline: var(--space-1);
    border-radius: var(--radius-sm);
    background: var(--color-success);
    color: var(--color-bg);
  }

  .map-cell__count {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
  }

  .knowledge-map__more {
    margin-block-start: var(--space-2);
    min-inline-size: 0;
  }

  .knowledge-map__more-summary {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    padding-block: var(--space-1);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    cursor: pointer;
    overflow-wrap: anywhere;
  }

  .knowledge-map__more-summary:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
    border-radius: var(--radius-sm);
  }

  .knowledge-map__cells--more {
    margin-block-start: var(--space-2);
  }

  .map-evidence {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .map-evidence:focus,
  .map-evidence:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
  }

  .map-evidence__head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .map-evidence__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-transform: uppercase;
  }

  .map-evidence__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .map-evidence__code {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-regular);
  }

  .map-evidence__context,
  .map-evidence__based,
  .map-evidence__empty {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .map-evidence__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .map-evidence__item {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }

  .map-evidence__meta {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-1);
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .map-evidence__dot {
    color: var(--color-text-muted);
  }

  .map-evidence__activity {
    font-weight: var(--font-weight-semibold);
  }

  .map-evidence__score {
    font-variant-numeric: tabular-nums;
  }

  .map-evidence__question,
  .map-evidence__answer {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .map-evidence__label {
    color: var(--color-text-muted);
    font-weight: var(--font-weight-semibold);
  }

  .map-evidence__link {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .map-evidence__link:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
  }

  @media (min-width: 64rem) {
    .knowledge-map__table {
      table-layout: auto;
    }

    .knowledge-map__col-part,
    .knowledge-map__row-head {
      inline-size: 24%;
    }
  }
</style>

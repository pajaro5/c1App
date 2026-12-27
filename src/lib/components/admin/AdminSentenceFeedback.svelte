<script lang="ts">
  import { copy } from '$lib/i18n';

  // H-307 · correcciones de la frase propia reportadas para revisión admin.
  // No muestra la frase del alumno ni email/PII: solo la salida de la IA que
  // se reportó (veredicto, explicación, ejemplo) y los ids internos.
  interface SentenceFeedbackReport {
    attemptId: string;
    senseId: string;
    verdict: string;
    explanation: string;
    example: string | null;
    reportedAt: string;
  }

  let { reports = [] }: { reports?: SentenceFeedbackReport[] } = $props();

  const c = copy.admin.sentenceFeedback;
  const verdicts = copy.practice.firstEncounter.sentenceFeedback.verdicts as Record<string, string>;

  function verdictLabel(verdict: string): string {
    return verdicts[verdict] ?? verdict;
  }
</script>

<section class="admin__sentence-feedback" id="admin-sentence-feedback" aria-labelledby="admin-sentence-feedback-title">
  <h2 id="admin-sentence-feedback-title">{c.title}</h2>
  <p class="admin__sentence-feedback-intro">{c.intro}</p>
  {#if reports.length === 0}
    <p class="admin__sentence-feedback-empty" data-empty="true">{c.empty}</p>
  {:else}
    <ul class="admin__sentence-feedback-list">
      {#each reports as report (report.attemptId)}
        <li
          class="admin__sentence-feedback-item"
          data-sentence-feedback-report
          data-attempt-id={report.attemptId}
          data-sense-id={report.senseId}
          data-verdict={report.verdict}
        >
          <div class="admin__sentence-feedback-head">
            <span class="admin__sentence-feedback-verdict">{verdictLabel(report.verdict)}</span>
            <span class="admin__sentence-feedback-meta">
              {report.senseId} · {report.attemptId}
            </span>
          </div>
          <p class="admin__sentence-feedback-explanation">{report.explanation}</p>
          {#if report.example}
            <p class="admin__sentence-feedback-example">
              <span class="admin__sentence-feedback-example-label">{c.exampleLabel}:</span>
              {report.example}
            </p>
          {/if}
          <p class="admin__sentence-feedback-reported">
            <span class="admin__sentence-feedback-reported-label">{c.reportedLabel}:</span>
            <time datetime={report.reportedAt}>{report.reportedAt}</time>
          </p>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .admin__sentence-feedback {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .admin__sentence-feedback h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    line-height: var(--leading-snug);
  }

  .admin__sentence-feedback-intro,
  .admin__sentence-feedback-empty {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .admin__sentence-feedback-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .admin__sentence-feedback-item {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
  }

  .admin__sentence-feedback-head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    align-items: baseline;
    justify-content: space-between;
  }

  .admin__sentence-feedback-verdict {
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .admin__sentence-feedback-meta {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .admin__sentence-feedback-explanation,
  .admin__sentence-feedback-example,
  .admin__sentence-feedback-reported {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .admin__sentence-feedback-example-label,
  .admin__sentence-feedback-reported-label {
    font-weight: var(--font-weight-semibold);
  }

  .admin__sentence-feedback-reported {
    color: var(--color-text-muted);
  }
</style>

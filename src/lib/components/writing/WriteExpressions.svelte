<script lang="ts">
  import { copy, formatMessage } from '$lib/i18n';
  import type { CreativeRequiredChunk, CreativePhrasalVerb } from '$lib/client/creative';

  // 56 · expresiones y phrasal verbs del paso 3: `Used`/`To use` por lema en
  // cliente; H-503 confirma el uso real al enviar. Se conservan los IDs de
  // H-503 (`#creative-chunks`, `#creative-phrasal-verbs`) para no romper su
  // cobertura y se añade `#write-expressions`.
  let {
    chunks,
    phrasal,
    usedCount,
    total
  }: {
    chunks: Array<{ chunk: CreativeRequiredChunk; used: boolean; sourceLabel: string }>;
    phrasal: Array<CreativePhrasalVerb & { used: boolean }>;
    usedCount: number;
    total: number;
  } = $props();
  const c = copy.creative;
  const cw = copy.write;
</script>

<section class="write-expressions" id="write-expressions" aria-labelledby="write-expressions-title">
  <h2 class="creative__h2" id="write-expressions-title">{cw.step3.expressionsTitle}</h2>
  {#if total > 0}
    <p class="write-expressions__count" id="write-expression-used-count">
      {formatMessage(cw.step3.usedCount, { n: usedCount, total })}
    </p>
  {:else}
    <p class="write-expression-none" id="write-expression-none">{cw.step3.none}</p>
  {/if}
  {#if chunks.length > 0}
    <div class="write-expressions__group" id="creative-chunks">
      <h3 class="write-expressions__subtitle" id="creative-chunks-title">{c.chunksTitle}</h3>
      <ul class="write-expressions__list">
        {#each chunks as row (row.chunk.id)}
          <li
            class="write-expression"
            data-chunk-id={row.chunk.id}
            data-chunk-source={row.chunk.source}
            data-expression-id={row.chunk.id}
            data-used={row.used ? 'true' : 'false'}
          >
            <span class="write-expression__frame">{row.chunk.frame}</span>
            <span class="write-expression__source">{row.sourceLabel}</span>
            <span class="write-expression__state">{row.used ? cw.step3.used : cw.step3.toUse}</span>
            {#if row.chunk.source === 'new' && row.chunk.example}
              <p class="write-expression__example">{c.examplePrefix}{row.chunk.example}</p>
            {/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}
  {#if phrasal.length > 0}
    <div class="write-expressions__group" id="creative-phrasal-verbs">
      <h3 class="write-expressions__subtitle" id="creative-phrasal-verbs-title">{c.phrasalTitle}</h3>
      <p class="write-expression-note" id="creative-phrasal-hint">{c.phrasalHint}</p>
      <ul class="write-expressions__list">
        {#each phrasal as pv (pv.id)}
          <li
            class="write-expression"
            data-phrasal-verb-id={pv.id}
            data-sense-id={pv.senseId}
            data-expression-id={pv.id}
            data-used={pv.used ? 'true' : 'false'}
          >
            <span class="write-expression__frame">{pv.verb}</span>
            <span class="write-expression__source">{pv.meaning}</span>
            <span class="write-expression__state">{pv.used ? cw.step3.used : cw.step3.toUse}</span>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</section>

<style>
  .write-expressions {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
  }

  .write-expressions__count,
  .write-expression-none,
  .write-expression-note {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .write-expressions__group {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .write-expressions__subtitle {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
  }

  .write-expressions__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .write-expression {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-1) var(--space-2);
    min-inline-size: 0;
    padding: var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
  }

  .write-expression__frame {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
    overflow-wrap: anywhere;
  }

  .write-expression__source,
  .write-expression__example {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .write-expression__example {
    flex: 1 1 100%;
    margin: 0;
  }

  .write-expression__state {
    color: var(--color-text);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
  }

  .write-expression[data-used='false'] .write-expression__state {
    color: var(--color-text-muted);
  }
</style>

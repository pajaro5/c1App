<script lang="ts">
  import {
    spotItDataAttributes,
    spotItEmpty,
    spotItFunctionLabel,
    spotItMatchFor,
    spotItSegments,
    type SpotItFrame
  } from '$lib/client/spot-it';
  import { copy, formatMessage } from '$lib/i18n';

  // H-305 · “Spot it”: frases del pasaje con un marco funcional detectado
  // (solo marcos desbloqueados y sin sembrar; detección determinista del
  // servidor para el dueño, sin LLM). Se muestra en main tras terminar el
  // capítulo; los marcos entran como nuevos mañana (RN-01). Si no hay
  // elegibles, vacío honesto (sin inventar marcos ni frases). El texto es
  // privado del dueño: no se pinta en URLs/logs ni en loads de terceros.
  let {
    chapterFinished,
    frames
  }: {
    chapterFinished: boolean;
    frames: SpotItFrame[];
  } = $props();

  const finishCopy = copy.reader.finish;
  const empty = $derived(spotItEmpty(chapterFinished, frames));
</script>

{#if chapterFinished}
  <section
    class="reader-spot-it"
    id="reader-spot-it"
    data-chapter-finished="true"
    aria-labelledby="reader-spot-it-title"
  >
    <h2 class="reader-spot-it__title" id="reader-spot-it-title" tabindex="-1">
      {finishCopy.spotItTitle}
    </h2>

    {#if empty}
      <p class="reader-spot-it__empty" id="reader-spot-it-empty" data-empty="true">
        {finishCopy.spotItEmpty}
      </p>
    {:else}
      <ul class="spot-it__list" id="reader-spot-it-list">
        {#each frames as frame (frame.frameId)}
          <li class="spot-it__item" {...spotItDataAttributes(frame)}>
            <p class="spot-it__label">
              {formatMessage(finishCopy.spotItLabel, {
                label: spotItFunctionLabel(frame.functionLabel)
              })}
            </p>
            <p class="spot-it__sentence">
              {#each spotItSegments(frame.phrase, spotItMatchFor(frame)) as segment, index (index)}
                {#if segment.match}<mark class="spot-it__match">{segment.text}</mark
                  >{:else}{segment.text}{/if}
              {/each}
            </p>
            <p class="spot-it__when">
              <span class="spot-it__when-badge">{finishCopy.whenBadge}</span>
              <span class="spot-it__when-note">{finishCopy.whenNote}</span>
            </p>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<style>
  .reader-spot-it {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
    scroll-margin-block-start: var(--space-6);
  }

  .reader-spot-it__title {
    margin: 0;
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
  }

  .reader-spot-it__title:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  .spot-it__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    margin: 0;
    padding: 0;
    list-style: none;
    min-inline-size: 0;
  }

  .spot-it__item {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }

  .spot-it__label {
    margin: 0;
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .spot-it__sentence {
    margin: 0;
    color: var(--color-text);
    font-family: var(--font-serif);
    font-size: var(--text-lg);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .spot-it__match {
    padding-inline: 0.12em;
    border-radius: var(--radius-sm);
    background: var(--color-primary-soft);
    color: var(--color-primary-strong);
    font-weight: var(--font-weight-semibold);
    border-block-end: var(--border-width-accent) solid var(--color-primary);
  }

  .spot-it__when {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
    min-inline-size: 0;
  }

  .spot-it__when-badge {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-full);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .spot-it__when-note {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .reader-spot-it__empty {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }
</style>

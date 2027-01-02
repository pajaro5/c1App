<script lang="ts">
  import { copy } from '$lib/i18n';
  import type { WritingGuideView } from '$lib/client/writing-guide';

  // H-315 · guía de escritura + inicios de párrafo (solo práctica: plan y
  // creative). Contenido fijo de content/writing (guides/genres); el nivel
  // full/partial/none lo deriva el servidor de las evaluaciones de práctica.
  let {
    guide,
    templateId = '',
    idPrefix = 'writing',
    open = true,
    onToggle
  }: {
    guide: WritingGuideView;
    templateId?: string;
    idPrefix?: string;
    /** 56: la guía del género se abre por defecto en escritorio y se pliega en 390. */
    open?: boolean;
    /** 56: informa del estado real tras abrir/cerrar el `<details>` (data-guide-open). */
    onToggle?: (open: boolean) => void;
  } = $props();

  const c = copy.writingGuide;
  const labels = c.functions as Record<string, string>;
  const levelLabels = c.levels as Record<string, string>;

  const active = $derived.by(() => {
    if (guide.templates.length === 0) return null;
    return guide.templates.find((template) => template.id === templateId) ?? guide.templates[0];
  });
  const starterCount = $derived(
    active ? active.paragraphs.filter((paragraph) => paragraph.starter !== null).length : 0
  );

  function humanize(value: string): string {
    if (labels[value]) return labels[value];
    const cleaned = value.replace(/[_-]+/g, ' ').trim();
    if (!cleaned) return '';
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
</script>

<details
  class="writing-guide"
  id={`${idPrefix}-guide`}
  data-scaffolding-level={guide.level}
  data-template-id={active?.id ?? ''}
  data-starter-count={starterCount}
  {open}
  ontoggle={(event) => onToggle?.(event.currentTarget.open)}
>
  <summary class="writing-guide__summary" id={`${idPrefix}-guide-title`}>{c.title}</summary>
  <div class="writing-guide__body">
    <p class="writing-guide__what" id={`${idPrefix}-guide-what`}>
      <strong>{c.what}:</strong> {guide.what}
    </p>
    <dl class="writing-guide__meta">
      {#if guide.reader}
        <div>
          <dt>{c.reader}</dt>
          <dd id={`${idPrefix}-guide-reader`}>{guide.reader}</dd>
        </div>
      {/if}
      {#if guide.purpose}
        <div>
          <dt>{c.purpose}</dt>
          <dd id={`${idPrefix}-guide-purpose`}>{guide.purpose}</dd>
        </div>
      {/if}
      <div>
        <dt>{c.support}</dt>
        <dd id={`${idPrefix}-guide-level`}>{levelLabels[guide.level] ?? guide.level}</dd>
      </div>
    </dl>

    {#if active}
      <p class="writing-guide__template" id={`${idPrefix}-guide-template`}>
        {c.template}: <strong>{active.label}</strong>
      </p>

      <h3 class="writing-guide__h3" id={`${idPrefix}-guide-paragraphs-title`}>
        {c.paragraphsTitle}
      </h3>
      <ol class="writing-guide__paragraphs" id={`${idPrefix}-guide-paragraphs`}>
        {#each active.paragraphs as paragraph, index (index)}
          <li
            class="writing-guide__paragraph"
            data-paragraph={paragraph.function}
            data-starter={paragraph.starter !== null ? 'true' : 'false'}
          >
            <span class="writing-guide__function">
              {index + 1} · {humanize(paragraph.function)}
            </span>
            <p class="writing-guide__guide">{paragraph.guide}</p>
            {#if paragraph.starter}
              <p
                class="writing-guide__starter"
                id={`${idPrefix}-starter-${index + 1}`}
                data-starter-function={paragraph.function}
              >
                <strong>{c.starter}:</strong> {paragraph.starter}
              </p>
            {/if}
          </li>
        {/each}
      </ol>

      {#if active.task || active.example.length > 0}
        <h3 class="writing-guide__h3" id={`${idPrefix}-guide-example-title`}>
          {c.exampleTitle}
        </h3>
        {#if active.task}
          <p class="writing-guide__task" id={`${idPrefix}-guide-task`}>
            <strong>{c.exampleTask}:</strong> {active.task}
          </p>
        {/if}
        {#if active.example.length > 0}
          <div class="writing-guide__example" id={`${idPrefix}-guide-example`}>
            {#each active.example as paragraph, index (index)}
              <p data-example-function={paragraph.function}>
                <strong>{humanize(paragraph.function)}.</strong> {paragraph.text}
              </p>
            {/each}
          </div>
        {/if}
      {/if}
    {/if}
  </div>
</details>

<style>
  .writing-guide {
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
  }

  .writing-guide__summary {
    display: flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    cursor: pointer;
  }

  .writing-guide__body {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    margin-block-start: var(--space-2);
  }

  .writing-guide__what,
  .writing-guide__template,
  .writing-guide__task,
  .writing-guide__guide,
  .writing-guide__starter,
  .writing-guide__example p {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .writing-guide__meta {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
  }

  .writing-guide__meta div {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    min-inline-size: 0;
  }

  .writing-guide__meta dt {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .writing-guide__meta dd {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .writing-guide__h3 {
    margin: var(--space-2) 0 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .writing-guide__paragraphs {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .writing-guide__paragraph {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .writing-guide__function {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    overflow-wrap: anywhere;
  }

  .writing-guide__starter {
    padding-inline-start: var(--space-2);
    border-inline-start: var(--border-width-accent) solid var(--color-primary);
    color: var(--color-text);
    font-style: italic;
  }

  .writing-guide__example {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .writing-guide__example p {
    white-space: pre-line;
  }
</style>

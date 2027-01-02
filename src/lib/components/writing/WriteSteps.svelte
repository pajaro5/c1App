<script lang="ts">
  import { copy, formatMessage } from '$lib/i18n';

  // 56 · indicador presentacional de los tres pasos de Write.
  let { step }: { step: 1 | 2 | 3 } = $props();
  const c = copy.write;
  const steps = [
    { n: 1, label: c.steps.task, hint: c.steps.taskHint },
    { n: 2, label: c.steps.plan, hint: c.steps.planHint },
    { n: 3, label: c.steps.write, hint: c.steps.writeHint }
  ] as const;
</script>

<div class="write-steps" id="write-step-indicator">
  <p class="write-steps__count" id="write-step-count">
    {formatMessage(c.stepOf, { step })}
  </p>
  <ol class="write-steps__list" aria-label="Writing steps">
    {#each steps as item (item.n)}
      <li
        class={`write-steps__step${item.n < step ? ' write-steps__step--done' : ''}${item.n === step ? ' write-steps__step--current' : ''}`}
        aria-current={item.n === step ? 'step' : undefined}
        data-step={item.n}
        data-state={item.n < step ? 'done' : item.n === step ? 'current' : 'todo'}
      >
        <span class="write-steps__num" aria-hidden="true">{item.n < step ? '✓' : item.n}</span>
        <span class="write-steps__copy">
          <span class="write-steps__label">{item.label}</span>
          <span class="write-steps__hint">{item.hint}</span>
        </span>
      </li>
    {/each}
  </ol>
</div>

<style>
  .write-steps {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .write-steps__count {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .write-steps__list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .write-steps__step {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-3) var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
    color: var(--color-text-muted);
  }

  .write-steps__step--done {
    border-color: var(--color-border);
    color: var(--color-text);
  }

  .write-steps__step--current {
    border-color: var(--color-focus);
    color: var(--color-text);
  }

  .write-steps__num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    inline-size: 1.75rem;
    block-size: 1.75rem;
    border-radius: 50%;
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-bold);
  }

  .write-steps__step--current .write-steps__num {
    background: var(--color-primary);
    color: var(--color-on-primary);
  }

  .write-steps__copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-inline-size: 0;
  }

  .write-steps__label {
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .write-steps__hint {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  @media (min-width: 48rem) {
    .write-steps__list {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @media (min-width: 100rem) {
    .write-steps__list {
      gap: var(--space-4);
    }

    .write-steps__step {
      padding: var(--space-4);
    }
  }
</style>

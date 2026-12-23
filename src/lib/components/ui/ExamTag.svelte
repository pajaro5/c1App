<script lang="ts">
  interface Props {
    /** Texto de la etiqueta, p. ej. "UoE Part 4 · phrasal verbs" (ADR-012). */
    label: string;
    class?: string;
  }

  let { label, class: className = '' }: Props = $props();
</script>

<span class="exam-tag {className}">{label}</span>

<style>
  .exam-tag {
    display: inline-flex;
    align-items: center;
    max-inline-size: 100%;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-exam-soft);
    color: var(--color-exam);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }
</style>

<script lang="ts">
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const index = $derived(data.index);
</script>

<svelte:head>
  <title>Dictogloss · C1 Advanced</title>
</svelte:head>

{#snippet sidebar()}<LearnerSidebar />{/snippet}

<AppShell variant="learner" wide="dashboard" sidebar={sidebar}>
  <div class="dictogloss-index" id="dictogloss-index">
    <Link href={resolve('/app/practice')} standalone>← Practice</Link>
    <h1>Dictogloss</h1>
    <p class="dictogloss-index__lead">Listen, reconstruct and compare.</p>
    {#if index.empty}
      <div class="dictogloss-index__empty" id="dictogloss-empty">
        <p>No dictogloss text is available yet.</p>
      </div>
    {:else}
      <ul class="dictogloss-index__list">
        {#each index.items as item (item.textId)}
          <li class="dictogloss-index__card" id={`dictogloss-card-${item.textId}`}>
            <div class="dictogloss-index__head">
              <h2>{item.title}</h2>
              {#if item.recommended}
                <span class="dictogloss-index__badge" id={`dictogloss-recommended-${item.textId}`}>Recommended</span>
              {/if}
            </div>
            <p class="dictogloss-index__meta">
              {item.targetCount} expressions · {item.matchCount} already in your review · {item.newCount} new
            </p>
            <LinkButton id={`dictogloss-start-${item.textId}`} href={resolve('/app/practice/dictogloss/[textId]', { textId: item.textId })} fullWidth>
              Start
            </LinkButton>
          </li>
        {/each}
      </ul>
      <p class="dictogloss-index__note">You can repeat any text. Nothing is added to your review unless you confirm it.</p>
    {/if}
  </div>
</AppShell>

<style>
  .dictogloss-index { display: flex; flex-direction: column; gap: var(--space-4); min-inline-size: 0; }
  .dictogloss-index h1 { margin: 0; font-size: var(--text-2xl); line-height: var(--leading-tight); }
  .dictogloss-index__lead, .dictogloss-index__meta, .dictogloss-index__note { margin: 0; color: var(--color-text-muted); line-height: var(--leading-relaxed); }
  .dictogloss-index__list { display: flex; flex-direction: column; gap: var(--space-3); margin: 0; padding: 0; list-style: none; }
  .dictogloss-index__card { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-md); background: var(--color-bg); }
  .dictogloss-index__head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; }
  .dictogloss-index__head h2 { margin: 0; font-size: var(--text-lg); line-height: var(--leading-snug); }
  .dictogloss-index__badge { padding: var(--space-1) var(--space-2); border-radius: var(--radius-sm); background: var(--color-primary-soft, var(--color-surface-alt)); color: var(--color-primary); font-size: var(--text-xs); font-weight: var(--font-weight-semibold); }
  .dictogloss-index__empty { padding: var(--space-4); border: var(--border-width) solid var(--color-border); border-radius: var(--radius-md); }
</style>

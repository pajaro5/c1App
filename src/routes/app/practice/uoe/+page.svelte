<script lang="ts">
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const parts = $derived(data.parts ?? []);
</script>

<AppShell variant="focus" wide="reading">
  {#snippet topbar()}
    <Link href={resolve('/app/today')} standalone>Back to Today</Link>
  {/snippet}

  <main class="uoe-index" id="uoe-index">
    <header class="uoe-index__head">
      <p class="uoe-index__eyebrow">Use of English · exam practice</p>
      <h1>Practise a Use of English part</h1>
      <p class="uoe-index__lede">
        One complete task in the real exam format. Choose timed practice to work to the
        recommended time, or untimed practice to focus on the task. You will see feedback after
        you submit.
      </p>
    </header>

    <ul class="uoe-index__parts">
      {#each parts as item (item.part)}
        <li class="uoe-index__part" data-part={item.part}>
          <div class="uoe-index__part-copy">
            <h2>Part {item.part} · {item.taskType}</h2>
            <p>{item.label}</p>
            <p class="uoe-index__meta">Recommended time: {item.recommendedMinutes} min</p>
          </div>
          {#if item.available}
            <div class="uoe-index__actions">
              <LinkButton
                href={resolve(`/app/practice/uoe/${item.part}?mode=timed`)}
                id={`uoe-part-${item.part}-timed`}
              >
                With time
              </LinkButton>
              <LinkButton
                href={resolve(`/app/practice/uoe/${item.part}?mode=untimed`)}
                variant="secondary"
                id={`uoe-part-${item.part}-untimed`}
              >
                Without time
              </LinkButton>
            </div>
          {:else}
            <p class="uoe-index__unavailable">Not available yet.</p>
          {/if}
        </li>
      {/each}
    </ul>

    <p class="uoe-index__note" id="uoe-parts-note">
      Parts 1–4 are ready to practise. Part 1 is multiple-choice cloze; Parts 2–4 are open tasks.
    </p>
    <p class="uoe-index__fine">
      Feedback is available after you submit. Your answers and scores are saved as practice
      attempts.
    </p>
  </main>
</AppShell>

<style>
  .uoe-index {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    padding-block: var(--space-4) var(--space-8);
  }
  .uoe-index__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .uoe-index__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.02em;
    text-transform: uppercase;
  }
  .uoe-index__head h1 {
    margin: 0;
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
  }
  .uoe-index__lede {
    margin: 0;
    color: var(--color-text-muted);
    line-height: var(--leading-relaxed);
  }
  .uoe-index__parts {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .uoe-index__part {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }
  .uoe-index__part-copy {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .uoe-index__part h2 {
    margin: 0;
    font-size: var(--text-lg);
  }
  .uoe-index__part p {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
  }
  .uoe-index__meta {
    font-weight: var(--font-weight-semibold);
  }
  .uoe-index__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .uoe-index__unavailable {
    font-weight: var(--font-weight-semibold);
  }
  .uoe-index__note,
  .uoe-index__fine {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }
  @media (max-width: 30rem) {
    .uoe-index__part {
      align-items: flex-start;
      flex-direction: column;
    }
    .uoe-index__actions {
      width: 100%;
      flex-direction: column;
    }
  }
</style>

<script lang="ts">
  import { resolve } from '$app/paths';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import ExamTag from '$lib/components/ui/ExamTag.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import LinkButton from '$lib/components/ui/LinkButton.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import { skillToneClass } from '$lib/skill-tone';
  import type { PageData } from './$types';

  // Encargo tanda 3 §13 · Practice hub (`/app/practice`): sesión diaria
  // (H-204, ahora en `/app/practice/session`), UoE Parts 1–4 (H-702) y
  // Listening auténtico Parts 1/3/4 (H-801). La nota honesta deja claro que
  // UoE/Listening aún no mueven la estimación.
  let { data }: { data: PageData } = $props();

  const c = copy.practice.hub;
  const session = $derived(data.session ?? null);
  const sessionState = $derived(session?.state ?? 'ready');
  const sessionMeta = $derived(
    session?.estimatedMinutes === null || session?.estimatedMinutes === undefined
      ? c.sessionMetaNoMinutes
      : formatMessage(c.sessionMeta, { minutes: session.estimatedMinutes })
  );
  const sessionCta = $derived(
    sessionState === 'in_progress' ? c.continueSession : c.startSession
  );
  const skills = copy.placement.result.skills as Record<string, string>;
</script>

<svelte:head>
  <title>{c.title} · C1 Advanced</title>
</svelte:head>

<AppShell variant="learner" wide="full">
  {#snippet sidebar()}
    <LearnerSidebar />
  {/snippet}

  <div class="practice-hub" id="practice-hub">
    <header class="practice-hub__head">
      <p class="practice-hub__eyebrow">{c.eyebrow}</p>
      <h1 class="practice-hub__title" id="practice-hub-title" tabindex="-1">{c.title}</h1>
      <p class="practice-hub__intro">{c.intro}</p>
    </header>

    <section
      class="practice-hub__session"
      id="practice-session-card"
      data-session-state={sessionState}
      aria-labelledby="practice-session-title"
    >
      <div class="practice-hub__session-copy">
        <p class="practice-hub__eyebrow">{c.sessionEyebrow}</p>
        <h2 class="practice-hub__session-title" id="practice-session-title">{c.sessionTitle}</h2>
        {#if sessionState !== 'done'}
          <p class="practice-hub__session-meta">{sessionMeta}</p>
          <ul class="practice-hub__chips" aria-label={c.sessionTitle}>
            <li class="practice-hub__chip">{c.review}</li>
            <li class="practice-hub__chip">{c.newChunks}</li>
            <li class="practice-hub__chip">{c.guidedTask}</li>
            <li class="practice-hub__chip">{c.close}</li>
          </ul>
        {:else}
          <div class="practice-hub__session-done">
            <Alert tone="success">{c.sessionDone}</Alert>
          </div>
        {/if}
      </div>
      <div class="practice-hub__session-action">
        {#if sessionState === 'done'}
          <LinkButton href={resolve('/app/today')} fullWidth>{c.sessionDoneCta}</LinkButton>
        {:else}
          <LinkButton href={resolve('/app/practice/session')} fullWidth>
            {sessionCta}
          </LinkButton>
        {/if}
      </div>
    </section>

    <div class="practice-hub__cards">
      <section
        class={`practice-hub__card ${skillToneClass('use_of_english')}`}
        id="practice-uoe-card"
        aria-labelledby="practice-uoe-title"
      >
        <div class="practice-hub__tags">
          <ExamTag label={c.eyebrow} />
          <span class="practice-hub__skill">
            <span class="practice-hub__dot" aria-hidden="true"></span>
            {skills.use_of_english ?? c.uoeTitle}
          </span>
        </div>
        <h2 class="practice-hub__card-title" id="practice-uoe-title">{c.uoeTitle}</h2>
        <p class="practice-hub__card-text">{c.uoeText}</p>
        <ul class="practice-hub__chips" aria-label={c.uoeTitle}>
          <li class="practice-hub__chip">{c.uoePart1}</li>
          <li class="practice-hub__chip">{c.uoePart2}</li>
          <li class="practice-hub__chip">{c.uoePart3}</li>
          <li class="practice-hub__chip">{c.uoePart4}</li>
        </ul>
        <div class="practice-hub__card-action">
          <LinkButton href={resolve('/app/practice/uoe')} fullWidth>{c.uoeCta}</LinkButton>
        </div>
        <p class="practice-hub__card-note">{c.uoeNote}</p>
      </section>

      <section
        class={`practice-hub__card ${skillToneClass('listening')}`}
        id="practice-listening-card"
        aria-labelledby="practice-listening-title"
      >
        <div class="practice-hub__tags">
          <ExamTag label={c.eyebrow} />
          <span class="practice-hub__skill">
            <span class="practice-hub__dot" aria-hidden="true"></span>
            {skills.listening ?? c.listeningTitle}
          </span>
        </div>
        <h2 class="practice-hub__card-title" id="practice-listening-title">
          {c.listeningTitle}
        </h2>
        <p class="practice-hub__card-text">{c.listeningText}</p>
        <ul class="practice-hub__chips" aria-label={c.listeningTitle}>
          <li class="practice-hub__chip">{c.listeningPart1}</li>
          <li class="practice-hub__chip">{c.listeningPart3}</li>
          <li class="practice-hub__chip">{c.listeningPart4}</li>
        </ul>
        <div class="practice-hub__card-action">
          <LinkButton href={resolve('/app/practice/listening')} fullWidth>
            {c.listeningCta}
          </LinkButton>
        </div>
        <p class="practice-hub__card-note">{c.listeningNote}</p>
      </section>

      {#if data.dictoglossAvailable}
        <section
          class={`practice-hub__card ${skillToneClass('listening')}`}
          id="practice-dictogloss-card"
          aria-labelledby="practice-dictogloss-title"
        >
          <div class="practice-hub__tags">
            <ExamTag label={c.eyebrow} />
            <span class="practice-hub__skill">
              <span class="practice-hub__dot" aria-hidden="true"></span>
              Dictogloss
            </span>
          </div>
          <h2 class="practice-hub__card-title" id="practice-dictogloss-title">Dictogloss</h2>
          <p class="practice-hub__card-text">Listen, reconstruct and compare.</p>
          <div class="practice-hub__card-action">
            <LinkButton id="practice-dictogloss-link" href={resolve('/app/practice/dictogloss')} fullWidth>
              Open dictogloss
            </LinkButton>
          </div>
        </section>
      {/if}
    </div>

    <section class="practice-hub__card" id="practice-generated-card" aria-labelledby="practice-generated-title">
      <h2 class="practice-hub__card-title" id="practice-generated-title">AI-generated practice</h2>
      <p class="practice-hub__card-text">When you have finished the fixed exercises for a part, you can generate a new one. AI-generated practice is not an official score and does not change your estimate or plan.</p>
      {#if (data.generated ?? []).some((item) => item.availability.poolExhausted)}
        <ul class="practice-hub__chips" aria-label="AI-generated practice">
          {#each (data.generated ?? []).filter((item) => item.availability.poolExhausted) as item (`${item.kind}-${item.part}`)}
            <li class="practice-hub__chip">
              <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
              <a href={`/app/practice/generated?kind=${item.kind}&part=${item.part}`} id={`practice-generated-${item.kind}-${item.part}`}>{item.label}</a>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="practice-hub__card-note">Finish the fixed exercises for a part to unlock a new one.</p>
      {/if}
    </section>

    <section class="practice-hub__card" id="practice-errors-card" aria-labelledby="practice-errors-title">
      <h2 class="practice-hub__card-title" id="practice-errors-title">Errors to review</h2>
      <p class="practice-hub__card-text">
        {#if (data.errors?.total ?? 0) === 0}No errors to review yet.{:else}<span id="practice-errors-due">{data.errors.due} ready</span> · <span id="practice-errors-pending">{data.errors.pending} waiting for tomorrow</span>{/if}
      </p>
      <div class="practice-hub__card-action"><LinkButton href={resolve('/app/practice/errors')} fullWidth>Review errors</LinkButton></div>
    </section>

    <p class="practice-hub__note" id="practice-hub-note">{c.note}</p>
  </div>
</AppShell>

<style>
  .practice-hub {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-inline-size: 0;
    max-inline-size: var(--reader-main-max);
  }

  .practice-hub__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .practice-hub__eyebrow {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    letter-spacing: 0.06em;
    line-height: var(--leading-snug);
    text-transform: uppercase;
  }

  .practice-hub__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .practice-hub__title:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
    border-radius: var(--radius-sm);
  }

  .practice-hub__intro {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .practice-hub__session {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--space-4);
    min-inline-size: 0;
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-block-start: var(--border-width-accent) solid var(--color-primary);
    border-radius: var(--radius-xl);
    background: var(--color-bg);
    box-shadow: var(--shadow-card);
  }

  .practice-hub__session-copy {
    display: flex;
    flex: 1 1 22rem;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .practice-hub__session-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .practice-hub__session-meta {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .practice-hub__session-done {
    margin-block-start: var(--space-2);
    min-inline-size: 0;
  }

  .practice-hub__session-action {
    display: flex;
    flex: 1 1 100%;
    min-inline-size: 0;
  }

  .practice-hub__cards {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .practice-hub__card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-block-start: var(--border-width-accent) solid var(--skill-accent);
    border-radius: var(--radius-xl);
    background: var(--color-bg);
    box-shadow: var(--shadow-card);
  }

  .practice-hub__tags {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .practice-hub__skill {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .practice-hub__dot {
    inline-size: 0.625rem;
    block-size: 0.625rem;
    border-radius: var(--radius-full);
    background: var(--skill-accent);
  }

  .practice-hub__card-title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-xl);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .practice-hub__card-text {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .practice-hub__chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .practice-hub__chip {
    display: inline-flex;
    align-items: center;
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-surface-alt);
    color: var(--color-text);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .practice-hub__card-action {
    display: flex;
    margin-block-start: auto;
    min-inline-size: 0;
  }

  .practice-hub__card-note {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .practice-hub__note {
    margin: 0;
    padding: var(--space-3) var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  @media (min-width: 48rem) {
    .practice-hub__session-action {
      flex: 0 0 auto;
    }

    .practice-hub__cards {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (min-width: 64rem) {
    .practice-hub__title {
      font-size: var(--text-3xl);
    }
  }

  /* 53 · en ancho real (≥1600) las tarjetas aprovechan el ancho sin volver
     ilegibles las líneas: dos columnas y separación amplia. */
  @media (min-width: 100rem) {
    .practice-hub {
      gap: var(--space-6);
    }

    .practice-hub__cards {
      gap: var(--space-5);
    }
  }
</style>

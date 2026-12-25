<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { onMount, tick } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import type { ConsentActionForm, PrivacyNoticeView } from './types';

  // H-306b · Aviso de privacidad obligatorio (`/consent/privacy`), escritorio.
  // - Shell `focus` + `wide="wide"` (72rem ≥64): `#privacy-layout` = main 40rem
  //   + aside 18rem (TOC + enlace legal + decisión), 60rem centrado; <64 una
  //   columna con el TOC en `<details>` al principio y el aside estático al
  //   final (misma decisión, sin duplicar ids).
  // - Sign out vive en la topbar (`header.shell__topbar`), único y siempre
  //   accesible sin recorrer el aviso.
  // - El texto versionado viene de content; no se toca copy legal ni versión.
  let {
    notice,
    version,
    legalEsUrl,
    form = null
  }: {
    notice: PrivacyNoticeView | null;
    version: string;
    legalEsUrl: string;
    form?: ConsentActionForm | null;
  } = $props();

  const shownVersion = $derived(notice?.documentVersion ?? version);
  const title = $derived(notice?.title || copy.consent.privacy.title);
  const legalHref = $derived(legalEsUrl || notice?.legalVersion?.url || '');
  const sections = $derived(notice?.sections ?? []);

  let acceptChecked = $state(false);
  let error = $state<string | null>(null);
  let pending = $state(false);
  let lastForm: ConsentActionForm | null = null;

  const privacyCopy = copy.consent.privacy;

  /** "1. Heading" si el heading no viene ya numerado (p. ej. aviso EN). */
  function tocLabel(heading: string, index: number): string {
    return /^\d+[.)]\s/.test(heading) ? heading : `${index + 1}. ${heading}`;
  }

  onMount(() => {
    void tick().then(() => document.getElementById('privacy-consent-title')?.focus());
  });

  $effect(() => {
    const current = form;
    if (!current || current === lastForm || !current.errorCode) return;
    lastForm = current;
    error =
      current.errorCode === 'privacy_accept_required'
        ? privacyCopy.errors.acceptRequired
        : privacyCopy.errors.generic;
    void tick().then(() => {
      document.getElementById('privacy-accept')?.focus();
    });
  });

  function clearError() {
    if (error) error = null;
  }

  const submit: SubmitFunction = ({ cancel }) => {
    if (!acceptChecked) {
      cancel();
      error = privacyCopy.errors.acceptRequired;
      void tick().then(() => {
        document.getElementById('privacy-accept')?.focus();
      });
      return;
    }
    error = null;
    pending = true;
    return async ({ update }) => {
      try {
        await update();
      } finally {
        pending = false;
      }
    };
  };

  const acceptForm = enhancedForm(submit);
</script>

<svelte:head>
  <title>{title} · C1 Advanced</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<AppShell variant="focus" wide="wide">
  {#snippet topbarEnd()}
    <form class="privacy__signout" method="POST" action="?/signout">
      <Button id="privacy-signout" type="submit" variant="ghost" disabled={pending}>
        {privacyCopy.signOut}
      </Button>
    </form>
  {/snippet}

  <div class="privacy" id="privacy-consent">
    <header class="privacy__intro">
      <h1 class="privacy__title" id="privacy-consent-title" tabindex="-1">{title}</h1>
      <p class="privacy__version" id="privacy-consent-version">
        {formatMessage(privacyCopy.version, { version: shownVersion })}
      </p>
    </header>

    {#if notice}
      {#if notice.draftNotice}
        <div class="privacy__draft" id="privacy-draft-notice">
          <Alert tone="info">{notice.draftNotice}</Alert>
        </div>
      {/if}

      <div class="privacy__layout" id="privacy-layout">
        <div class="privacy__main" id="privacy-main">
          <!-- TOC solo móvil/tablet: se oculta a ≥64rem. -->
          <details class="privacy__toc-mobile" id="privacy-toc-mobile">
            <summary class="privacy__toc-summary">{privacyCopy.contents}</summary>
            <nav class="privacy__toc-nav" aria-label={privacyCopy.contents}>
              <ol class="privacy__toc-list">
                {#each sections as section, index (section.heading)}
                  <li>
                    <a class="privacy__toc-link" href={`#privacy-section-${index + 1}`}>
                      {tocLabel(section.heading, index)}
                    </a>
                  </li>
                {/each}
              </ol>
            </nav>
          </details>

          <div class="privacy__content" id="privacy-consent-content">
            {#if notice.intro}
              <p class="privacy__lede">{notice.intro}</p>
            {/if}
            {#each sections as section, index (section.heading)}
              <section class="privacy__section" id={`privacy-section-${index + 1}`}>
                <h2 class="privacy__heading">{section.heading}</h2>
                {#each section.paragraphs as paragraph, paragraphIndex (paragraphIndex)}
                  <p class="privacy__paragraph">{paragraph}</p>
                {/each}
              </section>
            {/each}
          </div>
        </div>

        <aside class="privacy__aside" id="privacy-aside" aria-label={privacyCopy.asideLabel}>
          <!-- TOC solo escritorio: se oculta a <64rem. -->
          <nav class="privacy__toc" id="privacy-toc-desktop" aria-label={privacyCopy.onThisPage}>
            <h2 class="privacy__toc-title">{privacyCopy.contents}</h2>
            <ol class="privacy__toc-list">
              {#each sections as section, index (section.heading)}
                <li>
                  <a class="privacy__toc-link" href={`#privacy-section-${index + 1}`}>
                    {tocLabel(section.heading, index)}
                  </a>
                </li>
              {/each}
            </ol>
          </nav>

          {#if legalHref}
            <p class="privacy__legal">
              <!-- La URL legal es dinámica (versión vigente en content) y abre en otra pestaña. -->
              <!-- eslint-disable svelte/no-navigation-without-resolve -->
              <a
                id="privacy-legal-link"
                class="privacy__link"
                href={legalHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={privacyCopy.legalNewTab}
              >
                {privacyCopy.legalLink}
              </a>
              <!-- eslint-enable svelte/no-navigation-without-resolve -->
            </p>
          {/if}

          <div class="privacy__decision" id="privacy-decision">
            {#if error}
              <div class="privacy__error" id="privacy-consent-error" tabindex="-1">
                <Alert tone="error">{error}</Alert>
              </div>
            {/if}

            <form
              class="privacy__form"
              method="POST"
              action="?/accept"
              novalidate
              {@attach acceptForm}
            >
              <label class="privacy__check" for="privacy-accept">
                <input
                  class="privacy__checkbox"
                  id="privacy-accept"
                  name="accept"
                  type="checkbox"
                  value="1"
                  bind:checked={acceptChecked}
                  disabled={pending}
                  aria-describedby={error ? 'privacy-consent-error' : undefined}
                  onchange={clearError}
                />
                <span>{privacyCopy.acceptLabel}</span>
              </label>
              <div class="privacy__actions">
                <Button
                  id="privacy-accept-submit"
                  type="submit"
                  loading={pending}
                  disabled={pending}
                >
                  {privacyCopy.acceptSubmit}
                </Button>
              </div>
            </form>
          </div>
        </aside>
      </div>
    {:else}
      <div class="privacy__error" id="privacy-consent-error" tabindex="-1">
        <Alert tone="error">{privacyCopy.loading}</Alert>
      </div>
      <p class="privacy__legal">
        <a id="privacy-retry" class="privacy__link" href={resolve('/consent/privacy')}>
          {copy.offline.retry}
        </a>
      </p>
    {/if}
  </div>
</AppShell>

<style>
  .privacy {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .privacy__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .privacy__title {
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .privacy__version {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .privacy__draft {
    min-inline-size: 0;
  }

  .privacy__layout {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    max-inline-size: var(--content-max);
    margin-inline: auto;
    inline-size: 100%;
    min-inline-size: 0;
  }

  .privacy__main {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .privacy__content {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .privacy__lede {
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .privacy__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    scroll-margin-block-start: var(--space-8);
  }

  .privacy__heading {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .privacy__paragraph {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
    white-space: pre-line;
  }

  .privacy__legal {
    margin: 0;
  }

  .privacy__link {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    text-decoration: underline;
    overflow-wrap: anywhere;
  }

  .privacy__error {
    min-inline-size: 0;
  }

  .privacy__signout {
    margin: 0;
  }

  /* --- TOC: dos nodos, uno visible por breakpoint (sin ids duplicados) ----- */
  .privacy__toc-mobile {
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .privacy__toc-summary {
    display: flex;
    align-items: center;
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-4);
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    cursor: pointer;
  }

  .privacy__toc-nav {
    padding-block-end: var(--space-2);
    padding-inline: var(--space-2);
    min-inline-size: 0;
  }

  .privacy__toc {
    display: none;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .privacy__toc-title {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-transform: uppercase;
  }

  .privacy__toc-list {
    display: flex;
    flex-direction: column;
    gap: 0;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .privacy__toc-link {
    display: flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    text-decoration: none;
    overflow-wrap: anywhere;
  }

  .privacy__toc-link:hover {
    text-decoration: underline;
  }

  /* --- Aside: TOC escritorio + enlace legal + decisión -------------------- */
  .privacy__aside {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .privacy__decision {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .privacy__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .privacy__check {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    min-block-size: var(--target-min);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    cursor: pointer;
    overflow-wrap: anywhere;
  }

  .privacy__checkbox {
    flex: 0 0 auto;
    inline-size: 1.25rem;
    block-size: 1.25rem;
    margin-block-start: 0.2rem;
    accent-color: var(--color-primary);
    cursor: pointer;
  }

  .privacy__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  /* --- Escritorio (≥64rem): 60rem = 40 + 18 + 32; aside sticky ----------- */
  @media (min-width: 64rem) {
    .privacy__layout {
      display: grid;
      grid-template-columns: minmax(0, var(--content-max)) minmax(0, var(--toc-width));
      gap: var(--space-8);
      align-items: start;
      max-inline-size: calc(var(--content-max) + var(--toc-width) + var(--space-8));
    }

    .privacy__toc-mobile {
      display: none;
    }

    .privacy__toc {
      display: flex;
    }

    .privacy__aside {
      position: sticky;
      top: var(--space-8);
      max-block-size: calc(100dvh - 2 * var(--space-8));
      overflow: auto;
    }
  }
</style>

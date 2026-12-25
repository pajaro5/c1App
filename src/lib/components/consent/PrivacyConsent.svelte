<script lang="ts">
  import type { SubmitFunction } from '@sveltejs/kit';
  import { onMount, tick } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import type { ConsentActionForm, PrivacyNoticeView } from './types';

  // H-306 · Aviso de privacidad obligatorio (`/consent/privacy`).
  // El texto versionado viene de content (`notice`), en inglés sencillo; el
  // enlace abre la versión legal en español servida aparte. Aceptar guarda la
  // versión vigente y el servidor redirige a `/app` / `/admin` / `/account`.
  // Sign out está disponible para no atrapar a la cuenta en este paso.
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

  let acceptChecked = $state(false);
  let error = $state<string | null>(null);
  let pending = $state(false);
  let lastForm: ConsentActionForm | null = null;

  const privacyCopy = copy.consent.privacy;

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

<AppShell variant="auth" wide="reading">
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

      <div class="privacy__content" id="privacy-consent-content">
        {#if notice.intro}
          <p class="privacy__lede">{notice.intro}</p>
        {/if}
        {#each notice.sections as section (section.heading)}
          <section class="privacy__section">
            <h2 class="privacy__heading">{section.heading}</h2>
            {#each section.paragraphs as paragraph, index (index)}
              <p class="privacy__paragraph">{paragraph}</p>
            {/each}
          </section>
        {/each}
      </div>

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
    {:else}
      <div class="privacy__error" id="privacy-consent-error" tabindex="-1">
        <Alert tone="error">{privacyCopy.loading}</Alert>
      </div>
    {/if}

    <form class="privacy__signout" method="POST" action="?/signout">
      <Button
        id="privacy-signout"
        type="submit"
        variant="ghost"
        disabled={pending}
      >
        {privacyCopy.signOut}
      </Button>
    </form>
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

  .privacy__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .privacy__check {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    min-block-size: var(--target-min);
    color: var(--color-text);
    font-size: var(--text-md);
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

  .privacy__actions,
  .privacy__signout {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .privacy__signout {
    margin: 0;
  }

  .privacy__error {
    min-inline-size: 0;
  }

  .privacy__draft {
    min-inline-size: 0;
  }
</style>

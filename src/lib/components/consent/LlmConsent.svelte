<script lang="ts">
  import type { SubmitFunction } from '@sveltejs/kit';
  import { onMount, tick } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import { formatConsentDate } from './format';
  import type { ConsentActionForm } from './types';

  // H-306 · Prompt de `llm_transfer` (`/consent/llm`), listo para H-410.
  // Sin consentimiento no se evalúa con IA ni hay banda (no hay tutor humano;
  // auditoría R-01/R-02). Aceptar guarda `llm-transfer-v1` y vuelve a
  // `returnTo`; "Not now" vuelve sin crear fila. Si ya está concedido, muestra
  // el estado y "Continue" sin volver a pedir.
  let {
    granted,
    version,
    grantedAt = null,
    legalEsUrl,
    returnTo,
    form = null
  }: {
    granted: boolean;
    version: string;
    grantedAt?: string | null;
    legalEsUrl: string;
    returnTo: string;
    form?: ConsentActionForm | null;
  } = $props();

  const llmCopy = copy.consent.llm;
  const shownVersion = $derived(version || 'llm-transfer-v1');
  const continueHref = $derived(returnTo || '/account');

  let error = $state<string | null>(null);
  let pending = $state(false);
  let lastForm: ConsentActionForm | null = null;

  onMount(() => {
    void tick().then(() => document.getElementById('llm-consent-title')?.focus());
  });

  $effect(() => {
    const current = form;
    if (!current || current === lastForm || !current.errorCode) return;
    lastForm = current;
    error = llmCopy.errors.generic;
    void tick().then(() => {
      document.getElementById('llm-consent-accept')?.focus();
    });
  });

  const acceptSubmit: SubmitFunction = ({ cancel }) => {
    if (pending) {
      cancel();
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

  const acceptForm = enhancedForm(acceptSubmit);
</script>

<svelte:head>
  <title>{granted ? llmCopy.activeTitle : llmCopy.title} · C1 Advanced</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<AppShell variant="focus" wide="reading">
  <div class="llm" id="llm-consent">
    <header class="llm__intro">
      <h1 class="llm__title" id="llm-consent-title" tabindex="-1">
        {granted ? llmCopy.activeTitle : llmCopy.title}
      </h1>
      <p class="llm__version" id="llm-consent-version">
        {formatMessage(llmCopy.version, { version: shownVersion })}
      </p>
    </header>

    {#if granted}
      <div class="llm__body" id="llm-consent-body">
        <p class="llm__paragraph">{llmCopy.activeText}</p>
        {#if grantedAt}
          <p class="llm__paragraph">
            {formatMessage(copy.account.privacy.givenOn, { date: formatConsentDate(grantedAt) })}
          </p>
        {/if}
      </div>
      {#if legalEsUrl}
        <p class="llm__legal">
          <!-- La URL legal es dinámica (versión vigente en content) y abre en otra pestaña. -->
          <!-- eslint-disable svelte/no-navigation-without-resolve -->
          <a
            id="llm-legal-link"
            class="llm__link"
            href={legalEsUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={llmCopy.legalNewTab}
          >
            {llmCopy.legalLink}
          </a>
          <!-- eslint-enable svelte/no-navigation-without-resolve -->
        </p>
      {/if}
      <div class="llm__actions">
        <!-- returnTo lo valida el servidor (ruta interna, default /account). -->
        <!-- eslint-disable svelte/no-navigation-without-resolve -->
        <a id="llm-consent-continue" class="llm__continue" href={continueHref}>
          {llmCopy.continue}
        </a>
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      </div>
    {:else}
      <div class="llm__body" id="llm-consent-body">
        <p class="llm__paragraph">{llmCopy.intro}</p>
        <p class="llm__paragraph">{llmCopy.final}</p>
        <p class="llm__paragraph">{llmCopy.without}</p>
        <p class="llm__paragraph">{llmCopy.alreadySent}</p>
        <p class="llm__paragraph">{llmCopy.withdraw}</p>
      </div>

      {#if legalEsUrl}
        <p class="llm__legal">
          <!-- La URL legal es dinámica (versión vigente en content) y abre en otra pestaña. -->
          <!-- eslint-disable svelte/no-navigation-without-resolve -->
          <a
            id="llm-legal-link"
            class="llm__link"
            href={legalEsUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={llmCopy.legalNewTab}
          >
            {llmCopy.legalLink}
          </a>
          <!-- eslint-enable svelte/no-navigation-without-resolve -->
        </p>
      {/if}

      {#if error}
        <div class="llm__error" id="llm-consent-error" tabindex="-1">
          <Alert tone="error">{error}</Alert>
        </div>
      {/if}

      <div class="llm__decision">
        <form class="llm__form" method="POST" action="?/grant" {@attach acceptForm}>
          <Button
            id="llm-consent-accept"
            type="submit"
            loading={pending}
            disabled={pending}
          >
            {llmCopy.accept}
          </Button>
        </form>
        <form class="llm__form" method="POST" action="?/decline">
          <Button
            id="llm-consent-decline"
            type="submit"
            variant="secondary"
            disabled={pending}
          >
            {llmCopy.decline}
          </Button>
        </form>
      </div>
    {/if}
  </div>
</AppShell>

<style>
  .llm {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .llm__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .llm__title {
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
    overflow-wrap: anywhere;
  }

  .llm__version {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .llm__body {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .llm__paragraph {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .llm__legal {
    margin: 0;
  }

  .llm__link {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    text-decoration: underline;
    overflow-wrap: anywhere;
  }

  .llm__error {
    min-inline-size: 0;
  }

  .llm__decision {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .llm__form {
    margin: 0;
  }

  .llm__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .llm__continue {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-block-size: var(--target-min);
    min-inline-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-4);
    border-radius: var(--radius-md);
    background: var(--color-primary);
    color: var(--color-bg);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
    text-decoration: none;
  }

  .llm__continue:hover {
    background: var(--color-primary-strong);
  }
</style>

<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';
  import { formatConsentDate } from '$lib/components/consent/format';
  import type { AccountConsents, ConsentNotice } from '$lib/components/consent/types';

  // H-306 · Account → "Privacy & consents".
  // - privacy_notice: aceptado (obligatorio; el gate garantiza que está activo).
  // - llm_transfer (solo learner): estado, versión, fecha; revocar con
  //   confirmación inline (la fila anterior no se edita; se crea otra al
  //   volver a dar) y volver a dar desde `/consent/llm`.
  // - tutor/admin: solo la fila del aviso + enlace legal.
  let {
    consents,
    role,
    notice = null,
    error = null
  }: {
    consents: AccountConsents | null;
    role: string;
    notice?: ConsentNotice;
    error?: string | null;
  } = $props();

  const privacyCopy = copy.account.privacy;
  const isLearner = $derived(role === 'learner');
  const privacyRecord = $derived(consents?.privacyNotice ?? null);
  const llmRecord = $derived(consents?.llmTransfer ?? null);
  const llmActive = $derived(Boolean(llmRecord));
  const legalHref = $derived(consents?.legalEsUrl ?? '');

  let confirming = $state(false);
  let pending = $state(false);

  function startRevoke() {
    confirming = true;
    void tick().then(() => {
      document.getElementById('llm-revoke-submit')?.focus();
    });
  }

  function cancelRevoke() {
    if (pending) return;
    confirming = false;
    void tick().then(() => {
      document.getElementById('llm-revoke-open')?.focus();
    });
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && confirming) {
      event.preventDefault();
      cancelRevoke();
    }
  }

  const revokeSubmit: SubmitFunction = ({ cancel }) => {
    if (pending) {
      cancel();
      return;
    }
    pending = true;
    return async ({ update }) => {
      try {
        await update();
      } finally {
        pending = false;
      }
    };
  };

  const revokeForm = enhancedForm(revokeSubmit);
</script>

<svelte:window onkeydown={handleKeydown} />

{#if consents}
  <section
    class="consents"
    id="privacy-consents"
    aria-labelledby="privacy-consents-title"
    data-consents="true"
  >
    <header class="consents__head">
      <h2 class="consents__title" id="privacy-consents-title">{privacyCopy.title}</h2>
      <p class="consents__intro">{privacyCopy.intro}</p>
    </header>

    {#if notice === 'llm_revoked'}
      <div id="account-consents-notice" role="status">
        <Alert tone="success">{privacyCopy.revokedNotice}</Alert>
      </div>
    {/if}

    {#if error}
      <div id="account-consents-error" tabindex="-1">
        <Alert tone="error">{error}</Alert>
      </div>
    {/if}

    <div class="consents__rows">
      <div
        class="consents__row"
        id="privacy-consent-notice"
        data-state={privacyRecord ? 'active' : 'none'}
      >
        <div class="consents__row-head">
          <h3 class="consents__label">{privacyCopy.noticeLabel}</h3>
          <span class="consents__status">
            {privacyRecord ? privacyCopy.accepted : privacyCopy.llmOff}
          </span>
        </div>
        {#if privacyRecord}
          <p class="consents__meta">
            <span id="privacy-consent-notice-version">
              {formatMessage(privacyCopy.version, { version: privacyRecord.version })}
            </span>
            <span aria-hidden="true"> · </span>
            <span id="privacy-consent-notice-date">
              {formatMessage(privacyCopy.acceptedOn, {
                date: formatConsentDate(privacyRecord.grantedAt)
              })}
            </span>
          </p>
        {/if}
        {#if legalHref}
          <p class="consents__legal">
            <!-- La URL legal es dinámica (versión vigente en content) y abre en otra pestaña. -->
            <!-- eslint-disable svelte/no-navigation-without-resolve -->
            <a
              id="account-privacy-legal-link"
              class="consents__link"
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
      </div>

      {#if isLearner}
        <div
          class="consents__row"
          id="privacy-consent-llm"
          data-state={llmActive ? 'active' : 'none'}
        >
          <div class="consents__row-head">
            <h3 class="consents__label">{privacyCopy.llmLabel}</h3>
            <span class="consents__status">
              {llmActive ? privacyCopy.llmOn : privacyCopy.llmOff}
            </span>
          </div>

          {#if llmRecord}
            <p class="consents__meta">
              <span id="privacy-consent-llm-version">
                {formatMessage(privacyCopy.version, { version: llmRecord.version })}
              </span>
              <span aria-hidden="true"> · </span>
              <span id="privacy-consent-llm-date">
                {formatMessage(privacyCopy.givenOn, {
                  date: formatConsentDate(llmRecord.grantedAt)
                })}
              </span>
            </p>
            {#if !confirming}
              <div class="consents__actions">
                <Button
                  id="llm-revoke-open"
                  type="button"
                  variant="secondary"
                  class="consents__danger"
                  onclick={startRevoke}
                >
                  {privacyCopy.llmRevoke}
                </Button>
              </div>
            {:else}
              <div
                class="consents__confirm"
                id="llm-revoke-confirm"
                role="group"
                aria-labelledby="llm-revoke-confirm-title"
                aria-describedby="llm-revoke-confirm-text"
                tabindex="-1"
              >
                <h4 class="consents__confirm-title" id="llm-revoke-confirm-title">
                  {privacyCopy.revokeTitle}
                </h4>
                <p class="consents__confirm-text" id="llm-revoke-confirm-text">
                  {privacyCopy.revokeText}
                </p>
                <form method="POST" action="?/revoke-llm" {@attach revokeForm}>
                  <div class="consents__actions">
                    <Button
                      id="llm-revoke-submit"
                      type="submit"
                      variant="secondary"
                      class="consents__danger"
                      aria-describedby="llm-revoke-confirm-text"
                      loading={pending}
                      disabled={pending}
                    >
                      {privacyCopy.revokeCta}
                    </Button>
                    <Button
                      id="llm-revoke-cancel"
                      type="button"
                      variant="ghost"
                      disabled={pending}
                      onclick={cancelRevoke}
                    >
                      {privacyCopy.revokeCancel}
                    </Button>
                  </div>
                </form>
              </div>
            {/if}
          {:else}
            {#if consents.llmTransferRevokedAt}
              <p class="consents__meta" id="privacy-consent-llm-withdrawn">
                {formatMessage(privacyCopy.withdrawnOn, {
                  date: formatConsentDate(consents.llmTransferRevokedAt)
                })}
              </p>
            {/if}
            <div class="consents__actions">
              <a id="llm-grant-link" class="consents__link" href={resolve('/consent/llm')}>
                {privacyCopy.llmGrant}
              </a>
            </div>
          {/if}
        </div>
      {/if}
    </div>
  </section>
{/if}

<style>
  .consents {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-5);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .consents__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-inline-size: 0;
  }

  .consents__title {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .consents__intro {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .consents__rows {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .consents__row {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }

  .consents__row-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    min-inline-size: 0;
  }

  .consents__label {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .consents__status {
    flex: 0 0 auto;
    padding-block: var(--space-0);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-round);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .consents__meta {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .consents__legal {
    margin: 0;
  }

  .consents__link {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    text-decoration: underline;
    overflow-wrap: anywhere;
  }

  .consents__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .consents__confirm {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .consents__confirm-title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .consents__confirm-text {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  :global(.consents__danger) {
    color: var(--color-danger);
    border-color: var(--color-danger);
  }
</style>

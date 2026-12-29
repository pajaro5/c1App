<script lang="ts">
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { copy, formatMessage } from '$lib/i18n';

  // Contrato con src/routes/my-data/+page.server.ts (H-608).
  interface ExportView {
    id: string;
    status: 'requested' | 'ready' | 'failed';
    requestedAt: string;
    expiresAt: string | null;
    downloadable: boolean;
    filename: string | null;
  }
  interface DeletionView {
    status: 'grace' | 'processing';
    requestedAt: string;
    dueAt: string | null;
  }
  interface MyDataState {
    user: { email: string; displayName: string };
    deletion: DeletionView | null;
    export: ExportView | null;
    exportLimitReached: boolean;
  }
  interface MyDataData {
    state: MyDataState;
    notices: {
      exportRequested: boolean;
      deleteLinkSent: boolean;
      deleteInvalid: boolean;
      cancelled: boolean;
    };
  }
  interface MyDataForm {
    exportError?: string;
    deleteError?: string;
    cancelError?: string;
  }

  let { data, form }: { data: MyDataData; form: MyDataForm | null } = $props();

  const state = $derived(data.state);
  const notices = $derived(data.notices);
  const deletion = $derived(state.deletion);
  const exportView = $derived(state.export);

  function formatDateTime(value: string | null): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return `${new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC'
    }).format(date)} UTC`;
  }

  function exportErrorText(code: string | undefined): string | null {
    switch (code) {
      case 'limit':
        return copy.myData.export.errorLimit;
      case 'deletion_pending':
        return copy.myData.export.errorDeletionPending;
      case 'forbidden':
        return copy.myData.export.errorForbidden;
      case 'unknown':
        return copy.myData.export.errorUnknown;
      default:
        return null;
    }
  }

  function deleteErrorText(code: string | undefined): string | null {
    switch (code) {
      case 'confirmation_required':
        return copy.myData.delete.confirmationRequired;
      case 'rate_limited':
        return copy.myData.delete.rateLimited;
      case 'deletion_exists':
        return copy.myData.delete.deletionExists;
      case 'forbidden':
        return copy.myData.delete.forbidden;
      case 'unknown':
        return copy.myData.delete.errorUnknown;
      default:
        return null;
    }
  }

  const exportErrorMessage = $derived(exportErrorText(form?.exportError));
  const deleteErrorMessage = $derived(deleteErrorText(form?.deleteError));
  const cancelErrorMessage = $derived(
    form?.cancelError === 'not_grace'
      ? copy.myData.delete.cancelError
      : form?.cancelError
        ? copy.myData.delete.cancelUnknown
        : null
  );

  const canDownload = $derived(
    exportView?.status === 'ready' && exportView.downloadable === true
  );
</script>

<svelte:head>
  <title>My data · C1 Advanced</title>
</svelte:head>

{#snippet learnerSidebar()}
  <LearnerSidebar />
{/snippet}

<AppShell variant="learner" wide="account" sidebar={learnerSidebar}>
  <div class="mydata">
    {#if !deletion}
      <p class="mydata__back">
        <Link href={resolve('/account')} standalone>← {copy.myData.back}</Link>
      </p>
    {/if}

    <header class="mydata__head">
      <h1>{copy.myData.title}</h1>
      <p class="mydata__intro">{copy.myData.intro}</p>
    </header>

    {#if notices.exportRequested}
      <Alert tone="success">{copy.myData.export.requested}</Alert>
    {/if}
    {#if notices.deleteLinkSent}
      <Alert tone="info">{copy.myData.delete.linkSent}</Alert>
    {/if}
    {#if notices.deleteInvalid}
      <Alert tone="error">{copy.myData.delete.linkInvalid}</Alert>
    {/if}
    {#if notices.cancelled}
      <Alert tone="success">{copy.myData.delete.cancelled}</Alert>
    {/if}
    {#if exportErrorMessage}
      <Alert tone="error">{exportErrorMessage}</Alert>
    {/if}
    {#if deleteErrorMessage}
      <Alert tone="error">{deleteErrorMessage}</Alert>
    {/if}
    {#if cancelErrorMessage}
      <Alert tone="error">{cancelErrorMessage}</Alert>
    {/if}

    <section class="mydata__section" aria-labelledby="my-data-export-title">
      <h2 id="my-data-export-title">{copy.myData.export.title}</h2>
      <p class="mydata__text">{copy.myData.export.intro}</p>

      {#if deletion}
        <p class="mydata__text">{copy.myData.export.pendingDeletion}</p>
      {/if}

      {#if canDownload && exportView}
        <p class="mydata__text">
          {copy.myData.export.ready}
          {#if exportView.expiresAt}
            {formatMessage(copy.myData.export.expires, {
              date: formatDateTime(exportView.expiresAt)
            })}
          {/if}
        </p>
        <!-- Descarga privada con sesión: API autenticada, no una ruta de página. -->
        <!-- eslint-disable svelte/no-navigation-without-resolve -->
        <a
          class="mydata__download"
          id="my-data-download"
          href={`/api/my-data/export/${exportView.id}`}
          download={exportView.filename ?? 'c1-my-data.zip'}
        >
          {copy.myData.export.download}
        </a>
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      {:else if exportView?.status === 'requested'}
        <p class="mydata__text">{copy.myData.export.requested}</p>
      {:else if exportView?.status === 'failed'}
        <Alert tone="error">{copy.myData.export.failed}</Alert>
      {:else if !deletion}
        {#if state.exportLimitReached}
          <p class="mydata__text">{copy.myData.export.limit}</p>
        {:else}
          <form class="mydata__form" method="POST" action="?/export">
            <Button type="submit" variant="primary" id="my-data-export-request">
              {copy.myData.export.request}
            </Button>
          </form>
        {/if}
      {/if}
    </section>

    <section class="mydata__section" aria-labelledby="my-data-delete-title">
      <h2 id="my-data-delete-title">{copy.myData.delete.title}</h2>
      <p class="mydata__text">{copy.myData.delete.intro}</p>

      {#if deletion}
        <Alert tone="info" title={copy.myData.delete.scheduledTitle}>
          {formatMessage(copy.myData.delete.scheduledText, {
            date: formatDateTime(deletion.dueAt)
          })}
        </Alert>
        <form class="mydata__form" method="POST" action="?/cancel-deletion">
          <Button type="submit" variant="primary" id="my-data-cancel-deletion">
            {copy.myData.delete.cancel}
          </Button>
        </form>
      {:else}
        <div class="mydata__columns">
          <div>
            <h3>{copy.myData.delete.deletedTitle}</h3>
            <p class="mydata__text">{copy.myData.delete.deletedList}</p>
          </div>
          <div>
            <h3>{copy.myData.delete.keptTitle}</h3>
            <p class="mydata__text">{copy.myData.delete.keptList}</p>
          </div>
        </div>
        <p class="mydata__text">{copy.myData.delete.graceNote}</p>
        <p class="mydata__text">{copy.myData.delete.reauthNote}</p>

        <form class="mydata__form" method="POST" action="?/request-deletion">
          <label class="mydata__label" for="delete-confirm">
            {copy.myData.delete.confirmLabel}
          </label>
          <input
            class="mydata__input"
            id="delete-confirm"
            name="confirm"
            type="text"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            placeholder={copy.myData.delete.confirmPlaceholder}
            required
          />
          <Button type="submit" variant="secondary" id="my-data-delete-request">
            {copy.myData.delete.sendLink}
          </Button>
        </form>
      {/if}
    </section>
  </div>
</AppShell>

<style>
  .mydata {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-inline-size: 0;
  }

  .mydata__back {
    margin: 0;
    font-size: var(--text-sm);
  }

  .mydata__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .mydata__head h1 {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
  }

  .mydata__intro {
    margin: 0;
    color: var(--color-text-muted);
  }

  .mydata__section {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding-block-start: var(--space-4);
    border-block-start: 1px solid var(--color-border);
  }

  .mydata__section h2 {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: var(--font-weight-bold);
  }

  .mydata__section h3 {
    margin: 0 0 var(--space-1);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
  }

  .mydata__text {
    margin: 0;
    line-height: var(--leading-relaxed);
  }

  .mydata__columns {
    display: grid;
    gap: var(--space-4);
  }

  @media (min-width: 48rem) {
    .mydata__columns {
      grid-template-columns: 1fr 1fr;
    }
  }

  .mydata__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    align-items: flex-start;
    max-inline-size: 28rem;
  }

  .mydata__label {
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .mydata__input {
    inline-size: 100%;
    min-block-size: 44px;
    padding-inline: var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md, 8px);
    background: var(--color-surface, #fff);
    color: var(--color-text);
    font: inherit;
  }

  .mydata__download {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-block-size: 44px;
    padding-inline: var(--space-4);
    border-radius: var(--radius-md, 8px);
    background: var(--color-primary, #0f6e6e);
    color: #fff;
    font-weight: var(--font-weight-semibold);
    text-decoration: none;
    inline-size: fit-content;
  }

  .mydata__download:hover {
    text-decoration: underline;
  }
</style>

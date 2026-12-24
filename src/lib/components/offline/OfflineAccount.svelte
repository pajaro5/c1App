<script lang="ts">
  import { tick } from 'svelte';
  import { resolve } from '$app/paths';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import SyncSection from '$lib/components/account/SyncSection.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import { getOfflinePendingCount, type OfflineBoot } from '$lib/client/offline';
  import { offlineSignOut } from '$lib/client/sync';
  import OfflineReconnect from './OfflineReconnect.svelte';

  // H-205 PR3 · Account local (shell offline, solo aprendiz):
  // - Estado de sync/rechazados/perdidos reutilizando SyncSection (PR2).
  // - Cierre de sesión sin red (pwa-seguridad.md §4.2): Stay signed in por
  //   defecto; con respuestas sin sincronizar, borrar exige escribir DELETE;
  //   guarda `pendingRevoke`, borra la base local, avisa por BroadcastChannel y
  //   vuelve a /sign-in. Sin red no se llama a `/api`.
  let { boot }: { boot: OfflineBoot } = $props();

  const userId = $derived(boot.userId ?? '');
  const displayName = $derived(boot.meta?.displayName ?? '');

  let pending = $state(0);
  let dialogOpen = $state(false);
  let loadingPending = $state(false);
  let deleteStep = $state(false);
  let typedDelete = $state('');
  let busy = $state(false);
  let actionError = $state<string | null>(null);

  $effect(() => {
    if (!userId) {
      return;
    }
    let alive = true;
    void getOfflinePendingCount(userId).then((count) => {
      if (!alive) return;
      pending = count;
    });
    return () => {
      alive = false;
    };
  });

  async function openDialog() {
    dialogOpen = true;
    deleteStep = false;
    typedDelete = '';
    actionError = null;
    loadingPending = true;
    try {
      pending = await getOfflinePendingCount(userId);
    } finally {
      loadingPending = false;
    }
    void tick().then(() => {
      document.getElementById('offline-stay')?.focus();
    });
  }

  function closeDialog() {
    if (busy) return;
    dialogOpen = false;
    deleteStep = false;
    typedDelete = '';
    actionError = null;
    void tick().then(() => {
      document.getElementById('offline-signout-open')?.focus();
    });
  }

  function startDeleteStep() {
    deleteStep = true;
    typedDelete = '';
    actionError = null;
    void tick().then(() => {
      document.getElementById('offline-delete-input')?.focus();
    });
  }

  function cancelDeleteStep() {
    deleteStep = false;
    typedDelete = '';
    actionError = null;
    void tick().then(() => {
      document.getElementById('offline-signout-delete')?.focus();
    });
  }

  async function confirmDelete() {
    if (busy) return;
    if (pending > 0 && typedDelete.trim() !== 'DELETE') return;
    busy = true;
    actionError = null;
    try {
      await offlineSignOut();
    } catch {
      actionError = copy.offline.local.signOutError;
      busy = false;
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && dialogOpen) {
      event.preventDefault();
      closeDialog();
    }
  }

  const pendingLine = $derived(
    pending === 1
      ? copy.offline.local.pendingWarningOne
      : formatMessage(copy.offline.local.pendingWarningMany, { count: pending })
  );
  const deleteLabel = $derived(
    pending === 1
      ? copy.offline.local.deleteUnsyncedOne
      : formatMessage(copy.offline.local.deleteUnsyncedMany, { count: pending })
  );
</script>

<svelte:window onkeydown={handleKeydown} />

<svelte:head>
  <title>{copy.offline.local.accountTitle} · C1 Advanced</title>
</svelte:head>

<AppShell variant="learner" wide="reading">
  {#snippet topbarEnd()}
    <nav class="offline-nav" aria-label="Offline navigation">
      <a class="offline-nav__link" href={resolve('/app/today')} data-sveltekit-reload>
        {copy.offline.local.todayLink}
      </a>
      <a class="offline-nav__link" href={resolve('/app/progress')} data-sveltekit-reload>
        {copy.offline.local.progressLink}
      </a>
      <a class="offline-nav__link" href={resolve('/account')} data-sveltekit-reload aria-current="page">
        {copy.offline.local.accountLink}
      </a>
    </nav>
  {/snippet}

  <div class="offline-account" id="offline-account">
    <OfflineReconnect />
    <header class="offline-account__intro">
      <h1>{copy.account.title}</h1>
      {#if displayName}
        <p class="offline-account__name">{displayName}</p>
      {/if}
      <p class="offline-account__note">{copy.offline.local.settingsNote}</p>
    </header>

    <SyncSection />

    <section class="offline-account__signout" id="offline-signout" aria-labelledby="offline-signout-title">
      <h2 id="offline-signout-title">{copy.offline.local.signOutTitle}</h2>
      <p class="offline-account__signout-intro">{copy.offline.local.signOutIntro}</p>
      <div class="offline-account__actions">
        <Button
          id="offline-signout-open"
          type="button"
          variant="secondary"
          onclick={openDialog}
        >
          {copy.offline.local.signOutButton}
        </Button>
      </div>

      {#if dialogOpen}
        <div
          class="offline-account__dialog"
          id="offline-signout-dialog"
          role="group"
          aria-labelledby="offline-signout-dialog-title"
          tabindex="-1"
        >
          <h3 class="offline-account__dialog-title" id="offline-signout-dialog-title">
            {copy.offline.local.dialogTitle}
          </h3>

          {#if loadingPending}
            <p class="offline-account__dialog-text">{copy.offline.local.stayHint}</p>
          {:else if pending > 0}
            <p class="offline-account__dialog-text">{pendingLine}</p>
            <p class="offline-account__dialog-text">{copy.offline.local.stayHint}</p>

            {#if actionError}
              <Alert tone="error">{actionError}</Alert>
            {/if}

            <div class="offline-account__actions">
              <Button id="offline-stay" type="button" variant="primary" onclick={closeDialog}>
                {copy.offline.local.stay}
              </Button>
            </div>

            {#if !deleteStep}
              <div class="offline-account__actions">
                <Button
                  id="offline-signout-delete"
                  type="button"
                  variant="secondary"
                  class="offline-account__danger"
                  onclick={startDeleteStep}
                >
                  {deleteLabel}
                </Button>
              </div>
            {:else}
              <div class="offline-account__field">
                <label class="offline-account__label" for="offline-delete-input">
                  {copy.offline.local.deleteConfirmLabel}
                </label>
                <input
                  class="offline-account__input"
                  id="offline-delete-input"
                  type="text"
                  autocomplete="off"
                  spellcheck="false"
                  bind:value={typedDelete}
                  aria-describedby="offline-delete-hint"
                  disabled={busy}
                />
                <p class="offline-account__hint" id="offline-delete-hint">
                  {copy.offline.local.deleteConfirmHint}
                </p>
              </div>
              {#if actionError}
                <Alert tone="error">{actionError}</Alert>
              {/if}
              <div class="offline-account__actions">
                <Button
                  id="offline-delete-submit"
                  type="button"
                  variant="secondary"
                  class="offline-account__danger"
                  loading={busy}
                  disabled={busy || typedDelete.trim() !== 'DELETE'}
                  onclick={confirmDelete}
                >
                  {copy.offline.local.deleteSubmit}
                </Button>
                <Button
                  id="offline-delete-cancel"
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onclick={cancelDeleteStep}
                >
                  {copy.offline.local.deleteCancel}
                </Button>
              </div>
            {/if}
          {:else}
            <p class="offline-account__dialog-text">{copy.offline.local.noPending}</p>
            {#if actionError}
              <Alert tone="error">{actionError}</Alert>
            {/if}
            <div class="offline-account__actions">
              <Button id="offline-stay" type="button" variant="secondary" onclick={closeDialog}>
                {copy.offline.local.stay}
              </Button>
              <Button
                id="offline-signout-confirm"
                type="button"
                variant="secondary"
                class="offline-account__danger"
                loading={busy}
                disabled={busy}
                onclick={confirmDelete}
              >
                {copy.offline.local.signOutNow}
              </Button>
            </div>
          {/if}
        </div>
      {/if}
    </section>
  </div>
</AppShell>

<style>
  .offline-nav {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1) var(--space-3);
  }

  .offline-nav__link {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-medium);
  }

  .offline-nav__link[aria-current='page'] {
    font-weight: var(--font-weight-semibold);
    text-decoration: underline;
  }

  .offline-account {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .offline-account__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .offline-account__name {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
  }

  .offline-account__note {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .offline-account__signout {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .offline-account__signout-intro {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .offline-account__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-items: center;
  }

  .offline-account__dialog {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }

  .offline-account__dialog-title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .offline-account__dialog-text {
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .offline-account__field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    max-inline-size: 22rem;
    min-inline-size: 0;
  }

  .offline-account__label {
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .offline-account__input {
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .offline-account__hint {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  :global(.offline-account__danger) {
    color: var(--color-danger);
    border-color: var(--color-danger);
  }
</style>

<script lang="ts">
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import { copy, formatMessage } from '$lib/i18n';
  import {
    dismissLostAnswers,
    getSyncRejectedAnswers,
    refreshSyncStatus,
    requestSync,
    resetLocalSyncData,
    startSyncController,
    syncStatus
  } from '$lib/client/sync';
  import {
    formatRejectedAt,
    rejectedAnswerText,
    type RejectedAnswer,
    type SyncStatus
  } from '$lib/client/sync-core';

  /** `true` tras ?reset=1 (#190): limpia la base local y vuelve a hacer pull. */
  let { resetDone = false }: { resetDone?: boolean } = $props();

  // H-205 PR2 · Estado discreto de sincronización en Account (solo learner):
  // - `#sync-status`: estado del motor (offline, syncing, synced, expired…).
  // - `#sync-lost`: aviso de respuestas pendientes perdidas al revocar la
  //   sesión (solo el número, desde c1app-meta; botón Got it para descartarlo).
  // - `#sync-rejected`: respuestas que el servidor rechazó; salen de la outbox
  //   pero se conservan aquí con su texto para que el estudiante no las pierda.
  let snapshot = $state<SyncStatus>(syncStatus.get());
  let rejected = $state<RejectedAnswer[]>([]);
  let dismissing = $state(false);
  let resetHandled = false;

  const syncState = $derived(snapshot.state);
  const lost = $derived(snapshot.lost);

  const statusText = $derived.by(() => {
    switch (syncState) {
      case 'syncing':
        return copy.account.sync.syncing;
      case 'synced':
        return copy.account.sync.synced;
      case 'offline':
        return copy.account.sync.offline;
      case 'retrying':
        return copy.account.sync.retrying;
      case 'expired':
        return copy.account.sync.expired;
      case 'revoked':
        return copy.account.sync.revoked;
      case 'error':
        return copy.account.sync.error;
      case 'idle':
      default:
        return copy.account.sync.checking;
    }
  });

  const lostLine = $derived(
    lost === 1
      ? copy.account.sync.lostOne
      : formatMessage(copy.account.sync.lostMany, { count: lost })
  );

  function typeLabel(type: string): string {
    const types: Record<string, string> = copy.account.sync.types;
    return types[type] ?? types.other;
  }

  function reasonText(reason: string): string {
    const reasons: Record<string, string> = copy.account.sync.reasons;
    return reasons[reason] ?? reasons.unknown;
  }

  $effect(() => {
    startSyncController();
    void refreshSyncStatus();
    const unsubscribe = syncStatus.subscribe((value) => {
      snapshot = value;
    });
    return () => unsubscribe();
  });

  // Reset de progreso (#190): el servidor borra el progreso; la base local y
  // los perdidos se limpian y se vuelve a hacer pull desde el cursor 0.
  $effect(() => {
    if (!resetDone || resetHandled) return;
    resetHandled = true;
    void (async () => {
      await resetLocalSyncData();
      await requestSync();
    })();
  });

  // Recarga la lista cuando cambia el número de rechazados (o al montar).
  $effect(() => {
    const rejectedCount = snapshot.rejected;
    void rejectedCount;
    let alive = true;
    void (async () => {
      const items = await getSyncRejectedAnswers();
      if (alive) rejected = items;
    })();
    return () => {
      alive = false;
    };
  });

  async function dismissLost() {
    if (dismissing) return;
    dismissing = true;
    try {
      await dismissLostAnswers();
    } finally {
      dismissing = false;
    }
  }
</script>

<section
  class="account__sync"
  id="account-sync"
  aria-labelledby="account-sync-title"
  data-sync-state={syncState}
>
  <header class="account__sync-head">
    <h2 class="account__sync-title" id="account-sync-title">{copy.account.sync.title}</h2>
    <p class="account__sync-intro">{copy.account.sync.intro}</p>
  </header>

  <p
    class="account__sync-status"
    id="sync-status"
    role="status"
    aria-live="polite"
    data-sync-state={syncState}
  >
    {statusText}
  </p>

  {#if lost > 0}
    <div class="account__sync-lost" id="sync-lost">
      <Alert tone="error" title={copy.account.sync.lostTitle}>
        <p class="account__sync-lost-line">{lostLine}</p>
        <p class="account__sync-lost-text">{copy.account.sync.lostText}</p>
        <div class="account__sync-lost-actions">
          <Button
            id="sync-lost-dismiss"
            type="button"
            variant="secondary"
            loading={dismissing}
            onclick={dismissLost}
          >
            {copy.account.sync.dismiss}
          </Button>
        </div>
      </Alert>
    </div>
  {/if}

  {#if rejected.length > 0}
    <section class="account__sync-rejected" id="sync-rejected" aria-labelledby="sync-rejected-title">
      <h3 class="account__sync-rejected-title" id="sync-rejected-title">
        {copy.account.sync.rejectedTitle}
      </h3>
      <p class="account__sync-rejected-intro">{copy.account.sync.rejectedIntro}</p>
      <ul class="account__sync-rejected-list">
        {#each rejected as item (item.mutation_id)}
          <li class="account__sync-rejected-item">
            <p class="account__sync-rejected-meta">
              <span class="account__sync-rejected-type">{typeLabel(item.type)}</span>
              <span aria-hidden="true"> · </span>
              <time datetime={item.occurred_at}>{formatRejectedAt(item.occurred_at)}</time>
            </p>
            {#if rejectedAnswerText(item)}
              <p class="account__sync-answer">{rejectedAnswerText(item)}</p>
            {/if}
            <p class="account__sync-reason">{reasonText(item.reason)}</p>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</section>

<style>
  .account__sync {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .account__sync-head {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .account__sync-title {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
  }

  .account__sync-intro {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .account__sync-status {
    font-size: var(--text-sm);
    font-weight: var(--font-weight-medium);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .account__sync-lost {
    min-inline-size: 0;
  }

  .account__sync-lost-line {
    font-weight: var(--font-weight-semibold);
  }

  .account__sync-lost-text {
    margin-block-start: var(--space-1);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .account__sync-lost-actions {
    margin-block-start: var(--space-2);
  }

  .account__sync-rejected {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-block-start: var(--space-3);
    border-block-start: var(--border-width) solid var(--color-border);
    min-inline-size: 0;
  }

  .account__sync-rejected-title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .account__sync-rejected-intro {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .account__sync-rejected-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .account__sync-rejected-item {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-alt);
    min-inline-size: 0;
  }

  .account__sync-rejected-meta {
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .account__sync-rejected-type {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
  }

  .account__sync-answer {
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .account__sync-reason {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }
</style>

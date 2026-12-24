<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import FirstEncounter from '$lib/components/practice/FirstEncounter.svelte';
  import PracticeActivity from '$lib/components/practice/PracticeActivity.svelte';
  import SessionClose from '$lib/components/practice/SessionClose.svelte';
  import { copy } from '$lib/i18n';
  import type { ActivityFeedback } from '$lib/components/practice/types';
  import {
    answerOfflineActivity,
    closeOfflineSession,
    completeOfflineFirstEncounter,
    isOfflineSessionDone,
    offlineCloseData,
    startOfflineSession,
    type OfflineBoot
  } from '$lib/client/offline';
  import {
    emptyOfflineState,
    nextOfflineTurn,
    offlineTurnKey,
    type OfflineLocalState,
    type OfflineTurn
  } from '$lib/client/offline-core';
  import OfflineReconnect from './OfflineReconnect.svelte';

  // H-205 PR3 · Practice local: itera los turnos del bundle (actividades y
  // FirstEncounter) sin red, califica con `grading`/`outcomes`, encola
  // `attempt.recorded`/`first_encounter.completed` y cierra con
  // `session.completed`. Los componentes de práctica se reutilizan en modo
  // offline (misma UI/ids que online) para no duplicar la interfaz.
  let { boot }: { boot: OfflineBoot } = $props();

  const userId = $derived(boot.userId ?? '');
  const bundle = $derived(boot.bundle ?? null);
  const expired = $derived(Boolean(boot.expired));
  // svelte-ignore state_referenced_locally
  let localState = $state<OfflineLocalState>(
    boot.state ?? emptyOfflineState(boot.bundle?.localDay ?? '')
  );
  const done = $derived(isOfflineSessionDone(bundle, localState));

  function initialPhase(): 'turn' | 'close' | 'blocked' | 'done' {
    if (expired) return 'blocked';
    if (done) return 'done';
    if (!bundle) return 'blocked';
    const next = nextOfflineTurn(bundle, localState);
    if (next) return 'turn';
    if (
      bundle.session?.state === 'closing' ||
      (bundle.turns?.length ?? 0) > 0 ||
      Boolean(localState.startedAt)
    ) {
      return 'close';
    }
    return 'blocked';
  }

  let phase = $state<'turn' | 'close' | 'blocked' | 'done'>(initialPhase());
  // svelte-ignore state_referenced_locally
  let turn = $state<OfflineTurn | null>(
    initialPhase() === 'turn'
      ? nextOfflineTurn(boot.bundle ?? { localDay: localState.localDay }, localState)
      : null
  );

  const total = $derived(Math.max(1, bundle?.turns?.length ?? 0));
  const current = $derived(Math.min(total, localState.answeredTurnIds.length + 1));
  const isLast = $derived(
    (bundle?.turns?.length ?? 0) > 0 &&
      localState.answeredTurnIds.length + 1 >= (bundle?.turns?.length ?? 0)
  );
  const closeData = $derived(
    offlineCloseData(
      localState,
      bundle,
      Math.max(localState.pendingTurnIds.length, bundle?.pendingEvaluation ?? 0)
    )
  );
  const currentKey = $derived(turn ? offlineTurnKey(turn) : '');

  onMount(() => {
    if (phase === 'turn' || phase === 'close') {
      void startOfflineSession(userId, bundle, localState).then((next) => {
        localState = next;
      });
    }
  });

  async function focusAfterAdvance(): Promise<void> {
    await tick();
    const target =
      document.getElementById('practice-prompt') ??
      document.getElementById('encounter-form') ??
      document.getElementById('session-close-title');
    target?.focus();
  }

  function advanceTurn(): void {
    const next = nextOfflineTurn(bundle ?? { localDay: localState.localDay }, localState);
    if (next) {
      turn = next;
      phase = 'turn';
    } else {
      turn = null;
      phase = 'close';
    }
    void focusAfterAdvance();
  }

  async function onAnswer(input: {
    attemptId: string;
    response: string;
    latencyMs: number;
    attemptNumber: 1 | 2;
  }): Promise<ActivityFeedback> {
    if (!bundle || !turn || turn.kind !== 'activity') return { correct: false };
    try {
      const res = await answerOfflineActivity(userId, bundle, localState, turn, input);
      localState = res.state;
      return (
        res.result.feedback ?? {
          correct: res.result.grade !== 'again',
          pendingEvaluation: res.result.pending,
          movedUp: res.result.movedUp
        }
      );
    } catch {
      return { correct: false };
    }
  }

  function onNext(): void {
    advanceTurn();
  }

  async function onEncounterComplete(input: {
    attemptId: string;
    answer: string;
    attempts: 1 | 2 | 3;
    copied: boolean;
    latencyMs: number;
    personalSentence?: string | null;
  }): Promise<{ ok: true } | { ok: false; error?: string }> {
    if (!bundle || !turn || turn.kind !== 'first_encounter') return { ok: false };
    try {
      const res = await completeOfflineFirstEncounter(userId, bundle, localState, turn, input);
      localState = res.state;
      advanceTurn();
      return { ok: true };
    } catch {
      return { ok: false, error: 'unknown' };
    }
  }

  async function onClose(
    chunkId: string | null
  ): Promise<{ ok: true } | { ok: false; error: 'chunk_required' | 'invalid_chunk' | 'unknown' }> {
    try {
      const res = await closeOfflineSession(userId, bundle, localState, chunkId);
      if (!res.ok) return res;
      localState = res.state;
      window.location.assign('/app/today');
      return { ok: true };
    } catch {
      return { ok: false, error: 'unknown' };
    }
  }

  const blockedMessage = $derived(
    expired
      ? copy.offline.local.keepPractising
      : phase === 'done' || done
        ? copy.offline.local.sessionDone
        : !bundle
          ? copy.offline.local.noSession
          : copy.offline.local.nothingDue
  );
</script>

<svelte:head>
  <title>{copy.offline.local.practiceTitle} · C1 Advanced</title>
</svelte:head>

<AppShell variant="focus" wide="reading">
  {#snippet topbarEnd()}
    <a class="offline-pause" href={resolve('/app/today')} data-sveltekit-reload>
      {copy.offline.local.pause}
    </a>
  {/snippet}

  <div class="offline-practice" id="offline-practice">
    <OfflineReconnect />
    <h1 class="visually-hidden">{copy.offline.local.practiceTitle}</h1>

    {#if phase === 'turn' && turn}
      {#key currentKey}
        {#if turn.kind === 'activity'}
          <PracticeActivity
            activity={turn.activity}
            current={current}
            total={total}
            isLast={isLast}
            offline={{ onAnswer, onNext }}
          />
        {:else}
          <FirstEncounter encounter={turn.firstEncounter} offline={{ onComplete: onEncounterComplete }} />
        {/if}
      {/key}
    {:else if phase === 'close'}
      <SessionClose close={closeData} offline={{ onSubmit: onClose }} />
    {:else}
      <div class="offline-practice__blocked" id="offline-practice-blocked">
        <Alert tone={expired ? 'info' : 'success'}>{blockedMessage}</Alert>
        <p class="offline-practice__links">
          <a class="offline-link" href={resolve('/app/today')} data-sveltekit-reload>
            {copy.offline.local.backToToday}
          </a>
        </p>
      </div>
    {/if}
  </div>
</AppShell>

<style>
  .offline-pause {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }

  .offline-practice {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-inline-size: 0;
  }

  .offline-practice__blocked {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .offline-practice__links {
    margin: 0;
  }

  .offline-link {
    display: inline-flex;
    align-items: center;
    min-block-size: var(--target-min);
    color: var(--color-primary-strong);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
  }
</style>

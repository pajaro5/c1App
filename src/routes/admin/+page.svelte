<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import type { SubmitFunction } from '@sveltejs/kit';
  import AdminCalibration from '$lib/components/admin/AdminCalibration.svelte';
  import AdminSentenceFeedback from '$lib/components/admin/AdminSentenceFeedback.svelte';
  import AdminVoiceUsage from '$lib/components/admin/AdminVoiceUsage.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AdminSidebar from '$lib/components/ui/AdminSidebar.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { normalizeCalibrationView } from '$lib/client/calibration';
  import { normalizeVoiceAdmin } from '$lib/client/voice';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage } from '$lib/i18n';

  // Contrato con src/routes/admin/+page.server.ts (auth-dev): load con guard
  // de admin → { user: { email, role, displayName }, invitations, accounts }.
  // R0: consola mínima, sin listas ni acciones de invitaciones; el acceso real
  // lo controla el servidor (H-005).
  interface AdminUser {
    email?: string;
    role?: string;
    displayName?: string;
    /** H-614: plataforma vs curador (sidebar). */
    capabilities?: string[];
  }

  interface ReportedCard {
    cardId: string;
    senseId: string;
    form: string;
    band: number;
    definition: string;
    status: string;
  }

  /** H-307 · correcciones reportadas (admin; sin frase del alumno ni PII). */
  interface SentenceFeedbackReport {
    attemptId: string;
    senseId: string;
    verdict: string;
    explanation: string;
    example: string | null;
    reportedAt: string;
  }

  interface AdminData {
    user?: AdminUser | null;
    reportedCards?: ReportedCard[];
    sentenceFeedbackReports?: SentenceFeedbackReport[];
    /** H-410 · Calibration (métricas/versiones/puerta); H-233 admin intacto. */
    calibration?: unknown;
    /** H-412 · gasto agregado de voz y cola de assessments (sin PII/audio). */
    voiceUsage?: unknown;
    voicePending?: unknown;
    voiceSaved?: boolean;
  }

  interface AdminForm {
    error?: string;
    /** H-410 · error de las acciones ?/approveCalibration / ?/rejectCalibration. */
    calibrationError?: string;
    /** H-412 · error de `?/reprocess-speech`. */
    voiceError?: string;
  }

  let { data, form }: { data: AdminData; form: AdminForm | null } = $props();

  let pending = $state(false);

  const email = $derived(data.user?.email ?? '');
  const role = $derived(data.user?.role ?? '');
  const roleLabel = $derived(
    role ? ((copy.account.roles as Record<string, string>)[role] ?? role) : ''
  );
  const reportedCards = $derived(data.reportedCards ?? []);
  const sentenceFeedbackReports = $derived(data.sentenceFeedbackReports ?? []);
  const calibration = $derived(normalizeCalibrationView(data));
  const voice = $derived(normalizeVoiceAdmin(data));
  // `?/reprocess-speech` redirige a `/admin?voice=1#admin-voice-usage`; el
  // aviso “Reprocessed.” se pinta tras la recarga.
  const voiceSaved = $derived(data.voiceSaved === true || page.url.searchParams.get('voice') === '1');

  const signOutSubmit: SubmitFunction = ({ cancel }) => {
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

  const signOutForm = enhancedForm(signOutSubmit);
</script>

<svelte:head>
  <title>Admin · C1 Advanced</title>
</svelte:head>

<AppShell variant="admin">
  {#snippet sidebar()}
    <AdminSidebar capabilities={data.user?.capabilities ?? []} />
  {/snippet}
  <div class="admin">
    <h1>{copy.admin.title}</h1>

    {#if email}
      {#if form?.error}
        <Alert tone="error">{copy.account.signOutError}</Alert>
      {/if}

      <p class="admin__signed-in">
        {formatMessage(copy.admin.signedInAs, { email })}
      </p>
      {#if roleLabel}
        <p class="admin__role">{copy.account.role}: {roleLabel}</p>
      {/if}

      <p class="admin__intro">{copy.admin.intro}</p>

      <section class="admin__reported" aria-labelledby="reported-title">
        <h2 id="reported-title">{copy.admin.reported.title}</h2>
        <p class="admin__intro">{copy.admin.reported.intro}</p>
        {#if reportedCards.length === 0}
          <p class="admin__reported-empty" data-empty="true">{copy.admin.reported.empty}</p>
        {:else}
          <ul class="admin__reported-list">
            {#each reportedCards as card (card.cardId)}
              <li
                class="admin__reported-item"
                data-card-id={card.cardId}
                data-sense-id={card.senseId}
              >
                <div class="admin__reported-head">
                  <p class="admin__reported-form">{card.form}</p>
                  <span class="admin__reported-status">{copy.admin.reported.status}</span>
                </div>
                <p class="admin__reported-meta">
                  {card.cardId} · {formatMessage(copy.admin.reported.band, { band: card.band })}
                </p>
                <p class="admin__reported-definition">{card.definition}</p>
              </li>
            {/each}
          </ul>
        {/if}
      </section>

      <AdminSentenceFeedback reports={sentenceFeedbackReports} />

      <AdminCalibration {calibration} formError={form?.calibrationError ?? null} />

      <AdminVoiceUsage voice={voice} saved={voiceSaved} errorCode={form?.voiceError ?? null} />

      <form method="POST" action="?/signout" {@attach signOutForm}>
        <Button type="submit" variant="secondary" fullWidth loading={pending}>
          {copy.account.signOut}
        </Button>
      </form>

      <div>
        <Link href={resolve('/account')} standalone>{copy.admin.accountLink}</Link>
      </div>
    {:else}
      <Alert tone="info">{copy.account.unavailable}</Alert>
      <div>
        <Link href={resolve('/sign-in')} standalone>{copy.auth.checkEmail.startAgain}</Link>
      </div>
    {/if}
  </div>
</AppShell>

<style>
  .admin {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .admin__signed-in {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .admin__role {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .admin__intro {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .admin__reported {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .admin__reported h2 {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    line-height: var(--leading-tight);
  }

  .admin__reported-empty {
    margin: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-surface-alt);
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .admin__reported-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .admin__reported-item {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .admin__reported-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .admin__reported-form {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .admin__reported-status {
    display: inline-block;
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-exam-soft);
    color: var(--color-exam);
    font-size: var(--text-xs);
    line-height: var(--leading-snug);
  }

  .admin__reported-meta {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .admin__reported-definition {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }
</style>

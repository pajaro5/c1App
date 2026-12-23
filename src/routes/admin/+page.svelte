<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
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
  }

  interface AdminData {
    user?: AdminUser | null;
  }

  interface AdminForm {
    error?: string;
  }

  let { data, form }: { data: AdminData; form: AdminForm | null } = $props();

  let pending = $state(false);

  const email = $derived(data.user?.email ?? '');
  const role = $derived(data.user?.role ?? '');
  const roleLabel = $derived(
    role ? ((copy.account.roles as Record<string, string>)[role] ?? role) : ''
  );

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

<AppShell variant="auth">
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
</style>

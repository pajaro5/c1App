<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy } from '$lib/i18n';

  // Contrato con src/routes/account/+page.server.ts (auth-dev):
  // load → { user: { email, role, displayName } }; acción ?/signout.
  interface AccountUser {
    email?: string;
    role?: string;
    displayName?: string;
  }

  interface AccountData {
    user?: AccountUser | null;
  }

  interface AccountForm {
    error?: string;
  }

  let { data, form }: { data: AccountData; form: AccountForm | null } = $props();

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
  <title>Account · C1 Advanced</title>
</svelte:head>

<AppShell variant="auth">
  <div class="account">
    <h1>{copy.account.title}</h1>

    {#if email}
      {#if form?.error}
        <Alert tone="error">{copy.account.signOutError}</Alert>
      {/if}

      <dl class="account__details">
        <div class="account__row">
          <dt class="account__term">{copy.account.email}</dt>
          <dd class="account__value">{email}</dd>
        </div>
        {#if roleLabel}
          <div class="account__row">
            <dt class="account__term">{copy.account.role}</dt>
            <dd class="account__value">{roleLabel}</dd>
          </div>
        {/if}
      </dl>

      <form method="POST" action="?/signout" {@attach signOutForm}>
        <Button type="submit" variant="secondary" fullWidth loading={pending}>
          {copy.account.signOut}
        </Button>
      </form>
    {:else}
      <Alert tone="info">{copy.account.unavailable}</Alert>
      <div>
        <Link href={resolve('/sign-in')} standalone>{copy.auth.checkEmail.startAgain}</Link>
      </div>
    {/if}
  </div>
</AppShell>

<style>
  .account {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .account__details {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    margin: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .account__row {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .account__term {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .account__value {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-medium);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }
</style>

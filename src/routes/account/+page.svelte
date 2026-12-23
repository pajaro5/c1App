<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import ProfileForm from '$lib/components/placement/ProfileForm.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy } from '$lib/i18n';
  import type {
    GoalsValues,
    InterestOption,
    PlacementFormValues
  } from '$lib/components/placement/types';

  // Contrato con src/routes/account/+page.server.ts (auth-dev):
  // load → { user, goals, interestsOptions, saved }; learner tiene goals y
  // action ?/goals (fallo { goalsError, values }); ?/signout sigue igual.
  interface AccountUser {
    email?: string;
    role?: string;
    displayName?: string;
  }

  interface AccountData {
    user?: AccountUser | null;
    goals?: GoalsValues | null;
    interestsOptions?: InterestOption[] | null;
    saved?: boolean;
  }

  interface AccountForm {
    goalsError?: string;
    values?: PlacementFormValues;
    signoutError?: string;
  }

  let { data, form }: { data: AccountData; form: AccountForm | null } = $props();

  let pending = $state(false);
  /** El usuario ha editado las metas: el aviso de "guardado" anterior ya no aplica. */
  let goalsDirty = $state(false);

  const email = $derived(data.user?.email ?? '');
  const role = $derived(data.user?.role ?? '');
  const roleLabel = $derived(
    role ? ((copy.account.roles as Record<string, string>)[role] ?? role) : ''
  );
  const goals = $derived(data.goals ?? null);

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

<!-- Aprendiz: en escritorio el contenido usa la variante learner con ancho de
     Account (64rem); sin metas (tutor/admin) se queda en columna de 40rem. -->
<AppShell variant="learner" wide={goals ? 'account' : 'reading'}>
  <div class="account">
    <h1>{copy.account.title}</h1>

    {#if email}
      <!-- DOM: detalles → metas → sign out. En móvil/tablet se apila en ese
           orden; en escritorio, CSS grid coloca detalles y sign out a la
           izquierda y las metas a la derecha sin cambiar el orden del teclado. -->
      <div
        class={['account__layout', goals && 'account__layout--split'].filter(Boolean).join(' ')}
      >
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

        {#if goals}
          <section class="account__goals" aria-labelledby="goals-title">
            <header class="account__goals-head">
              <h2 id="goals-title">{copy.account.goals.title}</h2>
              <p class="account__goals-intro">{copy.account.goals.intro}</p>
            </header>

            {#if data.saved && !form?.goalsError && !goalsDirty}
              <Alert tone="success">{copy.account.goals.saved}</Alert>
            {/if}

            <ProfileForm
              mode="account"
              action="?/goals"
              {goals}
              interestsOptions={data.interestsOptions ?? []}
              errorCode={form?.goalsError ?? null}
              formValues={form?.values ?? null}
              submitLabel={copy.account.goals.submit}
              bind:dirty={goalsDirty}
            />
          </section>
        {/if}

        <form class="account__signout" method="POST" action="?/signout" {@attach signOutForm}>
          {#if form?.signoutError}
            <Alert tone="error">{copy.account.signOutError}</Alert>
          {/if}
          <Button type="submit" variant="secondary" fullWidth loading={pending}>
            {copy.account.signOut}
          </Button>
        </form>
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
  .account {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .account__layout {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .account__signout {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  /* Escritorio (≥64rem): cuenta + sign out a la izquierda (18rem) y metas a la
     derecha. El grid usa el mismo orden de DOM; `auto 1fr` mantiene Sign out
     justo debajo de los datos de cuenta aunque las metas sean más altas. */
  @media (min-width: 64rem) {
    .account__layout--split {
      display: grid;
      grid-template-columns: minmax(0, 18rem) minmax(0, 1fr);
      grid-template-rows: auto 1fr;
      grid-template-areas:
        'details goals'
        'signout goals';
      gap: var(--space-5) var(--space-8);
      align-items: start;
    }

    .account__layout--split .account__details {
      grid-area: details;
    }

    .account__layout--split .account__signout {
      grid-area: signout;
    }

    .account__layout--split .account__goals {
      grid-area: goals;
    }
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

  .account__goals {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .account__goals-head {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .account__goals-head h2 {
    font-size: var(--text-lg);
  }

  .account__goals-intro {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
</style>

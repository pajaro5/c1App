<script lang="ts">
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import TextField from '$lib/components/ui/TextField.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { authErrorText, copy } from '$lib/i18n';

  // Contrato con src/routes/sign-in/+page.server.ts (auth-dev):
  // load → { googleEnabled, error }; acción ?/email (campo email) y ?/google.
  interface SignInData {
    googleEnabled?: boolean;
    error?: string | null;
    /** H-608 · acaba de confirmar el borrado (cuenta en gracia, sin sesiones). */
    deletionScheduled?: boolean;
  }

  interface SignInForm {
    error?: string;
    email?: string;
    attemptsLeft?: number;
  }

  let { data, form }: { data: SignInData; form: SignInForm | null } = $props();

  // El valor inicial solo se lee una vez (SSR sin JS con error del servidor).
  // svelte-ignore state_referenced_locally
  let email = $state(form?.email ?? '');
  let clientError = $state<string | null>(null);
  let pending = $state(false);

  // Mientras hay una petición en curso se oculta el error anterior; el estado
  // de carga lo comunica el botón con aria-busy.
  const errorCode = $derived(
    pending ? null : (clientError ?? form?.error ?? data.error ?? null)
  );
  const errorMessage = $derived(authErrorText(errorCode));
  const fieldError = $derived(
    errorCode === 'invalid_email' ? copy.auth.errors.invalidEmailShort : undefined
  );

  function focusField(id: string) {
    void tick().then(() => {
      const field = document.getElementById(id);
      if (field instanceof HTMLElement) field.focus();
    });
  }

  /** Validación en cliente para que el mensaje sea siempre inglés; el servidor
      vuelve a validar (Zod) y devuelve `invalid_email` si hace falta. */
  function validateEmail(): boolean {
    const value = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      clientError = 'invalid_email';
      focusField('email');
      return false;
    }
    email = value;
    clientError = null;
    return true;
  }

  const emailSubmit: SubmitFunction = ({ cancel }) => {
    if (pending) {
      cancel();
      return;
    }
    if (!validateEmail()) {
      cancel();
      return;
    }
    pending = true;
    return async ({ update }) => {
      try {
        // reset:false conserva el correo escrito si el servidor devuelve error.
        await update({ reset: false });
      } finally {
        pending = false;
      }
    };
  };

  const emailForm = enhancedForm(emailSubmit);
</script>

<svelte:head>
  <title>Sign in · C1 Advanced</title>
</svelte:head>

{#snippet authBand()}
  <p class="auth-band__brand">{copy.app.name}</p>
{/snippet}

<AppShell variant="auth" band={authBand}>
  <div class="signin">
    <header class="signin__intro">
      <h1>{copy.auth.signIn.title}</h1>
      <p class="signin__tagline">{copy.auth.signIn.tagline}</p>
      <p class="signin__intro-text">{copy.auth.signIn.intro}</p>
    </header>

    {#if data.deletionScheduled}
      <Alert tone="info">{copy.auth.signIn.deletionScheduled}</Alert>
    {/if}

    {#if errorMessage}
      <Alert tone="error">{errorMessage}</Alert>
    {/if}

    {#if data.googleEnabled}
      <!-- POST normal (sin enhance): el navegador debe seguir el redirect de OAuth. -->
      <form method="POST" action="?/google">
        <Button type="submit" variant="secondary" fullWidth disabled={pending}>
          {copy.auth.signIn.google}
        </Button>
      </form>
      <div class="signin__divider" aria-hidden="true">
        <span>{copy.auth.signIn.divider}</span>
      </div>
    {/if}

    <form
      class="signin__form"
      method="POST"
      action="?/email"
      novalidate
      {@attach emailForm}
    >
      <TextField
        id="email"
        name="email"
        type="email"
        label={copy.auth.signIn.emailLabel}
        placeholder={copy.auth.signIn.emailPlaceholder}
        autocomplete="email"
        inputmode="email"
        required
        bind:value={email}
        error={fieldError}
        oninput={() => {
          if (clientError) clientError = null;
        }}
      />
      <Button type="submit" fullWidth loading={pending}>{copy.auth.signIn.emailSubmit}</Button>
    </form>

    <p class="signin__help">{copy.auth.signIn.emailHelp}</p>
  </div>
</AppShell>

<style>
  .signin {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .signin__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .signin__tagline {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .signin__intro-text {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .signin__divider {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .signin__divider::before,
  .signin__divider::after {
    content: '';
    flex: 1 1 auto;
    block-size: var(--border-width);
    background: var(--color-border);
  }

  .signin__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .signin__help {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }
</style>

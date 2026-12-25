<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import CodeInput from '$lib/components/ui/CodeInput.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { authErrorText, copy, formatMessage, invalidCodeText } from '$lib/i18n';

  // Contrato con src/routes/sign-in/check-email/+page.server.ts (auth-dev):
  // load → { email, error, attemptsLeft, resent }; acciones ?/code (campo code)
  // y ?/resend. El email lo lee el servidor de una cookie HttpOnly.
  interface CheckEmailData {
    email?: string | null;
    error?: string | null;
    attemptsLeft?: number | null;
    resent?: boolean;
  }

  interface CheckEmailForm {
    error?: string;
    attemptsLeft?: number;
  }

  let { data, form }: { data: CheckEmailData; form: CheckEmailForm | null } = $props();

  let code = $state('');
  let clientError = $state<string | null>(null);
  let pending = $state<'code' | 'resend' | null>(null);

  const email = $derived(data.email ?? null);
  const errorCode = $derived(
    pending ? null : (clientError ?? form?.error ?? data.error ?? null)
  );

  // Un enlace nuevo invalida el código anterior: se limpia lo tecleado al
  // confirmar el reenvío (?resent=1). No se limpia en un error de código.
  $effect(() => {
    if (data.resent) {
      code = '';
      clientError = null;
    }
  });
  const attemptsLeft = $derived(form?.attemptsLeft ?? data.attemptsLeft ?? undefined);

  const errorMessage = $derived(resolveError(errorCode));
  const fieldError = $derived(
    errorCode === 'invalid_code'
      ? copy.auth.errors.invalidCodeShort
      : errorCode === 'code_format'
        ? copy.auth.errors.codeFormat
        : undefined
  );
  // Tras pedir un enlace nuevo, confirmación neutral (RN-59) con role="status";
  // si hay un error activo, manda el error.
  const showResent = $derived(Boolean(data.resent) && !errorCode && pending === null);

  function resolveError(code: string | null): string | undefined {
    if (!code) return undefined;
    if (code === 'invalid_code') return invalidCodeText(attemptsLeft);
    if (code === 'code_format') return copy.auth.errors.codeFormat;
    // En esta pantalla `expired` llega tras 5 fallos o con el código vencido:
    // el enlace del correo vencido aterriza en /sign-in?error=expired.
    if (code === 'expired') return copy.auth.checkEmail.codeExpired;
    return authErrorText(code);
  }

  /** El servidor cuenta como intento fallido un código mal formado; por eso
      validamos en cliente (mensaje en inglés y sin gastar intentos). */
  function validateCode(): boolean {
    if (!/^\d{6}$/.test(code)) {
      clientError = 'code_format';
      void tick().then(() => {
        const field = document.getElementById('code');
        if (field instanceof HTMLElement) field.focus();
      });
      return false;
    }
    clientError = null;
    return true;
  }

  const codeSubmit: SubmitFunction = ({ cancel }) => {
    if (pending) {
      cancel();
      return;
    }
    if (!validateCode()) {
      cancel();
      return;
    }
    pending = 'code';
    return async ({ result, update }) => {
      try {
        if (result.type === 'redirect') {
          // El acierto redirige al callback de Auth.js (`/auth/callback/email`),
          // que no es una ruta de la app y atiende el hook de Auth.js: hace falta
          // navegación completa; el router cliente daría un 404.
          window.location.assign(result.location);
          return;
        }
        // Conserva lo escrito si el código no es correcto.
        await update({ reset: false });
      } finally {
        pending = null;
      }
    };
  };

  const resendSubmit: SubmitFunction = ({ cancel }) => {
    if (pending) {
      cancel();
      return;
    }
    pending = 'resend';
    return async ({ update }) => {
      try {
        // El servidor redirige a ?resent=1 y vuelve a cargar los datos.
        await update();
      } finally {
        pending = null;
      }
    };
  };

  const codeForm = enhancedForm(codeSubmit);
  const resendForm = enhancedForm(resendSubmit);
</script>

<svelte:head>
  <title>Check your email · C1 Advanced</title>
</svelte:head>

{#snippet authBand()}
  <p class="auth-band__brand">{copy.app.name}</p>
{/snippet}

<AppShell variant="auth" band={authBand}>
  <div class="check-email">
    <header class="check-email__intro">
      <h1>{copy.auth.checkEmail.title}</h1>
    </header>

    {#if email}
      <Alert tone="info">{copy.auth.checkEmail.neutral}</Alert>

      <p class="check-email__inbox">
        {formatMessage(copy.auth.checkEmail.checkInbox, { email })}
      </p>

      {#if errorMessage}
        <Alert tone="error">{errorMessage}</Alert>
      {/if}

      {#if showResent}
        <Alert tone="info">{copy.auth.checkEmail.resendNeutral}</Alert>
      {/if}

      <form
        class="check-email__form"
        method="POST"
        action="?/code"
        novalidate
        {@attach codeForm}
      >
        <CodeInput
          id="code"
          name="code"
          label={copy.auth.checkEmail.codeLabel}
          hint={copy.auth.checkEmail.codeHint}
          bind:value={code}
          error={fieldError}
          disabled={pending === 'resend'}
          oninput={() => {
            if (clientError) clientError = null;
          }}
        />
        <Button
          type="submit"
          fullWidth
          loading={pending === 'code'}
          disabled={pending === 'resend'}
        >
          {copy.auth.checkEmail.codeSubmit}
        </Button>
      </form>

      <form
        class="check-email__resend"
        method="POST"
        action="?/resend"
        {@attach resendForm}
      >
        <Button
          type="submit"
          variant="ghost"
          fullWidth
          loading={pending === 'resend'}
          disabled={pending === 'code'}
        >
          {copy.auth.checkEmail.resend}
        </Button>
      </form>

      <p class="check-email__validity">{copy.auth.checkEmail.validity}</p>
    {:else}
      <p class="check-email__no-email">{copy.auth.checkEmail.noEmail}</p>
      <div>
        <Link href={resolve('/sign-in')} standalone>{copy.auth.checkEmail.startAgain}</Link>
      </div>
    {/if}
  </div>
</AppShell>

<style>
  .check-email {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .check-email__intro {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .check-email__inbox {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    overflow-wrap: anywhere;
  }

  .check-email__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .check-email__resend {
    display: flex;
    flex-direction: column;
  }

  .check-email__validity,
  .check-email__no-email {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .check-email__no-email {
    color: var(--color-text);
  }
</style>

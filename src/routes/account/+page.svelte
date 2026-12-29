<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import PrivacyConsents from '$lib/components/account/PrivacyConsents.svelte';
  import ReminderSettings from '$lib/components/account/ReminderSettings.svelte';
  import SyncSection from '$lib/components/account/SyncSection.svelte';
  import VoiceLocaleSettings from '$lib/components/account/VoiceLocaleSettings.svelte';
  import type { ReminderData, ReminderValues } from '$lib/components/account/types';
  import type { AccountConsents, ConsentNotice } from '$lib/components/consent/types';
  import ProfileForm from '$lib/components/placement/ProfileForm.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import LearnerSidebar from '$lib/components/ui/LearnerSidebar.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, resetErrorText } from '$lib/i18n';
  import type {
    GoalsValues,
    InterestOption,
    PlacementFormValues
  } from '$lib/components/placement/types';

  // Contrato con src/routes/account/+page.server.ts (auth-dev):
  // load → { user, goals, interestsOptions, saved, resetAvailable, resetDone };
  // learner tiene goals y actions ?/goals (fallo { goalsError, values }),
  // ?/signout y ?/reset (#190; éxito 303 a /account?reset=1, fallo
  // { resetError }). La sección de reset solo existe si el load expone
  // resetAvailable === true (flag ALLOW_LEARNER_RESET) y el rol es learner.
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
    /** H-412 · variedad de inglés del perfil (solo learner). */
    speechLocale?: 'en-US' | 'en-GB' | null;
    voiceSaved?: boolean;
    resetAvailable?: boolean;
    resetDone?: boolean;
    /** H-208: preferencias del recordatorio (solo learner con perfil). */
    reminder?: ReminderData | null;
    reminderSaved?: boolean;
    /** H-306: consentimientos (todos los roles; llm solo learner). */
    consents?: AccountConsents | null;
    consentsNotice?: ConsentNotice;
  }

  interface AccountForm {
    goalsError?: string;
    /** H-412 · fallo al guardar la variedad de inglés. */
    voiceError?: string;
    voiceSaved?: boolean;
    /** Locale confirmado por la acción parcial (sin redirect). */
    speechLocale?: 'en-US' | 'en-GB';
    /** Valores de metas o de la hora/silencio del recordatorio segÃºn el error. */
    values?: PlacementFormValues | ReminderValues | null;
    signoutError?: string;
    resetError?: string;
    reminderError?: string;
    pushError?: string;
    /** H-306: fallo de `?/revoke-llm` (fail { success:false, errorCode }). */
    consentsError?: string;
    errorCode?: string;
  }

  let { data, form }: { data: AccountData; form: AccountForm | null } = $props();

  let signOutPending = $state(false);
  let resetPending = $state(false);
  /** Paso 2 del reset: confirmación inline visible antes de enviar `?/reset`. */
  let confirming = $state(false);
  /** H-209 · Account → Security: confirmación inline de "Sign out everywhere". */
  let confirmingSignOutAll = $state(false);
  let signOutAllPending = $state(false);
  /** El usuario ha editado las metas: el aviso de "guardado" anterior ya no aplica. */
  let goalsDirty = $state(false);

  const email = $derived(data.user?.email ?? '');
  const role = $derived(data.user?.role ?? '');
  const isLearner = $derived(role === 'learner');
  const roleLabel = $derived(
    role ? ((copy.account.roles as Record<string, string>)[role] ?? role) : ''
  );
  const goals = $derived(data.goals ?? null);
  const reminder = $derived(data.reminder ?? null);
  // H-412 · el acento se guarda con `?/goals` (actualización parcial); su
  // error no se mezcla con los de validación de Goals (esos traen `values`).
  const speechLocale = $derived(
    (form?.voiceSaved ? form.speechLocale : null) ??
      data.speechLocale ??
      data.goals?.speechLocale ??
      (isLearner ? 'en-US' : null)
  );
  const voiceError = $derived(
    form?.voiceError ?? (form?.goalsError && !form?.values ? form.goalsError : null)
  );
  const voiceSaved = $derived(data.voiceSaved === true || form?.voiceSaved === true);
  /** Valores de metas solo si el fallo es de metas (evita mezclar con recordatorio). */
  const goalsValues = $derived(
    form?.goalsError ? ((form.values ?? null) as PlacementFormValues | null) : null
  );
  const reminderValues = $derived(
    form?.reminderError ? ((form.values ?? null) as ReminderValues | null) : null
  );
  /** Solo learner y solo si el servidor expone el flag; con flag off no se pinta. */
  const canReset = $derived(data.resetAvailable === true && role === 'learner');
  const resetError = $derived(resetPending ? null : resetErrorText(form?.resetError));
  /** H-306: error de revocar `llm_transfer` (fail del action `?/revoke-llm`). */
  const consentsError = $derived(
    form?.consentsError ?? (form?.errorCode ? copy.account.privacy.errors.generic : null)
  );

  const signOutSubmit: SubmitFunction = ({ cancel }) => {
    if (signOutPending) {
      cancel();
      return;
    }
    signOutPending = true;
    return async ({ update }) => {
      try {
        await update();
      } finally {
        signOutPending = false;
      }
    };
  };

  const signOutForm = enhancedForm(signOutSubmit);

  /** Paso 1 → 2: muestra la confirmación y lleva el foco al botón de confirmar
      (que describe el aviso con aria-describedby, para que el lector lo lea). */
  function startReset() {
    confirmingSignOutAll = false;
    confirming = true;
    void tick().then(() => {
      document.getElementById('reset-submit')?.focus();
    });
  }

  /** Cancelar (botón o Escape): cierra y devuelve el foco al botón inicial. */
  function cancelReset() {
    if (resetPending) return;
    confirming = false;
    void tick().then(() => {
      document.getElementById('reset-trigger')?.focus();
    });
  }

  /** Escape cierra la confirmación abierta (reset o "Sign out everywhere"). */
  function onWindowKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    if (!confirming && !confirmingSignOutAll) return;
    event.preventDefault();
    event.stopPropagation();
    if (confirmingSignOutAll) cancelSignOutAll();
    else cancelReset();
  }

  const resetSubmit: SubmitFunction = ({ cancel }) => {
    if (resetPending) {
      cancel();
      return;
    }
    resetPending = true;
    return async ({ result, update }) => {
      try {
        if (result.type === 'redirect') {
          // Éxito: el servidor redirige a /account?reset=1; se cierra la
          // confirmación y el load mostrará el aviso de éxito.
          confirming = false;
          await update();
        } else if (result.type === 'failure') {
          // Se conserva la confirmación abierta para reintentar.
          await update({ reset: false });
        } else {
          await update();
        }
      } finally {
        resetPending = false;
      }
    };
  };

  const resetForm = enhancedForm(resetSubmit);

  /** H-209 · Security: paso 1 → 2 de "Sign out everywhere". El primer botón
      solo muestra la confirmación; no envía nada. El foco pasa al botón de
      confirmar (descrito por el aviso) y Escape/Cancel lo devuelve al inicio. */
  function startSignOutAll() {
    confirming = false;
    confirmingSignOutAll = true;
    void tick().then(() => {
      document.getElementById('signout-all-submit')?.focus();
    });
  }

  function cancelSignOutAll() {
    if (signOutAllPending) return;
    confirmingSignOutAll = false;
    void tick().then(() => {
      document.getElementById('signout-all-trigger')?.focus();
    });
  }

  const signOutAllSubmit: SubmitFunction = ({ cancel }) => {
    if (signOutAllPending) {
      cancel();
      return;
    }
    signOutAllPending = true;
    return async ({ result, update }) => {
      try {
        if (result.type === 'redirect') {
          // Éxito: el servidor revoca todas las sesiones y redirige a /sign-in.
          confirmingSignOutAll = false;
          await update();
        } else {
          await update();
        }
      } finally {
        signOutAllPending = false;
      }
    };
  };

  const signOutAllForm = enhancedForm(signOutAllSubmit);
</script>

<svelte:head>
  <title>Account · C1 Advanced</title>
</svelte:head>

<svelte:window onkeydown={onWindowKeydown} />

<!-- Aprendiz: en escritorio el contenido usa la variante learner con ancho de
     Account (64rem) y menú lateral (#233); sin metas (tutor/admin) se queda en
     columna de 40rem. Los roles no aprendices no llevan menú lateral de aprendiz. -->
{#snippet learnerSidebar()}
  <LearnerSidebar />
{/snippet}

<AppShell
  variant="learner"
  wide={goals ? 'account' : 'reading'}
  sidebar={isLearner ? learnerSidebar : undefined}
>
  <div class="account">
    <h1>{copy.account.title}</h1>

    {#if email}
      {#if canReset && data.resetDone}
        <Alert tone="success">{copy.account.reset.saved}</Alert>
        <p class="account__reset-next">
          <Link href={resolve('/app')} standalone>{copy.account.reset.savedCta}</Link>
        </p>
      {/if}

      <!-- DOM: detalles → metas → sign out → reset. En móvil/tablet se apila en
           ese orden; en escritorio, CSS grid coloca detalles y sign out a la
           izquierda, las metas a la derecha y el reset debajo, sin cambiar el
           orden del teclado. -->
      <div
        class={[
          'account__layout',
          goals && 'account__layout--split',
          reminder && 'account__layout--reminder',
          canReset && 'account__layout--reset'
        ]
          .filter(Boolean)
          .join(' ')}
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

        {#if isLearner}
          <p class="account__mydata">
            <Link href={resolve('/my-data')} standalone>{copy.account.myDataLink}</Link>
          </p>
        {/if}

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
              formValues={goalsValues}
              submitLabel={copy.account.goals.submit}
              bind:dirty={goalsDirty}
            />
          </section>
        {/if}

        <!-- H-412 · Variety of English: form propio con actualización parcial
             de `?/goals`; solo learner. No toca el form de Goals. -->
        {#if speechLocale}
          <VoiceLocaleSettings
            speechLocale={speechLocale}
            saved={voiceSaved}
            errorCode={voiceError}
          />
        {/if}

        <form class="account__signout" method="POST" action="?/signout" {@attach signOutForm}>
          {#if form?.signoutError}
            <Alert tone="error">{copy.account.signOutError}</Alert>
          {/if}
          <Button type="submit" variant="secondary" fullWidth loading={signOutPending}>
            {copy.account.signOut}
          </Button>
        </form>

        <!-- H-208 · Recordatorio: solo learner con perfil (tras el reset #190
             el servidor devuelve reminder: null y la sección desaparece). -->
        {#if reminder}
          <div class="account__reminder-slot">
            <ReminderSettings
              {reminder}
              saved={data.reminderSaved === true}
              reminderError={form?.reminderError ?? null}
              pushError={form?.pushError ?? null}
              values={reminderValues}
            />
          </div>
        {/if}

        <!-- #190 · Reset de progreso de prueba: solo si el load expone
             resetAvailable y el rol es learner. Confirmación en dos pasos
             inline (sin diálogo modal): el primer botón no envía nada. -->
        {#if canReset}
          <section class="account__reset" aria-labelledby="reset-title">
            <h2 class="account__reset-title" id="reset-title">{copy.account.reset.title}</h2>

            {#if !confirming}
              <p class="account__reset-intro">{copy.account.reset.intro}</p>
              <div class="account__reset-actions">
                <Button
                  id="reset-trigger"
                  type="button"
                  variant="secondary"
                  class="account__reset-danger"
                  onclick={startReset}
                >
                  {copy.account.reset.button}
                </Button>
              </div>
            {:else}
              <div
                class="account__reset-confirm"
                id="reset-confirm"
                role="group"
                aria-labelledby="reset-confirm-title"
                aria-describedby="reset-confirm-text"
                tabindex="-1"
              >
                <h3 class="account__reset-confirm-title" id="reset-confirm-title">
                  {copy.account.reset.confirmTitle}
                </h3>
                <p class="account__reset-warning" id="reset-confirm-text">
                  {copy.account.reset.confirmText}
                </p>
                <form method="POST" action="?/reset" {@attach resetForm}>
                  {#if resetError}
                    <Alert tone="error">{resetError}</Alert>
                  {/if}
                  <div class="account__reset-actions">
                    <Button
                      id="reset-submit"
                      type="submit"
                      variant="secondary"
                      class="account__reset-danger"
                      aria-describedby="reset-confirm-text"
                      loading={resetPending}
                    >
                      {copy.account.reset.confirmCta}
                    </Button>
                    <Button
                      id="reset-cancel"
                      type="button"
                      variant="ghost"
                      onclick={cancelReset}
                      disabled={resetPending}
                    >
                      {copy.account.reset.cancel}
                    </Button>
                  </div>
                </form>
              </div>
            {/if}
          </section>
        {/if}
      </div>

      <!-- H-209 · Security: "Sign out everywhere" con confirmación inline en
           dos pasos. El primer botón no envía nada; el paso 2 describe el
           alcance y envía `?/signout-all` (revoca todas las sesiones y audita).
           Se conserva el sign out normal de arriba. -->
      <section
        class="account__security"
        id="security"
        aria-labelledby="security-title"
        data-security="true"
      >
        <h2 class="account__security-title" id="security-title">
          {copy.account.security.title}
        </h2>
        <p class="account__security-intro" id="security-intro">
          {copy.account.security.intro}
        </p>

        {#if !confirmingSignOutAll}
          <div class="account__security-actions">
            <Button
              id="signout-all-trigger"
              type="button"
              variant="secondary"
              class="account__security-danger"
              aria-describedby="security-intro"
              onclick={startSignOutAll}
            >
              {copy.account.security.button}
            </Button>
          </div>
        {:else}
          <div
            class="account__security-confirm"
            id="signout-all-confirm"
            role="group"
            aria-labelledby="signout-all-confirm-title"
            aria-describedby="signout-all-confirm-text"
            tabindex="-1"
          >
            <h3 class="account__security-confirm-title" id="signout-all-confirm-title">
              {copy.account.security.confirmTitle}
            </h3>
            <p class="account__security-warning" id="signout-all-confirm-text">
              {copy.account.security.confirmText}
            </p>
            <form method="POST" action="?/signout-all" {@attach signOutAllForm}>
              <div class="account__security-actions">
                <Button
                  id="signout-all-submit"
                  type="submit"
                  variant="secondary"
                  class="account__security-danger"
                  aria-describedby="signout-all-confirm-text"
                  loading={signOutAllPending}
                >
                  {copy.account.security.confirmCta}
                </Button>
                <Button
                  id="signout-all-cancel"
                  type="button"
                  variant="ghost"
                  onclick={cancelSignOutAll}
                  disabled={signOutAllPending}
                >
                  {copy.account.security.cancel}
                </Button>
              </div>
            </form>
          </div>
        {/if}
      </section>
      <!-- H-306 · Privacy & consents: aviso aceptado + llm_transfer (learner).
           Va tras Security; tutor/admin solo ven la fila del aviso + legal. -->
      <PrivacyConsents
        consents={data.consents ?? null}
        {role}
        notice={data.consentsNotice ?? null}
        error={consentsError}
      />
      <!-- H-205 PR2 · Estado de sincronización, rechazados visibles y aviso de
           respuestas perdidas (solo learner). Va tras el reset, a todo el
           ancho, para no tocar el grid de H-208. -->
      {#if role === 'learner'}
        <SyncSection resetDone={data.resetDone === true} />
      {/if}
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

  /* H-608 · acceso a MyData (exportar/borrar) para el aprendiz. */
  .account__mydata {
    margin: 0;
    font-size: var(--text-sm);
  }

  .account__reminder-slot {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  }

  .account__reset-next {
    margin: 0;
  }

  /* Escritorio (≥64rem): cuenta + sign out a la izquierda (18rem), metas a la
     derecha y, si el flag de reset está activo, su sección debajo a todo el
     ancho. El grid usa el mismo orden de DOM; `auto 1fr` mantiene Sign out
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

    /* H-208: recordatorio a todo el ancho, entre Sign out y el reset. */
    .account__layout--split.account__layout--reminder {
      grid-template-rows: auto 1fr auto;
      grid-template-areas:
        'details goals'
        'signout goals'
        'reminder reminder';
    }

    .account__layout--split.account__layout--reset {
      grid-template-rows: auto 1fr auto;
      grid-template-areas:
        'details goals'
        'signout goals'
        'reset reset';
    }

    .account__layout--split.account__layout--reminder.account__layout--reset {
      grid-template-rows: auto 1fr auto auto;
      grid-template-areas:
        'details goals'
        'signout goals'
        'reminder reminder'
        'reset reset';
    }

    .account__layout--split .account__reminder-slot {
      grid-area: reminder;
    }

    .account__layout--split .account__reset {
      grid-area: reset;
    }
  }

  /* #190 · Zona de reset: acción destructiva, con confirmación inline. */
  .account__reset {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .account__reset-title {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
  }

  .account__reset-intro {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .account__reset-actions {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-3);
  }

  @media (min-width: 48rem) {
    .account__reset-actions {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
    }
  }

  /* Botón destructivo: variante secondary con el color de peligro del design
     system; el texto ("Reset test progress" / "Yes, reset my progress") deja
     claro lo que hace. */
  .account__reset :global(.account__reset-danger) {
    border-color: var(--color-danger);
    color: var(--color-danger);
  }

  .account__reset :global(.account__reset-danger):hover:not(:disabled),
  .account__reset :global(.account__reset-danger):active:not(:disabled) {
    border-color: var(--color-danger);
    background: var(--color-surface-alt);
    color: var(--color-danger);
  }

  .account__reset-confirm {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width-strong) solid var(--color-danger);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .account__reset-confirm form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .account__reset-confirm-title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .account__reset-warning {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  /* H-209 · Account → Security: "Sign out everywhere" con confirmación
     inline. Misma jerarquía visual que el reset, a todo el ancho. */
  .account__security {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
    min-inline-size: 0;
  }

  .account__security-title {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
  }

  .account__security-intro {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .account__security-actions {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-3);
  }

  @media (min-width: 48rem) {
    .account__security-actions {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
    }
  }

  .account__security :global(.account__security-danger) {
    border-color: var(--color-danger);
    color: var(--color-danger);
  }

  .account__security :global(.account__security-danger):hover:not(:disabled),
  .account__security :global(.account__security-danger):active:not(:disabled) {
    border-color: var(--color-danger);
    background: var(--color-surface-alt);
    color: var(--color-danger);
  }

  .account__security-confirm {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: var(--border-width-strong) solid var(--color-danger);
    border-radius: var(--radius-md);
    background: var(--color-bg);
  }

  .account__security-confirm form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .account__security-confirm-title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .account__security-warning {
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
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

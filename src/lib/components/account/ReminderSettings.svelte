<script lang="ts">
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import TextField from '$lib/components/ui/TextField.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import {
    browserPermission,
    detectIosNeedsInstall,
    detectPushCapability,
    detectPushSupport,
    disableBrowserPush,
    enableBrowserPush
  } from '$lib/client/push';
  import { copy, formatMessage } from '$lib/i18n';
  import type { ReminderData, ReminderValues } from './types';

  // H-208 · Recordatorio diario en /account: hora, horas de silencio y push
  // ("Remind me"). El permiso de notificaciones y el registro de /sw.js solo
  // ocurren en el click de "Remind me"; nunca al montar ni al guardar horas.
  let {
    reminder,
    saved = false,
    reminderError = null,
    pushError = null,
    values = null
  }: {
    reminder: ReminderData;
    saved?: boolean;
    reminderError?: string | null;
    pushError?: string | null;
    values?: ReminderValues | null;
  } = $props();

  const rem = copy.account.reminder;
  const errors = rem.errors;

  // Valores del formulario: lo enviado si hubo error; si no, lo guardado.
  // svelte-ignore state_referenced_locally
  let timeValue = $state(values?.reminderLocalTime ?? reminder.reminderLocalTime ?? '19:00');
  // svelte-ignore state_referenced_locally
  let quietFromValue = $state(values?.quietFrom ?? reminder.quietFrom ?? '21:30');
  // svelte-ignore state_referenced_locally
  let quietToValue = $state(values?.quietTo ?? reminder.quietTo ?? '08:00');
  let dirty = $state(false);
  let savePending = $state(false);

  // Si el load trae valores nuevos (guardado correcto, redirect de push, error
  // con `values`…), sincroniza los campos. Sin esto, tras un error y un
  // redirect de push la UI mostraría lo tecleado y no lo guardado.
  let lastServerKey = '';
  $effect(() => {
    const key = [
      reminder.reminderLocalTime ?? '',
      reminder.quietFrom ?? '',
      reminder.quietTo ?? '',
      values?.reminderLocalTime ?? '',
      values?.quietFrom ?? '',
      values?.quietTo ?? ''
    ].join('|');
    if (key === lastServerKey) return;
    lastServerKey = key;
    timeValue = values?.reminderLocalTime ?? reminder.reminderLocalTime ?? '19:00';
    quietFromValue = values?.quietFrom ?? reminder.quietFrom ?? '21:30';
    quietToValue = values?.quietTo ?? reminder.quietTo ?? '08:00';
    dirty = false;
  });

  const timeHint = $derived(
    reminder.timezone
      ? formatMessage(rem.timeHintZone, { zone: reminder.timezone })
      : rem.timeHint
  );

  function reminderErrorFor(code: string | null): string | null {
    switch (code) {
      case 'invalid_time':
        return errors.invalidTime;
      case 'invalid_quiet':
        return errors.invalidQuiet;
      case 'forbidden':
        return errors.forbidden;
      case 'unknown':
        return errors.saveGeneric;
      default:
        return null;
    }
  }

  const serverReminderError = $derived(
    reminderError && !savePending ? reminderErrorFor(reminderError) : null
  );
  const showSaved = $derived(saved && !dirty && !serverReminderError);

  const saveSubmit: SubmitFunction = ({ cancel }) => {
    if (savePending) {
      cancel();
      return;
    }
    savePending = true;
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
          // La ruta puede reutilizar la instancia tras el redirect: sin esto,
          // `dirty` seguiría true y el Alert "Reminder settings saved." no saldría.
          dirty = false;
        }
      } finally {
        savePending = false;
      }
    };
  };

  const saveForm = enhancedForm(saveSubmit);

  // --- Push ("Remind me") --------------------------------------------------
  const vapidKey = $derived((reminder.vapidPublicKey ?? '').trim());
  const pushEnabled = $derived(reminder.pushEnabled === true);

  type Capability = 'pending' | 'off' | 'unsupported' | 'ios' | 'blocked' | 'unavailable';
  let capability = $state<Capability>('pending');
  const pushState = $derived(pushEnabled ? 'on' : capability);

  // La capacidad depende del navegador: se detecta en cliente (SSR: pending).
  $effect(() => {
    if (typeof window === 'undefined') return;
    const updateCapability = () => {
      capability = detectPushCapability(vapidKey);
    };
    updateCapability();
    document.addEventListener('visibilitychange', updateCapability);
    return () => document.removeEventListener('visibilitychange', updateCapability);
  });

  let pushBusy = $state(false);
  let pushAction = $state<'enable' | 'disable'>('enable');
  let localPushError = $state<string | null>(null);

  let enableEndpoint = $state('');
  let enableP256dh = $state('');
  let enableAuth = $state('');
  let disableEndpoint = $state('');
  let enableFormEl: HTMLFormElement | undefined = $state();
  let disableFormEl: HTMLFormElement | undefined = $state();

  const serverPushError = $derived.by(() => {
    if (!pushError || pushBusy) return null;
    if (pushError === 'forbidden') return errors.forbidden;
    if (pushError === 'invalid_subscription') return errors.turnOn;
    if (pushError === 'unknown') return pushAction === 'disable' ? errors.turnOff : errors.turnOn;
    return pushAction === 'disable' ? errors.turnOff : errors.turnOn;
  });
  const pushErrorText = $derived(localPushError ?? serverPushError);

  async function enableReminders() {
    if (pushBusy || pushEnabled) return;
    localPushError = null;
    pushAction = 'enable';
    if (detectIosNeedsInstall()) {
      capability = 'ios';
      return;
    }
    if (!detectPushSupport()) {
      capability = 'unsupported';
      return;
    }
    if (!vapidKey) {
      capability = 'unavailable';
      return;
    }
    if (browserPermission() === 'denied') {
      capability = 'blocked';
      localPushError = errors.permission;
      return;
    }

    pushBusy = true;
    try {
      // Dentro de este click se pide el permiso (si hace falta), se registra
      // /sw.js y se suscribe el navegador.
      const result = await enableBrowserPush(vapidKey);
      if (!result.ok) {
        if (result.reason === 'blocked' || result.reason === 'permission') {
          localPushError = errors.permission;
          if (result.reason === 'blocked') capability = 'blocked';
        } else if (result.reason === 'unsupported') {
          capability = detectIosNeedsInstall() ? 'ios' : 'unsupported';
          localPushError = errors.turnOn;
        } else {
          localPushError = errors.turnOn;
        }
        pushBusy = false;
        return;
      }
      enableEndpoint = result.subscription.endpoint;
      enableP256dh = result.subscription.p256dh;
      enableAuth = result.subscription.auth;
      await tick();
      if (!enableFormEl) {
        localPushError = errors.turnOn;
        pushBusy = false;
        return;
      }
      enableFormEl.requestSubmit();
    } catch {
      localPushError = errors.turnOn;
      pushBusy = false;
    }
  }

  async function disableReminders() {
    if (pushBusy || !pushEnabled) return;
    localPushError = null;
    pushAction = 'disable';
    pushBusy = true;
    try {
      const result = await disableBrowserPush();
      if (!result.ok) {
        localPushError = errors.turnOff;
        pushBusy = false;
        return;
      }
      disableEndpoint = result.endpoint;
      await tick();
      if (!disableFormEl) {
        localPushError = errors.turnOff;
        pushBusy = false;
        return;
      }
      disableFormEl.requestSubmit();
    } catch {
      localPushError = errors.turnOff;
      pushBusy = false;
    }
  }

  const enableSubmit: SubmitFunction = () => {
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
        }
      } finally {
        pushBusy = false;
      }
    };
  };

  const disableSubmit: SubmitFunction = () => {
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          await update({ reset: false });
        } else {
          await update();
        }
      } finally {
        pushBusy = false;
      }
    };
  };

  const enableForm = enhancedForm(enableSubmit);
  const disableForm = enhancedForm(disableSubmit);
</script>

<section
  class="account__reminder"
  id="account-reminder"
  data-push-state={pushState}
  aria-labelledby="reminder-title"
>
  <h2 class="account__reminder-title" id="reminder-title">{rem.title}</h2>
  <p class="account__reminder-intro">{rem.intro}</p>

  <form
    class="account__reminder-form"
    id="reminder-form"
    method="POST"
    action="?/reminder"
    novalidate
    {@attach saveForm}
  >
    {#if showSaved}
      <div id="reminder-saved">
        <Alert tone="success">{rem.saved}</Alert>
      </div>
    {/if}
    {#if serverReminderError}
      <div id="reminder-error">
        <Alert tone="error">{serverReminderError}</Alert>
      </div>
    {/if}

    <div class="account__reminder-times">
      <TextField
        id="reminder-time"
        name="reminderLocalTime"
        type="time"
        label={rem.timeLabel}
        bind:value={timeValue}
        aria-describedby="reminder-time-hint"
        oninput={() => {
          dirty = true;
        }}
      />
      <TextField
        id="quiet-from"
        name="quietFrom"
        type="time"
        label={rem.quietFromLabel}
        bind:value={quietFromValue}
        oninput={() => {
          dirty = true;
        }}
      />
      <TextField
        id="quiet-to"
        name="quietTo"
        type="time"
        label={rem.quietToLabel}
        bind:value={quietToValue}
        oninput={() => {
          dirty = true;
        }}
      />
    </div>
    <p class="account__reminder-hint" id="reminder-time-hint">{timeHint}</p>

    <div class="account__reminder-actions">
      <Button id="reminder-save" type="submit" variant="secondary" loading={savePending}>
        {rem.save}
      </Button>
    </div>
  </form>

  <div class="account__reminder-push" id="reminder-push">
    <h3 class="account__reminder-push-title">{rem.pushTitle}</h3>
    <p class="account__reminder-push-intro">{rem.pushIntro}</p>

    {#if pushState === 'on'}
      <p class="account__reminder-status" id="reminder-push-status" role="status">
        {rem.statusOn}
      </p>
      <Button
        id="reminder-disable"
        type="button"
        variant="secondary"
        loading={pushBusy && pushAction === 'disable'}
        onclick={disableReminders}
      >
        {rem.disable}
      </Button>
    {:else if pushState === 'off'}
      <p class="account__reminder-status" id="reminder-push-status" role="status">
        {rem.statusOff}
      </p>
      <Button
        id="reminder-enable"
        type="button"
        variant="secondary"
        loading={pushBusy && pushAction === 'enable'}
        onclick={enableReminders}
      >
        {rem.enable}
      </Button>
    {:else if pushState === 'ios'}
      <p class="account__reminder-help" id="reminder-ios-help">{rem.ios}</p>
    {:else if pushState === 'unsupported'}
      <p class="account__reminder-help" id="reminder-unsupported">{rem.unsupported}</p>
    {:else if pushState === 'unavailable'}
      <p class="account__reminder-help" id="reminder-unavailable">{rem.unavailable}</p>
    {:else if pushState === 'blocked'}
      <p class="account__reminder-help" id="reminder-blocked">{rem.blocked}</p>
    {/if}

    {#if pushErrorText}
      <div id="reminder-push-error">
        <Alert tone="error">{pushErrorText}</Alert>
      </div>
    {/if}
  </div>

  <!-- Formularios de payload de la suscripción: los dispara "Remind me" o
       "Turn off reminders" tras hablar con el navegador; no son visibles. -->
  <form
    class="account__push-payload"
    id="push-enable-form"
    method="POST"
    action="?/push"
    hidden
    {@attach enableForm}
    bind:this={enableFormEl}
  >
    <input type="hidden" name="enabled" value="1" />
    <input type="hidden" name="endpoint" value={enableEndpoint} />
    <input type="hidden" name="p256dh" value={enableP256dh} />
    <input type="hidden" name="auth" value={enableAuth} />
  </form>
  <form
    class="account__push-payload"
    id="push-disable-form"
    method="POST"
    action="?/push"
    hidden
    {@attach disableForm}
    bind:this={disableFormEl}
  >
    <input type="hidden" name="enabled" value="0" />
    <input type="hidden" name="endpoint" value={disableEndpoint} />
  </form>
</section>

<style>
  .account__reminder {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    padding: var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-lg);
    background: var(--color-bg);
  }

  .account__reminder-title {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
  }

  .account__reminder-intro {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .account__reminder-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .account__reminder-times {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .account__reminder-hint {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .account__reminder-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .account__reminder-push {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    min-inline-size: 0;
    padding-block-start: var(--space-4);
    border-block-start: var(--border-width) solid var(--color-border);
  }

  .account__reminder-push-title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .account__reminder-push-intro {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }

  .account__reminder-status {
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-snug);
  }

  .account__reminder-help {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
  }
</style>

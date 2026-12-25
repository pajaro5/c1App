<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { SubmitFunction } from '@sveltejs/kit';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy } from '$lib/i18n';

  // H-412 · variedad de inglés del aprendiz (`speech_locale`). Form propio que
  // hace una actualización parcial con `?/goals` (solo `speechLocale`), sin
  // tocar el form de Goals. Default en-US; en-GB no tiene prosodia.
  type SpeechLocale = 'en-US' | 'en-GB';

  let {
    speechLocale,
    saved = false,
    errorCode = null
  }: {
    speechLocale: SpeechLocale;
    saved?: boolean;
    errorCode?: string | null;
  } = $props();

  const v = copy.account.voice;
  let selected = $state<SpeechLocale>(untrack(() => speechLocale));
  let submitting = $state(false);
  let localSaved = $state(false);
  let localError = $state<string | null>(null);
  let acknowledged = $state<string | null>(null);
  const locales: SpeechLocale[] = ['en-US', 'en-GB'];

  const showSaved = $derived((localSaved || saved) && selected === speechLocale);
  const serverError = $derived.by(() => {
    if (!errorCode || submitting || acknowledged === errorCode) return null;
    return localError ?? v.error;
  });
  const errorText = $derived(serverError);

  function focusTarget(id: string) {
    void tick().then(() => {
      document.getElementById(id)?.focus();
    });
  }

  function optionLabel(locale: SpeechLocale): string {
    return locale === 'en-US' ? v.american : v.british;
  }

  const saveLocale: SubmitFunction = ({ cancel, formData }) => {
    if (submitting) {
      cancel();
      return;
    }
    localError = null;
    acknowledged = null;
    localSaved = false;
    formData.delete('examDate');
    formData.delete('examMode');
    formData.delete('minutes');
    formData.delete('interests');
    formData.delete('answers');
    formData.set('speechLocale', selected);
    submitting = true;
    return async ({ result, update }) => {
      try {
        if (result.type === 'failure') {
          localError = v.error;
          acknowledged = null;
          await update({ reset: false });
          focusTarget('voice-locale-error');
        } else {
          localSaved = true;
          await update();
          focusTarget('voice-locale-status');
        }
      } finally {
        submitting = false;
      }
    };
  };

  const localeForm = enhancedForm(saveLocale);
</script>

<section
  id="account-voice"
  class="account-voice"
  data-speech-locale={selected}
  aria-labelledby="voice-title"
>
  <header class="account-voice__head">
    <h2 class="account-voice__title" id="voice-title">{v.title}</h2>
    <p class="account-voice__intro">{v.intro}</p>
  </header>

  {#if errorText}
    <div id="voice-locale-error" role="alert" tabindex="-1" class="account-voice__error">
      <Alert tone="error">{errorText}</Alert>
    </div>
  {/if}

  {#if showSaved}
    <p id="voice-locale-status" role="status" aria-live="polite" tabindex="-1" class="account-voice__saved">
      {v.saved}
    </p>
  {/if}

  <form
    class="account-voice__form"
    id="voice-locale-form"
    method="POST"
    action="?/goals"
    {@attach localeForm}
    novalidate
  >
    <fieldset class="account-voice__group">
      <legend class="account-voice__legend">{v.legend}</legend>
      <div class="account-voice__options">
        {#each locales as locale (locale)}
          <label class="account-voice__option" for={`speech-locale-${locale}`}>
            <input
              id={`speech-locale-${locale}`}
              type="radio"
              name="speechLocale"
              value={locale}
              checked={selected === locale}
              onchange={() => {
                selected = locale;
                localSaved = false;
                localError = null;
                acknowledged = errorCode;
              }}
            />
            <span class="account-voice__option-text">{optionLabel(locale)}</span>
          </label>
        {/each}
      </div>
      <p class="account-voice__note" id="voice-prosody-note">{v.prosodyNote}</p>
    </fieldset>

    <div class="account-voice__actions">
      <Button id="voice-locale-save" type="submit" variant="secondary" loading={submitting}>
        {submitting ? v.saving : v.save}
      </Button>
    </div>
  </form>
</section>

<style>
  .account-voice {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .account-voice__head {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .account-voice__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    line-height: var(--leading-snug);
  }

  .account-voice__intro {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .account-voice__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
  }

  .account-voice__group {
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .account-voice__legend {
    padding: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: 600;
    line-height: var(--leading-snug);
  }

  .account-voice__options {
    display: grid;
    gap: var(--space-1);
    margin-block-start: var(--space-2);
  }

  .account-voice__option {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    min-block-size: var(--target-large, 2.75rem);
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
    cursor: pointer;
  }

  .account-voice__option:has(input:checked) {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
  }

  .account-voice__option input {
    inline-size: 1.25rem;
    block-size: 1.25rem;
    margin: 0;
    accent-color: var(--color-primary);
    flex: none;
  }

  .account-voice__note {
    margin: var(--space-2) 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-relaxed);
    overflow-wrap: anywhere;
  }

  .account-voice__actions {
    display: flex;
  }

  .account-voice__saved {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-sm);
    font-weight: 600;
    line-height: var(--leading-snug);
  }

  .account-voice__saved:focus-visible,
  .account-voice__error:focus-visible {
    outline: var(--focus-width) solid var(--color-focus);
    outline-offset: var(--space-1);
    border-radius: var(--radius-sm);
  }

  @media (min-width: 48rem) {
    .account-voice__options {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>

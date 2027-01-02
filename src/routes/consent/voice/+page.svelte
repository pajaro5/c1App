<script lang="ts">
  import type { ResolvedPathname } from '$app/types';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { copy } from '$lib/i18n';
  import type { PageData } from './$types';

  // Nota DEV 44 · `/consent/voice`: activa `voice_recording` (mismo kind que
  // H-403). No es un consentimiento nuevo; sin él H-807 no graba/sube.
  let { data }: { data: PageData } = $props();
  const c = copy.speakingPractice;
</script>

<svelte:head>
  <title>{c.voiceConsentTitle} · C1 Advanced</title>
</svelte:head>

<AppShell variant="focus">
  <div class="voice-consent" id="consent-voice">
    <h1 class="voice-consent__title">{c.voiceConsentTitle}</h1>
    <p class="voice-consent__lead">{c.voiceConsentLead}</p>
    {#if data.granted}
      <p class="voice-consent__granted" role="status">Voice recording is on for this account.</p>
    {/if}
    <form class="voice-consent__form" method="POST" action="?/grant">
      <input type="hidden" name="returnTo" value={data.returnTo} />
      <Button id="consent-voice-grant" type="submit" variant="primary" fullWidth>
        {c.voiceConsentAccept}
      </Button>
    </form>
    <form class="voice-consent__form" method="POST" action="?/decline">
      <input type="hidden" name="returnTo" value={data.returnTo} />
      <Button id="consent-voice-cancel" type="submit" variant="ghost" fullWidth>
        {c.voiceConsentCancel}
      </Button>
    </form>
    <Link href={data.returnTo as ResolvedPathname}>{copy.speakingPractice.back}</Link>
  </div>
</AppShell>

<style>
  .voice-consent {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    max-inline-size: 38rem;
    margin-inline: auto;
    padding: var(--space-5);
  }

  .voice-consent__title {
    margin: 0;
    color: var(--color-text);
    font-size: var(--text-2xl);
    line-height: var(--leading-tight);
  }

  .voice-consent__lead,
  .voice-consent__granted {
    margin: 0;
    color: var(--color-text-muted);
    line-height: var(--leading-relaxed);
  }

  .voice-consent__form {
    display: grid;
  }
</style>

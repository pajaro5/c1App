<script lang="ts">
  import LlmConsent from '$lib/components/consent/LlmConsent.svelte';
  import type { ConsentActionForm, LlmConsentPageData } from '$lib/components/consent/types';

  // H-306 · `/consent/llm`: prompt de `llm_transfer` (learner; aviso vigente).
  // load → { granted, version, grantedAt, legalEsUrl, returnTo };
  // acciones `?/grant` y `?/decline` (303 a returnTo).
  let {
    data,
    form = null
  }: {
    data: LlmConsentPageData;
    form?: ConsentActionForm | null;
  } = $props();
</script>

<LlmConsent
  granted={data.granted}
  version={data.version}
  grantedAt={data.grantedAt}
  legalEsUrl={data.legalEsUrl}
  returnTo={data.returnTo}
  {form}
/>

<script lang="ts">
  import PrivacyConsent from '$lib/components/consent/PrivacyConsent.svelte';
  import type { ConsentActionForm, ConsentPageData } from '$lib/components/consent/types';

  // H-306 · `/consent/privacy`: aviso obligatorio (gate de auth).
  // load → { version, title, notice, legalEsUrl }; acciones `?/accept`
  // (fail { success:false, errorCode }) y `?/signout` (303 /sign-in).
  let {
    data,
    form = null
  }: {
    data: ConsentPageData;
    form?: ConsentActionForm | null;
  } = $props();
</script>

<PrivacyConsent
  notice={data.notice}
  version={data.version}
  legalEsUrl={data.legalEsUrl}
  {form}
/>

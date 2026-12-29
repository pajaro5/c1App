<script lang="ts">
  import ListeningBankPractice from '$lib/components/listening-bank/ListeningBankPractice.svelte';
  import type { PageData } from './$types';

  // H-801 · práctica de un extracto de Listening auténtico.
  let { data }: { data: PageData } = $props();
</script>

<ListeningBankPractice extract={data.extract} />

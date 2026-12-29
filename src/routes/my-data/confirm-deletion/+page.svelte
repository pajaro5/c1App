<script lang="ts">
  import { resolve } from '$app/paths';
  import AppShell from '$lib/components/ui/AppShell.svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Link from '$lib/components/ui/Link.svelte';
  import { copy, formatMessage } from '$lib/i18n';

  interface ConfirmData {
    token: string;
    email: string;
  }
  interface ConfirmForm {
    confirmError?: string;
  }
  let { data, form }: { data: ConfirmData; form: ConfirmForm | null } = $props();

  function errorText(code: string | undefined): string | null {
    switch (code) {
      case 'invalid':
        return copy.myData.delete.confirmInvalid;
      case 'deletion_exists':
        return copy.myData.delete.confirmDeletionExists;
      case 'forbidden':
        return copy.myData.delete.forbidden;
      case 'unknown':
        return copy.myData.delete.confirmUnknown;
      default:
        return null;
    }
  }
  const errorMessage = $derived(errorText(form?.confirmError));
</script>

<svelte:head>
  <title>{copy.myData.delete.confirmTitle} · C1 Advanced</title>
</svelte:head>

<AppShell variant="auth">
  <div class="confirm">
    <p class="confirm__back">
      <Link href={resolve('/my-data')} standalone>← {copy.myData.delete.backToMyData}</Link>
    </p>
    <h1>{copy.myData.delete.confirmTitle}</h1>
    {#if errorMessage}
      <Alert tone="error">{errorMessage}</Alert>
    {/if}
    <p class="confirm__text">
      {formatMessage(copy.myData.delete.confirmText, { email: data.email })}
    </p>
    <form class="confirm__form" method="POST" action="?/delete">
      <input type="hidden" name="token" value={data.token} />
      <Button type="submit" variant="primary" id="my-data-confirm-delete">
        {copy.myData.delete.confirmButton}
      </Button>
    </form>
  </div>
</AppShell>

<style>
  .confirm {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    max-inline-size: 40rem;
    min-inline-size: 0;
  }

  .confirm__back {
    margin: 0;
    font-size: var(--text-sm);
  }

  .confirm h1 {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: var(--font-weight-bold);
    line-height: var(--leading-tight);
  }

  .confirm__text {
    margin: 0;
    line-height: var(--leading-relaxed);
  }

  .confirm__form {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-3);
  }
</style>

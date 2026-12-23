<script lang="ts">
  import type { SubmitFunction } from '@sveltejs/kit';
  import { tick } from 'svelte';
  import Alert from '$lib/components/ui/Alert.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import TextField from '$lib/components/ui/TextField.svelte';
  import { enhancedForm } from '$lib/client/enhance';
  import { copy, formatMessage, INTEREST_OPTIONS, placementErrorText } from '$lib/i18n';
  import type {
    GoalsValues,
    InterestOption,
    PlacementFormValues,
    SelfAssessmentData
  } from './types';

  interface Props {
    /** `profile`: H-105 (incluye autoevaluación); `account`: CU-03 (solo metas). */
    mode: 'profile' | 'account';
    /** Atributo `action` del form: `?/save` (perfil) o `?/goals` (Account). */
    action: string;
    goals: GoalsValues;
    selfAssessment?: SelfAssessmentData | null;
    interestsOptions: InterestOption[];
    /** Código de error devuelto por la acción (`form.error` / `form.goalsError`). */
    errorCode?: string | null;
    /** Valores enviados que el servidor devuelve en `fail` para no perderlos sin JS. */
    formValues?: PlacementFormValues | null;
    submitLabel: string;
    /** true en cuanto el usuario edita algo; el padre puede ocultar un aviso de "guardado" caducado. */
    dirty?: boolean;
  }

  let {
    mode,
    action,
    goals,
    selfAssessment = null,
    interestsOptions,
    errorCode = null,
    formValues = null,
    submitLabel,
    dirty = $bindable(false)
  }: Props = $props();

  function normalizeAnswers(
    source: Record<string, string | number> | null | undefined
  ): Record<string, string> {
    const normalized: Record<string, string> = {};
    for (const [key, value] of Object.entries(source ?? {})) {
      normalized[key] = String(value);
    }
    return normalized;
  }

  // Estado inicial: lo devuelto por el servidor si hubo fallo; si no, el load.
  // El `$state` solo lee esos valores una vez (prefill / repintado sin JS).
  // svelte-ignore state_referenced_locally
  let examMode = $state<'date' | 'none'>(
    formValues?.examMode === 'date' || formValues?.examMode === 'none'
      ? formValues.examMode
      : goals.examDate
        ? 'date'
        : 'none'
  );
  // svelte-ignore state_referenced_locally
  let examDate = $state<string>(formValues?.examDate ?? goals.examDate ?? '');
  // svelte-ignore state_referenced_locally
  let minutes = $state<string>(
    formValues?.minutes != null ? String(formValues.minutes) : String(goals.minutes ?? '')
  );
  // svelte-ignore state_referenced_locally
  let interests = $state<string[]>([...(formValues?.interests ?? goals.interests ?? [])]);
  // svelte-ignore state_referenced_locally
  let answers = $state<Record<string, string>>(
    normalizeAnswers(formValues?.answers ?? selfAssessment?.answers)
  );

  let pending = $state(false);
  let clientError = $state<string | null>(null);

  const showSelfAssessment = $derived(mode === 'profile' && selfAssessment !== null);
  const interestChoices = $derived(
    interestsOptions.length > 0 ? interestsOptions : INTEREST_OPTIONS
  );

  const activeError = $derived(
    pending ? null : (clientError ?? errorCode ?? null)
  );
  const errorMessage = $derived(placementErrorText(activeError));
  const minutesError = $derived(
    activeError === 'minutes_out_of_range' ? copy.placement.errors.minutes : undefined
  );
  const examDateError = $derived(
    activeError === 'exam_date_in_past'
      ? copy.placement.errors.examDatePast
      : activeError === 'invalid_exam_date'
        ? copy.placement.errors.examDate
        : undefined
  );
  const assessmentError = $derived(
    activeError === 'missing_assessment' ? copy.placement.errors.missingAssessment : undefined
  );

  function isIsoDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return (
      date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    );
  }

  function todayIso(): string {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  }

  function hasAnswer(id: string): boolean {
    const value = answers[id];
    if (value === undefined) return false;
    return (selfAssessment?.scale ?? []).some((option) => String(option.value) === value);
  }

  function focusId(id: string) {
    void tick().then(() => {
      const element = document.getElementById(id);
      if (element instanceof HTMLElement) element.focus();
    });
  }

  function focusFirstMissing() {
    const missing = selfAssessment?.descriptors.find((descriptor) => !hasAnswer(descriptor.id));
    if (!missing) return;
    void tick().then(() => {
      const input = document.querySelector<HTMLInputElement>(`input[name="${missing.id}"]`);
      input?.focus();
    });
  }

  /** Validación en cliente con el copy exacto; el servidor vuelve a validar. */
  function validate(): boolean {
    const rawMinutes = minutes.trim();
    const numericMinutes = Number(rawMinutes);
    if (
      rawMinutes === '' ||
      !Number.isInteger(numericMinutes) ||
      numericMinutes < 5 ||
      numericMinutes > 60
    ) {
      clientError = 'minutes_out_of_range';
      focusId('minutes');
      return false;
    }
    if (examMode === 'date') {
      const value = examDate.trim();
      if (!isIsoDate(value)) {
        clientError = 'invalid_exam_date';
        focusId('exam-date');
        return false;
      }
      if (value < todayIso()) {
        clientError = 'exam_date_in_past';
        focusId('exam-date');
        return false;
      }
    }
    if (showSelfAssessment && selfAssessment) {
      const allAnswered = selfAssessment.descriptors.every((descriptor) =>
        hasAnswer(descriptor.id)
      );
      if (!allAnswered) {
        clientError = 'missing_assessment';
        focusFirstMissing();
        return false;
      }
    }
    clientError = null;
    return true;
  }

  /** Cualquier edición limpia el error de cliente y marca el formulario como modificado. */
  function markEdited() {
    if (clientError) clientError = null;
    dirty = true;
  }

  function setExamMode(next: 'date' | 'none') {
    examMode = next;
    markEdited();
  }

  function setAnswer(id: string, value: string) {
    answers = { ...answers, [id]: value };
    markEdited();
  }

  function toggleInterest(value: string) {
    interests = interests.includes(value)
      ? interests.filter((item) => item !== value)
      : [...interests, value];
    markEdited();
  }

  const submit: SubmitFunction = ({ cancel }) => {
    if (pending) {
      cancel();
      return;
    }
    if (!validate()) {
      cancel();
      return;
    }
    pending = true;
    return async ({ result, update }) => {
      if (result.type === 'redirect') dirty = false;
      try {
        // reset:false conserva lo escrito si el servidor devuelve un error.
        await update({ reset: false });
      } finally {
        pending = false;
      }
    };
  };

  const formAttachment = enhancedForm(submit);
</script>

<form
  class="profile-form"
  method="POST"
  {action}
  novalidate
  {@attach formAttachment}
>
  <div
    class={[
      'profile-form__grid',
      showSelfAssessment && 'profile-form__grid--split'
    ]
      .filter(Boolean)
      .join(' ')}
  >
    <div class="profile-form__column">
      <fieldset class="group" aria-describedby={examMode === 'none' ? 'exam-mode-hint' : undefined}>
        <legend class="group__legend">{copy.placement.profile.exam.legend}</legend>
        <div class="choices">
          <label class="choice">
            <input
              type="radio"
              name="examMode"
              value="date"
              checked={examMode === 'date'}
              onchange={() => setExamMode('date')}
              required
            />
            <span class="choice__text">{copy.placement.profile.exam.known}</span>
          </label>
          <label class="choice">
            <input
              type="radio"
              name="examMode"
              value="none"
              checked={examMode === 'none'}
              onchange={() => setExamMode('none')}
              required
            />
            <span class="choice__text">{copy.placement.profile.exam.unknown}</span>
          </label>
        </div>

        {#if examMode === 'date'}
          <TextField
            id="exam-date"
            name="examDate"
            type="date"
            label={copy.placement.profile.exam.dateLabel}
            hint={copy.placement.profile.exam.dateHint}
            bind:value={examDate}
            error={examDateError}
            oninput={markEdited}
            required
          />
        {:else}
          <p class="hint" id="exam-mode-hint">
            {formatMessage(copy.placement.profile.exam.noneHint, {
              months: goals.horizonMonths
            })}
          </p>
        {/if}
      </fieldset>

      <fieldset class="group">
        <legend class="group__legend">{copy.placement.profile.minutes.legend}</legend>
        <TextField
          id="minutes"
          name="minutes"
          type="number"
          inputmode="numeric"
          min={5}
          max={60}
          step={1}
          label={copy.placement.profile.minutes.label}
          hint={copy.placement.profile.minutes.hint}
          bind:value={minutes}
          error={minutesError}
          oninput={markEdited}
          required
        />
      </fieldset>

      <fieldset class="group" aria-describedby="interests-hint">
        <legend class="group__legend">{copy.placement.profile.interests.legend}</legend>
        <p class="hint" id="interests-hint">{copy.placement.profile.interests.hint}</p>
        <div class="chips">
          {#each interestChoices as option (option.value)}
            <label class="choice choice--chip">
              <input
                type="checkbox"
                name="interests"
                value={option.value}
                checked={interests.includes(option.value)}
                onchange={() => toggleInterest(option.value)}
              />
              <span class="choice__text">{option.label}</span>
            </label>
          {/each}
        </div>
      </fieldset>
    </div>

    {#if showSelfAssessment && selfAssessment}
      <div class="profile-form__column">
        <fieldset class="group" aria-describedby="self-assessment-hint">
          <legend class="group__legend">{copy.placement.profile.selfAssessment.legend}</legend>
          <p class="instructions">{selfAssessment.instructions}</p>
          <p class="hint" id="self-assessment-hint">
            {copy.placement.profile.selfAssessment.hint}
          </p>
          {#if assessmentError}
            <p class="group__error" id="self-assessment-error">{assessmentError}</p>
          {/if}

          <div class="scale-list">
            {#each selfAssessment.descriptors as descriptor (descriptor.id)}
              <fieldset class="scale">
                <legend class="scale__legend">{descriptor.text}</legend>
                <div class="scale__options">
                  {#each selfAssessment.scale as option (option.value)}
                    <label class="choice choice--scale">
                      <input
                        type="radio"
                        name={descriptor.id}
                        value={option.value}
                        checked={answers[descriptor.id] === String(option.value)}
                        onchange={() => setAnswer(descriptor.id, String(option.value))}
                        aria-describedby={assessmentError ? 'self-assessment-error' : undefined}
                        required
                      />
                      <span class="choice__text">{option.label}</span>
                    </label>
                  {/each}
                </div>
              </fieldset>
            {/each}
          </div>
        </fieldset>
      </div>
    {/if}
  </div>

  <div class="profile-form__actions">
    {#if errorMessage}
      <Alert tone="error">{errorMessage}</Alert>
    {/if}

    <Button type="submit" fullWidth loading={pending}>{submitLabel}</Button>
  </div>
</form>

<style>
  .profile-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
  }

  .profile-form__grid {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
  }

  .profile-form__column {
    display: flex;
    flex-direction: column;
    gap: var(--space-6);
    min-inline-size: 0;
  }

  .profile-form__actions {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  /* Escritorio (≥64rem): en el perfil, metas a la izquierda y autoevaluación a
     la derecha (mismo orden de DOM, así el teclado no cambia). El botón de
     acción deja de ocupar todo el ancho y se alinea al inicio. */
  @media (min-width: 64rem) {
    .profile-form__grid--split {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--space-8);
      align-items: start;
    }

    .profile-form__actions :global(.button.button--full) {
      inline-size: auto;
      align-self: flex-start;
      min-inline-size: var(--action-min);
    }
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .group__legend {
    padding: 0;
    color: var(--color-text);
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    line-height: var(--leading-tight);
  }

  .hint {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
  }

  .instructions {
    color: var(--color-text);
    font-size: var(--text-md);
    line-height: var(--leading-snug);
  }

  .group__error {
    color: var(--color-danger);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-medium);
    line-height: var(--leading-snug);
  }

  .choices {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .chips,
  .scale__options {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2);
  }

  .choice {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    min-block-size: var(--target-min);
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border: var(--border-width) solid var(--color-border-control);
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-size: var(--text-sm);
    line-height: var(--leading-snug);
    cursor: pointer;
    transition:
      background-color var(--duration-fast) var(--ease-standard),
      border-color var(--duration-fast) var(--ease-standard);
  }

  .choice:hover {
    background: var(--color-surface-alt);
  }

  .choice input {
    flex: 0 0 auto;
    inline-size: var(--text-md);
    block-size: var(--text-md);
    margin: 0;
    accent-color: var(--color-primary);
  }

  /* El anillo de foco rodea toda la tarjeta (el input no lo pinta dos veces). */
  .choice input:focus-visible {
    outline: none;
  }

  .choice:has(input:focus-visible) {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: var(--focus-ring-offset);
  }

  .choice:has(input:checked) {
    border-color: var(--color-primary);
    background: var(--color-primary-soft);
  }

  .choice--chip,
  .choice--scale {
    align-items: center;
  }

  .choice__text {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .scale-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .scale {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .scale__legend {
    padding: 0;
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: var(--font-weight-medium);
    line-height: var(--leading-snug);
  }
</style>

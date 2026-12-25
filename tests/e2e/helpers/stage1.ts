import { expect, type Page } from '@playwright/test';
import { loadRoutingBank, type RoutingItem } from './routing-content';
import { settleUi } from './signin';

/**
 * Helpers de la etapa 1 (H-107) según el contrato de UI:
 * - hidden `itemId` en el form (solo id; sin clave);
 * - opción múltiple: radios `input[name="answer"]` con value 0..3;
 * - abiertas (Partes 2–4): input `input[name="answer"]` con label "Your answer";
 * - botón submit "Next" (último: "Finish"); último → `/app/placement/result`.
 *
 * Las respuestas se calculan en runtime desde `routing-stage1.yaml`; no se
 * copian ítems ni claves al test.
 */

export type OpenMode = 'plain' | 'normalized' | 'out-of-list' | 'partial';

export interface Stage1PlanEntry {
  correct: boolean;
  /** Solo para ítems abiertos: cómo se construye la respuesta. */
  openMode?: OpenMode;
}

export type Stage1Plan = Record<string, Stage1PlanEntry>;

export interface Stage1Answer {
  itemId: string;
  part: number;
  response: string;
  correct: boolean;
}

function bankById(): Map<string, RoutingItem> {
  return new Map(loadRoutingBank().items.map((item) => [item.id, item]));
}

/**
 * Respuesta que se teclea/marca para un ítem según su tipo y el plan.
 * - MC: índice correcto o el siguiente (siempre incorrecto).
 * - Abierta correcta: primera aceptada; `normalized` la pasa a MAYÚSCULAS y
 *   dobla espacios (el servidor debe normalizar).
 * - Abierta incorrecta: `partial` = solo la primera palabra (no hay corrección
 *   parcial en la etapa 1); por defecto, variante fuera de la lista.
 */
export function responseFor(item: RoutingItem, entry: Stage1PlanEntry): string {
  if (Array.isArray(item.options)) {
    if (typeof item.answer !== 'number') {
      throw new Error(`Ítem ${item.id}: opción múltiple sin respuesta en el banco`);
    }
    return String(entry.correct ? item.answer : (item.answer + 1) % item.options.length);
  }
  const accepted = item.answer_text ?? [];
  if (accepted.length === 0) throw new Error(`Ítem ${item.id}: abierto sin respuestas aceptadas`);
  const first = accepted[0];
  if (!first) throw new Error(`Ítem ${item.id}: respuesta aceptada vacía`);
  if (entry.correct) {
    const base = accepted.find((value) => value.includes("'")) ?? first;
    if (entry.openMode === 'normalized') {
      return base.toUpperCase().split(/\s+/).join('  ');
    }
    return base;
  }
  if (entry.openMode === 'partial') return first.split(/\s+/)[0] ?? first;
  return `${first} extra`;
}

/** Id del ítem pendiente actual desde el campo oculto del formulario. */
export async function currentStage1ItemId(page: Page): Promise<string> {
  const input = page.locator('input[name="itemId"]');
  await expect(input).toHaveValue(/\S/);
  return input.inputValue();
}

/**
 * Tras enviar una respuesta: espera a que cambie el ítem pendiente o a que
 * aparezca el resultado ("Your starting point") si era el último. Devuelve qué
 * ocurrió. Se usa también tras responder con teclado.
 */
export async function waitForStage1Advance(
  page: Page,
  previousItemId: string,
): Promise<'next' | 'result'> {
  await expect
    .poll(
      async () => {
        const resultHeading = page.getByRole('heading', {
          level: 1,
          name: 'Your starting point',
          exact: true,
        });
        if ((await resultHeading.count()) > 0 && (await resultHeading.first().isVisible())) {
          return 'result';
        }
        const pending = page.locator('input[name="itemId"]');
        if ((await pending.count()) === 0) return 'pending';
        const value = await pending.first().inputValue();
        return value === '' || value === previousItemId ? 'pending' : 'next';
      },
      // El submit final de etapa 1 encadena acción + carga del resultado/plan;
      // con el servidor de desarrollo bajo la suite completa (o si otro proceso
      // ejecuta check/sync a la vez) puede tardar decenas de segundos de forma
      // esporádica (la página de resultado llega justo después). 90 s evita el
      // falso negativo al final de la suite larga (H-205 PR2) sin ocultar un
      // cuelgue real.
      { timeout: 90_000 },
    )
    .not.toBe('pending');
  const resultHeading = page.getByRole('heading', {
    level: 1,
    name: 'Your starting point',
    exact: true,
  });
  if ((await resultHeading.count()) > 0 && (await resultHeading.first().isVisible())) {
    return 'result';
  }
  return 'next';
}

/** Marca/teclea la respuesta del ítem actual y envía con Next / Finish. */
async function submitCurrentAnswer(
  page: Page,
  item: RoutingItem,
  entry: Stage1PlanEntry,
): Promise<void> {
  const response = responseFor(item, entry);
  if (Array.isArray(item.options)) {
    // Las opciones son radios nativos dentro de `label.option`; se pulsa la
    // etiqueta (igual que un aprendiz) y se verifica que el radio queda marcado.
    await page.locator('form.stage1__form label.option').nth(Number(response)).click();
    await expect(
      page.locator(`form.stage1__form input[name="answer"][value="${response}"]`),
    ).toBeChecked();
  } else {
    // La hidratación de Svelte puede resetear el input si se rellena antes de
    // tiempo (bajo carga): esperar a que la página asiente, rellenar y
    // verificar que el valor permanece antes de pulsar Next (H-304 e2e).
    const input = page.getByLabel('Your answer', { exact: true });
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
    await settleUi(page);
    await expect(input).toBeEditable();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await input.fill(response);
      if ((await input.inputValue()) === response) break;
      await page.waitForTimeout(150);
      await settleUi(page);
    }
    await expect(input, 'respuesta escrita antes de Next').toHaveValue(response);
  }

  const next = page.getByRole('button', { name: 'Next', exact: true });
  const finish = page.getByRole('button', { name: 'Finish', exact: true });
  if ((await next.count()) > 0) {
    await next.click();
  } else {
    await finish.click();
  }

  await waitForStage1Advance(page, item.id);
}

/**
 * Responde la etapa 1 según el plan hasta terminarla o hasta `stopAfter`
 * respuestas (para probar la retoma). Devuelve las respuestas enviadas.
 */
export async function answerStage1(
  page: Page,
  plan: Stage1Plan,
  options: { stopAfter?: number } = {},
): Promise<Stage1Answer[]> {
  const items = bankById();
  const answers: Stage1Answer[] = [];
  const resultHeading = page.getByRole('heading', {
    level: 1,
    name: 'Your starting point',
    exact: true,
  });

  while (options.stopAfter === undefined || answers.length < options.stopAfter) {
    if ((await resultHeading.count()) > 0 && (await resultHeading.first().isVisible())) break;
    const itemId = await currentStage1ItemId(page);
    const item = items.get(itemId);
    if (!item) throw new Error(`Ítem de enrutamiento desconocido en el DOM: ${itemId}`);
    const entry = plan[itemId];
    if (!entry) throw new Error(`Sin plan de respuesta para el ítem ${itemId}`);
    const response = responseFor(item, entry);
    await submitCurrentAnswer(page, item, entry);
    answers.push({ itemId, part: item.part, response, correct: entry.correct });
    await settleUi(page);
  }
  return answers;
}

/** Pausa la etapa 1 (enlace "Pause" → `/app`) para probar la retoma. */
export async function pauseStage1(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Pause', exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Find your starting point', exact: true }),
  ).toBeVisible();
  await settleUi(page);
}

/** Retoma la etapa 1 desde `/app` con el CTA "Continue block 1". */
export async function resumeStage1(page: Page): Promise<void> {
  const cta = page.getByRole('link', { name: 'Continue block 1', exact: true });
  await expect(cta).toHaveAttribute('href', '/app/placement/stage1');
  await cta.click();
  await expect(page).toHaveURL(/\/app\/placement\/stage1$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true }),
  ).toHaveCount(0);
}

/**
 * Planes de respuesta para los dos Gherkin de enrutamiento. Se indexan por id
 * (los ids son estructura del banco, no claves) y se resuelven contra el YAML
 * en runtime.
 *
 * - `hard`: 8/12 correctas, con retoma en la pregunta 7, normalización de una
 *   respuesta abierta de Part 4 (mayúsculas + doble espacio) y una respuesta
 *   parcial de Part 4 que debe contar como incorrecta.
 * - `easy`: 7/12 correctas, con una respuesta fuera de lista y otra parcial.
 */
export const STAGE1_PLANS: Record<'hard' | 'easy', Stage1Plan> = {
  hard: {
    'R1-01': { correct: true },
    'R1-02': { correct: true },
    'R1-03': { correct: true },
    'R1-04': { correct: true },
    'R1-05': { correct: false },
    'R1-06': { correct: false },
    'R1-07': { correct: false },
    'R1-08': { correct: true, openMode: 'normalized' },
    'R1-09': { correct: false, openMode: 'partial' },
    'R1-10': { correct: true },
    'R1-11': { correct: true },
    'R1-12': { correct: true },
  },
  easy: {
    'R1-01': { correct: true },
    'R1-02': { correct: true },
    'R1-03': { correct: true },
    'R1-04': { correct: true },
    'R1-05': { correct: false },
    'R1-06': { correct: false },
    'R1-07': { correct: false },
    'R1-08': { correct: false, openMode: 'out-of-list' },
    'R1-09': { correct: false, openMode: 'partial' },
    'R1-10': { correct: true },
    'R1-11': { correct: true },
    'R1-12': { correct: true },
  },
};

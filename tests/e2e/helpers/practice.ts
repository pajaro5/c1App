import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import YAML from 'yaml';

/**
 * Helpers de H-203/H-204: resolver la actividad actual por `cardId` (dato no
 * secreto que la UI expone en `data-card-id`/hidden) leyendo el contenido en
 * runtime (C-08 `content/phave/encounters/band-*.yaml` + C-20
 * `content/practice/phave-practice.yaml`), responder como lo haría el aprendiz
 * y avanzar.
 *
 * Nunca se leen claves del DOM/load: la respuesta esperada se deriva del
 * contenido, igual que hace el generador:
 * - Multiple Choice: la opción cuya definición es `card.definition` (C-08).
 * - Drag the Words: `practice.answer` (forma superficial que cabe en el hueco)
 *   troceada; índices en `chunks`.
 * - Fill in the Blanks: `practice.answer` (texto; se aceptan `practice.lemmas`
 *   como error formal menor, pero el e2e responde la forma exacta).
 * - Write it from the definition: `acceptedVerbs[0]` = `card.form` (verbo base).
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ENCOUNTERS_DIR = path.join(REPO_ROOT, 'content', 'phave', 'encounters');
const PRACTICE_FILE = path.join(REPO_ROOT, 'content', 'practice', 'phave-practice.yaml');

export interface EncounterCard {
  id: string;
  form: string;
  rank: number;
  sense: number;
  band: number;
  definition: string;
  usage_pct?: number;
  example_context?: string;
  example_other_register?: string;
  partners?: unknown;
  family?: unknown;
  metaphor?: string | null;
  status?: string;
  now_you: {
    sentence: string;
    gap: string;
    accepted_lemmas: string[];
  };
}

interface BandFile {
  cards: EncounterCard[];
}

export function loadEncounterCards(): Map<string, EncounterCard> {
  const map = new Map<string, EncounterCard>();
  const files = fs
    .readdirSync(ENCOUNTERS_DIR)
    .filter((name) => /^band-\d+\.yaml$/.test(name))
    .sort();
  for (const file of files) {
    const parsed = YAML.parse(fs.readFileSync(path.join(ENCOUNTERS_DIR, file), 'utf8')) as BandFile;
    for (const card of parsed.cards) map.set(card.id, card);
  }
  return map;
}

interface PracticeAnswer {
  answer: string;
  lemmas: string[];
  gap: string;
  context: string;
}

interface PracticeFile {
  items: Array<{
    verb: string;
    sense: number;
    answer: string;
    lemmas: string[];
    gap: string;
    context: string;
  }>;
}

/** Respuestas de C-20 por `verb#sense` (el hueco que se practica). */
export function loadPracticeAnswers(): Map<string, PracticeAnswer> {
  const parsed = YAML.parse(fs.readFileSync(PRACTICE_FILE, 'utf8')) as PracticeFile;
  const map = new Map<string, PracticeAnswer>();
  for (const item of parsed.items) {
    map.set(`${item.verb}#${item.sense}`, {
      answer: item.answer,
      lemmas: item.lemmas,
      gap: item.gap,
      context: item.context,
    });
  }
  return map;
}

/**
 * Respuesta superficial del hueco (`practice.answer`) para Drag/Fill: se busca
 * la entrada C-20 por `card.form` + `card.sense` (misma clave que usa content).
 */
export function practiceAnswerFor(
  card: EncounterCard,
  practice: Map<string, PracticeAnswer> = loadPracticeAnswers(),
): string {
  const entry = practice.get(`${card.form}#${card.sense}`);
  if (!entry) {
    throw new Error(`C-20 sin entrada para ${card.id} (${card.form}#${card.sense})`);
  }
  return entry.answer.trim();
}

function words(text: string): string[] {
  return text.trim().split(/\s+/);
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

export interface AnsweredActivity {
  kind: 'drag_words' | 'multiple_choice' | 'fill_blanks' | 'write_definition';
  cardId: string;
  activityId: string;
  learnerItemId: string;
  attemptId: string;
  expected: string;
  response: string;
}

/** Comprueba que el load/DOM de la actividad no trae claves antes de responder. */
async function expectNoKeysBeforeAnswer(page: Page, activity: string): Promise<void> {
  await expect(page.locator('.activity__feedback'), 'sin feedback antes de enviar').toHaveCount(0);
  const html = await page.content();
  expect(html, `${activity}: el load/DOM no expone claves`).not.toMatch(
    /"(expected|acceptedLemmas|correctIndex|answerIndex|correct|form|verb|accepted)"\s*:/,
  );
}

/**
 * Responde correctamente la actividad actual (fase activity) usando los
 * controles reales y pulsa "Check". Deja la pantalla mostrando el feedback.
 */
export async function answerCurrentActivity(
  page: Page,
  cards: Map<string, EncounterCard> = loadEncounterCards(),
  practice: Map<string, PracticeAnswer> = loadPracticeAnswers(),
): Promise<AnsweredActivity> {
  const article = page.locator('article.activity');
  await expect(article).toBeVisible();
  await expect(page.locator('.activity__feedback')).toHaveCount(0);
  const kind = (await article.getAttribute('data-activity')) as AnsweredActivity['kind'];
  const cardId = await article.getAttribute('data-card-id');
  if (!cardId) throw new Error('La actividad no expone data-card-id');
  const card = cards.get(cardId);
  if (!card) throw new Error(`Card C-08 desconocida en el DOM: ${cardId}`);
  const activityId = await article.locator('input[name="activityId"]').first().inputValue();
  const learnerItemId = await article.locator('input[name="learnerItemId"]').first().inputValue();
  const attemptId = await article.locator('input[name="attemptId"]').first().inputValue();

  await expectNoKeysBeforeAnswer(page, kind);

  let expected: string;
  let response: string;

  if (kind === 'multiple_choice') {
    const options = (await article.locator('.activity__options .option__text').allInnerTexts()).map(
      (text) => text.replace(/\s+/g, ' ').trim(),
    );
    const target = normalize(card.definition);
    const index = options.findIndex((option) => normalize(option) === target);
    if (index < 0) {
      throw new Error(`MC ${cardId}: ninguna opción coincide con la definición de C-08`);
    }
    expected = options[index] ?? '';
    response = String(index);
    await article.locator('.activity__options label.option').nth(index).click();
    await expect(article.locator(`input[name="response"][value="${index}"]`)).toBeChecked();
  } else if (kind === 'drag_words') {
    // C-20: la forma superficial que cabe en el hueco (puede estar flexionada).
    const surface = practiceAnswerFor(card, practice);
    const expectedWords = words(surface);
    expected = expectedWords.join(' ');
    const chunkButtons = article.locator('.activity__bank button');
    const chunks = (await chunkButtons.allInnerTexts()).map((text) => text.trim());
    const used = new Set<number>();
    const indices: number[] = [];
    for (const word of expectedWords) {
      const index = chunks.findIndex((chunk, candidate) => chunk === word && !used.has(candidate));
      if (index < 0) throw new Error(`Drag ${cardId}: no está la palabra esperada en chunks`);
      used.add(index);
      indices.push(index);
    }
    response = JSON.stringify(indices);
    for (const index of indices) await chunkButtons.nth(index).click();
    await expect(article.locator('input[name="response"]')).toHaveValue(response);
  } else if (kind === 'fill_blanks') {
    expected = practiceAnswerFor(card, practice);
    response = expected;
    await expect(article.locator('.activity__hint'), 'Fill in the Blanks muestra pista').toBeVisible();
    const hint = (await article.locator('.activity__hint').innerText()).toLowerCase();
    expect(
      hint.includes(expected.toLowerCase()),
      `${cardId}: la pista no debe revelar la palabra completa`,
    ).toBe(false);
    await article.getByLabel('Your answer', { exact: true }).fill(response);
  } else if (kind === 'write_definition') {
    // acceptedVerbs[0] del contenido = verbo base PHaVE (card.form).
    expected = card.form;
    response = expected;
    await expect(article.locator('.activity__definition'), 'Write muestra la definición').toBeVisible();
    await expect(article.locator('.activity__hint'), 'Write no muestra pista').toHaveCount(0);
    await expect(article.locator('.activity__context'), 'Write no muestra contexto').toHaveCount(0);
    await article.getByLabel('Your answer', { exact: true }).fill(response);
  } else {
    throw new Error(`Actividad desconocida: ${String(kind)}`);
  }

  await article.getByRole('button', { name: 'Check', exact: true }).click();
  const feedback = page.locator('.activity__feedback');
  await expect(feedback).toBeVisible();
  await expect(feedback.locator('.alert__title')).toHaveText('Correct');
  return {
    kind,
    cardId,
    activityId,
    learnerItemId,
    attemptId,
    expected,
    response,
  };
}

/**
 * Avanza tras el feedback ("Next" o "Finish"). Devuelve si se llegó a la fase
 * de cierre (`close`) o hay una nueva actividad/FirstEncounter (`next`).
 */
export async function nextAfterFeedback(
  page: Page,
  previousActivityId: string,
): Promise<'next' | 'close'> {
  const feedback = page.locator('.activity__feedback');
  await expect(feedback).toBeVisible();
  await feedback.locator('button[type="submit"]').click();
  await expect
    .poll(
      async () => {
        const closeTitle = page.locator('#session-close-title');
        if ((await closeTitle.count()) > 0 && (await closeTitle.first().isVisible())) return 'close';
        // Tras el último repaso la sesión pasa a la fase FirstEncounter (H-207).
        if ((await page.locator('main .practice[data-phase="first_encounter"]').count()) > 0) {
          return 'next';
        }
        const current = page.locator('article.activity');
        if ((await current.count()) === 0) return 'pending';
        const id = await current.first().locator('input[name="activityId"]').first().inputValue().catch(() => '');
        return id && id !== previousActivityId ? 'next' : 'pending';
      },
      { timeout: 15_000 },
    )
    .not.toBe('pending');
  const closeTitle = page.locator('#session-close-title');
  if ((await closeTitle.count()) > 0 && (await closeTitle.first().isVisible())) return 'close';
  return 'next';
}

/** Id de la actividad actual (hidden `activityId`), o null si estamos en cierre. */
export async function currentPracticeActivityId(page: Page): Promise<string | null> {
  const article = page.locator('article.activity');
  if ((await article.count()) === 0) return null;
  return article.first().locator('input[name="activityId"]').first().inputValue();
}

/** Topbar de práctica: "{current} of {total}" (actividad) o "New chunk · {current} of {total}". */
export async function readPracticeProgress(page: Page): Promise<{ current: number; total: number }> {
  const text = (await page.locator('.practice__topbar').innerText()).replace(/\s+/g, ' ').trim();
  const match = /(\d+) of (\d+)/.exec(text);
  if (!match) throw new Error(`Texto de progreso inesperado: "${text}"`);
  return { current: Number(match[1]), total: Number(match[2]) };
}

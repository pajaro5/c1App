import 'dotenv/config';
import { expect, type Page } from '@playwright/test';
import { cleanupE2eAccounts } from './accounts';
import { grantLlmTransfer, ready } from './h402-flow';
import { acceptPrivacyNoticeIfRequired } from './consents';
import { signInWithMagicLink } from './placement';
import {
  seedCreativeBook,
  seedCreativeHistory,
  seedCreativePlan,
  seedCreativeRepertoire,
  type H503BookSeed,
  type H503HistorySeed,
  type H503Repertoire,
} from './h503-db';

/**
 * Helpers H-503 · preludio de `/app/writing/creative`: learner con capítulo
 * sintético (sin H-301/status; libro/capítulo del dueño), historial RN-18
 * (`drafts.task` de semanas previas), plan H-502 (`drafts.plan`), repertorio
 * C-07 con tarjetas `due`, y consentimiento `llm_transfer` (el pasaje solo va
 * al LLM con consentimiento). Sin LLM real: el dev server de QA apunta al HTTP
 * falso `h503-eval`.
 */

export const CREATIVE = '/app/writing/creative';

/** Pasaje sintético (no es texto de ningún libro; no se copia a README). */
export function syntheticPassage(marker: string): string {
  return [
    'On a grey Thursday morning the harbor clock stopped at seven and the market lanes filled with carts.',
    'A retired teacher named Marta counted the fishing boats while her neighbour repaired a wooden sign.',
    'The town council had promised a new footbridge before winter, yet the river bank was still closed.',
    'Children drew chalk maps on the pavement and visitors asked for directions to the old bakery.',
    'By noon the rain arrived and everyone crowded into the library, where the roof leaked above poetry shelves.',
    `The local paper sent a young reporter to listen, and she wrote down every complaint in a green notebook ${marker}.`,
    'Shopkeepers wanted parking spaces, families wanted a safe crossing, and the mayor wanted a photograph.',
    'At dusk the clock started again without explanation and the square slowly emptied into quiet gardens.',
  ].join(' ');
}

export function firstPassageNineGram(passage: string): string {
  const words = passage.replace(/\s+/g, ' ').trim().split(' ');
  return words.slice(0, 10).join(' ');
}

export interface OpenCreativeOptions {
  /** Semanas previas (de la más antigua a la más reciente) con `drafts.task`. */
  history?: string[];
  /** Plan H-502: género del plan y nº de chunks del plan. */
  plan?: { genre: string; chunks: number } | null;
  /** Due SRS: género de los marcos y nº de chunks due. */
  due?: { genre: string; count: number } | null;
  /** Siembra libro/capítulo sintético (por defecto sí). */
  book?: boolean;
  /** Concede `llm_transfer` (por defecto sí). */
  grant?: boolean;
  /** Marker del pasaje; devuelto para construir la consigna inválida. */
  marker?: string;
}

export interface H503Prelude {
  passage: string;
  book: H503BookSeed | null;
  history: H503HistorySeed | null;
  repertoire: H503Repertoire | null;
  planChunkIds: string[];
  dueChunkIds: string[];
  /** lema (minúsculas) por learnerItemId de todos los marcos sembrados. */
  lemmas: Record<string, string>;
}

/**
 * Cuenta learner + seed DB + consentimiento + `/app/writing/creative`.
 * `genre` es el género esperado por RN-18 (para sembrar due/plan); no se
 * escribe en `drafts.genre` actual salvo en el plan H-502.
 */
export async function openCreative(
  page: Page,
  email: string,
  genre: string,
  options: OpenCreativeOptions = {},
): Promise<H503Prelude> {
  await signInWithMagicLink(page, email);
  await ready(page);
  // H-306: la cuenta nueva acepta el aviso de privacidad antes del gate de LLM (H-504).
  await acceptPrivacyNoticeIfRequired(page);
  await ready(page);
  const marker = options.marker ?? `h503ch${Date.now().toString(36)}`;
  const passage = syntheticPassage(marker);
  const book = options.book === false ? null : await seedCreativeBook(email, passage);
  const history =
    options.history && options.history.length > 0
      ? await seedCreativeHistory(email, options.history)
      : null;
  let planChunkIds: string[] = [];
  let dueChunkIds: string[] = [];
  let repertoire: H503Repertoire | null = null;
  const lemmas: Record<string, string> = {};
  const plan = options.plan ?? null;
  const due = options.due ?? null;
  let excludedSenses: string[] = [];
  if (plan) {
    const seeded = await seedCreativeRepertoire(email, plan.genre, plan.chunks, 0);
    planChunkIds = seeded.planChunkIds;
    repertoire = seeded;
    Object.assign(lemmas, seeded.lemmas);
    excludedSenses = seeded.frames.map((frame) => frame.senseId);
  }
  if (due) {
    const seeded = await seedCreativeRepertoire(email, due.genre, 0, due.count, excludedSenses);
    dueChunkIds = seeded.dueChunkIds;
    repertoire = repertoire ?? seeded;
    Object.assign(lemmas, seeded.lemmas);
  }
  if (plan) {
    await seedCreativePlan(email, { genre: plan.genre, chunkIds: planChunkIds });
  }
  if (options.grant !== false) {
    // El gate de privacidad puede resolverse mientras se siembra la BD; si
    // aparece, acéptalo antes de pedir el consentimiento LLM (evita carreras).
    await acceptPrivacyNoticeIfRequired(page);
    await grantLlmTransfer(page);
  }
  await page.goto(CREATIVE);
  await ready(page);
  await expect(page.locator('#creative')).toBeVisible();
  return { passage, book, history, repertoire, planChunkIds, dueChunkIds, lemmas };
}

/** Texto de 180–220 palabras que contiene los lemas de los chunks presentes. */
export function buildCreativeText(presentLemmas: string[], absentLemmas: string[]): string {
  const sentences = presentLemmas.map((lemma, index) => {
    const prefix = ['Today', 'However', 'At the same time'][index % 3]!;
    return `${prefix}, ${lemma} the neighbours discussed the plan in detail.`;
  });
  const filler = [
    'People',
    'talked',
    'about',
    'the',
    'market',
    'square',
    'and',
    'the',
    'old',
    'library',
    'near',
    'the',
    'river',
    'where',
    'families',
    'often',
    'meet',
    'on',
    'sunny',
    'afternoons',
    'after',
    'work',
    'or',
    'school',
    'because',
    'the',
    'garden',
    'is',
    'quiet',
    'and',
    'safe',
    'for',
    'children',
    'who',
    'play',
    'outside',
    'until',
    'evening',
  ];
  const words = [...sentences.join(' ').split(/\s+/), 'h503essaymark'];
  let index = 0;
  while (words.length < 190) {
    words.push(filler[index % filler.length]!);
    index += 1;
  }
  let text = `${words.join(' ')}.`;
  for (const absent of absentLemmas) {
    if (text.toLowerCase().includes(absent.toLowerCase())) {
      // No debe aparecer el lema ausente: se sustituye por una palabra neutra.
      text = text.replace(new RegExp(absent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'quietly');
    }
  }
  return text;
}

export async function cleanupH503Accounts(): Promise<void> {
  await cleanupE2eAccounts().catch(() => undefined);
}


/** 56 · `?/generate` crea la tarea y lleva a paso 2; sigue a paso 3 con
 * Continue (plan guardado) o skip + confirmar (plan saltado). */
export async function generateToCreative(page: Page): Promise<void> {
  await page.locator('#creative-generate').click();
  await page.waitForURL(/\/app\/writing\/plan$/, { timeout: 30_000 });
  await ready(page);
  if (await page.locator('#write-continue').count()) {
    await page.locator('#write-continue').click();
  } else {
    await page.locator('#write-skip-plan').click();
    await page.locator('#writing-plan-skip-confirm').click();
  }
  await expect(page.locator('#creative-task')).toBeVisible({ timeout: 30_000 });
  await ready(page);
}

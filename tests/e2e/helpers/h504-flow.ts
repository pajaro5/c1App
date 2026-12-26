import 'dotenv/config';
import { expect, type Page } from '@playwright/test';
import { fakeWritingWorkerEnv, realWritingWorkerEnv, runWritingEvaluationsOnce } from './h411-db';
import { startFakeWritingLlm } from './h411-eval';
import { ready } from './h402-flow';
import { openCreative } from './h503-flow';
import {
  CREATIVE,
  UPGRADE,
  revokeLlmConsent,
  seedRecentUpgradeSuggestion,
  seedUpgradeDismissal,
  seedUpgradeFrame,
  setUpgradePlanC1,
  type H504DismissalSeed,
  type H504RecentSeed,
} from './h504-db';

/**
 * H-504 · preludio de `Upgrade`: H-503 (capítulo sintético, plan H-502,
 * repertorio C-07, consigna, borrador v1, envío y evaluación H-411 v1
 * `completed`/`pending`), y seed H-504 (rasgo del plan, marcos `produced_cued`
 * o `recognized`, descartes por género, últimas 3 sugerencias, consentimiento).
 * El texto v1 es sintético (no texto de alumnos/libro); no se copia a README.
 */

export interface H504PreludeOptions {
  genre: 'essay' | 'email_letter';
  v1Text: string;
  history?: string[];
  planChunks?: number;
  dueCount?: number;
  c1Code?: string;
  c1Register?: string[];
  frames?: Array<{ frameId: string; state?: 'recognized' | 'produced_cued' | 'produced_free' }>;
  dismissals?: H504DismissalSeed[];
  recent?: H504RecentSeed[];
  /** Deja la evaluación H-411 v1 en `pending` (worker con proveedor caído). */
  v1Pending?: boolean;
  /** Entra por `#creative-upgrade` de H-503 (CTA) en vez de ir directo. */
  viaCreativeCta?: boolean;
  /** Revoca `llm_transfer` tras el preludio (estado not_authorized). */
  revokeConsent?: boolean;
  marker?: string;
}

export interface H504Prelude {
  v1Text: string;
  h503: Awaited<ReturnType<typeof openCreative>>;
}

/** Texto v1 sintético de 180–220 palabras: frases objetivo + relleno neutro. */
export function buildUpgradeText(sentences: string[], targetWords = 190): string {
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
  const words = sentences.join(' ').split(/\s+/).filter(Boolean);
  let index = 0;
  while (words.length < targetWords) {
    words.push(filler[index % filler.length]!);
    index += 1;
  }
  return words.join(' ');
}

/** Sustituye frases exactas de v1 por las de v2 (el resto del texto no cambia). */
export function rewriteUpgradeText(
  v1: string,
  replacements: Array<{ from: string; to: string }>,
): string {
  let text = v1;
  for (const { from, to } of replacements) {
    if (!text.includes(from)) throw new Error(`H-504: frase v1 no encontrada: ${from}`);
    text = text.replace(from, to);
  }
  return text;
}

export async function openUpgradePrelude(
  page: Page,
  email: string,
  options: H504PreludeOptions,
): Promise<H504Prelude> {
  const genre = options.genre;
  const h503 = await openCreative(page, email, genre, {
    history: options.history ?? [],
    plan: { genre, chunks: options.planChunks ?? 2 },
    due: options.dueCount ? { genre, count: options.dueCount } : null,
    marker: options.marker,
  });
  await expect(page.locator('#creative-generate')).toBeVisible();
  await page.locator('#creative-generate').click();
  await expect(page.locator('#creative-task')).toBeVisible({ timeout: 30_000 });
  await ready(page);
  await page.locator('#creative-draft').fill(options.v1Text);
  await expect(page.locator('#creative-saving')).toHaveAttribute('data-save-state', 'saved', {
    timeout: 15_000,
  });
  await page.locator('#creative-submit').click();
  await expect(page.locator('#creative-evaluation')).toBeVisible({ timeout: 30_000 });
  await ready(page);
  if (options.v1Pending) {
    const down = await startFakeWritingLlm({ responses: [{ mode: 'provider-error' }] });
    try {
      const worker = await runWritingEvaluationsOnce(realWritingWorkerEnv(down.url));
      expect(worker.status, `worker v1 down (${worker.output.slice(-300)})`).toBe(0);
    } finally {
      await down.close().catch(() => undefined);
    }
  } else {
    const worker = await runWritingEvaluationsOnce(fakeWritingWorkerEnv());
    expect(worker.status, `worker v1 (${worker.output.slice(-300)})`).toBe(0);
  }
  await setUpgradePlanC1(
    email,
    options.c1Code ?? 'GS.CLEFT.IT',
    options.c1Register ?? (genre === 'email_letter' ? ['informal'] : ['formal', 'neutral']),
  );
  for (const frame of options.frames ?? []) {
    await seedUpgradeFrame(email, frame.frameId, frame.state ?? 'produced_cued');
  }
  for (const dismissal of options.dismissals ?? []) {
    await seedUpgradeDismissal(
      email,
      dismissal.featureCode,
      dismissal.genre ?? genre,
      dismissal.count,
      dismissal.type ?? 'structure',
    );
  }
  for (const recent of options.recent ?? []) {
    await seedRecentUpgradeSuggestion(
      email,
      recent.featureCode,
      recent.type ?? 'structure',
      recent.count ?? 3,
      genre,
    );
  }
  if (options.revokeConsent) await revokeLlmConsent(email);
  if (options.viaCreativeCta) {
    await page.goto(CREATIVE);
    await ready(page);
    await expect(page.locator('#creative')).toBeVisible();
    await expect(page.locator('#creative-upgrade')).toBeVisible();
    await page.locator('#creative-upgrade').click();
    await expect(page).toHaveURL(/\/app\/writing\/upgrade$/);
  } else {
    await page.goto(UPGRADE);
  }
  await ready(page);
  await expect(page.locator('#upgrade')).toBeVisible();
  return { v1Text: options.v1Text, h503 };
}

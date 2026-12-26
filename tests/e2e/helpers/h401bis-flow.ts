import 'dotenv/config';
import { expect, type Page } from '@playwright/test';
import pg from 'pg';
import { cleanupE2eAccounts } from './accounts';
import { cleanupPlacementWritingForEmail } from './h402-db';
import {
  answerListening,
  answerStage2Part,
  completeBlock1AndBlock2ToHub,
  completeBlock1AndStage1,
  expectBlock2Cta,
  ready,
  saveStage2,
  startBlock2,
  submitListening,
} from './h402-flow';

/**
 * H-401 bis (#237) · preludio del e2e del reproductor de Listening review.
 *
 * Reutiliza los helpers reales de H-401/H-402 (bloque 1 + etapa 1 + Stage 2
 * + Listening LX1/LX3, sin reproducir audio) para llegar a:
 * - `review`: hub con bloque 2 completed → `/app/placement/listening`.
 * - `block` (LX1): Stage 2 respondido y entregado, sin LX1/LX3 todavía.
 *
 * Palabras clave de la Feature: H-401 bis. Sin ítems/claves: las respuestas se
 * eligen desde el DOM y los tiempos/posición se leen de `data-*`/DOM.
 */

export const REVIEW_EXTRACTS = ['LX1', 'LX3'] as const;
export type ReviewExtractId = (typeof REVIEW_EXTRACTS)[number];

export function reviewExtract(page: Page, id: ReviewExtractId) {
  return page.locator(`[data-review-extract][data-extract="${id}"]`);
}

export function reviewPlayer(page: Page, id: ReviewExtractId) {
  return reviewExtract(page, id).locator('[data-review-player]');
}

export function reviewAudio(page: Page, id: ReviewExtractId) {
  return page.locator(`#listening-review-audio-${id}`);
}

export const reviewId = {
  play: (id: ReviewExtractId): string => `#listening-review-play-${id}`,
  startAgain: (id: ReviewExtractId): string => `#listening-review-start-again-${id}`,
  seek: (id: ReviewExtractId): string => `#listening-review-seek-${id}`,
  time: (id: ReviewExtractId): string => `#listening-review-time-${id}`,
  speed: (id: ReviewExtractId): string => `#listening-review-speed-${id}`,
} as const;

/** Espera metadatos (duración > 0) de ambos reproductores sin pulsar Play. */
export async function waitReviewReady(page: Page): Promise<void> {
  for (const id of REVIEW_EXTRACTS) {
    await expect
      .poll(
        async () => {
          const raw = await reviewPlayer(page, id).getAttribute('data-duration-ms').catch(() => null);
          return Number(raw ?? 0);
        },
        { timeout: 25_000, message: `duración de ${id} disponible sin Play` },
      )
      .toBeGreaterThan(0);
  }
}

export async function openReview(
  page: Page,
  email: string,
  route: 'easy' | 'hard' = 'easy',
): Promise<void> {
  await completeBlock1AndBlock2ToHub(page, email, route);
  await page.goto('/app/placement/listening');
  await ready(page);
  await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'review');
  await expect(page.locator('#placement-review')).toBeVisible();
  await waitReviewReady(page);
}

/** Bloque 2 hasta Listening en LX1 (sin entregar LX1/LX3), para probar el bloque. */
export async function openBlockLX1(page: Page, email: string): Promise<void> {
  await completeBlock1AndStage1(page, email, 'easy');
  await expectBlock2Cta(page, { label: 'Start Block 2', href: '/app/placement/stage2' });
  await startBlock2(page);
  for (let part = 1; part <= 5; part += 1) {
    await expect(page.locator('#placement-stage2')).toHaveAttribute('data-part', String(part));
    await answerStage2Part(page);
    if (part < 5) await saveStage2(page, part + 1);
    else await saveStage2(page, 'listening');
  }
  await expect(page).toHaveURL(/\/app\/placement\/listening$/);
  await expect(page.locator('#placement-listening')).toHaveAttribute('data-state', 'block');
  await expect(page.locator('#placement-listening')).toHaveAttribute('data-extract', 'LX1');
}

/** `?/play` del bloque: 200, data URL en el payload, contador/atributo actualizados. */
export async function playListeningOnce(page: Page, expectedLeft: number): Promise<void> {
  const responsePromise = page.waitForResponse(
    (response) => response.url().includes('?/play') && response.request().method() === 'POST',
  );
  await page.locator('#listening-audio').click();
  const response = await responsePromise;
  expect(response.status(), '?/play 200').toBe(200);
  const raw = (await response.json()) as { type?: string; status?: number; data?: unknown };
  expect(raw.type, '?/play result type').toBe('success');
  expect(raw.status, '?/play result status').toBe(200);
  expect(String(raw.data), '?/play payload con audio').toContain('data:audio');
  await expect(page.locator('#listening-audio')).toHaveAttribute(
    'data-plays-left',
    String(expectedLeft),
  );
  await expect(page.locator('#listening-plays-left')).toHaveAttribute(
    'data-plays-left',
    String(expectedLeft),
  );
  await page.waitForTimeout(140);
}

/** Responde el extracto actual y avanza a LX3 o review. */
export async function answerAndSubmit(page: Page, expected: 'LX3' | 'review'): Promise<void> {
  await answerListening(page);
  await submitListening(page, expected);
}

export interface ActionPost {
  status: number;
  text: string;
}

/** POST directo a una acción SvelteKit (`x-sveltekit-action`) para 409 directos. */
export async function postAction(
  page: Page,
  url: string,
  form: Record<string, string>,
): Promise<ActionPost> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.post(url, {
    headers: { origin, accept: 'application/json', 'x-sveltekit-action': 'true' },
    form,
  });
  const text = await response.text();
  let status = response.status();
  try {
    const parsed = JSON.parse(text) as { status?: unknown };
    if (typeof parsed.status === 'number') status = parsed.status;
  } catch {
    // no JSON: HTTP status
  }
  return { status, text };
}

/**
 * Limpia sesiones/observaciones/estimates/plan del learner e2e + cuenta.
 *
 * `cleanupE2eAccounts` puede fallar antes de borrar invitaciones/usuario (p.
 * ej. si el pool ya se cerró o por FKs); para no dejar cuentas/sesiones
 * huérfanas se hace además una limpieza directa por email (mismo orden por FKs
 * que H-307): placement/observaciones/estimates/plan, attempts/items/
 * review_logs/contextos/pending, capturas/libros, invitación/consents/usuario.
 */
export async function cleanupH401bis(email: string): Promise<void> {
  await cleanupPlacementWritingForEmail(email).catch(() => undefined);
  await cleanupE2eAccounts().catch(() => undefined);
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    await client.query('delete from ai.usage_ledger where learner_id = $1', [userId]);
    await client.query('delete from assessment.placement_sessions where learner_id = $1', [userId]);
    await client.query('delete from assessment.score_observations where learner_id = $1', [userId]);
    await client.query('delete from assessment.estimates where learner_id = $1', [userId]);
    await client.query('delete from planning.plan_snapshots where learner_id = $1', [userId]);
    await client.query('delete from planning.plan_adjustments where learner_id = $1', [userId]);
    await client.query('delete from planning.slot_completions where learner_id = $1', [userId]);
    await client.query(
      'delete from learner.review_logs where learner_item_id in (select id from learner.learner_items where learner_id = $1)',
      [userId],
    );
    await client.query('delete from learner.contexts where learner_id = $1', [userId]);
    await client.query('delete from learner.first_encounter_pending where learner_id = $1', [userId]);
    await client.query('delete from learner.attempts where learner_id = $1', [userId]);
    await client.query('delete from learner.learner_items where learner_id = $1', [userId]);
    await client.query('delete from content.captures where learner_id = $1', [userId]);
    await client.query('delete from content.books where learner_id = $1', [userId]);
    await client.query('delete from identity.invitations where lower(email) = lower($1)', [email]);
    await client.query('delete from identity.consents where user_id = $1', [userId]);
    await client.query('delete from identity.users where id = $1', [userId]);
  } finally {
    await client.end();
  }
}

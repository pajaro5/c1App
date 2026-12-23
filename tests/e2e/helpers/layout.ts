import { expect, type Locator, type Page } from '@playwright/test';
import { settleUi } from './signin';

/**
 * Utilidades de layout para el e2e responsive (R1.1): cajas reales de los
 * elementos, fila vs columna y ausencia de scroll horizontal a un ancho dado.
 */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Cambia el viewport, espera fuentes y dos frames para que el CSS asiente. */
export async function setViewport(page: Page, width: number, height = 900): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => document.fonts.ready);
  await settleUi(page);
}

/** Caja visible de un locator; falla con un mensaje claro si no está visible. */
export async function boxOf(locator: Locator, label: string): Promise<Box> {
  await expect(locator, `${label}: debe estar visible`).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${label}: sin boundingBox (¿elemento oculto o sin layout?)`);
  return box;
}

/** Sin scroll horizontal en el viewport actual (reflow, WCAG 1.4.10). */
export async function expectNoHorizontalOverflow(
  page: Page,
  width: number,
  screen: string,
): Promise<void> {
  await setViewport(page, width);
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `scroll horizontal en ${screen} a ${width}px (scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth})`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

/** `b` está a la derecha de `a` y en la misma fila (tolerancia vertical en px). */
export function expectSideBySide(
  a: Box,
  b: Box,
  label: string,
  options: { rowTolerance?: number; minGap?: number } = {},
): void {
  const rowTolerance = options.rowTolerance ?? 24;
  const minGap = options.minGap ?? 80;
  expect(
    b.x,
    `${label}: el segundo elemento debe estar a la derecha (x ${Math.round(a.x)} → ${Math.round(b.x)})`,
  ).toBeGreaterThan(a.x + minGap);
  expect(
    Math.abs(a.y - b.y),
    `${label}: deben compartir fila (y ${Math.round(a.y)} vs ${Math.round(b.y)})`,
  ).toBeLessThanOrEqual(rowTolerance);
}

/** `b` está debajo de `a` y en la misma columna (tolerancia horizontal en px). */
export function expectStacked(
  a: Box,
  b: Box,
  label: string,
  options: { columnTolerance?: number; minGap?: number } = {},
): void {
  const columnTolerance = options.columnTolerance ?? 48;
  const minGap = options.minGap ?? 40;
  expect(
    Math.abs(a.x - b.x),
    `${label}: deben estar en la misma columna (x ${Math.round(a.x)} vs ${Math.round(b.x)})`,
  ).toBeLessThanOrEqual(columnTolerance);
  expect(
    b.y,
    `${label}: el segundo elemento debe estar debajo (y ${Math.round(a.y)} → ${Math.round(b.y)})`,
  ).toBeGreaterThan(a.y + minGap);
}

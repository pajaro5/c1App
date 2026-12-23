import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** Criterios WCAG 2.2 AA de design-system §5 (axe). */
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** axe sin violaciones WCAG 2.2 AA; si falla, el detalle nombra regla y nodo. */
export async function expectNoAxeViolations(page: Page, screen: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const detail = results.violations
    .map(
      (violation) =>
        `- ${violation.id} (${violation.impact ?? 'sin impacto'}): ${violation.help}\n    ${violation.nodes
          .map((node) => node.target.join(' '))
          .join('\n    ')}`,
    )
    .join('\n');
  expect(results.violations, `axe en ${screen}:\n${detail}`).toEqual([]);
}

/** Sin scroll horizontal a 320 px (reflow, WCAG 1.4.10); restaura 1280×720. */
export async function expectNoHorizontalScrollAt320(page: Page, screen: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 });
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `scroll horizontal a 320 px en ${screen} (scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth})`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
  await page.setViewportSize({ width: 1280, height: 720 });
}

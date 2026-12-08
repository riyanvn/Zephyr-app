import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

/** Asserts zero serious or critical axe-core accessibility violations on the current page. */
export async function expectAccessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze()
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(bad, JSON.stringify(bad, null, 2)).toEqual([])
}

/** Asserts no horizontal overflow at the current viewport width (390x844). */
export async function expectNoOverflow(page: Page): Promise<void> {
  // String expression runs in the browser; tsconfig.test has no DOM lib.
  const m = (await page.evaluate(
    '({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })',
  )) as { scroll: number; client: number }
  expect(m.scroll).toBeLessThanOrEqual(m.client)
}

import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

// WCAG 2.x A/AA, включая контраст цвета.
for (const path of ['/', '/booking', '/auth']) {
  test(`${path}: no axe violations`, async ({ page }) => {
    await page.goto(path, { waitUntil: 'domcontentloaded' })
    await expect(page.locator('h1')).toHaveCount(1, { timeout: 20_000 })
    await page.waitForLoadState('load')
    if (path === '/booking') {
      await expect(page.getByRole('tablist', { name: 'Зал', exact: true })).toBeVisible()
      // Контраст проверяем после появления формы, когда переходы прозрачности завершены.
      await page.evaluate(async () => {
        const animations = document
          .getAnimations()
          .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        await Promise.allSettled(animations.map((animation) => animation.finished))
      })
    }
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    expect(
      result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} nodes — ${v.help}`),
    ).toEqual([])
  })
}

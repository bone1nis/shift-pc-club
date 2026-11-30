import { expect, test } from '@playwright/test'
import { waitForInteractive } from './support/hydration'

test('owner signs in and can open the regular reports', async ({ page, isMobile }) => {
  await page.goto('/admin/login', { waitUntil: 'domcontentloaded' })
  await waitForInteractive(page)
  await page.getByLabel('Электронная почта').fill('owner@shift.local')
  await page.getByLabel('Пароль', { exact: true }).fill('ShiftDemo2026!')
  await page.getByRole('button', { name: /Начать смену/ }).click()
  await expect(page).toHaveURL(/\/admin\/$/)
  if (isMobile) await page.getByRole('button', { name: 'Меню', exact: true }).click()
  const menu = page.getByRole('navigation', { name: 'Управление клубом' })
  await expect(menu.getByRole('link', { name: 'Аналитик клуба' })).toHaveCount(0)
  await menu.getByRole('link', { name: 'Отчёты', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Отчёты', exact: true })).toBeVisible()
})

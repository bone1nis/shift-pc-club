import { expect, test } from '@playwright/test'

const specs = { cpu: 'Core i7', gpu: 'RTX 4070', ram: '32 ГБ', monitor: '165 Гц' }
const workstation = { x: 0, y: 0, specs, status: 'available' }
const catalog = {
  zones: [
    { id: 1, name: 'Арена', slug: 'arena', description: '' },
    { id: 2, name: 'VIP', slug: 'vip', description: '' },
  ],
  workstations: [
    { ...workstation, id: 1, zone_id: 1, name: 'Arena PC' },
    { ...workstation, id: 2, zone_id: 2, name: 'Free PC' },
    { ...workstation, id: 3, zone_id: 2, name: 'Busy PC' },
    { ...workstation, id: 4, zone_id: 2, name: 'Maintenance PC', status: 'maintenance' },
    ...Array.from({ length: 6 }, (_, index) => ({
      ...workstation,
      id: index + 5,
      zone_id: 1,
      name: `Arena PC ${index + 2}`,
      specs: { ...specs, gpu: 'RTX 4060' },
    })),
  ],
  tariffs: [
    { id: 1, zone_id: 1, name: 'Арена', hourly_price: 18000 },
    { id: 2, zone_id: 2, name: 'VIP', hourly_price: 25000 },
  ],
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/club/catalog', (route) => route.fulfill({ json: { data: catalog } }))
  await page.route('**/api/booking/availability?*', (route) =>
    route.fulfill({
      json: {
        data: catalog.workstations.map((seat) => ({
          workstation_id: seat.id,
          available: seat.id !== 3,
        })),
      },
    }),
  )
})

test('booking results keep the selected interval and list only available PCs in the chosen zone', async ({
  page,
}) => {
  await page.goto('/booking')
  await page.getByRole('tab', { name: /VIP/ }).click()
  await page.getByRole('button', { name: '2 ч', exact: true }).click()
  await page.getByRole('button', { name: 'Посмотреть характеристики и цены' }).click()

  await expect(page).toHaveURL(/\/booking\/results\?/)
  const resultsUrl = new URL(page.url())
  expect(resultsUrl.searchParams.get('zone')).toBe('2')
  expect(resultsUrl.searchParams.get('hours')).toBe('2')
  expect(resultsUrl.searchParams.get('start')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)

  await page.reload()
  const results = page.getByRole('list', { name: 'Свободные компьютеры' })
  await expect(results.getByRole('listitem')).toHaveCount(1)
  await expect(results.getByRole('heading', { name: 'Free PC' })).toBeVisible()
  await expect(results).toContainText(/500\s*₽ за 2 ч/)
  await expect(results).toContainText('RTX 4070')
  const select = results.getByRole('button', { name: 'Выбрать Free PC' })
  await select.click()
  await expect(select).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('Выбрано мест: 1')).toBeVisible()

  const edit = page.getByRole('link', { name: 'Изменить параметры' })
  const editUrl = new URL((await edit.getAttribute('href'))!, resultsUrl)
  expect(editUrl.searchParams.get('start')).toBe(resultsUrl.searchParams.get('start'))
  await edit.click()
  await expect(page.getByRole('tab', { name: /VIP/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: '2 ч', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByText('Выбрано мест: 1')).toBeVisible()
})

test('booking results combine text search, zone filters, and pagination', async ({ page }) => {
  await page.goto('/booking/results')
  const results = page.getByRole('list', { name: 'Свободные компьютеры' })
  const pages = page.getByRole('navigation', { name: 'Страницы результатов' })
  const search = page.getByRole('searchbox', { name: 'Поиск ПК' })
  const zone = page.getByRole('button', { name: /^Зал/ })
  await expect(results.getByRole('listitem')).toHaveCount(6)
  await expect(pages).toContainText('Страница 1 из 2')
  await results.getByRole('button', { name: 'Выбрать Free PC' }).click()
  await pages.getByRole('button', { name: 'Вперёд' }).click()
  await expect(page).toHaveURL(/[?&]page=2/)
  await expect(results.getByRole('listitem')).toHaveCount(2)
  await expect(page.getByText('Выбрано мест: 1')).toBeVisible()
  await page.reload()
  await expect(pages).toContainText('Страница 2 из 2')
  await expect(page.getByText('Выбрано мест: 1')).toBeVisible()

  await search.fill('rtx 4060')
  await page.getByRole('button', { name: 'Найти', exact: true }).click()
  await expect(page.getByText('Найдено мест: 6')).toBeVisible()
  await expect(pages).toHaveCount(0)
  await expect(results.getByRole('heading', { name: 'Free PC' })).toHaveCount(0)
  expect(new URL(page.url()).searchParams.has('page')).toBe(false)

  await zone.click()
  await page.getByRole('option', { name: 'VIP' }).click()
  await expect(page.getByText('По этому запросу свободных ПК нет.')).toBeVisible()
  await expect(search).toHaveValue('rtx 4060')
  await page.getByRole('button', { name: 'Сбросить фильтры' }).click()
  await expect(page.getByText('Найдено мест: 8')).toBeVisible()
  await expect(search).toHaveValue('')
})

test('booking results open a specific PC and keep the filters when returning', async ({ page }) => {
  await page.goto('/booking/results?zone=1&q=Arena&page=2&hours=2')
  await page.getByRole('link', { name: 'Подробнее о Arena PC 7' }).click()
  await expect(page).toHaveURL(/\/booking\/pc\/10\?/)
  await expect(page.getByRole('heading', { name: 'Arena PC 7', level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Характеристики' })).toBeVisible()
  await expect(page.getByText('RTX 4060', { exact: true })).toBeVisible()
  await expect(page.getByText(/360\s*₽ за 2 ч/)).toBeVisible()
  await expect(page.getByText('Свободно на выбранное время.')).toBeVisible()

  await page.getByRole('button', { name: 'Добавить к брони' }).click()
  await expect(page.getByText('Выбрано мест: 1')).toBeVisible()
  await page.getByRole('link', { name: 'К результатам' }).click()
  await expect(page.getByRole('searchbox', { name: 'Поиск ПК' })).toHaveValue('Arena')
  await expect(page.getByRole('navigation', { name: 'Страницы результатов' })).toContainText(
    'Страница 2 из 2',
  )
  await expect(page.getByRole('button', { name: 'Выбрать Arena PC 7' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  await page.goto('/booking/pc/3')
  await expect(page.getByRole('heading', { name: 'Busy PC', level: 1 })).toBeVisible()
  await expect(page.getByText('Занято на выбранное время.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Добавить к брони' })).toBeDisabled()
})

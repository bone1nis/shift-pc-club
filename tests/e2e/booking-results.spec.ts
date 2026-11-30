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
    ...Array.from({ length: 13 }, (_, index) => ({
      ...workstation,
      id: index + 5,
      zone_id: 1,
      name: `Arena PC ${index + 2}`,
      specs: { ...specs, gpu: index < 6 ? 'RTX 4060' : 'RTX 4070' },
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

test('booking results update the interval, availability and price automatically', async ({
  page,
  isMobile,
}) => {
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00Z'))
  const updatedStart = '2027-01-16T16:30:00.000Z'
  await page.route('**/api/booking/availability?*', (route) => {
    if (new URL(route.request().url()).searchParams.get('starts_at') !== updatedStart)
      return route.fallback()
    return route.fulfill({ json: { data: [{ workstation_id: 3, available: true }] } })
  })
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

  const date = page.getByRole('button', { name: /^Когда играем\?/ })
  await expect(date).toHaveAttribute('data-value', resultsUrl.searchParams.get('start')!)
  await expect(page.getByRole('button', { name: '2 ч', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByRole('button', { name: 'Найти', exact: true })).toHaveCount(0)
  const updatedAvailability = page.waitForRequest((request) => {
    const url = new URL(request.url())
    return (
      url.pathname.endsWith('/booking/availability') &&
      url.searchParams.get('starts_at') === updatedStart &&
      url.searchParams.get('ends_at') === '2027-01-16T21:30:00.000Z'
    )
  })
  await date.click()
  const picker = page.getByRole('dialog', { name: 'Когда играем?' })
  await picker.getByRole('button', { name: /16 янв/ }).click()
  await picker.getByRole('option', { name: '19:30', exact: true }).click()
  if (isMobile) await picker.getByRole('button', { name: 'Готово' }).click()
  else await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '5 ч', exact: true }).click()
  await page.getByRole('searchbox', { name: 'Поиск ПК' }).fill('RTX 4070')
  await updatedAvailability
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('RTX 4070')
  await expect(page).toHaveURL(/\/booking\/results\?/)
  const updatedQuery = new URL(page.url()).searchParams
  expect(updatedQuery.get('start')).toBe('2027-01-16T19:30')
  expect(updatedQuery.get('hours')).toBe('5')
  expect(updatedQuery.get('zone')).toBe('2')
  expect(updatedQuery.get('q')).toBe('RTX 4070')
  await expect(results.getByRole('heading', { name: 'Busy PC' })).toBeVisible()
  await expect(results).toContainText(/1\s*250\s*₽ за 5 ч/)
  await expect(page.getByText('Выбрано мест: 0')).toBeVisible()
})

test('booking results combine text search, zone filters, and pagination', async ({ page }) => {
  await page.goto('/booking/results')
  const results = page.getByRole('list', { name: 'Свободные компьютеры' })
  const pages = page.getByRole('navigation', { name: 'Страницы результатов' })
  const search = page.getByRole('searchbox', { name: 'Поиск ПК' })
  const zone = page.getByRole('button', { name: /^Зал/ })
  await expect(results.getByRole('listitem')).toHaveCount(8)
  await expect(pages).toContainText('Страница 1 из 2')
  await results.getByRole('button', { name: 'Выбрать Free PC' }).click()
  await pages.getByRole('button', { name: 'Вперёд' }).click()
  await expect(page).toHaveURL(/[?&]page=2/)
  await expect(results.getByRole('listitem')).toHaveCount(7)
  await expect(page.getByText('Выбрано мест: 1')).toBeVisible()
  await page.reload()
  await expect(pages).toContainText('Страница 2 из 2')
  await expect(page.getByText('Выбрано мест: 1')).toBeVisible()

  await search.fill('rtx 4060')
  await expect(page.getByText('Найдено мест: 6')).toBeVisible()
  await expect(pages).toHaveCount(0)
  await expect(results.getByRole('heading', { name: 'Free PC' })).toHaveCount(0)
  expect(new URL(page.url()).searchParams.has('page')).toBe(false)

  await zone.click()
  await page.getByRole('option', { name: 'VIP' }).click()
  await expect(page.getByText('По этому запросу свободных ПК нет.')).toBeVisible()
  await expect(search).toHaveValue('rtx 4060')
  await page.getByRole('button', { name: 'Сбросить фильтры' }).click()
  await expect(page.getByText('Найдено мест: 15')).toBeVisible()
  await expect(search).toHaveValue('')
})

test('booking results open a specific PC and keep the filters when returning', async ({ page }) => {
  await page.goto('/booking/results?zone=1&q=Arena&page=2&hours=2')
  await page.getByRole('link', { name: 'Подробнее о Arena PC 14' }).click()
  await expect(page).toHaveURL(/\/booking\/pc\/17\?/)
  await expect(page.getByRole('heading', { name: 'Arena PC 14', level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Характеристики' })).toBeVisible()
  await expect(page.getByText('RTX 4070', { exact: true })).toBeVisible()
  await expect(page.getByText(/360\s*₽ за 2 ч/)).toBeVisible()
  await expect(page.getByText('Свободно на выбранное время.')).toBeVisible()

  await page.getByRole('button', { name: 'Добавить к брони' }).click()
  await expect(page.getByText('Выбрано мест: 1')).toBeVisible()
  await page.getByRole('link', { name: 'К результатам' }).click()
  await expect(page.getByRole('searchbox', { name: 'Поиск ПК' })).toHaveValue('Arena')
  await expect(page.getByRole('navigation', { name: 'Страницы результатов' })).toContainText(
    'Страница 2 из 2',
  )
  await expect(page.getByRole('button', { name: 'Выбрать Arena PC 14' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  await page.goto('/booking/pc/3')
  await expect(page.getByRole('heading', { name: 'Busy PC', level: 1 })).toBeVisible()
  await expect(page.getByText('Занято на выбранное время.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Добавить к брони' })).toBeDisabled()
})

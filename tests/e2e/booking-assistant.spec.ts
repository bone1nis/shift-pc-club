import { expect, test } from '@playwright/test'
import type { BookingApi, BookingAssistantResult } from '@shift/contracts'
import { waitForInteractive } from './support/hydration'

const endpoint = '**/api/booking/booking-assistant'
const option = {
  starts_at: '2026-12-01T17:00:00+00:00',
  ends_at: '2026-12-01T19:00:00+00:00',
  zone_name: 'Арена',
  total_price: 72000,
  groups: [
    [
      { id: 1, name: 'PC-01' },
      { id: 2, name: 'PC-02' },
    ],
  ],
}
const result: BookingAssistantResult = {
  criteria: {
    headcount: 2,
    date: '2026-12-01',
    time: '20:00',
    duration_minutes: 120,
    earlier_minutes: 0,
    later_minutes: 0,
    budget_rubles: 2500,
    zone_ids: [],
    excluded_zone_ids: [],
    seating: 'together',
    split_first: 0,
  },
  options: [option],
  split_offer: null,
  clarification: null,
}

test('description search stays in the booking results and restores the selection after login', async ({
  page,
}) => {
  const firstMessage = 'Двое завтра в 20:00 на два часа рядом'
  const followUp = 'А если в 21:00?'
  const later = {
    ...option,
    starts_at: '2026-12-01T18:00:00+00:00',
    ends_at: '2026-12-01T20:00:00+00:00',
  }
  await page.route(endpoint, (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { data: { enabled: true } } })
    const params = route.request().postDataJSON()
    if (params.message === followUp) {
      expect(params.previous).toEqual(result.criteria)
      return route.fulfill({
        json: {
          data: {
            ...result,
            criteria: { ...result.criteria, time: '21:00' },
            options: [later],
          },
        },
      })
    }
    expect(params.message).toBe(firstMessage)
    return route.fulfill({ json: { data: result } })
  })
  await page.goto('/booking/results?zone=1&q=RTX', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'По описанию', exact: true }).click()
  await expect(page).toHaveURL(/\/booking\/results\?zone=1&q=RTX&picker=description$/)
  await page.getByLabel('Поиск по описанию', { exact: true }).fill(firstMessage)
  await page.getByRole('button', { name: 'Найти места' }).click()
  const conversation = page.getByRole('log', { name: 'Диалог о бронировании' })
  await expect(conversation).toContainText(firstMessage)
  const composer = page.getByLabel('Что изменить?', { exact: true })
  const results = conversation.getByRole('list', { name: 'Варианты бронирования' })
  await expect(results).toBeVisible()
  expect((await composer.boundingBox())!.y).toBeLessThan((await results.boundingBox())!.y)
  expect((await results.boundingBox())!.y).toBeLessThan(
    (await conversation.getByText(firstMessage).boundingBox())!.y,
  )
  await composer.fill(followUp)
  await page.getByRole('button', { name: 'Уточнить подбор' }).click()
  await expect(results).toContainText('21:00')
  await expect(conversation).toContainText(followUp)
  expect((await results.boundingBox())!.y).toBeLessThan(
    (await conversation.getByText(followUp).boundingBox())!.y,
  )
  await expect(conversation.getByText(firstMessage)).toBeVisible()
  await page.getByRole('button', { name: 'Выбрать вариант' }).click()
  await page.getByRole('link', { name: 'Войти для бронирования' }).click()
  await expect(page).toHaveURL(/\/auth\?next=/)
  await waitForInteractive(page)
  await page.getByLabel('Электронная почта').fill('player@shift.local')
  await page.getByLabel('Пароль', { exact: true }).fill('ShiftDemo2026!')
  await page.getByRole('button', { name: /Войти в SHIFT/ }).click()
  await expect(page).toHaveURL(/\/booking\/results\?zone=1&q=RTX&picker=description$/)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Твой выбор' })).toBeVisible()
  await expect(conversation).toContainText(followUp)
  await expect(conversation.getByText(firstMessage)).toBeVisible()

  let confirmed: BookingApi['POST /bookings']['request'] | undefined
  await page.route('**/api/booking/bookings', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    confirmed = route.request().postDataJSON()
    expect(route.request().headers()['idempotency-key']).toBeTruthy()
    await route.fulfill({
      status: 201,
      json: {
        data: {
          id: 98765,
          user_id: 1,
          status: 'confirmed',
          starts_at: later.starts_at,
          ends_at: later.ends_at,
          total_price: option.total_price,
          items: option.groups[0]!.map((seat) => ({
            id: seat.id,
            workstation_id: seat.id,
            hourly_price: 18000,
            price: 36000,
          })),
          created_at: option.starts_at,
        },
      },
    })
  })
  await page.getByRole('button', { name: 'Подтвердить бронь' }).click()
  await expect(page).toHaveURL(/\/account\?booked=98765$/)
  expect(confirmed).toEqual({
    starts_at: later.starts_at,
    ends_at: later.ends_at,
    workstation_ids: [1, 2],
    expected_total_price: option.total_price,
  })
})

test('new replies jump to the top of a fixed chat while earlier messages remain scrollable', async ({
  page,
}) => {
  await page.route(endpoint, (route) =>
    route.fulfill({
      json: { data: route.request().method() === 'GET' ? { enabled: true } : result },
    }),
  )
  await page.goto('/booking?picker=description', { waitUntil: 'domcontentloaded' })
  const first = 'Двое в 20:00 на два часа рядом'
  await page.getByLabel('Поиск по описанию', { exact: true }).fill(first)
  await page.getByRole('button', { name: 'Найти места' }).click()

  const conversation = page.getByRole('log', { name: 'Диалог о бронировании' })
  const composer = page.getByLabel('Что изменить?', { exact: true })
  await expect(composer).toBeEnabled()
  const height = await conversation.evaluate((log) => log.clientHeight)
  for (const prompt of ['Можно в другом зале?', 'Можно дешевле?', 'А что насчёт завтра?']) {
    await composer.fill(prompt)
    await composer.press('Enter')
    await expect(conversation.getByText(prompt)).toBeVisible()
    await expect(composer).toBeEnabled()
  }

  expect(await conversation.evaluate((log) => log.clientHeight)).toBe(height)
  expect(await conversation.evaluate((log) => log.scrollHeight)).toBeGreaterThan(height)
  const firstMessage = conversation.getByText(first)
  await firstMessage.scrollIntoViewIfNeeded()
  expect(await conversation.evaluate((log) => log.scrollTop)).toBeGreaterThan(0)
  await composer.fill('Тогда на час позже')
  await composer.press('Enter')
  await expect(conversation.getByText('Тогда на час позже')).toBeVisible()
  await expect(composer).toBeEnabled()
  await expect.poll(() => conversation.evaluate((log) => log.scrollTop)).toBe(0)
  await expect(firstMessage).toHaveCount(1)
})

test('the old group link opens description search for a single PC in the booking page', async ({
  page,
}) => {
  const single: BookingAssistantResult = {
    ...result,
    criteria: { ...result.criteria, headcount: 1, seating: 'any' },
    options: [{ ...option, total_price: 36000, groups: [[option.groups[0]![0]!]] }],
  }
  await page.route(endpoint, (route) =>
    route.fulfill({
      json: { data: route.request().method() === 'GET' ? { enabled: true } : single },
    }),
  )
  await page.goto('/booking/group', { waitUntil: 'domcontentloaded' })
  await expect(page).toHaveURL(/\/booking\?picker=description$/)
  await page
    .getByLabel('Поиск по описанию', { exact: true })
    .fill('Один ПК завтра в 20:00 на два часа')
  await page.getByRole('button', { name: 'Найти места' }).click()
  await expect(page.getByText('1 место', { exact: true })).toBeVisible()
  const options = page.getByRole('list', { name: 'Варианты бронирования' })
  await expect(options).toContainText('PC-01')
  await expect(options).not.toContainText('PC-02')
  await page.getByRole('button', { name: 'По фильтрам', exact: true }).click()
  await expect(page).toHaveURL(/\/booking$/)
  await expect(page.getByText('Быстрое бронирование по схеме')).toBeVisible()
})

test('description search explains an unsuitable hall and offers verified seats in another hall', async ({
  page,
}) => {
  const wanted = { ...result.criteria, headcount: 5, zone_ids: [2], budget_rubles: 0 }
  const arena = {
    ...option,
    total_price: 180000,
    groups: [Array.from({ length: 5 }, (_, i) => ({ id: i + 1, name: `PC-0${i + 1}` }))],
  }
  let usedAlternative = false
  await page.route(endpoint, (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ json: { data: { enabled: true } } })
    const input = route.request().postDataJSON()
    if (input.previous) {
      expect(input.previous).toEqual({ ...wanted, zone_ids: [1] })
      usedAlternative = true
      return route.fulfill({
        json: { data: { ...result, criteria: input.previous, options: [arena] } },
      })
    }
    return route.fulfill({
      json: {
        data: {
          ...result,
          criteria: wanted,
          options: [],
          clarification: 'Вместимость зала «VIP» — 4 ПК. Для брони нужно 5.',
          alternative: {
            zone_id: 1,
            zone_name: 'Арена',
            starts_at: arena.starts_at,
            ends_at: arena.ends_at,
            total_price: arena.total_price,
          },
        },
      },
    })
  })
  await page.goto('/booking?picker=description', { waitUntil: 'domcontentloaded' })
  await page
    .getByLabel('Поиск по описанию', { exact: true })
    .fill('Пятеро в VIP в 20:00 на два часа')
  await page.getByRole('button', { name: 'Найти места' }).click()
  await expect(page.getByText('Вместимость зала «VIP» — 4 ПК. Для брони нужно 5.')).toBeVisible()
  await expect(page.getByText('Свободно в зале «Арена»')).toBeVisible()
  await page.getByRole('button', { name: 'Показать места в этом зале' }).click()
  await expect(page.getByRole('list', { name: 'Варианты бронирования' })).toContainText('PC-05')
  expect(usedAlternative).toBe(true)
})

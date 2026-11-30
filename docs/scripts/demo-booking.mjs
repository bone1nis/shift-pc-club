const moscow = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

export async function findDemoBookingSlot(context) {
  const catalog = await context.request.get('/api/club/catalog')
  if (!catalog.ok()) throw new Error(`Каталог недоступен: HTTP ${catalog.status()}`)
  const { zones, workstations } = (await catalog.json()).data
  const halfHour = 30 * 60_000
  const hour = 60 * 60_000
  const firstStart = Math.ceil((Date.now() + 5 * 24 * hour) / halfHour) * halfHour
  for (let offset = 0; offset < 24; offset += 1) {
    const startsAt = firstStart + offset * hour
    const response = await context.request.get('/api/booking/availability', {
      params: {
        starts_at: new Date(startsAt).toISOString(),
        ends_at: new Date(startsAt + 2 * hour).toISOString(),
      },
    })
    if (!response.ok()) throw new Error(`Доступность недоступна: HTTP ${response.status()}`)
    const { data } = await response.json()
    const free = new Set(data.filter((seat) => seat.available).map((seat) => seat.workstation_id))
    const zone = zones.find(
      (item) =>
        workstations.filter((seat) => seat.zone_id === item.id && free.has(seat.id)).length > 6,
    )
    if (zone) {
      const [date, time] = moscow.format(startsAt).split(' ')
      return { date, time, zone: zone.name }
    }
  }
  throw new Error('Не найдено двухчасовое окно с семью свободными ПК в одном зале.')
}

export async function recordDemoBooking(page, hand, slot, onCreated) {
  await hand.click(page.getByRole('button', { name: '2 ч', exact: true }))
  await hand.click(page.getByRole('button', { name: /Когда играем/ }))
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  const day = dialog.locator(`[data-date="${slot.date}"]`)
  for (let month = 0; month < 3 && !(await day.isVisible()); month += 1) {
    await hand.click(dialog.getByRole('button', { name: 'Следующий месяц' }), { quick: true })
  }
  await hand.click(day, { quick: true })
  await hand.click(dialog.getByRole('option', { name: slot.time, exact: true }), { quick: true })
  await page.keyboard.press('Escape')
  const zone = page.getByRole('tab').filter({ hasText: slot.zone })
  await hand.click(zone, { quick: true })
  await hand.scroll(320, 950)
  await hand.pause(900)
  await hand.click(page.getByRole('button', { name: 'Посмотреть характеристики и цены' }))
  await page.waitForURL((url) => url.pathname === '/booking/results')

  const results = page.getByRole('list', { name: 'Свободные компьютеры' })
  await results.waitFor()
  await hand.pause(1000)
  const pagination = page.getByRole('navigation', { name: 'Страницы результатов' })
  await hand.click(pagination.getByRole('button', { name: 'Вперёд' }))
  await page.waitForURL((url) => url.searchParams.get('page') === '2')
  await pagination.getByText(/Страница 2 из/).waitFor()
  await hand.pause(900)

  const name = (await results.getByRole('heading').first().textContent()).trim()
  const search = page.getByRole('searchbox', { name: 'Поиск ПК' })
  await hand.click(search, { quick: true })
  await search.pressSequentially(name, { delay: 80 })
  await hand.click(page.getByRole('button', { name: 'Найти', exact: true }))
  await page.waitForURL((url) => url.searchParams.get('q') === name)
  await hand.pause(650)
  await hand.click(results.getByRole('link', { name: `Подробнее о ${name}` }))
  await page.getByRole('heading', { name, level: 1 }).waitFor()
  await page.getByRole('heading', { name: 'Характеристики' }).waitFor()
  await hand.pause(1500)
  await hand.click(page.getByRole('button', { name: 'Добавить к брони' }))
  await hand.pause(1100)

  const [created] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/booking/bookings') && response.request().method() === 'POST',
    ),
    hand.click(page.getByRole('button', { name: 'Подтвердить бронь' })),
  ])
  if (created.status() !== 201) throw new Error(`Бронь не создана: HTTP ${created.status()}`)
  const bookingId = (await created.json()).data.id
  onCreated(bookingId)
  await page.waitForURL(
    (url) => url.pathname === '/account' && url.searchParams.get('booked') === String(bookingId),
  )
  const booking = page.locator('.booking-card').filter({ hasText: `Бронь #${bookingId}` })
  await booking.scrollIntoViewIfNeeded()
  await hand.pause(1700)
}

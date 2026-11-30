/* global Buffer, sessionStorage, addEventListener, getComputedStyle, Image, performance, requestAnimationFrame, scrollY */
// Записывает демо-видео (webm, 1080p) на запущенном стенде.
// Запуск: node docs/scripts/demo-full.mjs [файл.webm] (по умолчанию docs/public/demo/demo.webm).
// Кадры берутся через CDP screencast (JPEG, высокое качество) и кодируются ffmpeg из Playwright (VP9).
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { findDemoBookingSlot, recordDemoBooking } from './demo-booking.mjs'

const base = process.env.E2E_BASE_URL ?? 'http://localhost:8088'
const outFile = process.argv[2] ?? 'docs/public/demo/demo.webm'
const FPS = Number(process.env.FPS ?? 60)
const DURATION = 120
const W = 1920
const H = 1080

const cache = join(homedir(), 'Library/Caches/ms-playwright')
const ffmpegDir = readdirSync(cache).find((d) => d.startsWith('ffmpeg-'))
const ffmpeg = process.env.FFMPEG ?? join(cache, ffmpegDir, 'ffmpeg-mac')

const browser = await chromium.launch()
const context = await browser.newContext({
  viewport: { width: W, height: H },
  baseURL: base,
  timezoneId: 'Europe/Moscow',
})
// Курсор в кадре: Playwright его не рисует, поэтому добавляем свой.
await context.addInitScript(() => {
  const add = () => {
    const c = document.createElement('div')
    c.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;width:26px;height:26px;left:0;top:0;transition:transform 40ms linear'
    c.innerHTML =
      '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M3 2l17 8-7 2-3 7z" fill="#fff" stroke="#000" stroke-width="1.5" stroke-linejoin="round"/></svg>'
    document.documentElement.appendChild(c)
    let last = { x: 0, y: 0 }
    try {
      last = JSON.parse(sessionStorage.getItem('demo-cursor') ?? 'null') ?? last
    } catch {
      /* sessionStorage недоступен — курсор просто начнёт с угла */
    }
    c.style.transform = `translate(${last.x}px,${last.y}px)`
    addEventListener(
      'mousemove',
      (e) => {
        c.style.transform = `translate(${e.clientX}px,${e.clientY}px)`
        try {
          sessionStorage.setItem('demo-cursor', JSON.stringify({ x: e.clientX, y: e.clientY }))
        } catch {
          /* sessionStorage недоступен — курсор просто начнёт с угла */
        }
      },
      true,
    )
  }
  if (document.documentElement) add()
  else addEventListener('DOMContentLoaded', add)
})

const page = await context.newPage()
const slot = await findDemoBookingSlot(context)
const frames = []
const cdp = await context.newCDPSession(page)
cdp.on('Page.screencastFrame', async (f) => {
  frames.push({ t: f.metadata.timestamp, buf: Buffer.from(f.data, 'base64') })
  await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
})
// Запись начинается только после полной загрузки страницы, чтобы в начале не было белого кадра.
await page.goto('/', { waitUntil: 'load' })
// Прогрев: ленивые картинки и фоны загружаем и декодируем заранее, иначе при появлении блока в кадре случаются подвисания.
await page.evaluate(async () => {
  const urls = new Set()
  for (const img of document.images) {
    img.loading = 'eager'
    urls.add(img.currentSrc || img.src)
  }
  for (const el of document.querySelectorAll('*')) {
    for (const m of getComputedStyle(el).backgroundImage.matchAll(/url\("?([^")]+)"?\)/g))
      urls.add(m[1])
  }
  await Promise.all(
    [...urls].map((u) => {
      const i = new Image()
      i.src = u
      return i.decode().catch(() => {})
    }),
  )
})
await page.waitForTimeout(1500)
await cdp.send('Page.startScreencast', {
  format: 'jpeg',
  quality: Number(process.env.JPEG_QUALITY ?? 85),
  maxWidth: W,
  maxHeight: H,
  everyNthFrame: 1,
})

const pause = (ms = 1200) => page.waitForTimeout(ms)
let pos = { x: W / 2, y: H / 2 }

async function moveTo(x, y) {
  // Курсор двигаем по времени (≈60 событий/с с плавным разгоном), а не пачкой событий сразу: иначе в кадре он «телепортируется».
  const from = pos
  const dist = Math.hypot(x - from.x, y - from.y)
  const steps = Math.max(12, Math.min(60, Math.round(dist / 18)))
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
    await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e)
    await page.waitForTimeout(16)
  }
  pos = { x, y }
}
async function click(locator) {
  await locator.scrollIntoViewIfNeeded()
  await pause(500)
  const b = await locator.boundingBox()
  await moveTo(b.x + b.width / 2, b.y + b.height / 2)
  await pause(350)
  await page.mouse.click(pos.x, pos.y)
}
// Плавная прокрутка с ускорением и замедлением.
async function scroll(dy, ms = 2500) {
  await page.evaluate(
    ([dy, ms]) =>
      new Promise((resolve) => {
        const start = performance.now()
        let done = 0
        const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)
        const step = (now) => {
          const t = Math.min(1, (now - start) / ms)
          const target = dy * ease(t)
          window.scrollBy(0, target - done)
          done = target
          if (t < 1) requestAnimationFrame(step)
          else resolve()
        }
        requestAnimationFrame(step)
      }),
    [dy, ms],
  )
  await pause(600)
}
async function scrollTo(y, ms = 2500) {
  await scroll(y - (await page.evaluate(() => window.scrollY)), ms)
}
async function type(label, text, opts = {}) {
  const field = page.getByLabel(label, opts)
  await click(field)
  await field.pressSequentially(text, { delay: 70 })
}
async function login(admin) {
  await page.goto(admin ? '/admin/login' : '/auth?next=/booking', { waitUntil: 'domcontentloaded' })
  await page.locator('#email').waitFor()
  await pause(1500)
  await type('Электронная почта', admin ? 'admin@shift.local' : 'player@shift.local')
  await type('Пароль', 'ShiftDemo2026!', { exact: true })
  await pause(500)
  await click(page.getByRole('button', { name: admin ? /Начать смену/ : /Войти в SHIFT/ }))
  await page.waitForURL(admin ? /\/admin\/$/ : /\/booking$/)
  await pause(1800)
}

let bookingId
let sessionIds = []
try {
  // 1. Лендинг
  await pause(2500)
  // Листаем вниз по блокам, без возврата наверх: у каждого блока пауза, чтобы успели отыграть анимации появления.
  const blocks = await page.evaluate(() =>
    [...document.querySelectorAll('main section, footer')]
      .filter((el) => !el.parentElement.closest('section'))
      .map((el) => {
        const r = el.getBoundingClientRect()
        return { top: Math.round(r.top + scrollY), height: Math.round(r.height) }
      }),
  )
  for (const [i, b] of blocks.entries()) {
    if (i === 0) continue
    await scrollTo(b.top - 100, 1800)
    // Высокий блок не помещается в экран целиком: домотаем до его низа.
    if (b.height > H - 140) await scrollTo(b.top + b.height - H + 40, 1400)
    await pause(i === blocks.length - 1 ? 2500 : 1700)
  }
  await pause(1000)

  // 2. Игрок: вход и бронь
  console.log('Записываю бронирование')
  await login(false)
  await recordDemoBooking(page, { click, pause, scroll }, slot, (id) => {
    bookingId = id
  })
  await pause(2500)
  await scroll(600, 2200)
  await pause(1500)
  await scroll(-600, 1800)

  // 3. Администратор: заселение, смена, отчёты
  console.log('Записываю работу администратора')
  await context.clearCookies()
  await login(true)
  await scroll(500, 2000)
  await pause(1200)
  await scroll(-500, 1500)
  await click(page.getByRole('link', { name: 'Расписание', exact: true }).first())
  await pause(2500)
  const row = page
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: `#${bookingId}`, exact: true }) })
  const [checkIn] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith(`/bookings/${bookingId}/check-in`) &&
        response.request().method() === 'POST',
    ),
    click(row.getByRole('button', { name: 'Заселить', exact: true })),
  ])
  if (!checkIn.ok()) throw new Error(`Заселение не выполнено: HTTP ${checkIn.status()}`)
  sessionIds = (await checkIn.json()).data.map((session) => session.id)
  await pause(3000)
  await click(page.getByRole('link', { name: 'Смена', exact: true }).first())
  await pause(2500)
  await scroll(500, 2000)
  await pause(1500)
  await click(page.getByRole('link', { name: 'Отчёты', exact: true }).first())
  await pause(2500)
  await scroll(600, 2200)
  await pause(2500)
} finally {
  await cdp.send('Page.stopScreencast').catch(() => {})
  try {
    if (bookingId) {
      const actor = await context.request.get('/api/auth/me')
      if (!actor.ok() || (await actor.json()).data.role !== 'admin') {
        await context.clearCookies()
        await login(true)
      }
      const token = (await context.cookies(base)).find((cookie) => cookie.name === 'XSRF-TOKEN')
      const headers = {
        Origin: new URL(base).origin,
        'X-CSRF-TOKEN': decodeURIComponent(token.value),
      }
      const paths = sessionIds.length
        ? sessionIds.map((id) => `/api/booking/admin/sessions/${id}/end`)
        : [`/api/booking/admin/bookings/${bookingId}/cancel`]
      for (const path of paths) {
        const response = await context.request.post(path, { headers })
        if (!response.ok()) console.warn(`Очистка демо-брони: ${path}, HTTP ${response.status()}`)
      }
    }
  } catch (error) {
    console.warn(`Очистка демо-брони №${bookingId}: ${error.message}`)
  } finally {
    await browser.close()
  }
}

// Пересэмплируем запись в двухминутный ролик с постоянной частотой кадров.
console.log('Кодирую двухминутное видео')
mkdirSync(dirname(outFile), { recursive: true })
const ff = spawn(
  ffmpeg,
  [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'image2pipe',
    '-framerate',
    String(FPS),
    '-c:v',
    'mjpeg',
    '-i',
    'pipe:0',
    '-c:v',
    'libvpx-vp9',
    '-crf',
    process.env.CRF ?? '38',
    '-b:v',
    process.env.BITRATE ?? '0',
    '-pix_fmt',
    'yuv420p',
    '-row-mt',
    '1',
    '-cpu-used',
    process.env.VP9_CPU_USED ?? '4',
    outFile,
  ],
  { stdio: ['pipe', 'ignore', 'inherit'] },
)
const t0 = frames[0].t
const recorded = frames.at(-1).t - t0
const total = DURATION * FPS
let k = 0
for (let i = 0; i < total; i++) {
  const t = t0 + (i / total) * recorded
  while (k + 1 < frames.length && frames[k + 1].t <= t) k++
  if (!ff.stdin.write(frames[k].buf)) await new Promise((r) => ff.stdin.once('drain', r))
}
ff.stdin.end()
await new Promise((resolve, reject) => {
  ff.on('error', reject)
  ff.on('close', (code) => {
    if (code === 0) resolve()
    else reject(new Error(`ffmpeg завершился с кодом ${code}`))
  })
})
if (process.env.GAPS) {
  const gaps = []
  for (let i = 1; i < frames.length; i++) {
    const g = (frames[i].t - frames[i - 1].t) * 1000
    if (g > 60) gaps.push(`${(frames[i - 1].t - t0).toFixed(1)}s +${Math.round(g)}мс`)
  }
  console.log(`Пауз между кадрами >60 мс: ${gaps.length}\n${gaps.join('\n')}`)
}
const perSecond = {}
for (const f of frames) {
  const sec = Math.floor(f.t - t0)
  perSecond[sec] = (perSecond[sec] ?? 0) + 1
}
console.log('Максимум кадров в секунду от браузера:', Math.max(...Object.values(perSecond)))
console.log(`Готово: ${outFile} (${(total / FPS).toFixed(1)} с, ${frames.length} кадров)`)

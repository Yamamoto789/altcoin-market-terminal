import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'

// The Pages demo on a phone: native width, everything reachable by touch and
// nothing cut off at the right edge. Always offline: every exchange answer
// comes from here and no server is started.
//
//   node scripts/smoke-mobile.mjs [--dist demo-dist] [--shots <folder>]
const { values: args } = parseArgs({ options: { dist: { type: 'string', default: 'demo-dist' }, shots: { type: 'string' } } })
const dist = resolve(args.dist)
const base = 'https://yamamoto789.github.io/altcoin-market-terminal/'
const api = 'https://fapi.binance.com/fapi/v1/'
const ws = 'wss://fstream.binance.com/market/ws/!ticker@arr'
const step = 900000
// Long real names are what breaks narrow columns.
const names = ['BTCUSDT', 'ETHUSDT', '1000000MOGUSDT', 'FARTCOINUSDT', '1000PEPEUSDT', ...Array.from({ length: 15 }, (_, i) => `TEST${i}USDT`)]
const paths = { overview: 'overview', rotation: 'rotation', map: 'map', books: 'books', symbol: 'symbol/BTCUSDT', watchlist: 'watchlist', events: 'events' }
const navigation = {
  en: ['Overview', 'Rotation', 'Market Map', 'Order Books', 'Event History', 'Watchlist'],
  'zh-TW': ['總覽', '輪動', '市場地圖', '訂單簿', '事件歷史', '自選清單'],
  'zh-CN': ['总览', '轮动', '市场地图', '订单簿', '事件历史', '自选列表'],
}

function fixture(url, event) {
  const u = new URL(url)
  const now = Date.now()
  switch (u.pathname.split('/').at(-1)) {
    case 'time': return { serverTime: now }
    case 'exchangeInfo': return { symbols: names.map(symbol => ({
      symbol, baseAsset: symbol.slice(0, -4), contractType: 'PERPETUAL', quoteAsset: 'USDT', underlyingType: 'COIN', status: 'TRADING',
    })) }
    case '24hr': return names.map((symbol, i) => ({
      symbol, closeTime: now, lastPrice: symbol === 'BTCUSDT' ? '104250.5' : String(0.0123 * 3 ** (i % 9)), priceChangePercent: String(Math.sin(i * 1.7) * 14), quoteVolume: String(9.9e9 / (i + 1)),
    }))
    case 'klines': {
      const end = Number(u.searchParams.get('endTime'))
      const limit = Number(u.searchParams.get('limit'))
      const at = names.indexOf(u.searchParams.get('symbol'))
      return Array.from({ length: limit }, (_, i) => {
        const t = end + 1 - (limit - i) * step
        const since = i - (limit - 40)
        const c = event && since >= 0
          ? at === names.length - 1 ? 92 + since * 0.1 : at === names.length - 2 ? 75 - since * 0.1 : 70 + since * (0.2 + at * 0.02)
          : 100 + Math.sin(i / 9 + at) * 0.4
        return [t, String(c), String(c + 1), String(c - 1), String(c), String(10 + i % 7), t + step - 1, '1000', 10, '5', '500', '0']
      })
    }
    default: throw new Error('No fixture for ' + url)
  }
}

/** Runs in the page: what a reader could not see, tap or read. */
function audit() {
  const width = window.innerWidth
  const problems = []
  const name = el => `${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).slice(0, 60)} "${(el.textContent ?? '').trim().slice(0, 30)}"`
  const root = document.documentElement
  const main = document.getElementById('main')
  if (root.scrollWidth > width) problems.push(`the page scrolls sideways: ${root.scrollWidth} > ${width}`)
  if (main.scrollWidth > main.clientWidth + 1) problems.push(`main scrolls sideways: ${main.scrollWidth} > ${main.clientWidth}`)
  // Hidden on purpose, for screen readers only.
  const unseen = el => el.closest('.sr-only, [class*="compact:sr-only"]')
  // Overflow is fine inside a box that scrolls by itself. The page is not such a box.
  const local = el => {
    for (let box = el.parentElement; box && box !== main; box = box.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(box).overflowX) && box.scrollWidth > box.clientWidth) return true
    }
    return false
  }
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('svg') && el.tagName !== 'svg') continue
    if (!el.checkVisibility() || unseen(el)) continue
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    if ((rect.right > width + 1 || rect.left < -1) && !local(el)) problems.push(`off screen (${Math.round(rect.left)}…${Math.round(rect.right)} of ${width}): ${name(el)}`)
    // A box squeezed below its own text: the next block then covers the last line.
    const style = getComputedStyle(el)
    if (el.closest('#main') && style.overflowY !== 'auto' && style.display !== 'inline' && !el.closest('svg') && el.clientHeight && el.scrollHeight > el.clientHeight + 4) {
      problems.push(`${el.scrollHeight - el.clientHeight}px of text cut off below: ${name(el)}`)
    }
    // A name may end in an ellipsis. A figure may not.
    if (el.matches('td:not(:first-child, .l)') && el.scrollWidth > el.clientWidth && /^[+−$]?\d/.test(el.innerText.trim())) problems.push(`figure cut off: ${name(el)}`)
    const text = [...el.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.data.trim())
    const size = Number.parseFloat(style.fontSize)
    if (text && size < 10.5) problems.push(`${size}px text: ${name(el)}`)
    if (el.matches('button, input, select, nav a') && rect.height < 38) problems.push(`${Math.round(rect.height)}px touch target: ${name(el)}`)
    if (el.matches('input:not([type=checkbox], [type=radio]), select, textarea') && size < 16) problems.push(`iOS zooms into a ${size}px field: ${name(el)}`)
  }
  return problems
}

const browser = await chromium.launch({ channel: 'chrome' })
const errors = []
/** Every page is looked at before the run fails, so one report shows them all. */
const layout = {}
if (args.shots) await mkdir(args.shots, { recursive: true })

async function open(locale, screen, { mobile = true, timezoneId = 'UTC' } = {}) {
  const context = await browser.newContext({ viewport: screen, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1, timezoneId })
  const page = await context.newPage()
  const state = { event: false, blocked: false, books: false }
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url.startsWith(api) && !state.books) {
      return route.fulfill({ status: state.blocked ? 451 : 200, json: state.blocked ? {} : fixture(url, state.event), headers: { 'access-control-allow-origin': '*' } })
    }
    const file = url.slice(base.length).split(/[?#]/)[0] || 'index.html'
    if (url.startsWith(base) && /^(index\.html|assets\/[\w.-]+)$/.test(file)) return route.fulfill({ path: resolve(dist, file) })
    // The order books have their own venues and their own test. Here they stay offline.
    if (!state.books) errors.push('unexpected request: ' + url)
    return route.abort()
  })
  await page.routeWebSocket('**/*', client => {
    if (client.url() !== ws || state.blocked) return void client.close()
    client.send(JSON.stringify([{ e: '24hrTicker', s: 'BTCUSDT', C: Date.now(), c: '104250.5', P: '2.41', q: '9900000000' }]))
  })
  const go = async (name) => {
    state.books = name === 'books'
    await page.goto(`${base}?lang=${locale}#/${paths[name]}`)
    await page.locator('#main').waitFor()
    if (name !== 'symbol') await page.locator(`nav a.on[href$="#/${paths[name]}"]`).waitFor()
  }
  const ready = {
    overview: () => page.locator('#main table').first().waitFor(),
    rotation: () => page.locator('#main tbody').getByText(/TEST0/).first().waitFor(),
    map: () => state.event ? page.locator('#main .recharts-scatter').first().waitFor() : page.locator('#main a[href*="TEST0"]').waitFor(),
    symbol: () => page.locator('#main canvas').first().waitFor(),
    watchlist: () => page.locator('#main tbody button').first().waitFor(),
    events: () => page.locator(state.event ? '#main h3' : '#main p').first().waitFor(),
    books: () => page.locator('h1').waitFor(),
  }
  const check = async (label) => {
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(150)
    if (args.shots) await page.screenshot({ path: resolve(args.shots, `${label}.png`) })
    const problems = [...new Set(await page.evaluate(audit))]
    if (problems.length) layout[label] = problems.slice(0, 8)
  }
  return { page, state, go, ready, check, close: () => context.close() }
}

async function everyPage(view, label) {
  for (const name of Object.keys(paths)) {
    await view.go(name)
    await view.ready[name]()
    await view.check(`${label}-${name}`)
  }
}

/* ── one phone per language ────────────────────────────────────────── */
async function language(locale) {
  const screen = { width: 390, height: 664 }
  const view = await open(locale, screen)
  const { page, state } = view
  await view.go('overview')
  await page.locator('[data-tape="WS"]').waitFor()
  const regime = page.locator('[data-regime-v2]')
  await regime.waitFor()
  assert.equal(await regime.locator('button').count(), 4)
  for (const h of ['24h','4h','15m','1h']) {
    const tab = regime.locator('button').filter({ hasText: new RegExp('^'+h) })
    await tab.tap()
    assert.equal(await tab.getAttribute('aria-pressed'), 'true')
    assert.ok((await regime.innerText()).includes(h + ' · '))
  }
  // Fails if the viewport tag asks for a desktop width again.
  assert.equal(await page.evaluate(() => window.innerWidth), screen.width)

  const tabs = page.locator('nav a')
  assert.deepEqual(await tabs.evaluateAll(list => list.map(a => a.innerText.trim())), navigation[locale])
  for (const box of await tabs.evaluateAll(list => list.map(a => a.getBoundingClientRect().toJSON()))) {
    assert.ok(box.width >= 44 && box.height >= 44, `tab is ${box.width}×${box.height}`)
    assert.ok(box.left >= 0 && box.right <= screen.width + 0.5 && box.bottom <= screen.height + 0.5, 'every tab is on screen without scrolling')
  }
  for (const [i, path] of ['overview', 'rotation', 'map', 'books', 'events', 'watchlist'].entries()) {
    state.books = path === 'books'
    await tabs.nth(i).tap()
    await page.locator(`nav a[aria-current="page"][href$="#/${path}"]`).waitFor()
    assert.ok(await page.locator('h1').innerText(), 'the header names the page')
  }
  await everyPage(view, locale)

  // The symbol and the star stay in view while the figures scroll.
  await view.go('rotation')
  await view.ready.rotation()
  const scroller = page.locator('#main div:has(> table)')
  assert.ok(await scroller.evaluate(box => box.scrollWidth > box.clientWidth), 'the table scrolls in its own box')
  await scroller.evaluate(box => { box.scrollLeft = 200 })
  const row = page.locator('#main tbody tr').first()
  const [first, last] = [await row.locator('td').first().boundingBox(), await row.locator('td').last().boundingBox()]
  assert.ok(first.x >= 0 && first.x < 2, 'the symbol column is pinned')
  assert.ok(Math.abs(last.x + last.width - screen.width) <= 1, `the watchlist column is pinned, ends at ${last.x + last.width}`)
  const star = row.getByRole('button')
  const before = await star.innerText()
  await star.tap()
  await page.waitForFunction(old => document.querySelector('#main tbody tr button').innerText !== old, before)
  await page.getByRole('searchbox').fill('mog')
  assert.equal(await page.locator('#main tbody tr').count(), 1)

  const next = locale === 'zh-CN' ? 'zh-TW' : 'zh-CN'
  await page.locator(`button[data-locale="${next}"]`).tap()
  await page.waitForFunction(lang => document.documentElement.lang === lang, next)
  assert.deepEqual(await tabs.evaluateAll(list => list.map(a => a.innerText.trim())), navigation[next])
  assert.equal(new URL(page.url()).hash, '#/rotation')

  /* the same pages while an event is running */
  state.event = true
  await view.go('overview')
  await page.reload()
  await page.getByRole('note', { name: /Event Sample|事件樣本|事件样本/ }).waitFor()
  await regime.waitFor()
  assert.match(await page.locator('#main').innerText(), /94\.4% \(17\/18\)/)
  assert.doesNotMatch(await page.locator('#main').innerText(), /DELEVERAGING EVENT|去槓桿事件|去杠杆事件/i)
  await everyPage(view, `${locale}-event`)
  await view.go('events')
  await view.ready.events()
  await page.getByRole('button', { name: /^Fib \/ R/ }).tap()
  const study = page.locator('[data-fib-study]')
  await study.getByText('Fib 38.2%', {exact:true}).waitFor()
  await view.check(`${locale}-fib`)
  await study.locator('button.iv').nth(1).tap()
  await study.getByText('38.2% → 61.8%', {exact:true}).waitFor()
  await study.locator('button.iv').nth(2).tap()
  assert.equal(await study.locator('table').first().locator('tbody tr').count(),8)
  assert.equal(await study.locator('table').last().locator('tbody tr').count(),4)
  await study.locator('select').nth(2).selectOption('24')
  await study.locator('select').nth(3).selectOption('20')
  await view.check(`${locale}-fib-backtest`)

  await view.go('rotation')
  await view.ready.rotation()
  const sheet = page.locator('.inspector')
  assert.equal(await sheet.isVisible(), false, 'no sheet before a row is picked')
  await page.locator('#main tbody tr').nth(1).tap()
  await sheet.waitFor()
  await view.check(`${locale}-event-inspector`)
  const [panel, bar] = [await sheet.boundingBox(), await page.locator('nav').boundingBox()]
  assert.ok(panel.y > 0 && panel.y + panel.height <= bar.y + 1, 'the sheet stays above the tabs')
  await sheet.getByRole('button', { name: /^(Close|關閉|关闭)$/ }).tap()
  await sheet.waitFor({ state: 'hidden' })

  /* Binance refuses the visitor: the shell and the order books still open */
  state.blocked = true
  await view.go('overview')
  await page.reload()
  await page.getByRole('alert').first().waitFor()
  await view.check(`${locale}-blocked-overview`)
  state.books = true
  await tabs.nth(3).tap()
  await page.locator('nav a.on[href$="#/books"]').waitFor()
  assert.equal(await page.locator('h1').innerText().then(text => text.toLowerCase()), navigation[locale][3].toLowerCase())
  assert.equal(await page.getByRole('alert').filter({ hasText: '451' }).count(), 0, 'a Binance failure is not reported as one of the order books')
  await view.check(`${locale}-blocked-books`)
  await view.close()
}

/* ── other shapes, one language ────────────────────────────────────── */
const screens = { small: { width: 320, height: 568 }, large: { width: 440, height: 760 }, sideways: { width: 844, height: 340 }, tablet: { width: 820, height: 1100 } }
async function shape(name, screen) {
  const view = await open('en', screen)
  assert.equal(await view.go('overview').then(() => view.page.evaluate(() => window.innerWidth)), screen.width)
  await everyPage(view, name)
  view.state.event = true
  await view.go('overview')
  await view.page.reload()
  await view.page.getByRole('note', { name: 'Event Sample' }).waitFor()
  await everyPage(view, `${name}-event`)
  await view.close()
}

/* ── the desktop keeps its rail ────────────────────────────────────── */
async function desktop(width) {
  const view = await open('en', { width, height: 900 }, { mobile: false })
  await view.go('rotation')
  await view.ready.rotation()
  const rail = await view.page.locator('nav').boundingBox()
  assert.deepEqual([rail.x, rail.width], [0, 176])
  assert.ok(await view.page.locator('footer').isVisible())
  assert.ok(await view.page.locator('nav').getByRole('link', { name: 'Order Books' }).isVisible())
  if (args.shots) await view.page.screenshot({ path: resolve(args.shots, `desktop-${width}.png`) })
  await view.close()
}

// Exercise the event chart as well as the public chart used by BTC.
async function timeline(mobile) {
  const screen = mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }
  const view = await open('en', screen, { mobile, timezoneId: 'Australia/Sydney' })
  const { page } = view
  for (const symbol of ['BTCUSDT', 'FARTCOINUSDT']) {
    view.state.event = symbol !== 'BTCUSDT'
    const response = page.waitForResponse(r => r.url().startsWith(api + 'klines?symbol=' + symbol + '&'))
    // A hash-only navigation would keep the previous market fixture in memory.
    await page.goto(`${base}?lang=en&fixture=${symbol}#/symbol/${symbol}`)
    const rows = await (await response).json()
    const latest = new Date(rows.at(-1)[0]).toISOString()
    const stamp = page.locator('time[data-candle-time]')
    const chart = page.locator(`[role="img"][aria-label^="${symbol} 15m"]`)
    await chart.locator('canvas').first().waitFor()
    const fib = page.getByRole('button', { name: 'Fib', exact: true })
    if (view.state.event) {
      const markers = page.locator('.m-strip time')
      await markers.first().waitFor()
      const times = await markers.allTextContents()
      const levels = page.getByRole('region', { name: 'Structure & Levels' })
      const r = page.getByRole('button', { name: 'R', exact: true })
      const switchTo = button => mobile ? button.tap() : button.click()
      assert.equal(await r.getAttribute('aria-pressed'), 'true')
      const canvas = await chart.locator('canvas').first().elementHandle()
      await switchTo(fib)
      for (const pct of [23.6, 38.2, 50, 61.8, 78.6]) {
        assert.equal(await levels.getByText(`Fib ${pct}%`, { exact: true }).count(), 1)
      }
      assert.equal(await levels.getByText('R25', { exact: true }).count(), 0)
      assert.deepEqual(await markers.allTextContents(), times)
      await switchTo(r)
      assert.equal(await levels.getByText('R25', { exact: true }).count(), 1)
      assert.equal(await levels.getByText('Fib 38.2%', { exact: true }).count(), 0)
      assert.ok(await canvas.evaluate(el => el.isConnected), 'switching grids keeps the chart mounted')
      await switchTo(fib)
    } else {
      assert.equal(await fib.count(), 0, 'no Fib grid without event anchors')
    }
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await stamp.getAttribute('datetime'), latest)
    if (!mobile && view.state.event) await page.setViewportSize({ width: 1366, height: 720 })
    if (mobile) await chart.scrollIntoViewIfNeeded()
    await page.waitForFunction(() => {
      const host = document.querySelector('.m-chart [role="img"]')
      const frame = host.parentElement.getBoundingClientRect()
      const axis = host.querySelector('tr:last-child')?.getBoundingClientRect()
      const main = document.querySelector('#main').getBoundingClientRect()
      return axis?.height >= 28 && Math.abs(axis.bottom - frame.bottom) <= 2 &&
        axis.bottom <= main.bottom + 1 && frame.top >= main.top - 1
    })
    const box = await chart.boundingBox()
    const point = { x: box.x + box.width * 0.45, y: box.y + 100 }
    if (mobile) {
      const session = await page.context().newCDPSession(page)
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
      await page.waitForTimeout(500)
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await session.detach()
    } else {
      await page.mouse.move(point.x, point.y)
    }
    await page.waitForFunction(last => document.querySelector('[data-candle-time]').dateTime !== last, latest)
    const iso = await stamp.getAttribute('datetime')
    assert.ok(rows.some(row => row[0] === Date.parse(iso)), 'cursor time is a candle open')
    assert.equal(await stamp.innerText(), iso.slice(0, 16).replace('T', ' ') + ' UTC')
    if (!mobile) {
      await page.mouse.move(0, 0)
      await page.waitForFunction(last => document.querySelector('[data-candle-time]').dateTime === last, latest)
    }
  }
  await view.close()
}

// Each view has its own browser context, so a few can run side by side.
const jobs = [
  () => timeline(false), () => timeline(true),
  ...Object.keys(navigation).map(locale => () => language(locale)),
  ...Object.entries(screens).map(([name, screen]) => () => shape(name, screen)),
  ...[1280, 1440].map(width => () => desktop(width)),
]
try {
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await job()
  }))
  assert.deepEqual(layout, {})
  assert.deepEqual([...new Set(errors)], [])
  console.log('Mobile demo passed: 3 languages, 5 screens, quiet market, running event and blocked Binance')
} finally {
  await browser.close()
}

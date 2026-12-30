import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

// CI supplies deterministic exchange responses outside the app. Screenshots
// and --live always require a working public feed, never the test fixture.
const base = 'https://yamamoto789.github.io/altcoin-market-terminal/'
const capture = process.argv.includes('--screenshots')
const deployed = process.argv.includes('--published')
const live = capture || deployed || process.argv.includes('--live')
const errors = []
const api = 'https://fapi.binance.com/fapi/v1/'
const ws = 'wss://fstream.binance.com/market/ws/!ticker@arr'
const names = ['BTCUSDT', 'ETHUSDT', ...Array.from({ length: 12 }, (_, i) => 'TEST' + i + 'USDT')]
const step = 900000

function fixture(url, event) {
  const u = new URL(url)
  const now = Date.now()
  switch (u.pathname.split('/').at(-1)) {
    case 'time': return { serverTime: now }
    case 'exchangeInfo': return { symbols: names.map(symbol => ({
      symbol, baseAsset: symbol.slice(0,-4), contractType: 'PERPETUAL', quoteAsset: 'USDT', underlyingType: 'COIN', status: 'TRADING',
    })) }
    case 'ticker/24hr': case '24hr': return names.map(symbol => ({
      symbol, closeTime: now, lastPrice: '100', priceChangePercent: '1', quoteVolume: '999999',
    }))
    case 'klines': {
      const end = Number(u.searchParams.get('endTime'))
      assert.ok(end < now && (end + 1) % step === 0)
      const limit = Number(u.searchParams.get('limit'))
      return Array.from({ length: limit }, (_, i) => {
        const t = end + 1 - (limit - i) * step
        if (event && i >= limit - 40) {
          const symbol = u.searchParams.get('symbol')
          const since = i - (limit - 40)
          const c = symbol === 'TEST10USDT' ? 92 + since * 0.1 : symbol === 'TEST11USDT' ? 75 - since * 0.1 : 70 + since * 0.2
          return [t,String(c),String(c+1),String(c-1),String(c),'10',t+step-1,'1000',10,'5','500','0']
        }
        return [t,'100','101','99','100','10',t+step-1,'1000',10,'5','500','0']
      })
    }
    default: throw new Error(url)
  }
}

if (!deployed) assert.ok(!(await readdir('demo-dist/assets')).some(name => name.includes('mock-repository')))
const browser = await chromium.launch({ channel: 'chrome' })
try {
  if (capture) await mkdir('docs/screens', { recursive: true })
  for (const locale of ['en', 'zh-TW', 'zh-CN']) {
    const page = await browser.newPage({ viewport: { width: 1580, height: 1024 }, timezoneId: 'UTC' })
    page.setDefaultTimeout(live ? 45000 : 15000)
    page.on('pageerror', error => errors.push(error.message))
    let event = false
    let blocked = false
    let socket
    await page.route('**/*', route => {
      const url = route.request().url()
      if (url.startsWith(api)) {
        assert.equal(route.request().method(), 'GET')
        if (live) return route.continue()
        return route.fulfill({ status: blocked ? 451 : 200, json: blocked ? {} : fixture(url, event), headers: { 'access-control-allow-origin': '*' } })
      }
      const file = url.slice(base.length).split('?')[0] || 'index.html'
      if (!url.startsWith(base) || !/^(index\.html|assets\/[\w.-]+)$/.test(file)) {
        errors.push(url)
        return route.abort()
      }
      return deployed ? route.continue() : route.fulfill({ path: resolve('demo-dist', file) })
    })
    if (!live) await page.routeWebSocket('**/*', client => {
      assert.equal(client.url(), ws)
      socket = client
    })
    await page.goto(base + '?lang=' + locale + '#/overview')
    await page.locator('[data-price="BTCUSDT"]').waitFor()
    await page.locator('[data-tape]').filter({ hasText: /15m \d+ [A-Z]/ }).waitFor()
    if (!deployed) {
      const engine = existsSync('server/compute/market_browser.wasm') ? 'rust-wasm' : 'ts'
      assert.equal(await page.locator('html').getAttribute('data-compute-engine'), engine)
    }
    assert.match(await page.title(), /Altcoin Market Terminal$/)
    const overview = { en: /overview/i, 'zh-TW': /總覽/, 'zh-CN': /总览/ }
    await page.locator('nav a.on').filter({ hasText: overview[locale] }).first().waitFor()
    if (!live) {
      const send = (at, price) => socket.send(JSON.stringify([{ e: '24hrTicker', s: 'BTCUSDT', C: at, c: price, P: '2', q: '999999' }]))
      send(Date.now(), '105')
      await page.locator('[data-price="BTCUSDT"]').filter({ hasText: '105' }).waitFor()
      send(Date.now()-5000, '103')
      send(Date.now()+600000, '111')
      await socket.close()
      await page.locator('[data-tape="REST"]').waitFor()
      assert.match(await page.locator('[data-price="BTCUSDT"]').innerText(), /105/)
    } else {
      await page.locator('[data-tape="WS"]').waitFor()
      console.log(locale, await page.locator('[data-tape]').innerText())
    }
    for (const [name, path] of Object.entries({
      overview: 'overview', rotation: 'rotation', map: 'map', symbol: 'symbol/BTCUSDT', watchlist: 'watchlist', events: 'events',
    })) {
      await page.goto(base + '?lang=' + locale + '#/' + path)
      if (name === 'symbol') {
        if (!capture) await page.reload()
        await page.locator('[role="img"][aria-label^="BTCUSDT"] canvas').first().waitFor()
      } else {
        await page.locator(`nav a.on[href$="#/${path}"]`).waitFor()
        if (name === 'watchlist') await page.locator('tbody button').first().waitFor()
        if (!live && ['rotation','map'].includes(name)) await page.locator('main').getByText(/TEST0/).first().waitFor()
      }
      assert.equal(await page.locator('html').getAttribute('lang'), locale)
      assert.doesNotMatch(await page.locator('body').innerText(), /DEMO DATA|示範資料|EVT-2608-21A/)
      if (capture && !['watchlist', 'events'].includes(name)) {
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(1000)
        await page.screenshot({ path: `docs/screens/${locale}-${name}.png` })
      }
    }
    if (!live) {
      const next = locale === 'zh-CN' ? 'zh-TW' : 'zh-CN'
      await page.locator('button[data-locale="' + next + '"]').click()
      await page.waitForFunction(lang => document.documentElement.lang === lang, next)
      assert.equal(new URL(page.url()).searchParams.get('lang'), next)
      assert.equal(new URL(page.url()).hash, '#/events')
      assert.equal(await page.evaluate(() => localStorage.getItem('altcoin-market-terminal.locale')), next)
      // Exercise direct-feed event coverage separately from the no-event fixture.
      event = true
      await page.goto(base + '?lang=' + locale + '#/overview')
      const note = page.getByRole('note', { name: /Event Sample|事件樣本|事件样本/ })
      await note.waitFor()
      const text = await note.innerText()
      assert.match(text, /83\.3%/)
      assert.match(text, /resilient|抗跌/)
      assert.match(text, /structural low not confirmed|結構低點未確認|结构低点未确认/)
      if (locale === 'zh-TW' && existsSync('server/compute/market_browser.wasm')) {
        // Same production bundle and event, but the browser cannot run Wasm.
        await page.addInitScript(() => Object.defineProperty(globalThis, 'WebAssembly', { value: undefined }))
        await page.reload()
        await note.waitFor()
        assert.equal(await page.locator('html').getAttribute('data-compute-engine'), 'ts')
        assert.equal(await note.innerText(), text)
      }
      blocked = true
      await page.reload()
      await page.getByText(/Binance HTTP 451/).first().waitFor()
      assert.equal(await page.locator('[data-price]').count(), 0)
    }
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log('Trilingual demo passed:', live ? 'public Binance' : 'isolated CI, socket ordering, REST fallback and blocked access')
} finally {
  await browser.close()
}

// Route every request to an offline fixture or the built application.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const now = Date.now()
const operations = {
  computedAt: now,
  process: { startedAt: now - 60_000, uptimeMs: 60_000, pid: 10, nodeVersion: 'v26', memoryBytes: {}, shuttingDown: false },
  semantics: { countersResetOnRestart: true, containsCredentials: false, apiReadsTriggerExchangeRequests: false },
  snapshot: { operations: { compute: { engine: 'native', workerStarts: 1, lastBatch: {
    barsSent: 500, barsReused: 249500, sectionsComputed: 1, sectionsReused: 476,
  } } } },
  collection: { computeEngine: 'rust-wasm', ingestion: [
    { receivedFrames: 630, queuedFrames: 4, backpressureDrains: 1, deferredFrames: 3 },
    { receivedFrames: 420, queuedFrames: 3, backpressureDrains: 0, deferredFrames: 9 },
  ] },
  opportunities: { operations: { computeEngine: 'rust-wasm' } },
}
const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const [locale, title] of [['zh-TW', '計算引擎'], ['zh-CN', '计算引擎'], ['en', 'Compute Engines']]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(10000)
    let loseDepth = false, loseOrders = false
    const recording = { id: 'OKX:PERPETUAL:BTC-USDT-SWAP', first: now, last: now + 1200, firstId: 1, lastId: 4, unit: 'CONTRACTS' }
    const frames = [1, 2, 3, 4].map(id => ({ id, at: now + (id - 1) * 400, depth: id === 3 ? null : {
      knownAt: now, sequence: String(id), bids: [{ price: 7999 + id, quantity: 2 }], asks: [{ price: 8009 + id, quantity: 1 }],
    } }))
    const markets = ['tBTCF0:USTF0', 'tBTCUSD', 'BINANCE:BTCUSDT', 'BYBIT:BTCUSDT', 'HYPERLIQUID:BTC']
      .map(id => ({ ...recording, id, unit: id.startsWith('t') ? 'BITFINEX' : id.split(':')[0] }))
    const orderFrames = symbol => {
      const bid = { id: symbol === 'tBTCUSD' ? '246810' : '18446744073709551615', quantity: 7, price: 100, side: 'bid' }
      const second = { ...bid, id: '321', quantity: 1 }
      const ask = { ...bid, side: 'ask', id: '654', price: 101 }
      return frames.map(({ id, at }) => ({
        id, at, sequence: id === 3 ? null : id === 4 ? 1 : id, kind: id === 3 ? 'gap' : id === 2 ? 'update' : 'snapshot',
        change: id === 2 ? { ...bid, price: 0, quantity: 0 } : null,
        orders: id === 3 ? null : { bids: id === 1 ? [bid, second] : id === 2 ? [second] : [{ ...bid, id: '555' }], asks: [ask] },
      }))
    }
    await page.route('**/*', route => {
      const { pathname } = new URL(route.request().url())
      const respond = data => route.fulfill({ json: { data, computedAt: Date.now(), stale: false } })
      if (pathname === '/api/venues/history') return respond({ instruments: [recording], state: 'RECORDING', maxMiB: 256 })
      if (pathname === '/api/venues/l3/history') return respond({ instruments: markets, state: 'DISABLED', maxMiB: 256 })
      if (pathname === '/api/venues/replay' || pathname === '/api/venues/l3/replay') {
        const q = new URL(route.request().url()).searchParams
        const instrument = q.get('instrument')
        const rows = pathname.includes('/l3/') ? orderFrames(instrument) : frames
        let page = rows
        if (q.has('before')) page = rows.filter(f => f.id < Number(q.get('before'))).slice(-2)
        else if (q.has('after')) page = rows.filter(f => f.id > Number(q.get('after'))).slice(0, 2)
        else if (q.has('at')) page = rows.slice(rows.findLastIndex(f => f.at <= Number(q.get('at'))))
        else page = rows.slice(0, 2)
        return respond({ instrument, frames: page })
      }
      if (pathname === '/api/venues/l3') {
        const sources = ['BINANCE:BTCUSDT', 'BYBIT:BTCUSDT', 'OKX:BTC-USDT-SWAP', 'HYPERLIQUID:BTC'].map(symbol => {
          const [venue, market] = symbol.split(':')
          const node = venue === 'HYPERLIQUID'
          return { symbol, market, venue, source: node ? 'L4_NODE' : 'MBO_BRIDGE', state: 'DISCONNECTED',
            error: node ? 'NEEDS_NODE' : 'NEEDS_PROVIDER', orders: null }
        })
        const symbols = ['tBTCF0:USTF0', ...sources.map(s => s.symbol)]
        const selected = new URL(route.request().url()).searchParams.get('symbol')
        return respond({ symbols, sources, book: sources.find(s => s.symbol === selected) ?? {
        symbol: 'tBTCF0:USTF0', venue: 'BITFINEX', state: loseOrders ? 'DISCONNECTED' : 'LIVE',
        expiresAt: Date.now() + 30000, updatedAt: Date.now(), sequence: 17, engine: 'rust-wasm', checks: 3,
        orders: loseOrders ? null : { bids: [{ id: '18446744073709551615', price: 100, quantity: 2 },
          { id: '19', price: 100, quantity: 7 }], asks: [{ id: '20', price: 101, quantity: 1 }] },
      } })
      }
      if (pathname === '/api/venues/depth') {
        const instruments = [
          { id: 'OKX:PERPETUAL:BTC-USDT-SWAP', venue: 'OKX', symbol: 'BTC-USDT-SWAP', unit: 'CONTRACTS' },
          { id: 'BYBIT:PERPETUAL:BTCUSDT', venue: 'BYBIT', symbol: 'BTCUSDT', unit: 'BTC' },
        ]
        const selected = new URL(route.request().url()).searchParams.get('instrument') || instruments[0].id
        const mid = selected === instruments[0].id ? 12345 : 67890
        const side = direction => Array.from({ length: 20 }, (_, i) => ({ price: mid + direction * (i + 1), quantity: i + 1 }))
        const computedAt = Date.now()
        return route.fulfill({ json: { stale: false, computedAt, data: { instruments, selected,
          l2: { state: loseDepth ? 'SYNCING' : 'LIVE', source: 'WS_DELTA', engine: 'rust-wasm', resets: 0, staleAfterMs: 5000 },
          depth: loseDepth ? null : { knownAt: computedAt, sequence: '938', bids: side(-1), asks: side(1) },
        } } })
      }
      if (pathname === '/operations' || pathname === '/venues') return route.fulfill({ path: resolve('dist/index.html') })
      if (/^\/assets\/[\w.-]+$/.test(pathname)) return route.fulfill({ path: resolve('dist' + pathname) })
      if (pathname === '/api/system/operations') return route.fulfill({ json: operations })
      return route.fulfill({ status: 503, json: { error: { message: 'Offline fixture' } } })
    })
    await page.goto('https://terminal.invalid/operations?lang=' + locale)
    const grid = page.locator('.operations-grid')
    await grid.getByText('Rust · Node-API', { exact: true }).waitFor()
    assert.equal(await grid.getByText('Rust · Wasm', { exact: true }).count(), 2)
    const text = await grid.innerText()
    assert(text.toLowerCase().includes(title.toLowerCase()))
    assert(text.includes('249,500') && text.includes('1,050'))
    await page.goto('https://terminal.invalid/venues?lang=' + locale)
    await page.getByRole('button', { name: /^L2 (Order|訂|订)/ }).click()
    const book = page.getByRole('table', { name: /^L2 / })
    await book.getByText('12,344', { exact: true }).waitFor()
    assert.equal(await book.locator('tbody tr').count(), 20)
    assert.equal(await book.getByText('210', { exact: true }).count(), 2)
    await page.getByRole('combobox', { name: /Instrument|合約|合约/ }).selectOption('BYBIT:PERPETUAL:BTCUSDT')
    await book.getByText('67,891', { exact: true }).waitFor()
    assert.equal(await book.getByText('12,344', { exact: true }).count(), 0)
    loseDepth = true
    await page.getByText('SYNCING', { exact: true }).first().waitFor()
    assert.equal(await book.count(), 0)
    await page.getByRole('button', { name: /^L2 (Replay|回放)/ }).click()
    const replay = page.getByRole('table', { name: /Recorded L2|歷史 L2|历史 L2/ })
    await replay.getByText('8,000', { exact: true }).waitFor()
    const next = page.getByRole('button', { name: /Next|下一/ })
    const back = page.getByRole('button', { name: /Previous|上一/ })
    await next.click()
    await replay.getByText('8,001', { exact: true }).waitFor()
    await next.click()
    const gap = page.getByText(/Data gap|資料中斷|数据中断/)
    await gap.waitFor()
    assert.equal(await replay.count(), 0)
    await back.click()
    await replay.getByText('8,001', { exact: true }).waitFor()
    // Leave the transient gap visible long enough for the browser assertion
    // even on a busy CI runner.
    await page.getByRole('combobox', { name: /Speed|速度/ }).selectOption('0.5')
    await page.getByRole('button', { name: /^(Play|播放)$/ }).click()
    await gap.waitFor()
    await replay.getByText('8,003', { exact: true }).waitFor()
    await page.getByRole('slider').press('Home')
    await replay.getByText('8,000', { exact: true }).waitFor()
    await page.getByRole('combobox', { name: /Speed|速度/ }).selectOption('0.25')
    await page.getByRole('button', { name: /^(Play|播放)$/ }).click()
    await page.getByRole('button', { name: /^(Pause|暫停|暂停)$/ }).click()
    await page.getByRole('button', { name: /^L3 (Orders|逐)/ }).click()
    const orders = page.getByRole('table', { name: /^L3 / })
    await orders.getByText('18446744073709551615', { exact: true }).waitFor()
    assert.equal(await orders.getByText('100', { exact: true }).count(), 2)
    loseOrders = true
    await orders.waitFor({ state: 'detached' })
    for (const venue of ['BINANCE', 'BYBIT', 'OKX', 'HYPERLIQUID']) {
      const control = page.getByRole('button', { name: new RegExp(venue + '.*(Disconnected|未連線|未连接)') })
      await control.click()
      await page.getByText(venue + (venue === 'HYPERLIQUID' ? '_L4_WS_URL' : '_MBO_WS_URL'), { exact: true }).waitFor()
      assert.equal(await orders.count(), 0)
    }
    await page.getByRole('button', { name: /^L3 (Replay|回放)/ }).click()
    const historical = page.getByRole('table', { name: /Recorded L3|歷史 L3|历史 L3/ })
    const bigID = historical.getByText('18446744073709551615', { exact: true })
    await bigID.waitFor()
    assert.equal(await historical.locator('tbody tr').count(), 2)
    await next.click()
    await page.getByText(/18446744073709551615 · (Removed|已移除)/).waitFor()
    assert.equal(await bigID.count(), 0)
    await next.click()
    await gap.waitFor()
    assert.equal(await historical.count(), 0)
    await back.click()
    await historical.getByText('321', { exact: true }).waitFor()
    // Leave the transient gap visible long enough for the browser assertion
    // even on a busy CI runner.
    await page.getByRole('combobox', { name: /Speed|速度/ }).selectOption('0.5')
    await page.getByRole('button', { name: /^(Play|播放)$/ }).click()
    await gap.waitFor()
    await historical.getByText('555', { exact: true }).waitFor()
    await page.getByRole('slider').press('Home')
    await bigID.waitFor()
    await page.locator('input[name="utc"]').fill(new Date(now + 850).toISOString().slice(0, -1))
    await page.getByRole('button', { name: /^(Go|跳轉|跳转)$/ }).click()
    await gap.waitFor()
    await page.getByRole('combobox', { name: /Market|市場|市场/ }).selectOption('tBTCUSD')
    await historical.getByText('246810', { exact: true }).waitFor()
    for (const id of ['BINANCE:BTCUSDT', 'BYBIT:BTCUSDT', 'HYPERLIQUID:BTC']) {
      await page.getByRole('combobox', { name: /Market|市場|市场/ }).selectOption(id)
      await page.getByText(id.split(':')[0] + ' · ' + (id.startsWith('HYPER') ? 'l4Book' : 'MBO'), { exact: true }).waitFor()
      await bigID.waitFor()
    }
    await page.getByRole('combobox', { name: /Market|市場|市场/ }).selectOption('tBTCUSD')
    await historical.getByText('246810', { exact: true }).waitFor()
    assert.equal(await bigID.count(), 0)
    await page.getByRole('button', { name: /^(Play|播放)$/ }).click()
    await page.getByRole('button', { name: /^(Pause|暫停|暂停)$/ }).click()
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('Operations engines, incremental reuse and live L2, replay controls, page boundaries, gaps, L3 IDs, recording selection, removal, backward replay and invalidation passed in all three locales')
} finally {
  await browser.close()
}

import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { crc32 } from 'node:zlib'
import { chromium } from 'playwright-core'

const base = 'https://yamamoto789.github.io/altcoin-market-terminal/'
const published = process.argv.includes('--published')
const live = published || process.argv.includes('--live')
const capture = process.argv.includes('--capture')
const browser = await chromium.launch({ channel: 'chrome' })
const errors = []
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  if (process.argv.includes('--ts')) {
    await context.addInitScript(() => Object.defineProperty(globalThis, 'WebAssembly', { value: undefined }))
  }
  const page = await context.newPage()
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
  page.setDefaultTimeout(live ? 24000 : 7000)
  let reloading = false
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.href.startsWith(base)) {
      if (published) return route.continue()
      const file = url.pathname.slice(new URL(base).pathname.length) || 'index.html'
      if (/^(index\.html|assets\/[\w.-]+)$/.test(file)) return route.fulfill({ path: resolve('demo-dist',file) })
    }
    if (url.hostname === 'fapi.binance.com' && url.pathname.startsWith('/fapi/v1/')) {
      if (live) return route.continue()
      const headers = { 'access-control-allow-origin': '*' }
      if (url.pathname.endsWith('/depth')) return route.fulfill({ headers, json: { lastUpdateId: 100, E: Date.now(), bids: [['97341.1','1.3']], asks: [['97341.2','0.45']] } })
      // The book route must also work when the separate ticker is unavailable.
      return route.fulfill({ status: 451, headers, json: {} })
    }
    errors.push(url.origin + url.pathname)
    return route.abort()
  })
  const max = '18446744073709551615'
  if (!live) await context.routeWebSocket('**/*', ws => {
    if (capture) console.log('socket',ws.url())
    if (reloading) return
    const send = data => ws.send(JSON.stringify(data))
    ws.onMessage(raw => {
      if (raw === 'ping') return
      const sub = JSON.parse(raw)
      const now = Date.now()
      if (sub.event === 'conf') send({ ...sub, status: 'OK' })
      if (sub.event === 'subscribe') {
        send({ ...sub, event: 'subscribed', chanId: 7 })
        ws.send('[7,[[' + max + ',97341.1,1.4],[19,97341.1,2],[20,97341.2,-3]],1]')
        send([7,'cs',crc32('19:2:20:-3:' + max + ':1.4') | 0,2])
        for (let i=3; i<=140; i++) send([7,[19,97341.1,i],i])
        send([7,[19,0,1],141])
      }
      if (sub.method === 'SUBSCRIBE') {
        for (let i=0;i<84;i++) send({ data: { e:'depthUpdate',s:'BTCUSDT',E:now,u:101+i,U:100+i,pu:100+i,
          b:[['97341.1',String(i+1)]],a:[] } })
      }
      if (sub.args?.[0]?.channel === 'books') send({ arg:sub.args[0],action:'snapshot',
        data:[{ts:String(now),seqId:100,prevSeqId:-1,bids:[['101','2']],asks:[['102','3']]}] })
      if (sub.args?.[0] === 'orderbook.50.BTCUSDT') send({topic:sub.args[0],type:'snapshot',ts:now,
        data:{s:'BTCUSDT',u:210,seq:1234,b:[['103','4']],a:[['104','3']]}})
      if (sub.subscription?.type === 'l2Book') send({channel:'l2Book',data:{coin:'BTC',time:now,
        levels:[[{px:'105',sz:'1'}],[{px:'106',sz:'2'}]]}})
    })
  })
  const tabs = page.locator('.book-tabs button')
  const book = page.locator('.public-books')
  const table = book.locator('table')
  async function check(label, tab) {
    await page.locator('.book-tabs button:nth-child(' + (tab + 1) + ')[aria-pressed=true]').waitFor()
    await table.locator('tbody tr').first().waitFor().catch(async err => {
      console.error(await book.innerText({timeout:1000}), errors)
      throw err
    })
    const metrics = await page.evaluate(() => {
      const main = document.querySelector('#main'), section = document.querySelector('.public-books')
      const bounds = section.querySelector('table').getBoundingClientRect()
      return { width:innerWidth, content:main.scrollWidth, panel:section.scrollWidth, table:bounds.width, height:bounds.height }
    })
    assert(metrics.content <= metrics.width + 1 && metrics.table <= metrics.width + 1 && metrics.height > 0, JSON.stringify(metrics))
    if (capture) await page.screenshot({ path: '/private/tmp/amt-' + label + '.png' })
    console.log(label, metrics, await table.locator('tbody tr').count())
  }
  await page.goto(base + '?lang=zh-TW#/books')
  await page.locator('nav a[href$="#/books"]').waitFor()
  await check('depth', 0)
  if (!live) assert.match(await book.innerText(), /價差\s+0\.1(?!\d)/)
  if (!live) await book.getByText('84',{exact:true}).first().waitFor()
  for (const [id,bid] of [['OKX:PERPETUAL:BTC-USDT-SWAP','101'], ['BYBIT:PERPETUAL:BTCUSDT','103'], ['HYPERLIQUID:PERPETUAL:BTC','105']]) {
    await book.locator('select').first().selectOption(id)
    if (!live) await table.getByText(bid, {exact:true}).waitFor()
    await page.waitForFunction(id => document.querySelector('.public-books select')?.value === id, id)
    await check(id.split(':')[0], 0)
  }
  await tabs.nth(1).click()
  await check('orders', 1)
  if (!live) {
    await table.getByText(max, {exact:true}).waitFor()
    await book.getByText('CRC32 × 1').waitFor()
  }
  for (const id of ['BINANCE:BTCUSDT', 'OKX:BTC-USDT-SWAP', 'BYBIT:BTCUSDT', 'HYPERLIQUID:BTC']) {
    await book.locator('select').first().selectOption(id)
    await page.waitForFunction(id => document.querySelector('.public-books select')?.value === id, id)
    await book.getByText(id.startsWith('HYPERLIQUID') ? /需接入逐單節點/ : /需接入授權逐單行情/).waitFor()
    assert.equal(await table.count(), 0)
  }
  await tabs.nth(2).click()
  await check('l2replay', 2)
  if (!live) assert.match(await book.innerText(), /價差\s+0\.1(?!\d)/)
  const seek = book.getByRole('slider')
  await seek.press('End')
  await book.getByText('資料中斷',{exact:true}).waitFor()
  await book.getByText('上一筆',{exact:true}).click()
  await check('l2back', 2)
  await tabs.nth(3).click()
  await check('l3replay', 3)
  await seek.press('End')
  await book.getByText('資料中斷',{exact:true}).waitFor()
  await book.getByText('上一筆',{exact:true}).click()
  if (!live) await book.getByText(/19 · 已移除/).waitFor()
  await check('l3back', 3)
  if (!live) {
    reloading = true
    await page.reload()
    await check('persisted', 3)
    await book.getByText('保存在此裝置').waitFor()
    assert.doesNotMatch(await book.innerText(), /PAUSED/)
    assert.equal(await page.getByRole('alert').count(), 0)
    await table.getByText(max,{exact:true}).waitFor()
    await book.getByText('播放',{exact:true}).click()
    await book.getByText('資料中斷',{exact:true}).waitFor()
    await seek.press('Home')
    await page.setViewportSize({width:320,height:568})
    await check('small', 3)
    await page.setViewportSize({width:1440,height:900})
    await check('desktop', 3)
  }
  // A second tab and browsers without Web Locks must stay memory-only.
  if (!live) {
    const second = await context.newPage()
    await second.goto(base + '?lang=zh-TW#/books')
    await second.getByText('● 錄製中').waitFor({timeout:5000})
    await second.getByText('僅本分頁').waitFor({timeout:5000})
    await second.getByText('暫停錄製').click()
    await second.getByText('已暫停', {exact:true}).waitFor()
    await second.getByText('繼續錄製').click()
    await second.getByText('● 錄製中').waitFor()
    await second.close()
  }
  assert.deepEqual(errors, [])
} finally { await browser.close() }

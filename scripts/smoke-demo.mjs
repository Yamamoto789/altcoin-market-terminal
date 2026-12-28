import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

// Serve built assets in memory at a project subpath, with no backend or network.
const base = 'https://example.test/project/'
const capture = process.argv.includes('--screenshots')
const errors = []
const browser = await chromium.launch({ channel: 'chrome' })
try {
  if (capture) await mkdir('docs/screens', { recursive: true })
  for (const locale of ['en', 'zh-TW']) {
    const page = await browser.newPage({ viewport: { width: 1580, height: 1024 }, timezoneId: 'UTC' })
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await page.route('**/*', route => {
      const url = route.request().url()
      const file = url.slice(base.length).split('?')[0] || 'index.html'
      if (!url.startsWith(base) || !/^(index\.html|assets\/[\w.-]+)$/.test(file)) {
        errors.push(url)
        return route.abort()
      }
      return route.fulfill({ path: resolve('demo-dist', file) })
    })
    await page.routeWebSocket('**/*', socket => {
      errors.push(socket.url())
      void socket.close()
    })
    for (const [name, path] of Object.entries({
      overview: 'overview', rotation: 'rotation', map: 'map', symbol: 'symbol/ACEUSDT?from=rotation',
      watchlist: 'watchlist', events: 'events',
    })) {
      await page.goto(base + '?lang=' + locale + '#/' + path)
      await page.getByRole('note').filter({ hasText: locale === 'en' ? 'DEMO DATA' : '示範資料' }).first().waitFor()
      if (name !== 'symbol') await page.locator(`nav a.on[href$="#/${path}"]`).waitFor()
      if (name === 'symbol') {
        await page.reload()
        await page.locator('[role="img"][aria-label^="ACEUSDT"] canvas').first().waitFor()
      } else if (name === 'events') {
        await page.locator('tbody').getByText('EVT-2608-21A').first().waitFor()
      } else {
        await page.locator('main').getByText(/ACE(USDT)?$/).first().waitFor()
      }
      if (capture && !['watchlist', 'events'].includes(name)) {
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(1000) // let chart transitions settle
        await page.screenshot({ path: `docs/screens/${locale}-${name}.png` })
      }
    }
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log('Demo passed in English and Traditional Chinese, including chart teardown and deep-link reload.')
} finally {
  await browser.close()
}

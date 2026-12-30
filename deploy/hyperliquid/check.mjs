// From the terminal checkout, after forwarding port 8000 over SSH.
// No provider URLs, credentials, wallet addresses or orders are logged.
import { HyperliquidL4 } from '../../server/venues/hyperliquidL4.ts'

const coin = 'BTC'
const decoder = new HyperliquidL4(coin)
const socket = new WebSocket('ws://127.0.0.1:8000/ws')
let first, done = false
const timer = setTimeout(() => finish('No recent advancing BTC blocks within 45 seconds'), 45_000)
function finish(error) {
  if (done) return
  done = true
  clearTimeout(timer)
  if (error) {
    console.error(error)
    process.exitCode = 1
  }
  socket.close()
}
socket.onopen = () => socket.send(decoder.subscribe())
socket.onerror = () => finish('WebSocket unavailable')
socket.onclose = () => finish('Disconnected before verification')
socket.onmessage = ({ data }) => {
  if (done) return
  try {
    const event = decoder.accept(data)
    if (!event) return
    if (first === undefined) {
      first = event.sequence
      return
    }
    const block = JSON.parse(data).data.Updates
    if (!block || block.height <= first) return finish('Expected a later block')
    const age = Date.now() - block.time
    if (Math.abs(age) > 15_000) return finish('Node is behind or clocks differ by more than 15 seconds')
    console.log('BTC l4Book', { first, height: block.height, ageMs: age, orders: event.orders.length })
    finish()
  } catch {
    finish('Invalid l4Book frame')
  }
}

import { runBot } from './bot.js'
import { createFinemchiBridge } from './finemchi-worker.js'

const shutdown = new AbortController()
const stop = () => shutdown.abort()
const bridge = createFinemchiBridge(report)
process.on('message', message => { if (message === 'stop') stop(); else bridge.receive(message) })
process.once('disconnect', stop)
shutdown.signal.addEventListener('abort', () => {
  setTimeout(() => process.exit(1), 15000).unref()
}, { once: true })
if (!process.connected) stop()

function report(event, value) {
  if (process.connected) process.send({ event, value }, () => {})
}

try {
  const dashboard = process.env.BOT_DASHBOARD_RUN
  delete process.env.BOT_DASHBOARD_RUN
  await runBot(process.argv.slice(2), {
    signal: shutdown.signal, report, bridge, showTelegramLink: url => report('telegramLink', url),
    dashboard: dashboard ? JSON.parse(dashboard) : undefined,
    showWhatsApp: process.platform === 'win32' && process.env.WHATSAPP_HEADLESS !== '1'
  })
} catch (error) {
  if (!shutdown.signal.aborted) {
    if (error.cause?.code === 'EADDRINUSE') report('occupied')
    if (error.whatsAppState) report('whatsAppFailure', error.whatsAppState)
    process.exitCode = 1
  }
} finally {
  if (process.connected) process.disconnect()
}

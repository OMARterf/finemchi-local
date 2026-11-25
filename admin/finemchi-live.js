const telegramApp = window.Telegram?.WebApp

window.finemchi = {
  theme: telegramApp?.colorScheme,
  ready() {
    telegramApp?.ready()
    telegramApp?.expand()
  },
  setTheme(theme) {
    const color = theme === 'dark' ? '#111620' : '#fbfaf8'
    if (telegramApp?.isVersionAtLeast('6.9')) telegramApp.setHeaderColor(color)
    if (telegramApp?.isVersionAtLeast('6.1')) telegramApp.setBackgroundColor(color)
  },
  close() { telegramApp?.close() },
  openForm(url) {
    const link = new URL(url)
    link.hash = ':~:text=Envoyer&text=Submit'
    telegramApp.openLink(link.href)
  },
  async request(data) {
    const init = telegramApp?.initData
    if (!init) throw Error('Ouvre Finemchi avec le bouton reçu dans la discussion privée du bot Telegram.')
    const headers = { 'X-Telegram-Init-Data':init }
    if (data) headers['Content-Type'] = 'application/json'
    const response = await fetch('/api/finemchi', {
      method:data ? 'POST' : 'GET', headers, body:data ? JSON.stringify(data) : undefined,
      cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(10000)
    })
    const result = await response.json()
    if (!response.ok) {
      const error = Error(result)
      error.status = response.status
      throw error
    }
    return result
  }
}

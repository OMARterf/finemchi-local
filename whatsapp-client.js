import whatsapp from 'whatsapp-web.js'

export class WhatsAppClient extends whatsapp.Client {
  async initWebVersionCache() {
    // En 1.34.8, même le cache « none » lit la réponse HTML après la fermeture possible de Chrome.
    if (this.options.webVersionCache.type !== 'none') return super.initWebVersionCache()
  }
}

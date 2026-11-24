export function masterAlerts(send) {
  const interruptions = new Map()
  let delivery = Promise.resolve()

  function report({ id, period, event, at, attempt, issue, key, detail }) {
    const account = id === '@main' ? 'Compte principal' : id
    const eventKey = [id, period, event].join(':')
    let text, dedupeKey
    if ((event === 'retrying' && attempt >= 2) || event === 'intervention') {
      const since = interruptions.get(id) ?? at
      interruptions.set(id, since)
      dedupeKey = eventKey + ':' + since
      text = event === 'retrying' ? 'Écoute interrompue · ' + account + '\n\nReprise automatique en cours.' :
        'Intervention requise · ' + account + '\n\n' + (issue || 'Consulte le tableau de bord.')
    } else if (event === 'listening' && interruptions.has(id)) {
      dedupeKey = eventKey + ':' + interruptions.get(id)
      interruptions.delete(id)
      text = 'Retour en écoute · ' + account
    } else if (event === 'stopped') {
      dedupeKey = eventKey + ':' + at
      interruptions.delete(id)
      text = 'Écoute arrêtée manuellement · ' + account
    } else if (event === 'historyGap') {
      dedupeKey = eventKey + ':' + (key ?? detail?.checkpoint ?? '')
      text = detail?.previousPending ? 'Liens en attente d’une ancienne écoute · ' + account + '\n\nVérifie ces liens dans la discussion WhatsApp.' :
        'Historique WhatsApp incomplet · ' + account + '\n\nCertains liens peuvent manquer. Vérifie les discussions surveillées.'
    } else if (event === 'submissionUncertain') {
      dedupeKey = eventKey + ':' + (key ?? at)
      text = 'Envoi Google Forms à vérifier · ' + account + '\n\nVérifie dans Google Forms si la réponse a été enregistrée.'
    }
    if (!text) return
    delivery = delivery.then(() => send(text, dedupeKey)).catch(() => {
      console.error('Alerte au compte maître Telegram non envoyée.')
    })
  }

  return { report, settled: () => delivery }
}

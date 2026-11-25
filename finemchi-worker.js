import { randomUUID } from 'node:crypto'

export function createFinemchiBridge(report) {
  let active, groupHandler, groupSignal, groupBusy = false
  let groupWork = Promise.resolve()
  const queue = []
  const available = () => Boolean(groupHandler && !groupBusy && !active && !queue.length && !groupSignal?.aborted)
  const status = () => report('finemchiCanAddGroup', available())
  function next() {
    if (active || !queue.length) { status(); return }
    active = queue.shift()
    const { id, question, title } = active
    report('finemchiQuestion', { id, title, label:question.label, ...(question.notice && { notice:question.notice }), options:question.options ?? [],
      buttons:question.button ? [question.button] : question.buttons ?? [], required:Boolean(question.required),
      returnIndex:Boolean(question.returnIndex), selected:question.selected ?? [], type:question.type ?? '' })
    status()
  }
  function ask(question, title, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason)
      const job = { id:randomUUID(), question, title }
      const finish = (callback, value) => {
        signal?.removeEventListener('abort', abort)
        if (active === job) {
          active = undefined
          report('finemchiQuestion', null)
        } else {
          const index = queue.indexOf(job)
          if (index !== -1) queue.splice(index, 1)
        }
        callback(value)
        next()
      }
      const abort = () => finish(reject, signal.reason)
      job.resolve = value => finish(resolve, value)
      signal?.addEventListener('abort', abort, { once:true })
      queue.push(job)
      next()
    })
  }
  function answer(id, answer) {
    if (!active || active.id !== id) throw Error('Cette question a expiré.')
    if (typeof answer !== 'string') throw Error('Réponse invalide.')
    const q = active.question
    const text = answer.trim()
    let result
    if (q.type === 'whatsapp-chat' && text === '/annuler') result = null
    else if (['profile', 'destinations'].includes(q.type) && text === 'saved') result = text
    else if (['profile', 'destinations'].includes(q.type)) throw Error('Enregistre les modifications dans Finemchi.')
    else if (text === '/passer') {
      if (q.required || q.selected?.length) throw Error('Une réponse est nécessaire.')
      result = null
    }
    else if (q.button && text === q.button) result = true
    else if (q.buttons?.includes(text)) result = text
    else if (!q.button && !q.buttons?.length && q.options?.length && /^[1-9]\d*$/.test(text) && Number(text) <= q.options.length) {
      const index = Number(text) - 1
      result = q.returnIndex ? index : q.options[index]
    } else if (!q.button && !q.buttons?.length && !q.options?.length && text) result = text
    else throw Error('Réponse invalide.')
    active.resolve(result)
  }
  function groups(signal, handler) {
    groupSignal = signal
    groupHandler = handler
    status()
    return new Promise(resolve => {
      const close = () => { groupHandler = undefined; status(); void groupWork.finally(resolve) }
      if (signal.aborted) close()
      else signal.addEventListener('abort', close, { once:true })
    })
  }
  function addGroup() {
    if (!available()) throw Error('Impossible d’ajouter un groupe pour le moment.')
    groupBusy = true
    status()
    const signal = AbortSignal.any([groupSignal, AbortSignal.timeout(180000)])
    const handler = groupHandler
    groupWork = Promise.resolve().then(() => handler(signal)).finally(() => { groupBusy = false; status() }).catch(() => {})
  }
  function receive(message) {
    if (!message || !['finemchiAnswer', 'finemchiAddGroup'].includes(message.action)) return
    try {
      if (message.action === 'finemchiAnswer') answer(message.id, message.answer)
      else addGroup()
      report('finemchiAck', { requestId:message.requestId, ok:true })
    } catch (error) { report('finemchiAck', { requestId:message.requestId, ok:false, error:error.message }) }
  }
  return { ask, groups, receive }
}

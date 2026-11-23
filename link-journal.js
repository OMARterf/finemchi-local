import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'

export function createLinkJournal(directory) {
  const path = join(directory, '.sessions', 'link-catchup.json')
  let writes = Promise.resolve()

  async function read() {
    try {
      const journal = JSON.parse(await readFile(path, 'utf8'))
      if (journal.version !== 1 || !Array.isArray(journal.pending) || !Array.isArray(journal.completed)) {
        throw Error('Journal de rattrapage invalide.')
      }
      return journal
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  function update(change) {
    const result = writes.then(async () => {
      const next = change(await read())
      await mkdir(dirname(path), { recursive:true })
      const temporary = path + '.' + randomUUID() + '.tmp'
      try {
        await writeFile(temporary, JSON.stringify(next), { flag:'wx', mode:0o600 })
        await rename(temporary, path)
      } finally {
        await unlink(temporary).catch(() => {})
      }
      return next
    })
    writes = result.catch(() => {})
    return result
  }

  function active(journal, period) {
    if (journal?.id !== period) throw Error('Période de rattrapage inactive.')
    return journal
  }

  return {
    settled: () => writes,
    async begin({ period, startedAt, conversationId, mode, resume }) {
      if (!period || !Number.isSafeInteger(startedAt) || !conversationId || !mode) {
        throw Error('Période, discussion et mode requis pour le journal.')
      }
      let previousPendingCount = 0
      const journal = await update(journal => {
        if (!resume) {
          previousPendingCount = journal?.pending.length ?? 0
          return { version:1, id:period, conversationId, mode, startedAt, checkpoint:startedAt, pending:[], completed:[] }
        }
        const current = active(journal, period)
        if (current.startedAt !== startedAt || current.conversationId !== conversationId || current.mode !== mode) {
          throw Error('La reprise du journal ne correspond pas à la période active.')
        }
        // Les marqueurs Forms protègent les envois interrompus après la réservation.
        for (const item of current.pending) item.status = 'queued'
        return journal
      })
      return { ...journal, previousPendingCount }
    },
    async snapshot(period) {
      const journal = await read()
      return journal?.id === period ? journal : null
    },
    async observe(period, messages, checkpoint) {
      return update(journal => {
        const current = active(journal, period)
        const keys = new Set([
          ...current.pending.map(item => item.messageId + '\0' + item.url),
          ...current.completed
        ])
        for (const message of messages) {
          for (const url of message.urls) {
            const key = message.messageId + '\0' + url
            if (keys.has(key)) continue
            keys.add(key)
            current.pending.push({ messageId:message.messageId, url, observedAt:message.observedAt, status:'queued' })
          }
        }
        current.checkpoint = Math.max(current.checkpoint ?? 0, checkpoint)
        return journal
      })
    },
    async claim(period, messageId, url) {
      let claimed = false
      await update(journal => {
        const current = active(journal, period)
        const entry = current.pending.find(item => item.messageId === messageId && item.url === url)
        if (entry?.status === 'queued') {
          entry.status = 'claimed'
          claimed = true
        }
        return journal
      })
      return claimed
    },
    async release(period, messageId, url) {
      return update(journal => {
        const current = active(journal, period)
        const entry = current.pending.find(item => item.messageId === messageId && item.url === url)
        if (entry?.status === 'claimed') entry.status = 'queued'
        return journal
      })
    },
    async complete(period, messageId, url) {
      return update(journal => {
        const current = active(journal, period)
        current.pending = current.pending.filter(item => item.messageId !== messageId || item.url !== url)
        const key = messageId + '\0' + url
        current.completed.push(key)
        if (current.completed.length > 2000) current.completed.shift()
        return journal
      })
    }
  }
}

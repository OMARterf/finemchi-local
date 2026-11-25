import { randomUUID } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isChatId } from './profile.js'

const filename = directory => join(directory, '.dashboard-state.json')

export async function readDashboardState(directory) {
  try {
    const state = JSON.parse(await readFile(filename(directory), 'utf8'))
    const legacyGroup = isChatId(state.groupId) ? state.groupId : ''
    let groupIds = legacyGroup ? [legacyGroup] : []
    if (state.groupIds !== undefined) {
      const ids = state.groupIds
      groupIds = Array.isArray(ids) && ids.every(isChatId) && (!legacyGroup || ids[0] === legacyGroup) ? [...new Set(ids)] : []
    }
    return {
      enabled: state.enabled === true,
      intended: state.intended === true,
      allowReal: state.allowReal === true,
      mode: ['prefill', 'real', 'simulation'].includes(state.mode) ? state.mode : 'prefill',
      filling: ['auto', 'manual'].includes(state.filling) ? state.filling : '',
      groupId: groupIds[0] ?? '',
      groupIds,
      period: typeof state.period === 'string' ? state.period : '',
      startedAt: Number.isSafeInteger(state.startedAt) ? state.startedAt : 0
    }
  } catch (error) {
    if (error.code === 'ENOENT') return { enabled:false, intended:false, allowReal:false, mode:'prefill', filling:'', groupId:'', groupIds:[], period:'', startedAt:0 }
    throw error
  }
}

export async function writeDashboardState(directory, state) {
  const path = filename(directory)
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, JSON.stringify(state, null, 2) + '\n', { flag:'wx' })
    await rename(temp, path)
  } finally {
    await unlink(temp).catch(() => {})
  }
}

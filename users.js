import { constants } from 'node:fs'
import { copyFile, mkdir, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export function validUserId(user) {
  return typeof user === 'string' && /^[a-z0-9][a-z0-9_-]{0,39}$/.test(user)
    && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(user)
}

export function launchOptions(args) {
  if (args[0] === '--onboard') {
    if (args.length !== 2) throw Error('Indiquer un utilisateur : npm.cmd run user:add -- alice')
    return { ...launchOptions(['--user', args[1], '--remote', '--choose-filling']), onboard: true }
  }
  let user, mode
  let manual = false, remote = false, chooseFilling = false, prefill = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--user' && !user) {
      user = args[++i]
      if (!validUserId(user)) {
        throw Error('Donner un identifiant après --user, par exemple --user alice (minuscules, chiffres, - ou _).')
      }
    } else if (arg === '--prefill' && !prefill) {
      prefill = true
    } else if (arg === '--manual' && !manual) {
      manual = true
    } else if (arg === '--choose-filling' && !chooseFilling) {
      chooseFilling = true
    } else if (arg === '--remote' && !remote) {
      remote = true
    } else if (!mode && ['--groups', '--submit', '--google', '--telegram'].includes(arg)) {
      mode = arg
    } else {
      throw Error('Options invalides. Exemple : npm.cmd start -- --manual --user alice')
    }
  }
  if (manual && mode && mode !== '--submit') throw Error('--manual fonctionne en simulation ou avec --submit.')
  if (chooseFilling && (manual || (mode && mode !== '--submit'))) {
    throw Error('--choose-filling fonctionne en simulation ou avec --submit, sans --manual.')
  }
  if (remote && mode && mode !== '--submit') throw Error('--remote fonctionne en simulation ou avec --submit.')
  if (prefill && mode) throw Error('--prefill fonctionne sans --submit ni autre mode : aucun envoi automatique.')
  return { user, mode: mode ?? 'simulation', manual, remote, ...(chooseFilling && { chooseFilling }), ...(prefill && { prefill }) }
}

export async function listUsers() {
  try {
    const entries = await readdir('users', { withFileTypes: true })
    return entries.filter(entry => entry.isDirectory() && validUserId(entry.name))
      .map(entry => entry.name).sort()
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

export async function prepareUserDirectory(user, { createOnly = false } = {}) {
  let directory = resolve('.')
  if (user !== undefined) {
    if (!validUserId(user)) throw Error('Identifiant invalide. Exemple : alice (minuscules, chiffres, - ou _).')
    directory = resolve('users', user)
    await mkdir('users', { recursive: true })
    await mkdir(directory, { recursive: !createOnly })
  }
  try {
    await copyFile('profile.example.json', join(directory, 'profile.json'), constants.COPYFILE_EXCL)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  return directory
}

// Ce code tourne dans chaque nouveau document Chrome, y compris après une navigation.
function labelTab(prefix) {
  if (window !== window.top) return
  function update() {
    if (!document.title.startsWith(prefix)) document.title = prefix + document.title
  }
  document.addEventListener('DOMContentLoaded', () => {
    update()
    new MutationObserver(update).observe(document.head, { childList: true, subtree: true, characterData: true })
  }, { once: true })
}

export function tabScript(user, role) {
  return '(' + labelTab.toString() + ')(' + JSON.stringify('[' + user + ' · ' + role + '] ') + ')'
}

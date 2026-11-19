import { constants } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export function launchOptions(args) {
  let user, mode
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--user' && !user) {
      user = args[++i]
      if (!user || !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(user) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(user)) {
        throw Error('Donner un identifiant après --user, par exemple --user alice (minuscules, chiffres, - ou _).')
      }
    } else if (!mode && ['--groups', '--submit', '--google', '--telegram'].includes(arg)) {
      mode = arg
    } else {
      throw Error('Choisir au plus un mode (--groups, --google, --telegram ou --submit) et éventuellement --user alice.')
    }
  }
  return { user, mode: mode ?? 'simulation' }
}

export async function prepareUserDirectory(user) {
  const directory = resolve('users', user)
  await mkdir(directory, { recursive: true })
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

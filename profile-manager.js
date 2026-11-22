import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { listUsers, prepareUserDirectory } from './users.js'

export async function chooseProfile(ask, print) {
  const profiles = [undefined, ...await listUsers()]
  print('\nChoisis le compte à lancer en simulation')
  profiles.forEach((user, index) => print(`${index + 1}. ${user ?? 'Compte principal'}`))
  print('T. Configurer Telegram uniquement')
  let telegram = false
  while (true) {
    const choice = await ask(telegram ? 'Numéro du compte à lier à Telegram (Q pour quitter) : ' : 'Numéro, T ou Q pour quitter : ')
    if (choice === null || choice.toLowerCase() === 'q') return
    if (choice.toLowerCase() === 't') {
      telegram = true
      continue
    }
    const index = Number(choice) - 1
    if (!/^\d+$/.test(choice) || index < 0 || index >= profiles.length) {
      print('Choisis un numéro de la liste.')
      continue
    }
    const user = profiles[index]
    const directory = await prepareUserDirectory(user)
    const path = join(directory, 'profile.json')
    if (!(await lstat(path)).isFile()) throw Error('La fiche doit être un fichier ordinaire : ' + path)
    if (telegram) return { user, telegram:true }
    print(`Lancement pour ${user ?? 'Compte principal'}. Les questions arrivent sur Telegram.`)
    return { user }
  }
}

async function main() {
  const input = createInterface({ input: process.stdin, output: process.stdout })
  const lines = input[Symbol.asyncIterator]()
  let account
  try {
    account = await chooseProfile(async prompt => {
      process.stdout.write(prompt)
      const line = await lines.next()
      return line.done ? null : line.value.trim()
    }, console.log)
  } finally {
    input.close()
  }
  if (account) {
    const { runBot } = await import('./bot.js')
    if (account.telegram) {
      const args = ['--telegram']
      if (account.user) {
        args.push('--user', account.user)
      }
      await runBot(args)
    } else await runBot(account.user ? ['--onboard', account.user] : ['--remote', '--manual'])
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}

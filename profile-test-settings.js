import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizeProfileTestConfig } from './profile-test-flow.js'

const filename = directory => join(directory, '.sessions', 'profile-test.json')

export async function readProfileTestConfig(directory) {
  try { return normalizeProfileTestConfig(JSON.parse(await readFile(filename(directory), 'utf8'))) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

export async function writeProfileTestConfig(directory, config) {
  const path = filename(directory)
  const temp = path + '.' + randomUUID() + '.tmp'
  await mkdir(join(directory, '.sessions'), { recursive:true })
  try {
    await writeFile(temp, JSON.stringify(config, null, 2) + '\n', { flag:'wx' })
    await rename(temp, path)
  } finally {
    await unlink(temp).catch(() => {})
  }
}

export const emailTestInstructions = 'Configure l’expéditeur et la clé Resend dans .secrets/test-email.env.'

export async function readProfileTestEmail(root) {
  let contents = ''
  try { contents = await readFile(join(root, '.secrets', 'test-email.env'), 'utf8') }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  const value = name => process.env[name]?.trim() ||
    new RegExp('^' + name + '=([^\\r\\n]*)$', 'm').exec(contents.replace(/^\uFEFF/, ''))?.[1]?.trim()
  const apiKey = value('PROFILE_TEST_RESEND_API_KEY')
  const from = value('PROFILE_TEST_EMAIL_FROM')
  if (!/^re_[\w-]+$/.test(apiKey ?? '') || !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(from ?? '')) {
    throw Error(emailTestInstructions)
  }
  return { apiKey, from }
}

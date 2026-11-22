const el = id => document.getElementById(id)
const rows = new Map()
const pending = new Set()
let accounts = []
let selected
let live = false
let version = 0
const clock = new Intl.DateTimeFormat('fr', { hour:'2-digit', minute:'2-digit', second:'2-digit' })
const detail = el('detail')
el('close').onclick = () => detail.close()
const creation = el('create')
const form = el('create-form')
el('add').onclick = () => { el('create-error').textContent = ''; creation.showModal() }
el('dismiss').onclick = () => creation.close()
creation.onclose = () => { form.reset() }

async function post(path, data) {
  const response = await fetch(path, { method:'POST',
    headers:{ 'X-Admin-Action':'1', 'Content-Type':'application/json' }, body:JSON.stringify(data) })
  if (!response.ok) throw Error(await response.json())
}

form.onsubmit = async event => {
  event.preventDefault()
  const submit = form.querySelector('[type=submit]')
  submit.disabled = true
  el('create-error').textContent = ''
  const data = Object.fromEntries(new FormData(form))
  try {
    await post('/api/accounts', data)
    creation.close()
    el('notice').textContent = 'Compte ' + data.id + ' créé. Démarre-le pour copier son lien Telegram.'
    await refresh()
  } catch (error) { el('create-error').textContent = error.message }
  finally { submit.disabled = false }
}

function selectMode(label, choices) {
  const select = document.createElement('select')
  select.setAttribute('aria-label', label)
  for (const [value, text] of choices) select.add(new Option(text, value))
  return select
}

function node(tag, className, text) {
  const element = document.createElement(tag)
  element.className = className
  element.textContent = text
  return element
}

function invitationControls(name) {
  const box = node('div', 'invitation', '')
  const field = document.createElement('input')
  field.readOnly = true
  field.setAttribute('aria-label', 'Lien Telegram · ' + name)
  const copy = node('button', 'action', 'Copier le lien')
  copy.setAttribute('aria-label', 'Copier le lien Telegram · ' + name)
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(field.value)
      el('notice').textContent = 'Lien Telegram de ' + name + ' copié.'
    } catch {
      field.focus()
      field.select()
      el('notice').textContent = 'Lien sélectionné. Appuie sur Ctrl+C pour le copier.'
    }
  }
  box.append(field, copy)
  return box
}

function showDetail(account) {
  el('detail-title').textContent = account.name
  const details = new Set([account.state, account.connection, account.group, account.mode, account.filling])
  el('detail-state').textContent = [...details].filter(value => value && value !== '—').join(' · ')
  el('detail-issue').textContent = account.external ? 'Ce compte est piloté depuis un autre lancement.' : account.issue
  el('invite').hidden = !account.link
  el('invite-url').textContent = account.link || ''
  if (account.link) el('invite-url').href = account.link
  else el('invite-url').removeAttribute('href')
  el('empty').hidden = account.history.length > 0
  el('timeline').replaceChildren(...account.history.slice().reverse().map(event => {
    const entry = node('li', '', event.label)
    entry.append(node('span', 'time', clock.format(event.at)))
    return entry
  }))
}

function render() {
  el('add').disabled = !live
  el('total').textContent = accounts.length
  el('running').textContent = accounts.filter(a => a.active || a.external).length
  el('attention').textContent = accounts.filter(a => a.issue && !a.external).length
  for (const account of accounts) {
    let row = rows.get(account.id)
    if (!row) {
      row = el('rows').insertRow()
      for (let i = 0; i < 7; i++) row.insertCell()
      const name = node('button', 'name', account.name)
      name.onclick = () => {
        selected = account.id
        showDetail(accounts.find(a => a.id === selected))
        detail.showModal()
      }
      row.cells[0].append(name)
      row.cells[1].className = 'group'
      const mode = selectMode('Envoi · ' + account.name, [['simulation','Simulation'],['real','Envoi réel']])
      const filling = selectMode('Remplissage · ' + account.name, [['manual','Manuel'],['auto','Automatique (IA)']])
      mode.onchange = render
      row.cells[2].append(mode, node('span', '', 'Externe'))
      row.cells[3].append(filling, node('span', '', '—'))
      row.cells[4].append(node('span', 'state', ''), invitationControls(account.name))
      row.cells[6].append(node('button', 'action', ''))
      rows.set(account.id, row)
    }
    row.cells[1].textContent = account.group || 'À choisir'
    const mode = row.cells[2].firstChild
    const filling = row.cells[3].firstChild
    if (account.active) {
      mode.value = account.mode === 'Envoi réel' ? 'real' : 'simulation'
      filling.value = account.filling === 'Automatique' ? 'auto' : 'manual'
    } else if (row.dataset.active === 'true') mode.value = 'simulation'
    row.dataset.active = String(account.active)
    for (const select of [mode, filling]) {
      select.hidden = account.external
      select.nextSibling.hidden = !account.external
      select.disabled = !live || account.active || pending.has(account.id)
    }
    mode.className = mode.value === 'real' ? 'real' : ''
    const state = row.cells[4].firstChild
    state.textContent = account.state
    const invitation = state.nextElementSibling
    invitation.hidden = !live || !account.link
    const field = invitation.firstElementChild
    if (field.value !== (account.link || '')) field.value = account.link || ''
    state.className = 'state' + (account.issue ? ' warn' : account.active ? ' on' : '')
    const event = account.history.at(-1)
    row.cells[5].textContent = event?.label ?? '—'
    if (event) row.cells[5].append(node('span', 'time', clock.format(event.at)))
    const action = row.cells[6].firstChild
    const realStart = !account.active && !account.external && mode.value === 'real'
    action.textContent = account.active ? 'Arrêter' : realStart ? 'Démarrer en réel' : 'Démarrer'
    action.className = realStart ? 'action real' : 'action'
    action.setAttribute('aria-label', action.textContent + ' · ' + account.name)
    action.disabled = !live || pending.has(account.id) || account.stopping || account.external
    action.onclick = () => command(account, mode.value, filling.value)
    if (detail.open && selected === account.id) showDetail(account)
  }
  for (const [id, row] of rows) {
    if (!accounts.some(a => a.id === id)) {
      row.remove()
      rows.delete(id)
      if (detail.open && selected === id) detail.close()
    }
  }
}

async function refresh() {
  const request = ++version
  try {
    const response = await fetch('/api/accounts')
    if (!response.ok) throw Error()
    const data = await response.json()
    if (request !== version) return
    accounts = data
    live = true
    el('sync').textContent = 'Suivi en direct'
  } catch {
    if (request !== version) return
    live = false
    el('sync').textContent = 'Connexion perdue · données figées'
  }
  el('sync').dataset.live = String(live)
  render()
}

async function command(account, mode, filling) {
  pending.add(account.id)
  el('error').textContent = ''
  render()
  try {
    const action = account.active ? 'stop' : 'start'
    await post('/api/accounts/' + account.id + '/' + action, account.active ? {} : { mode, filling })
  } catch (error) {
    el('error').textContent = account.name + ' · ' + error.message
  } finally {
    await refresh()
    pending.delete(account.id)
    render()
  }
}

async function poll() {
  await refresh()
  setTimeout(poll, 1500)
}
poll()

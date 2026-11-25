(function () {
  const fields = [
    { key:'firstName', title:'Quel est ton prénom ?', label:'Prénom', autocomplete:'given-name' },
    { key:'lastName', title:'Quel est ton nom de famille ?', label:'Nom de famille', autocomplete:'family-name' },
    { key:'email', title:'Quelle est ton adresse e-mail ?', label:'Adresse e-mail', autocomplete:'email', inputmode:'email' },
    { key:'phone', title:'Quel est ton numéro de téléphone ?', label:'Numéro de téléphone', autocomplete:'tel', inputmode:'tel' },
    { key:'university', title:'Dans quelle université étudies-tu ?', label:'Université', hint:'Par exemple FMPR, UM6SS, UIR ou UIASS.' },
    { key:'year', title:'En quelle année étudies-tu ?', label:'Année d’études', choices:['1A', '2A', '3A', '4A', '5A', '6A', '7A'] },
    { key:'status', title:'Quel est ton statut de membre ?', label:'Statut de membre', choices:['Nouveau membre', 'Ancien membre'] }
  ]
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char])
  const hasText = value => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '').length > 0
  const valid = (field, value) => {
    if (!hasText(value) || value.length > 120) return false
    if (field.key === 'email') return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value) && value.toLowerCase() !== 'camille@example.org'
    return true
  }

  window.createProfileWizard = function ({ container, profile = {}, locked = false, onSave, onCancel }) {
    const draft = Object.fromEntries(fields.map(field => [field.key, String(profile[field.key] ?? '')]))
    const original = { ...draft }
    let step = 0
    let saving = false
    let destroyed = false
    let error = ''

    function focus() {
      container.querySelector('.profile-wizard h2')?.focus()
    }

    function render(update = {}) {
      if (destroyed) return
      if (typeof update.locked === 'boolean') locked = update.locked
      const field = fields[step]
      const choices = field.choices && [...field.choices]
      if (choices && original[field.key] && !choices.includes(original[field.key])) choices.push(original[field.key])
      const yearLabel = value => field.key === 'year' && /^[1-7]A$/.test(value) ? `${value[0]}${value[0] === '1' ? 're' : 'e'} année` : value
      container.innerHTML = `<section class="profile-wizard" aria-labelledby="wizard-title">
        <div class="wizard-inner">
          <header class="wizard-header"><span>TA FICHE ÉTUDIANT</span><button type="button" class="wizard-close" data-wizard="cancel" aria-label="Fermer la fiche">×</button></header>
          <div class="wizard-progress"><span>Étape ${step + 1} sur ${fields.length}</span><progress max="${fields.length}" value="${step + 1}" aria-label="Progression de la fiche"></progress></div>
          <form id="profile-wizard-form" novalidate>
            <div class="wizard-content"><h2 id="wizard-title" tabindex="-1">${field.title}</h2>
              <p class="wizard-hint">${field.hint || 'Ces informations servent à remplir tes prochains formulaires.'}</p>
              ${locked ? '<p class="wizard-locked" role="status">Arrête l’écoute pour modifier ta fiche.</p>' : ''}
              ${choices ? `<fieldset class="wizard-choices" ${locked || saving ? 'disabled' : ''}><legend>${field.label}</legend>${choices.map(value => `<label class="wizard-choice"><input type="radio" name="${field.key}" value="${escape(value)}" ${draft[field.key] === value ? 'checked' : ''}><span>${escape(yearLabel(value))}</span></label>`).join('')}</fieldset>` : `<label class="wizard-label" for="wizard-input">${field.label}</label><input id="wizard-input" class="wizard-input" name="${field.key}" value="${escape(draft[field.key])}" type="text" maxlength="120" ${field.autocomplete ? `autocomplete="${field.autocomplete}"` : ''} ${field.inputmode ? `inputmode="${field.inputmode}"` : ''} ${locked || saving ? 'disabled' : ''} aria-describedby="wizard-error">`}
              <p id="wizard-error" class="wizard-error" role="alert" tabindex="-1">${escape(error)}</p></div>
            <div class="wizard-actions">${step ? '<button type="button" class="wizard-back" data-wizard="back">Précédent</button>' : ''}<button class="wizard-next" type="submit" ${locked || saving ? 'disabled' : ''}>${saving ? 'Enregistrement…' : step === fields.length - 1 ? 'Enregistrer ma fiche' : 'Suivant'}</button></div>
          </form>
        </div>
      </section>`
      const form = container.querySelector('#profile-wizard-form')
      form.addEventListener('input', event => {
        if (event.target.name === field.key) draft[field.key] = event.target.value
        if (error) { error = ''; container.querySelector('#wizard-error').textContent = '' }
      })
      form.addEventListener('submit', async event => {
        event.preventDefault()
        if (locked || saving) return
        draft[field.key] = draft[field.key].trim()
        if (!valid(field, draft[field.key])) {
          error = field.key === 'email' ? 'Indique une adresse e-mail valide.' : 'Complète ce champ pour continuer.'
          render()
          container.querySelector(field.choices ? 'input:checked, .wizard-choice input' : '#wizard-input')?.focus()
          return
        }
        error = ''
        if (step < fields.length - 1) { step++; render(); focus(); return }
        saving = true
        render()
        try {
          await onSave({ ...draft })
        } catch (err) {
          error = err?.message || 'Impossible d’enregistrer ta fiche. Réessaie.'
        } finally {
          saving = false
          if (!destroyed && error) { render(); container.querySelector('#wizard-error')?.focus() }
        }
      })
      container.querySelector('[data-wizard="cancel"]').addEventListener('click', () => { if (!saving) onCancel?.() })
      container.querySelector('[data-wizard="back"]')?.addEventListener('click', () => { step--; error = ''; render(); focus() })
    }

    render()
    return { render, focus, destroy() { destroyed = true } }
  }
})()



import test from 'node:test'
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer'
import { resolve } from 'node:path'

test('le parcours conserve son brouillon, valide et enregistre la fiche une seule fois', async () => {
  const browser = await puppeteer.launch({ headless:true, channel:'chrome' })
  try {
    const page = await browser.newPage()
    await page.setContent('<main id="workflow"></main>')
    await page.addScriptTag({ path:resolve('admin/finemchi-demo/profile-wizard.js') })
    await page.evaluate(() => {
      window.calls = []
      window.wizard = window.createProfileWizard({ container:document.querySelector('#workflow'), profile:{ firstName:'Lina', lastName:'Test', email:'camille@example.org', phone:'123', university:'FMPR', year:'3A', status:'Ancien membre' }, onSave:values => { window.calls.push(values); return new Promise(resolve => { window.finishSave = resolve }) } })
    })
    await page.$eval('#wizard-input', input => { input.value = 'Nadia'; input.dispatchEvent(new Event('input', { bubbles:true })) })
    await page.evaluate(() => window.wizard.render({ profile:{ firstName:'Serveur' } }))
    assert.equal(await page.$eval('#wizard-input', input => input.value), 'Nadia')
    await page.click('.wizard-next')
    await page.click('.wizard-next')
    await page.click('.wizard-next')
    assert.match(await page.$eval('#wizard-error', el => el.textContent), /e-mail valide/)
    await page.$eval('#wizard-input', input => { input.value = 'nadia@example.com'; input.dispatchEvent(new Event('input', { bubbles:true })) })
    await page.click('.wizard-next')
    await page.click('.wizard-back')
    assert.equal(await page.$eval('#wizard-input', input => input.value), 'nadia@example.com')
    for (let i = 0; i < 5; i++) await page.click('.wizard-next')
    assert.equal(await page.evaluate(() => window.calls.length), 1)
    assert.equal(await page.$eval('.wizard-next', button => button.disabled), true)
    const values = await page.evaluate(() => window.calls[0])
    assert.deepEqual(values, { firstName:'Nadia', lastName:'Test', email:'nadia@example.com', phone:'123', university:'FMPR', year:'3A', status:'Ancien membre' })
    await page.evaluate(() => window.finishSave())
  } finally { await browser.close() }
})

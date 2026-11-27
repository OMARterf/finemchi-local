export default async function (page) {
  console.log(await page.evaluate(() => [...document.querySelectorAll('form [role=listitem]')].filter(i => i.getClientRects().length && /Upload 1 supported/.test(i.innerText))
    .map(i => i.querySelector('[role=heading]')?.innerText.replace(/\s*\*$/, '').trim() + ' → ' + (i.innerText.split('\n').filter(l => /\.pdf$/i.test(l.trim())).join(', ') || 'AUCUN FICHIER')).join('\n')))
}

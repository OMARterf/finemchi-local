// Planche de comparaison des personnages. On dessine la moitié gauche (12 px), on la retourne,
// puis contour et ombrage sont calculés : lumière en haut à gauche, ombre en bas à droite.

// Grosse tête (« chibi ») : options 1 et 2.
const CHIBI = [
  '............',
  '......hhhhhh',
  '....hhhhhhhh',
  '...hhhhhhhhh',
  '..hhhhhhhhhh',
  '..hhhhhhhhhh',
  '..hhssssshhh',
  '..hsssssssss',
  '..hsssssssss',
  '..hsseesssss',
  '..hsseesssss',
  '..ssssssssss',
  '...ssssssssm',
  '....ssssssss',
  '.....sssssss',
  '........ssss',
  '....wwwwwttt',
  '...wwwwwdttt',
  '..wwwwwwdttt',
  '..wwwwwwwdtt',
  '..wwwwwwwwdd',
  '..swwwwwwwww',
  '..swwwwwwwww',
  '...wwwwwwwww',
  '...wwwwwwwww',
  '......TTTT..',
  '......TTTT..',
  '.....ooooo..'
]
const CHIBI_EDITS = [
  [9, 5, 'i'], [9, 17, 'i'], [11, 3, 'r'], [11, 20, 'r'], // reflets des yeux, joues
  [20, 11, 'yy'], // pavillon du stéthoscope
  [19, 15, 'bb'], [20, 15, 'bb'], // badge
  ...[17, 18, 19, 20, 21, 22].flatMap(r => [[r, 4, 'W'], [r, 19, 'W']]) // bras
]

// Proportions plus grandes : option 3.
const TALL = [
  '............',
  '........hhhh',
  '......hhhhhh',
  '.....hhhhhhh',
  '.....hhhhhhh',
  '.....hhhhsss',
  '.....hssssss',
  '.....hsessss',
  '.....ssessss',
  '.....sssssss',
  '......sssssm',
  '.......sssss',
  '.........sss',
  '.....wwwwttt',
  '....wwwwwdtt',
  '...wwwwwwdtt',
  '...wwwwwwwdt',
  '...wwwwwwwdd',
  '...wwwwwwwww',
  '...wwwwwwwww',
  '...wwwwwwwww',
  '...swwwwwwww',
  '...swwwwwwww',
  '....wwwwwwww',
  '....wwwwwwww',
  '......TTTT..',
  '......TTTT..',
  '......TTTT..',
  '......TTTT..',
  '.....ooooo..'
]
const TALL_EDITS = [
  [17, 11, 'yy'],
  [16, 15, 'bb'], [17, 15, 'bb'],
  ...[16, 17, 18, 19, 20, 21, 22].flatMap(r => [[r, 5, 'W'], [r, 18, 'W']])
]

const SHADE = { h: 'j', s: 'S', w: 'W', t: 'T', T: 'U' }
const LIGHT = { h: 'H', s: 'L', t: 'Y' }
const SELOUT = { h: 'J', j: 'J', H: 'J', s: 'K', S: 'K', L: 'K', r: 'K', w: 'G', W: 'G', t: 'V', T: 'V', U: 'V', Y: 'V', o: 'k', d: 'k', y: 'G', b: 'k', e: 'k', i: 'k', m: 'K' }

function build (half, edits, { outline = 'black', light = false } = {}) {
  let g = half.map(row => [...row, ...[...row].reverse()])
  for (const [r, c, str] of edits) [...str].forEach((ch, i) => { g[r][c + i] = ch })
  g.push(Array(24).fill('.'))
  const filled = (x, y) => g[y]?.[x] !== undefined && g[y][x] !== '.'
  const out = g.map(row => [...row])
  g.forEach((row, y) => row.forEach((ch, x) => {
    if (ch === '.') {
      // Contour : toute case vide qui touche une case pleine.
      const n = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].find(([a, b]) => filled(a, b))
      if (n) out[y][x] = outline === 'black' ? 'k' : (SELOUT[g[n[1]][n[0]]] ?? 'k')
      return
    }
    if (SHADE[ch] && (!filled(x + 1, y) || !filled(x, y + 1) || x >= 17)) out[y][x] = SHADE[ch]
    else if (light && LIGHT[ch] && (!filled(x - 1, y) || !filled(x, y - 1))) out[y][x] = LIGHT[ch]
  }))
  return out
}

function svg (grid, scale) {
  let rects = ''
  grid.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      let end = x + 1
      while (row[end] === row[x]) end++
      if (row[x] !== '.') rects += `<rect class="${row[x]}" x="${x}" y="${y}" width="${end - x}" height="1"/>`
      x = end
    }
  })
  return `<svg viewBox="0 0 24 ${grid.length}" width="${24 * scale}" height="${grid.length * scale}" shape-rendering="crispEdges">${rects}</svg>`
}

const OLD = ['................', '......hhhh......', '.....hhhhhh.....', '....hhhhhhhh....', '....hssssssh....', '....sesssses....', '....ssssssss....', '.....ssmmss.....', '......ssss......', '...gwwttttwwg...', '..gwwdttttdwwg..', '..gwwwdttdwwwg..', '..sgwwwddwwwgs..', '...gggggggggg...', '....ttt..ttt....', '....kkk..kkk....']
const old = OLD.map(r => ('....' + r + '....').replace(/g/g, 'W').split(''))

const OPTIONS = [
  ['1 · Chibi, contour noir', 'Grosse tête, yeux brillants, joues roses, contour noir net et une ombre à droite. Le plus lisible en petit, le plus « mignon ».', build(CHIBI, CHIBI_EDITS)],
  ['2 · Chibi, style 16 bits', 'Même silhouette, mais le contour prend une teinte plus sombre de chaque couleur, avec des reflets en haut à gauche. Plus doux et plus « jeu rétro ».', build(CHIBI, CHIBI_EDITS, { outline: 'color', light: true })],
  ['3 · Proportions plus grandes', 'Tête plus petite, corps plus long, contour noir. Plus sérieux, plus proche d\'un personnage de jeu de rôle ; un peu moins lisible à petite taille.', build(TALL, TALL_EDITS)]
]

document.getElementById('options').innerHTML = OPTIONS.map(([title, text, grid]) => `<section class="opt-card">
  <h2>${title}</h2><p>${text}</p>
  <div class="big">${svg(grid, 8)}</div>
  <div class="sizes"><figure>${svg(grid, 3)}<figcaption>taille réelle (×3)</figcaption></figure><figure>${svg(old, 3)}<figcaption>actuel</figcaption></figure></div>
</section>`).join('')

document.querySelector('.bar').addEventListener('click', event => {
  const t = event.target.closest('[data-t]')?.dataset.t
  if (!t) return
  document.body.dataset.theme = t
  document.querySelectorAll('[data-t]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.t === t)))
})

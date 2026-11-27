// Touche pixel de la maquette : personnage d'état (style chibi 16 bits), logo tapé.
// Aucun lien avec le moteur : app.js appelle seulement window.pixel.mascot(état).
//
// Méthode : on dessine des aplats (une lettre = une couleur, « . » = vide), puis build() ajoute
// le contour coloré (teinte sombre de la couleur voisine), l'ombre en bas à droite et les reflets en haut à gauche.
// Les lignes s'écrivent en clair ou en « RLE » : '3. 12h 2s' = 3 vides, 12 cheveux, 2 peau.
;(() => {
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
  const W = 48
  const H = 32

  const rle = line => line.split(' ').map(t => t.slice(-1).repeat(Number(t.slice(0, -1)))).join('')
  const mirror = half => half.map(r => r + [...r].reverse().join(''))
  const flip = rows => rows.map(r => [...r].reverse().join(''))
  const put = (rows, edits) => {
    const out = [...rows]
    for (const [r, c, str] of edits) out[r] = [...out[r]].map((ch, i) => i >= c && i < c + str.length && str[i - c] !== '_' ? str[i - c] : ch).join('')
    return out
  }

  // ---------- Contour, ombre, reflets ----------
  const SHADE = { h: 'j', s: 'S', w: 'W', t: 'T', T: 'U', n: 'N', q: 'Q' }
  const LIGHT = { h: 'H', s: 'L', t: 'Y', r: 'l' }
  const SELOUT = { h: 'J', j: 'J', H: 'J', s: 'K', S: 'K', L: 'K', f: 'K', m: 'K', w: 'G', W: 'G', t: 'V', T: 'V', U: 'V', Y: 'V', u: 'K', p: 'G', n: 'Z', N: 'Z', q: 'Z', Q: 'Z', r: 'R', l: 'R' }
  function build (rows) {
    const g = [...rows.map(r => [...r]), Array(rows[0].length).fill('.')]
    const filled = (x, y) => g[y]?.[x] !== undefined && g[y][x] !== '.'
    const right = Math.round(rows[0].length * 0.7)
    return g.map((row, y) => row.map((ch, x) => {
      if (ch === '.') {
        const n = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].find(([a, b]) => filled(a, b))
        return n ? SELOUT[g[n[1]][n[0]]] ?? 'k' : '.'
      }
      // Ombre sur les bords bas/droit ; tout le tiers droit pour cheveux et vêtements (pas la peau : ça couperait le visage).
      if (SHADE[ch] && (!filled(x + 1, y) || !filled(x, y + 1) || (x >= right && ch !== 's'))) return SHADE[ch]
      if (LIGHT[ch] && (!filled(x - 1, y) || !filled(x, y - 1))) return LIGHT[ch]
      return ch
    }))
  }
  // Entoure les aplats d'une marge (pad colonnes, 1 ligne en haut) pour que le contour ait sa place.
  // Les retouches se donnent dans les coordonnées du dessin, colonnes négatives permises jusqu'à -pad.
  function sprite (rows, edits = [], pad = 1) {
    const bad = rows.findIndex(r => r.length !== rows[0].length)
    if (bad >= 0) throw Error(`pixel.js : la ligne ${bad} fait ${rows[bad].length} px au lieu de ${rows[0].length}`)
    const wide = ['.'.repeat(rows[0].length + pad * 2), ...rows.map(r => '.'.repeat(pad) + r + '.'.repeat(pad))]
    return { grid: build(put(wide, edits.map(([r, c, s]) => [r + 1, c + pad, s]))), pad }
  }
  const at = (sp, x, y) => ({ grid: sp.grid, x: x - sp.pad, y: y - 1 })
  const raw = (rows, x, y) => ({ grid: rows.map(r => [...r]), x, y })

  // ---------- Dessins du personnage (24 px de large) ----------
  const FRONT = mirror([
    '............', '......hhhhhh', '....hhhhhhhh', '...hhhhhhhhh', '..hhhhhhhhhh', '..hhhhhhhhhh',
    '..hhssssshhh', '..hsssssssss', '..hsssssssss', '..hsseesssss', '..hsseesssss', '..ssssssssss',
    '...ssssssssm', '....ssssssss', '.....sssssss', '........ssss',
    '....wwwwwttt', '...wwwwwdttt', '..wwwwwwdttt', '..wwwwwwwdtt', '..wwwwwwwwdd', '..swwwwwwwww',
    '..swwwwwwwww', '...wwwwwwwww', '...wwwwwwwww',
    '......TTTT..', '......TTTT..', '.....ooooo..'
  ])
  const arms = c => [17, 18, 19, 20, 21, 22].map(r => [r, c, 'W'])
  const FRONT_DETAILS = [[9, 5, 'i'], [9, 17, 'i'], [11, 3, 'f'], [11, 20, 'f'], [20, 11, 'yy'], [19, 15, 'bb'], [20, 15, 'bb'], ...arms(4), ...arms(19)]
  const STAND = put(FRONT, FRONT_DETAILS)

  const HEAD_34 = ['24.', '7. 12h 5.', '5. 16h 3.', '4. 18h 2.', '3. 20h 1.', '3. 20h 1.', '3. 6h 5s 4h 5s 1.', '3. 4h 16s 1.', '3. 3h 17s 1.',
    '2. 1s 2h 6s 2e 5s 2e 3s 1.', '2. 1s 2h 6s 2e 5s 2e 3s 1.', '3. 2h 5s 1f 9s 1f 2s 1.', '4. 1h 10s 2m 5s 2.', '5. 16s 3.', '7. 13s 4.', '10. 7s 7.']
  const TORSO_34 = ['5. 6w 5t 3w 5.', '4. 7w 1d 4t 1d 3w 4.', '3. 9w 1d 4t 1d 3w 3.', '3. 10w 1d 2t 1d 4w 3.', '3. 11w 2y 5w 3.', '3. 1s 15w 1s 4.', '3. 1s 15w 1s 4.', '4. 15w 5.', '4. 15w 5.']
  const HEAD_P = ['24.', '8. 9h 7.', '6. 13h 5.', '5. 15h 4.', '4. 17h 3.', '4. 17h 3.', '4. 13h 4s 3.', '4. 9h 9s 2.', '4. 8h 10s 2.',
    '4. 5h 1s 2h 6s 2e 1s 3.', '4. 5h 1s 2h 6s 2e 2s 2.', '4. 7h 9s 1f 1s 2.', '5. 5h 9s 2m 3.', '6. 3h 11s 4.', '8. 1h 10s 5.', '10. 5s 9.']
  const TORSO_P = ['7. 4w 3t 10.', '6. 6w 2t 1d 9.', '6. 7w 1t 1d 9.', '6. 8w 1y 9.', '6. 8w 1d 9.', '6. 3w 1W 3w 1s 10.', '6. 3w 1W 4w 10.', '6. 8w 10.', '6. 8w 10.']
  const HEAD_34B = ['24.', '6. 12h 6.', '4. 16h 4.', '3. 18h 3.', '2. 20h 2.', '2. 20h 2.', '2. 20h 2.', '2. 20h 2.', '2. 20h 2.',
    '2. 19h 1s 2.', '2. 19h 2s 1.', '2. 19h 1s 2.', '3. 18h 3.', '4. 16h 4.', '6. 12h 6.', '8. 8s 8.']
  const TORSO_34B = ['5. 12w 7.', '4. 14w 6.', '3. 16w 5.', '3. 16w 5.', '3. 16w 5.', '3. 16w 1s 4.', '3. 16w 1s 4.', '4. 14w 6.', '4. 14w 6.']
  const BACK = mirror([
    '............', '......hhhhhh', '....hhhhhhhh', '...hhhhhhhhh', '..hhhhhhhhhh', '..hhhhhhhhhh', '..hhhhhhhhhh', '..hhhhhhhhhh',
    '..hhhhhhhhhh', '.shhhhhhhhhh', '.shhhhhhhhhh', '..hhhhhhhhhh', '...hhhhhhhhh', '....hhhhhhhh', '......hhhhhh', '........ssss',
    '....wwwwwwww', '...wwwwwwwww', '..wwwwwwwwww', '..wwwwwwwwww', '..wwwwwwwwww', '..swwwwwwwww', '..swwwwwwwww', '...wwwwwwwww', '...wwwwwwwww'
  ])
  const seam = (c, from = 17) => Array.from({ length: 25 - from }, (_, i) => [from + i, c, 'W'])

  // Assis : buste (lignes 0-24) + jambes vues sous l'angle voulu (lignes 25-27).
  const SEATED = {
    front: [...STAND.slice(0, 25), ...['5. 5T 4. 5T 5.', '5. 5T 4. 5T 5.', '5. 5o 4. 5o 5.'].map(rle)],
    q34: put([...HEAD_34, ...TORSO_34, '6. 5T 2. 6T 5.', '6. 5T 2. 6T 5.', '6. 5o 2. 6o 5.'].map(rle), [[9, 11, 'i'], [9, 18, 'i']]),
    side: [...HEAD_P, ...TORSO_P, '8. 11T 5.', '16. 3T 5.', '15. 5o 4.'].map(rle),
    q34b: put([...HEAD_34B, ...TORSO_34B, '24.', '17. 3T 4.', '17. 4o 3.'].map(rle), seam(10)),
    back: put([...BACK, '.'.repeat(24), '.'.repeat(24), '.'.repeat(24)], [...seam(11, 18), ...seam(12, 18), ...arms(4), ...arms(19)])
  }

  // ---------- Chaise de bureau pivotante, sous chaque angle (lignes alignées sur le personnage assis) ----------
  const STEM = ['10. 4q 10.', '10. 4q 10.', '3. 18q 3.', '2. 2c 6. 4c 6. 2c 2.']
  const chair = (top, rows) => [...Array(top).fill('24.'), ...rows, ...STEM].map(rle)
  const CHAIRS = {
    front: chair(20, ['1. 3n 16. 3n 1.', '1. 2n 18. 2n 1.', '1. 2n 18. 2n 1.', '1. 2n 18. 2n 1.', '1. 22n 1.', '2. 20n 2.']),
    q34: chair(12, [...Array(12).fill('1. 4n 19.'), '1. 21n 2.', '2. 19n 3.']),
    side: [...Array(10).fill('24.'), ...Array(14).fill('2. 3n 19.'), '2. 18n 4.', '3. 16n 5.', '9. 3q 12.', '9. 3q 12.', '4. 13q 7.', '3. 2c 4. 2c 4. 2c 7.'].map(rle),
    q34b: chair(9, ['5. 15n 4.', ...Array(14).fill('4. 17n 3.'), '1. 21n 2.', '2. 19n 3.']),
    back: chair(9, ['4. 16n 4.', ...Array(14).fill('3. 18n 3.'), '1. 22n 1.', '2. 20n 2.'])
  }

  // ---------- Expressions et gestes (coordonnées du dessin de face) ----------
  const closed = [[9, 5, 'ss'], [9, 17, 'ss'], [10, 5, 'ee'], [10, 17, 'ee']]
  const lookRight = [[9, 5, 'sie'], [10, 5, 'see'], [9, 17, 'sie'], [10, 17, 'see']]
  const smile = [[12, 10, 'mmmm']]
  const frown = [[12, 11, 'mm'], [13, 10, 'm'], [13, 13, 'm']]
  const tear = [[11, 5, 'b'], [12, 5, 'b']]
  const noRightHand = [[21, 21, '.'], [22, 21, '.']]
  const armLeft = [[21, 2, '.'], [22, 2, '.'], [19, -4, 'swwwwwww'], [20, -4, 'swwwwwww']]
  const armRight = [...noRightHand, [19, 20, 'wwwwwwwsyy'], [20, 20, 'wwwwwwwsyy']]
  const handUp = [...noRightHand, [18, 20, 'ww'], [17, 21, 'ww'], [16, 21, 'ww'], [15, 22, 'ww'], [14, 22, 'ww'], [13, 22, 'ss'], [12, 22, 'ss']]
  const wave = [...handUp, [13, 22, '..'], [12, 22, '..'], [14, 23, 'w'], [13, 23, 'ss'], [12, 23, 'ss']]
  const run = [[25, 0, rle('4. 4T 8. 4T 4.')], [26, 0, rle('3. 4T 10. 4T 3.')], [27, 0, rle('2. 5o 10. 5o 2.')]]
  const clipboard = n => [[18, 7, 'uuuuuuuuuu'], ...[19, 20, 21, 22].map(r => [r, 7, 'uppppppppu']), [23, 7, 'uuuuuuuuuu'], [20, 9, 'x'.repeat(n + 1)], [21, 10 + n * 2, 'ss']]

  const memo = new Map()
  const me = (edits = [], y = 3) => {
    const key = JSON.stringify(edits)
    if (!memo.has(key)) memo.set(key, sprite(put(STAND, edits), [], 6))
    return at(memo.get(key), 10, y)
  }
  const HEART = sprite(['.rr.rr.', 'rrrrrrr', 'rrrrrrr', '.rrrrr.', '..rrr..', '...r...'])
  const HEART_SMALL = sprite(['.r.r.', 'rrrrr', '.rrr.', '..r..'])
  const f = (ms, ...layers) => ({ ms, layers })
  const dots = (c, ...xy) => xy.map(([x, y]) => raw([c], x, y))
  const Z = ['zzz', '.z.', 'zzz']
  const QUESTION = ['aaa', '..a', '.aa', '...', '.a.']
  const CROSS = ['X.X', '.X.', 'X.X']

  // Images ChatGPT affichées telles quelles : bandes d'images 48×32 (sprites/*.png, faites par le script de découpe).
  // Les convertir en grille de lettres abîmait le visage : ses pixels ne tombent sur aucune grille régulière.
  const strip = (src, n) => Array.from({ length: n }, (_, i) => ({ img: src, i, n }))
  // ?v= : à augmenter quand on refait une bande, sinon le navigateur garde l'ancienne image en cache.
  const SPIN = strip('sprites/tour-chaise.png?v=2', 16)
  // Planche « attente » (24 PNG de ChatGPT, reference/chatgpt/attente-24) :
  // 0 repos, 1 clin d'œil, 2-4 tire la chaise, 5-7 s'assoit, 8-10 se lève, 11 chaise partie (poussière),
  // 12-18 stéthoscope et cœur (14 petit, 15 grand, 16 petit, 17 éclat), 19-23 sourit, ferme longtemps les yeux, les rouvre.
  const A = strip('sprites/attente.png?v=2', 24)
  // Rechargement : course sur place, 8 images (4 et 8 = en l'air).
  const RUN = strip('sprites/recharge.png?v=1', 8)
  // Prêt : se tient droit, s'accroupit, saute bras levés (4 = en l'air), atterrit, pouce levé (8).
  const JOY = strip('sprites/pret.png?v=1', 8)
  // Remplissage : écrit sur le bloc-notes, 8 images en boucle.
  const WRITE = strip('sprites/remplissage.png?v=1', 8)
  // Questions : 0 debout, 1-2 lève la main, 3-7 main tout en haut qui fait signe.
  const HAND = strip('sprites/questions.png?v=1', 8)
  // Abandon : 0 triste, 1-2 ferme les yeux et baisse la tête, 3-6 une larme coule, 7 fin.
  const CRY = strip('sprites/abandon.png?v=1', 8)

  // ---------- Boucle d'attente (~35 s) : de longues pauses debout entre la chaise et le cœur, pour rester discret ----------
  // Deux tours complets : ça accélère puis ça ralentit (220 ms → 70 ms → 220 ms par image).
  const turnMs = Array.from({ length: SPIN.length * 2 }, (_, i) => Math.round(70 + 150 * (1 - Math.sin(Math.PI * i / (SPIN.length * 2 - 1)))))
  const swoosh = n => dots('z', ...(n % 2 ? [[6, 12], [6, 16], [37, 14]] : [[6, 14], [37, 12], [37, 16]]))
  const WAIT = [
    f(3000, A[0]), f(140, A[1]), f(2500, A[0]),
    f(300, A[2]), f(300, A[3]), f(400, A[4]), f(250, A[5]), f(300, A[6]), f(400, A[7]),
    f(600, SPIN[0]),
    ...turnMs.map((ms, n) => f(ms, SPIN[(n + 1) % SPIN.length], ...swoosh(n))),
    f(900, SPIN[0]),
    f(400, A[7]), f(400, A[8]), f(250, A[9]), f(250, A[10]), f(400, A[11]),
    f(3000, A[0]), f(140, A[1]), f(1500, A[0]),
    f(400, A[12]), f(400, A[13]),
    ...[0, 1, 2].flatMap(() => [f(300, A[14]), f(150, A[15]), f(250, A[16])]),
    f(500, A[17]), f(400, A[18]),
    f(300, A[19]), f(1500, A[20]), f(150, A[21]), f(1200, A[22]), f(300, A[23]),
    f(2000, A[0])
  ]

  // loop = tourne tant que l'état dure ; sinon joue « plays » fois puis s'arrête sur la dernière image.
  const STATES = {
    idle: { plays: 3, frames: [f(1300, A[0]), f(140, A[1]), f(0, A[0])] },
    wait: { loop: true, frames: WAIT },
    reload: { loop: true, frames: RUN.map(img => f(110, img)) },
    fill: { loop: true, frames: WRITE.map(img => f(140, img)) },
    ask: { plays: 1, frames: [f(300, HAND[0]), f(150, HAND[1]), f(150, HAND[2]), ...[0, 1, 2].flatMap(() => [3, 4, 5, 6, 7].map(i => f(180, HAND[i], raw(QUESTION, 38, 1)))), f(0, HAND[3], raw(QUESTION, 38, 1))] },
    ready: { plays: 1, frames: [f(300, JOY[0]), f(200, JOY[1]), f(120, JOY[2]), f(260, JOY[3]), f(160, JOY[4]), f(200, JOY[5]), f(250, JOY[6]), f(0, JOY[7])] },
    sad: { plays: 1, frames: [f(600, CRY[0]), f(300, CRY[1]), f(500, CRY[2], raw(CROSS, 38, 2)), ...[3, 4, 5, 6].map(i => f(350, CRY[i], raw(CROSS, 38, 2))), f(0, CRY[7], raw(CROSS, 38, 2))] }
  }
  // Les « z » montent pendant la sieste de début d'attente : ajoutés à la première image debout.
  WAIT[0].layers.push(raw(Z, 36, 6))

  function svg ({ layers }) {
    const grid = Array.from({ length: H }, () => Array(W).fill('.'))
    let images = ''
    for (const { img, i, n } of layers.filter(layer => layer.img)) {
      images += `<svg width="${W}" height="${H}" viewBox="${i * W} 0 ${W} ${H}"><image href="${img}" width="${n * W}" height="${H}"/></svg>`
    }
    for (const { grid: g, x, y } of layers.filter(layer => !layer.img)) {
      g.forEach((row, r) => row.forEach((ch, c) => {
        const gx = x + c
        const gy = y + r
        if (ch !== '.' && gx >= 0 && gx < W && gy >= 0 && gy < H) grid[gy][gx] = ch
      }))
    }
    let rects = ''
    grid.forEach((row, y) => {
      for (let x = 0; x < W;) {
        let end = x + 1
        while (row[end] === row[x]) end++
        if (row[x] !== '.') rects += `<rect class="px-${row[x]}" x="${x}" y="${y}" width="${end - x}" height="1"/>`
        x = end
      }
    })
    return `<svg viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges" aria-hidden="true">${images}${rects}</svg>`
  }

  let current, timer
  function mascot (name) {
    const boxes = [...document.querySelectorAll('[data-mascot]')]
    if (!boxes.length || name === current || !STATES[name]) return
    const previous = current
    current = name
    clearTimeout(timer)
    const { loop, plays = 1, frames } = STATES[name]
    if (name === 'fill' && ['wait', 'reload'].includes(previous)) typeLogo()
    // Deux emplacements (marge gauche, barre du haut) : on dessine dans les deux, pour qu'un changement de vue n'en laisse pas un vide.
    const draw = frame => { const html = svg(frame); boxes.forEach(box => { box.dataset.state = name; box.innerHTML = html }) }
    if (still()) return draw(name === 'wait' ? frames[0] : frames.at(-1))
    let step = 0
    const last = loop ? Infinity : frames.length * plays - 1
    const play = () => {
      const frame = frames[step % frames.length]
      draw(frame)
      if (step++ >= last) return
      timer = setTimeout(play, frame.ms || 200)
    }
    play()
  }

  // ---------- Logo : le mot se tape quand le formulaire s'ouvre ----------
  function typeLogo () {
    const text = document.querySelector('.name')?.firstChild
    if (!text || text.nodeType !== 3 || still()) return
    const word = 'finemchi'
    let n = 0
    text.data = ''
    const t = setInterval(() => {
      text.data = word.slice(0, ++n)
      if (n >= word.length) clearInterval(t)
    }, 70)
  }

  // sheet(état) : toutes les images d'un état en SVG, pour les relire d'un coup (maquette seulement).
  // refs() : dessins de référence (grilles de lettres) pour l'export PNG de maquette-v2/reference/.
  const refs = () => ({
    'debout-face': me().grid,
    ...Object.fromEntries(Object.entries(SEATED).map(([view, rows]) => [`assis-${view}`, sprite(rows).grid])),
    ...Object.fromEntries(Object.entries(CHAIRS).map(([view, rows]) => [`chaise-${view}`, sprite(rows).grid])),
    coeur: HEART.grid
  })
  // ---------- L'étudiante accoudée sur « Réglages actifs » (sprites/etudiante.png, 19 images 56 × 47) ----------
  // 0-3 attente (repos, clin d'œil, coude qui glisse, se rattrape), 4-6 regard (gauche, centre, droite),
  // 7-10 Manuel (crayon qui glisse et rattrapé), 11-14 Assisté (se penche trop, se rattrape), 15-18 IA (pose de robot, craque, sourit).
  const SW = 56
  const SH = 47
  const sf = (n, ms) => ({ n, ms })
  const STUDENT = {
    idle: [sf(0, 3200), sf(1, 160), sf(0, 2600), sf(2, 450), sf(3, 350), sf(0, 2400), sf(1, 160), sf(0, 120), sf(1, 160)],
    off: [sf(7, 500), sf(8, 260), sf(9, 400), sf(10, 900)],
    assisted: [sf(11, 300), sf(12, 280), sf(13, 420), sf(14, 700)],
    auto: [sf(15, 400), sf(16, 400), sf(17, 1200), sf(18, 900)]
  }
  const LOOK = { off: 4, assisted: 5, auto: 6 }
  const pose = n => `<svg viewBox="${n * SW} 0 ${SW} ${SH}" aria-hidden="true"><image href="sprites/etudiante.png?v=1" width="${19 * SW}" height="${SH}"/></svg>`
  let shown = 0
  let looking = null
  let studentTimer
  const paint = n => { shown = n; document.querySelectorAll('[data-student]').forEach(box => { box.innerHTML = pose(n) }) }
  // Joue une suite d'images ; la dernière d'une suite non bouclée rend la main à l'attente.
  function act (frames, loop) {
    clearTimeout(studentTimer)
    if (still()) return paint(looking ?? 0)
    let i = 0
    const next = () => {
      if (looking != null) return paint(looking)
      if (i === frames.length) return loop ? (i = 0, next()) : act(STUDENT.idle, true)
      const { n, ms } = frames[i++]
      paint(n)
      studentTimer = setTimeout(next, ms)
    }
    next()
  }
  // Appelé après chaque rendu de la colonne : redessine une case recréée, démarre l'attente la 1re fois.
  function student () {
    if (studentTimer === undefined) return act(STUDENT.idle, true)
    document.querySelectorAll('[data-student]:empty').forEach(box => { box.innerHTML = pose(shown) })
  }
  const modeButton = target => target.closest?.('[data-mode]')
  addEventListener('pointerover', ({ target }) => {
    const button = modeButton(target)
    if (!button || looking === LOOK[button.dataset.mode]) return
    looking = LOOK[button.dataset.mode]
    clearTimeout(studentTimer)
    paint(looking)
  })
  addEventListener('pointerout', ({ target, relatedTarget }) => {
    if (!modeButton(target) || modeButton(relatedTarget ?? document.body)) return
    looking = null
    act(STUDENT.idle, true)
  })
  addEventListener('click', ({ target }) => {
    const button = modeButton(target)
    if (!button) return
    looking = null
    act(STUDENT[button.dataset.mode] ?? STUDENT.idle, false)
  })

  window.pixel = { mascot, typeLogo, student, sheet: name => STATES[name].frames.map(svg), refs }
})()

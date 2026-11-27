# Prompt pour générer les animations du personnage (ChatGPT)

Joindre à chaque demande : `planche-personnage-x8.png` (et `debout-face-x8.png`).
Une demande = une planche = une animation. Garder la même conversation pour que le personnage reste identique.

## Prompt de base (à coller tel quel, puis compléter la dernière partie)

```
Tu es un pixel artist. Je joins la référence de mon personnage : un étudiant en médecine en style chibi 16 bits
(grosse tête, cheveux bruns, blouse blanche, tenue verte, stéthoscope gris, badge bleu sur la poitrine).
Les vues de la planche jointe sont, de gauche à droite : debout de face, assis de face, assis de trois-quarts,
assis de profil, assis de trois-quarts dos, assis de dos.

Crée une PLANCHE D'ANIMATION (sprite sheet) de ce même personnage, en respectant strictement ces règles :
- Exactement le même personnage que la référence : mêmes proportions, mêmes couleurs, même coiffure, mêmes vêtements.
- Pixel art pur : aucune anti-crénelure, aucun flou, aucun dégradé, aucun effet de lumière doux.
- Chaque image fait 48 × 32 pixels d'origine ; le personnage fait environ 24 px de large et 30 px de haut,
  posé en bas de la case, toujours au même endroit d'une image à l'autre (pas de décalage involontaire).
- Agrandis toute la planche à l'échelle ×8 exactement (1 pixel = un carré de 8 × 8), en plus proche voisin.
- Contour de chaque forme dans une teinte plus sombre de sa propre couleur (pas de contour noir uniforme).
- Lumière venant d'en haut à gauche : 2 à 3 tons par couleur, ombre en bas à droite.
- Palette limitée : uniquement les couleurs de la référence.
- Fond TRANSPARENT (PNG), sans sol, sans ombre portée, sans décor, sans texte, sans numéros.
- Toutes les images sur UNE SEULE LIGNE, de gauche à droite dans l'ordre de l'animation, cases de même taille,
  sans espace entre les cases.

Animation à dessiner :
[NOM] — [N] images :
1. ...
2. ...
```

## Animations à demander (à coller dans « Animation à dessiner »)

**Repos — 3 images**
1. Debout de face, yeux ouverts. 2. Yeux mi-clos. 3. Yeux fermés.

**Invitation à programmer — 6 images** (il est à gauche d'un bouton, hors image)
1. Debout de face. 2. Tourne la tête vers la droite. 3. Tend le bras droit vers la droite, index pointé.
4. Bras tendu, petit sourire. 5. Lève la main et fait signe (main en haut). 6. Signe (main inclinée).

**Jeu avec le logo — 9 images** (le logo est à gauche, hors image)
1-4. Marche vers la gauche, de profil (cycle de marche : pied gauche devant, passage, pied droit devant, passage).
5. S'arrête, regarde vers la gauche. 6. Lève la main. 7. Tape vers la gauche (bras tendu).
8. Recul surpris (petit saut). 9. Rit, de face.

**Marche — 4 images**
Cycle de marche de profil, tourné vers la droite : contact pied gauche, passage, contact pied droit, passage.

**Tirer la chaise — 4 images**
Debout de face, il tend le bras gauche (vers la gauche de l'image) et tire une chaise de bureau grise à roulettes
(voir `chaise-side-x8.png`) qui arrive par la gauche : 1. bras tendu, pas de chaise. 2. la chaise entre à moitié.
3. la chaise est presque contre lui. 4. il la tient par le dossier.

**S'asseoir et se lever — 3 images**
1. Debout devant la chaise. 2. À moitié assis. 3. Assis de face (comme la 2e vue de la référence).

**Tour sur la chaise — 5 images** (je fais l'autre côté en miroir)
Assis sur la chaise de bureau, qui tourne avec lui : 1. face. 2. trois-quarts droite. 3. profil droit.
4. trois-quarts dos. 5. dos (on ne voit que le dossier et ses cheveux qui dépassent).

**Nuage de poussière — 3 images**
Petit nuage de poussière gris qui apparaît, grossit puis se dissipe (sans personnage, sans chaise).

**Stéthoscope — 2 images**
Debout de face, tourné vers la droite, bras droit tendu tenant le pavillon du stéthoscope vers la droite :
1. pavillon tendu. 2. pavillon un pixel plus loin (il appuie).

**Cœur — 2 images** (sans personnage)
Cœur rouge en pixel art avec reflet en haut à gauche : 1. grand (7 × 6 px). 2. petit (5 × 4 px).

**Rechargement — 4 images**
Course sur place, de face, l'air pressé (cycle de 4 images : jambes écartées, croisées, écartées, croisées).

**Remplissage — 4 images**
Debout de face, tient un bloc-notes marron devant lui et écrit vite avec un stylo : la main avance de gauche à droite.

**Questions — 4 images**
1. Lève la main droite. 2. Main tout en haut. 3. Fait signe, main inclinée à gauche. 4. Main inclinée à droite.

**Prêt — 4 images**
1. Accroupi, prêt à sauter. 2. Saut, bras levés. 3. En l'air, grand sourire. 4. Atterrissage, pouce levé.

**Abandon — 3 images**
1. Debout, tête basse. 2. Yeux fermés, bouche triste. 3. Une larme sur la joue.

## Ce que je fais ensuite avec les planches
Je découpe chaque planche, je remets les pixels sur la grille (×8 → ×1), je ramène les couleurs à la palette
de la maquette et je vérifie que le personnage ne bouge pas d'une image à l'autre. Les bulles (« ? », croix, « z »),
les étincelles et les gouttes restent dessinées en code.

## Avec gabarit (taille imposée) — 2026-11-26

ChatGPT ne respecte pas une taille écrite en pixels : la planche « debout » est sortie 25 % plus grande que le tour
sur la chaise. On lui donne donc `gabarit-debout-4x4.png` (1536 × 1024, grille 4 × 4) à remplir : cadres roses = tête,
ligne rose = pieds, pointillés verts = axe, cadre vert = pied de la chaise ; cases 12 et 13 = l'étalon assis, déjà dessiné.
Le convertisseur retire le rose (#ff00ff) et le vert (#00ff00). Prompt utilisé : voir la conversation du 2026-11-26.

## Planche unique « attente » (6 × 4) — 2026-11-26

Plusieurs animations sur la même planche, pour que ChatGPT garde le même personnage, la même taille et la même chaise.
Joindre `chatgpt/tour-chaise.webp` (le tour sur la chaise, réussi) comme référence. Prompt donné dans la conversation du 2026-11-26.

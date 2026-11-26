# Plan : fiabilité du moteur de remplissage

Origine : répétition sur un clone du formulaire d'échanges (26/11/2026). Quatre blocages ou trous constatés sur la page « Destinations ». Ce plan les traite par famille, pour couvrir aussi les autres endroits du code où le même défaut existe.

Périmètre : `local/` uniquement (`forms.js`, `ranked-destinations.js`, `exchange-fields.js`, `label-match.js`, `documents.js`, tests dans `local/test/`). Ne pas toucher la racine du dépôt ni `renderer/`.

Style : modules ES, deux espaces, guillemets simples, pas de point-virgule. Messages et noms de tests en français. Chaque famille ajoute au moins un test de régression qui échoue sans le correctif.

## Famille 1 : page lue avant d'être chargée

Constat : après **Suivant**, `prepareLocalForm` (forms.js, attente vers la ligne 590) reprend dès que le *premier* bloc de la page a changé. Les autres blocs peuvent encore se construire. Une question à choix sans options rendues passe pour `unsupported`, et la ligne `if (question.required) throw … 'Question à remplir manuellement'` arrête tout. Vu sur « Pays de destination (choix unique) ».

Même défaut ailleurs :
- première lecture après `page.goto(…, { waitUntil:'domcontentloaded' })` ;
- reprise (`resume`) ;
- relecture après une réponse qui révèle des champs.

Correctif attendu :
- Créer une fonction unique `settledState(page)` qui relit `inspect` jusqu'à ce que deux lectures à environ 250 ms d'écart aient la même `signature` et le même nombre de blocs, avec un plafond d'environ 4 s.
- L'utiliser à chaque entrée de section : après `goto`, après **Suivant**, et en reprise.
- Une question obligatoire `unsupported` n'arrête le remplissage qu'après une relecture stable qui la classe toujours `unsupported`.

Test : une page locale dont un bloc à choix reçoit ses options après 600 ms. Elle doit être remplie sans erreur.

## Famille 2 : clics qui échouent

Constat : `ElementHandle.click()` lève « Node is either not clickable or not an Element » quand l'option d'une liste Google est en cours d'animation, hors écran ou de taille nulle. Vu sur « Quelle est votre pays de 2eme choix ? » (option Espagne).

Même défaut à tous les clics Puppeteer de `forms.js` :
- ouverture et fermeture des listes dans `inspectPage` et `answerQuestion` ;
- cases à cocher ;
- options de liste et boutons radio ;
- bouton « Ajouter un fichier » ;
- bouton du sélecteur Google.

Correctif attendu :
- Créer une fonction unique `clickElement(handle)` : `scrollIntoView({ block:'center' })`, puis `handle.click()`.
- En cas d'échec « not clickable » ou de zone nulle : courte attente, puis clic DOM (`element.click()`), avec la suite `pointerdown/mousedown/pointerup/mouseup/click` si Google l'exige.
- Remplacer tous les `.click()` Puppeteer du fichier par cette fonction.
- Garder `verify` comme juge final : un clic de secours qui ne prend pas doit toujours finir en `LocalFormAnswerError`, jamais en succès silencieux.

Test : une liste dont l'option attendue a une taille nulle au premier essai, puis devient visible. Le choix doit être retenu.

## Famille 3 : bloc visé par sa position plutôt que par son identité

Constat : `answerQuestion`, `verify` et `inspectPage` retrouvent le bloc par `page.$$('[role=listitem]')[question.index]`. Si Google insère ou retire un bloc entre la lecture et l'écriture (bloc e-mail repris, section révélée, rendu tardif de la famille 1), la réponse part dans le **mauvais** bloc. Un e-mail a été trouvé dans la question « Pays » sans explication : c'est la piste la plus probable.

Correctif attendu :
- `inspect` pose déjà `data-finemchi-question` (le `token`). Retrouver le bloc **par ce token** dans les trois fonctions.
- Avant d'écrire, vérifier que l'intitulé du bloc est toujours celui de la question. Sinon : `LocalFormError('La question a changé pendant la préparation : …')`.
- Supprimer les recherches par index.

Test : une page où un bloc est inséré avant la question cible entre la lecture et l'écriture. La réponse doit aller dans le bon bloc, ou le moteur doit s'arrêter, mais jamais écrire ailleurs.

## Famille 4 : intitulés reconnus seulement sous une forme exacte

Constat :
- `rankedDestinationIndex` exige « pays » ou « country » et rate « Premier choix », « 1er choix », « 2em choix » (le suffixe « em » est absent).
- `matchSaved` n'accepte pour une destination unique que des intitulés exacts : « Pays de destination (choix unique) » est raté, parce que les parenthèses ne sont pas retirées.

Même défaut ailleurs : `committeeLabels`, `facultyLabels`, `yearLabel` et `programLabel` (exchange-fields.js) comparent `normalizeLabel` à des listes fermées. Les autres matchers n'utilisent pas `cleanLabel` (label-match.js), qui retire déjà parenthèses et formules de politesse.

Correctif attendu :
- Faire passer tous les matchers d'intitulé par `cleanLabel` avant comparaison. Garder `normalizeLabel` pour les valeurs.
- Rang :
  - accepter les suffixes `em`, `ème`, `°`, ainsi que « n°1 », « choix 1 », « vœu 1 » et « 1st/2nd preference » ;
  - quand l'intitulé contient un rang et « choix », « vœu », « preference » ou « choice » **sans** « pays », le traiter comme une destination classée seulement si au moins la moitié des options sont des pays reconnus par `countryKey`, sinon `undefined`.
- Destination unique : reconnaître « pays de destination », « destination souhaitée », « pays souhaité », « choix du pays » et « country », après `cleanLabel`.
- Ne pas élargir au point de confondre les intitulés piégés : « Pays où vous avez déjà effectué un échange » et « Nom et prénom du contact d'urgence » ne doivent **pas** être reconnus comme destination ou comme nom. Ajouter « deja », « precedent », « effectue » et « visite » aux exclusions pertinentes.

Tests :
- « Premier choix », « 1er choix », « 2em choix » et « Choix n°3 » avec des options pays donnent les bons rangs ;
- « Premier choix » avec des options non-pays donne `undefined` ;
- « Pays de destination (choix unique) » donne la première destination disponible ;
- « Pays où vous avez déjà effectué un échange » n'est **pas** rempli avec une destination.

## Famille 5 : options comparées seulement à l'identique

Constat : « MA – Maroc » n'est pas reconnu comme Maroc. `countryKey` coupe seulement sur « : ». Les alias de pays (« Ivory Coast » / « Côte d'Ivoire ») ne servent que dans `matchRankedDestination`, pas dans `matchSaved` ni pour la destination unique.

Correctif attendu :
- Créer une fonction unique `sameChoice(option, value)` : égalité `normalizeLabel`, puis égalité après retrait d'un code en tête (`XX – `, `XX - `, `XX: `), puis égalité `countryKey`.
- L'utiliser partout où une option est comparée à une valeur de fiche : `matchSaved`, `matchRankedDestination`, `uniqueChoice` des matchers d'échange quand c'est sans risque.
- Toujours exiger **une seule** option correspondante : deux correspondances donnent `null` (question posée).

Tests : « Maroc » trouve « MA – Maroc » ; « Côte d'Ivoire » trouve « Ivory Coast » ; « Espagne » ne trouve rien si la liste contient « Espagne » et « ES – Espagne » (ambigu).

## Famille 6 : brouillon Google repris sans contrôle

Constat (2e répétition) : le clone exige une connexion Google, donc Google enregistre un **brouillon** (champ caché `partialResponse`). À chaque ouverture, il remet les réponses des essais précédents. Le moteur garde toute question déjà remplie (`if (current.selected.length) { recordAnswer… continue }`) sans la confronter à la fiche. Résultat : un e-mail resté dans « Pays », Côte d'Ivoire et Ivory Coast restés dans les destinations, d'un essai à l'autre.

Même défaut ailleurs :
- `applyAnswer` garde aussi une valeur déjà présente au premier passage ;
- les PDF déjà déposés sont gardés.

Correctif attendu :
- Au premier remplissage (`resume === false`), une réponse déjà présente n'est **pas** une réponse de confiance.
  - Si la fiche, un rang de destination ou un PDF donne une réponse, elle **remplace** la valeur présente (champ texte vidé puis réécrit, option changée, PDF retiré puis déposé), puis `verify`.
  - Sinon, la question est traitée comme sans réponse (posée en Manuel/Assisté, vide en IA), et la valeur trouvée est montrée comme suggestion, jamais gardée en silence.
- En reprise (`resume === true`), garder le comportement actuel : ce que l'utilisateur a rempli à la main est respecté.
- Ne pas cliquer sur « Effacer le formulaire » : la boîte de confirmation de Google bloquerait le pilotage.

Test : une page dont un champ texte « Pays » contient déjà `ancien@exemple.com` et une liste déjà réglée sur une autre option. Au premier remplissage, la fiche remplace les deux. En reprise, les deux sont gardées.

## Famille 7 : clic pendant l'animation d'une liste Google

Constat mesuré sur le vrai Google Forms : à l'ouverture d'une liste déroulante, les options existent tout de suite, mais avec une **hauteur 0** et à une position provisoire. Elles arrivent à leur place après environ 130 ms. `answerQuestion` attend seulement `getClientRects().length` (vrai même pour une hauteur 0), puis clique aux coordonnées. Le clic tombe dans le vide (« not clickable », « n'a pas retenu le choix pour cette liste : 2em choix ») ou sur **l'option voisine** (« deuxième choix » réglé sur Ivory Coast au lieu d'Espagne). Après l'animation, le clic par coordonnées comme le clic DOM sélectionnent la bonne option (3 essais sur 3).

Même défaut ailleurs : ouverture des listes dans `inspectPage`, sélecteur de fichiers Google (`uploadPdf`), et tout élément qui apparaît avec une animation.

Correctif attendu :
- Dans `clickElement`, avant de cliquer, attendre que la boîte de l'élément ait une hauteur et une largeur non nulles **et** soit identique sur deux lectures à environ 60 ms d'écart, avec un plafond d'environ 1,5 s.
- Ensuite seulement, faire le clic par coordonnées, puis le secours DOM existant.
- Au début de `prepareLocalForm`, appeler `page.bringToFront()` : Chrome ralentit les animations et les minuteries des onglets en arrière-plan, et l'onglet du formulaire est souvent derrière la fenêtre de Finemchi.
- `verify` reste le juge final. S'il constate une autre option que celle voulue, le moteur s'arrête avec `LocalFormAnswerError` : jamais de valeur fausse gardée.

Test : une liste locale dont les options s'affichent avec une hauteur 0, puis se déplacent après 150 ms. L'option voulue doit être retenue, et non sa voisine.

## Hors plan (à traiter à part)

- Grilles Google (« Grille à choix multiples ») et option « Autre » : non gérées. Le moteur doit au moins s'arrêter avec un message clair, qui liste toutes les questions non gérées de la page.
- Historique des questions posées et de leurs réponses dans le Journal.
- Le branchement sur un Chrome existant n'est pas gardé au redémarrage de l'app.

## Validation

1. `node --test` dans `local/` : toute la suite doit passer (94 tests avant ce plan, plus les nouveaux).
2. Recompiler l'exe (`npx electron-builder --win portable`) et refaire la répétition sur le clone.

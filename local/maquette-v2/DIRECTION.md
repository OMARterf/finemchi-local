# Direction de la maquette Finemchi Local

**Maquette v2 (2026-11-27)** : copie de `maquette/` avec un habillage pixel (cadres verts à coins en escalier, police Pixelify Sans via Google Fonts, étapes cochées, personnage ×3, cases PDF, encadré « Réponse proposée par l’IA à vérifier »). Le bloc « Maquette v2 » en fin de `styles.css` porte tout le style ; les sprites et `pixel.js` sont ceux de la v1. Ouvrir `/maquette-v2/`.

**Resynchronisée le 2026-11-27 sur `renderer-v2/`** : `app.js` et `styles.css` en sont des copies exactes (les polices pointent vers `../renderer-v2/fonts/`). Ne restent propres à la maquette que `index.html` (barre de scènes, pas de CSP) et `mock-bridge.js`. Nouveautés reprises : fiche à 15 champs (ville, date de naissance, engagement), liste des pays dans Destinations, bulles dorées des infos du compte à compléter (scène **Fiche incomplète**). Méthode : retoucher le design ici, le valider, puis reporter `app.js` et `styles.css` dans `renderer-v2/`.

À relire avant toute retouche (méthode Impeccable). Ne pas copier ce texte dans le HTML.

**Depuis le 2026-11-26**, la maquette est une copie exacte de `renderer/` pilotée par `mock-bridge.js` (scènes en bas à droite). Pour la servir : `python -m http.server 4400 --directory local`, puis ouvrir `/maquette/`. Les écarts avec l'ancienne maquette sont listés dans `ECARTS.md`. Ce qui suit décrit la direction voulue ; là où l'app diffère, c'est signalé.

- **Priorité** : l'écran sert à répondre aux questions que la fiche ne couvre pas. Tout le reste est secondaire. Le chrono, le titre du formulaire, les boutons Chrome et la file d'attente avaient été retirés. *L'app affiche encore le titre du formulaire, le bouton « Afficher dans Chrome » et les listes de formulaires en attente.*
- **Univers** : un terminal sans costume. Fond graphite (thème sombre), plus un thème gris et un thème clair. Martian Mono pour les titres et les données, Geist pour tout ce qui se lit. Angles de 2 px, filets de 1 px, aucune lueur ni dégradé.
- **Veille, état « questions »** : à gauche, « N questions à répondre », puis une carte par question : la question, le champ avec la réponse proposée, et OK. Une réponse validée se replie en une ligne avec Modifier. À droite : le lien reçu (Ouvrir, Copier), puis les réglages actifs (groupe écouté, mode Manuel, Assisté ou IA, modifiable directement).
- **L'IA reste discrète** : une petite icône à côté de la réponse proposée, jamais un badge coloré. C'est la réponse qui compte.
- **Un seul groupe WhatsApp** est écouté. Il se choisit dans Réglages › WhatsApp.
- **Couleurs à rôle fixe** : vert = action principale et état connecté, ambre = ce qui demande ton attention, cyan = remplissage en cours.
- **Texte** : 4 tailles (titre 28, question 18, texte 15, petit 13). Espacement en base 4 : serré dans un groupe, large entre les groupes.

## Nouvelle version : formulaire programmé

- L'Accueil part d'un lien et d'une heure d'ouverture (bouton Programmer). Ensuite : attente avec compte à rebours, rechargements, remplissage, puis questions.
- Les 4 étapes s'affichent en haut de l'Accueil. La 2e devient « Abandon après 1 h » en rouge si le formulaire ne s'ouvre pas.
- Documents : 5 cases fixes (scolarité ou carte étudiant, CIN, certificat d'anglais, engagement sur l'honneur, charte). L'indicateur « N/5 PDF prêts » est sur l'Accueil.
- Destinations : 3 lignes, ligne vide = Aucun, erreur si un pays apparaît deux fois.
- WhatsApp est désactivé par défaut. Un interrupteur dans Réglages le réactive. *Dans l'app, l'Accueil affiche alors un bloc « Surveillance WhatsApp » et le statut de connexion, pas les messages du groupe.*
- **Fond et cases (2026-11-26, maquette seulement)** : toute case posée sur la page (cartes, sélecteurs Manuel/Assisté/IA et thème, lien, champs, tableaux de Réglages, liste des groupes, réponses validées) a le fond `--pane`, plus clair que `--ground`. Les champs à l'intérieur d'une carte restent en `--field`, plus sombre. Choix « Fond : Uni / Points » à côté du thème, mémorisé dans `localStorage.background`. Grille de lignes écartée : elle croise les filets de 1 px.
- **Mouvement (choix du 2026-11-26 : Fluide)** : courbe `cubic-bezier(.16,1,.3,1)` partout. Sélecteurs à curseur qui glisse (180 ms), points du fond qui apparaissent (320 ms), changement de thème balayé de haut en bas par View Transition (320 ms), interrupteur WhatsApp qui glisse. Le mode « Pixel » par paliers a été essayé puis écarté. Réduire les animations (système) : changements instantanés.
- **Personnage pixel (`pixel.js`, choix du 2026-11-26 : option 2 « chibi 16 bits » de `personnages.html`)** : étudiant en blouse de 24 px de large, contour teinté (version sombre de chaque couleur), ombre en bas à droite, reflets en haut à gauche, calculés par `build()`. Scène de 48 × 32 px affichée ×2. Sur l'Accueil, il se tient debout sur la ligne de l'étape en cours (barre des 4 étapes, sous le titre) et glisse d'une étape à l'autre quand le formulaire avance ; masqué sous 660 px (étapes sur deux lignes). Sans barre d'étapes (Réglages, rien de programmé), il est à côté du logo dans la barre du haut (64 px), masqué sous 940 px. Audit du 2026-11-26 : dans la marge gauche à ×3, il faisait 3 fois la hauteur du titre et restait sans lien avec le contenu. États : à programmer, attente, rechargement, remplissage, questions, prêt, abandon. Attente : boucle d'environ 35 s avec de longues pauses debout, il tire une chaise de bureau, s'assoit et fait deux tours complets en 8 vues (face, ¾, profil, ¾ dos, dos, puis l'autre côté, vues gauches = dessins retournés), se relève, puis écoute au stéthoscope un cœur qui bat. Le `_` du logo clignote et « finemchi » se tape quand le formulaire s'ouvre. La police ne change pas.
- **Polices** : Geist, Martian Mono, Pixelify Sans et Press Start 2P sont livrées dans `renderer-v2/fonts/`, et la maquette v2 les reprend.
- Une fenêtre « Quel PDF pour cette question ? » s'ouvre quand un dépôt n'est pas reconnu.

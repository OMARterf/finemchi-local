# Plan : brancher la nouvelle interface sur le moteur

But : remplacer `renderer/` par l'interface de `maquette/index.html` et la relier au vrai moteur (`runtime.js`, `forms.js`). Le design est fixé dans `maquette/DIRECTION.md`. Le comportement attendu des écrans est dans `UI.md`.

Méthode : je planifie et Codex exécute, une phase par exécution. Après chaque phase, je vérifie le diff, je relance les tests et je lance l'app. On ne passe à la phase suivante que si tout est vert.

## Ce qui existe déjà

L'interface ne parle au moteur que par `window.finemchi` (`preload.cjs`) : `getState`, `onState`, `dispatch(action)`, `choosePdfDirectory`, `listPdfs`, `copyText` et `openUrl`.

| Élément de la maquette | Branchement existant |
| --- | --- |
| Mode Manuel / Assisté / IA | `dispatch({ type: 'ai.save', mode: 'off' / 'assisted' / 'auto', provider: state.ai.provider, key: '' })`. Une clé vide garde la clé enregistrée. |
| Carte de question + OK | `state.question` puis `question.answer` (avec `saveAnswer` et `remember`). Le moteur pose **une question à la fois**. |
| Fenêtre « Quel PDF ? » | Une question `type: 'file'` (`state.question.options` = PDF candidats). Aucun changement moteur. |
| Lien : Ouvrir, Copier | `openUrl(url)`, `copyText(url)` |
| Étapes « remplissage » et « prêt » | `state.activeJob.status` : `preparing`, `question`, `ready`, `paused`, `uncertain` |
| Champs remplis, réponses de l'IA, cases vides | `activeJob.answers`, `activeJob.invented`, `activeJob.empty` |
| Fiche, IA, liaison WhatsApp, Chrome | `profile.save`, `ai.save`, `ai.clearKey`, `whatsapp.pair`, `whatsapp.start`, `chat.select`, `browser.*` |
| Journal | `state.notice` (aujourd'hui, un seul message) |

## Ce qui n'existe pas encore côté moteur

1. Programmer un lien à une heure, recharger jusqu'à l'ouverture, puis abandonner au bout d'1 h.
2. Les 5 cases de documents fixes (aujourd'hui : un dossier et des associations libres).
3. Les 3 destinations sans doublon (aujourd'hui : jusqu'à 5, sans contrôle).
4. Le niveau d'anglais et le numéro de CIN dans la fiche.
5. L'interrupteur WhatsApp et le fil des messages du groupe.
6. Plusieurs cartes de questions affichées en même temps (le moteur n'en pose qu'une à la fois).

## Pièges relevés dans le code

- **Un formulaire « envoi à vérifier » bloque la file.** `pump()` ne lance rien tant que le formulaire actif n'est pas `ready` ou `paused`, et `start()` passe un formulaire `ready` en `uncertain` au redémarrage. Décision : il n'y a jamais qu'un seul formulaire. Programmer un nouveau lien remplace donc le formulaire précédent (actif, rangé ou en file), mais garde `doneKeys`. Pas de bouton de vérification à ajouter.
- **La protection anti-doublon (`doneKeys`) doit continuer à se remplir.** Un lien programmé doit entrer par la file existante, qui vérifie `formKey`, `known` et `doneKeys`.
- **La sécurité de la page (CSP) interdit les styles et scripts en ligne.** Tout le CSS va dans `styles.css` et tout le JS dans `app.js`. Les attributs `style="…"` des gabarits deviennent des classes. Les polices Geist et Martian Mono sont copiées dans `renderer/fonts/`, puisque Google Fonts est bloqué.
- **Ne pas inventer de libellés.** Les programmes et comités viennent de `state.exchangeOptions` (le moteur dit `SCORE (GAP inclut)`, pas « SCOPE et SCORE »). Les libellés des champs de la fiche sont repris tels quels de l'actuel `renderer/app.js`, parce que la correspondance avec les formulaires en dépend.
- **Glisser-déposer un fichier.** Electron 45 ne donne plus `File.path`. Le preload doit exposer `webUtils.getPathForFile`.
- **Documents et `assertPdf`.** Ce contrôle exige que le PDF soit dans `pdfDirectory`. Les fichiers des 5 cases seront copiés dans un dossier géré (`dataDir/documents/`), ce qui garde ce contrôle intact.
- **Valider côté moteur, pas seulement à l'écran** : doublons et nombre de destinations, URL programmée, identifiant de case.
- **Les messages du groupe restent en mémoire.** Ils ne sont jamais écrits dans le fichier d'état.

## Phases

Chaque phase correspond à une exécution Codex, avec `node --test` vert comme condition de fin.

### P1 : porter l'interface sur le moteur actuel (sans toucher au moteur)
- Remplacer `renderer/index.html`, `styles.css` et `app.js` par la maquette, branchée sur `window.finemchi`.
- Accueil : « N questions à répondre » montre la question en cours (`state.question`) comme carte active. Les réponses déjà données sur ce formulaire se replient en lignes. La fenêtre PDF s'affiche pour une question `file`.
- Toutes les actions actuelles restent accessibles : liaison WhatsApp, réglages Chrome, formulaires annulés et formulaires à vérifier (selon la décision 1).
- Thèmes sombre, gris et clair (mémorisés en `localStorage` avec try/catch). Polices locales.
- Tant que la programmation n'existe pas (P4), l'Accueil garde la surveillance WhatsApp comme source des liens.

### P2 : petits changements du moteur
- `destinations.save` : 3 entrées au plus, doublons refusés (comparaison sans accents ni casse), ligne vide = « Aucun ».
- Fiche : champs facultatifs « Niveau d'anglais » et « Numéro de CIN ». Programme limité aux 3 valeurs de `exchangeOptions.programs`.
- `state.whatsappEnabled` (désactivé par défaut) et action `whatsapp.setEnabled`. S'il est désactivé, `start()` ne relance pas la surveillance et l'interface masque tout ce qui concerne WhatsApp.
- Un seul groupe écouté : `chat.select` remplace la sélection au lieu de l'ajouter.

### P3 : les 5 cases de documents
- `state.documents = { scolarite, cin, anglais, honneur, charte }`. Le fichier choisi est copié dans `dataDir/documents/`.
- Actions `documents.set { slot, path }` et `documents.remove { slot }`. Preload : choix de fichier par case et `getPathForFile` pour le glisser-déposer.
- `forms.js` associe chaque case aux libellés de questions de dépôt. Sinon, il pose la question `file` (fenêtre « Quel PDF ? »).

### P4 : programmer, recharger, abandonner
- `state.schedule = { url, at, status: 'waiting' | 'reloading' | 'open' | 'abandoned', reloads }`. Actions `schedule.set { url, at }`, `schedule.reloadNow` et `schedule.cancel`.
- Ouvrir le lien 20 s avant l'heure. Recharger toutes les 3 s jusqu'à l'heure, puis toutes les secondes, tant que Google indique que le formulaire n'accepte pas de réponses. Dès qu'il s'ouvre, il passe dans la file existante. Abandon 1 h après l'heure prévue.
- La programmation est enregistrée dans l'état et reprend si l'app est rouverte avant l'abandon.
- `schedule.set` remplace le formulaire précédent (un seul formulaire à la fois) et garde `doneKeys`.
- Tests avec `browserDriver` simulé et faux minuteurs, comme `runtime.test.js`.

### P5 : toutes les questions d'une page à la fois (choisi)
- `forms.js` regroupe les questions sans réponse d'une même page et les pose en un seul lot. L'état devient `state.questions = [...]` au lieu de `state.question`.
- Chaque carte a son OK (`question.answer { id, answer }`) et sa réponse est inscrite dans la page aussitôt. Quand toutes les cartes de la page sont validées, le remplissage passe à la page suivante.
- La fenêtre « Quel PDF ? » reste une question à part.
- Risqué : tout le remplissage repose aujourd'hui sur une question à la fois. On le fait en dernier, avec les tests de `forms.test.js` et `runtime.test.js` mis à jour.

## Codex : qui fait quoi

| Phase | Modèle prévu | Raison |
| --- | --- | --- |
| P1 interface | gpt-6.2-sol | gros, beaucoup de fichiers |
| P2 petits changements | gpt-6.2-astra | simple et bien délimité |
| P3 documents | gpt-6.2-sol | fichiers, preload, forms.js |
| P4 programmation | gpt-6.2-sol | minuteurs, navigateur, anti-doublon |
| P5 questions en lot | gpt-6.2-sol | cœur du remplissage |

Tu n'as pas de préférence. Sol est ton modèle par défaut (effort xhigh), donc je le garde pour les phases lourdes.

Commande : `codex exec -m <modèle> -C local -s workspace-write -o <résumé>`. Le bac à sable limite Codex au dossier `local/`. Pas de contournement, pas de commit, pas de push, pas de nouvelle dépendance. Chaque consigne est autonome : règles d'AGENTS.md, textes en français, actions et forme de l'état exactes, tests à ajouter.

## Ma vérification après chaque phase

1. Relire le `git diff` par rapport à la consigne.
2. Relancer `node --test` moi-même.
3. `git status` : aucun fichier modifié hors de `local/`.
4. Aucun `style=` ni `<script>` en ligne dans `renderer/`.
5. Lancer l'app (`npm start`) et vérifier la console (aucune erreur CSP).
6. Les tests anti-doublon existent toujours et passent.
7. Si tout est bon : commit sur main (sans push), après ton accord.

## Décisions prises (26 novembre)

1. Un seul formulaire à la fois : pas de bouton de vérification, programmer un lien remplace le précédent.
2. Toutes les questions d'une page en cartes (P5).
3. Rechargement : toutes les 3 s dans les 20 s avant l'heure, puis toutes les secondes. La programmation survit à un redémarrage. Abandon 1 h après l'heure.
4. Modèles : voir le tableau ci-dessus.

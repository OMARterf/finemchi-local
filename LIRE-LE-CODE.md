# Lire le bot quand on connaît Python, Java ou C++

Prenons un seul cas. Camille a classé **Espagne, Portugal, Italie**. Son groupe WhatsApp publie le lien d’un formulaire. La question s’appelle « Destination souhaitée » et les choix affichés sont « Italie » puis « Portugal ». Suivons les données jusqu’au moment où Chrome sélectionne **Portugal**.

## 1. La fiche de Camille

Ouvre [profile.example.json](profile.example.json), puis [profile.js](profile.js). Le fichier JSON contient des données. Tu peux lire un objet entre accolades comme un dictionnaire Python et un tableau entre crochets comme une liste. Voici un extrait de la fiche.

```json
{
  "labels": ["Pays", "Destination souhaitée", "Choix du pays"],
  "ranked": ["Espagne", "Portugal", "Italie"]
}
```

`labels` regroupe les noms possibles d’une question. `ranked` donne les réponses par ordre de préférence. Pour un renseignement fixe comme le prénom, la fiche utilise `value`. En Python, tu lirais le classement avec `field["ranked"]`. En JavaScript, tu peux écrire `field.ranked` ou `field["ranked"]`.

Au démarrage, `loadProfile` dans [bot.js](bot.js) lit le fichier personnel `profile.json`. `JSON.parse` transforme le texte en objet, comme `json.loads` en Python. Puis `validate` vérifie notamment que chaque champ possède une réponse fixe ou un classement. `normalize` sert à comparer les libellés. Ainsi « PRÉNOM » et « Prénom » donnent tous deux « prenom ». La valeur personnelle à saisir garde son orthographe.

## 2. Le message WhatsApp

Lis `listenToSession` et `receive` dans [bot.js](bot.js), puis `linksFromMessage` dans [messages.js](messages.js). L’instruction centrale est courte.

```js
session.on('message_create', receive)
```

`receive` sans parenthèses désigne **la fonction elle-même**. Imagine un bouton Java auquel tu attaches un écouteur. Ici, l’événement est l’arrivée d’un message et WhatsApp appellera `receive(message)` quand il en aura un. Pendant l’attente, Node.js peut continuer à gérer les autres événements.

Dans `linksFromMessage`, le code vérifie le groupe, l’heure du message et les liens Google Forms. Il renvoie une liste de liens. Une liste vide signifie que le bot peut ignorer le message. `receive` conserve aussi les identifiants déjà vus dans un `Set`, l’équivalent d’un `set` Python ou d’un `HashSet` Java. Cela évite de traiter deux fois un message reçu en direct puis retrouvé dans l’historique.

Après avoir mémorisé le message, le bot lance l’alerte Telegram si une discussion privée est liée. Deux liens peuvent arriver presque ensemble. `queue = queue.then(...)` place le prochain traitement après le précédent. C’est important car les deux traitements utilisent le même onglet. Sans cet ordre, le second lien pourrait remplacer la page pendant que le bot remplit la première.

## 3. Lire la question dans Chrome

Ouvre [forms.js](forms.js). La fonction `processForm` ouvre le lien, puis appelle `fill`. Dans `fill`, repère cette ligne.

```js
const before = await page.evaluate(readForm, formSelector, textSelector)
```

Il y a **deux endroits où le JavaScript s’exécute**. Node.js tourne sur ton PC et orchestre le bot. Chrome affiche la page et connaît son **DOM**, l’arbre des éléments HTML. Avec `page.evaluate`, Node demande à Chrome d’exécuter `readForm`, puis récupère le résultat. C’est pourquoi `readForm` peut utiliser `document.querySelector` pour rechercher un élément dans la page.

`readForm` lit notamment le libellé, le caractère obligatoire, le type de contrôle, les options disponibles et la sélection actuelle. Pour notre exemple, les données qui intéressent le moteur de décision ressemblent à ceci.

```js
{ label: 'Destination souhaitée', kind: 'choice', options: ['Italie', 'Portugal'] }
```

Pour lire cette ligne, `const` déclare un nom qu’on ne peut pas réaffecter, comme une référence `final` en Java. `await` attend le résultat d’une opération asynchrone. C’est proche de `await` en Python. Une fonction déclarée `async function` renvoie une `Promise`, comparable à un `CompletableFuture` en Java.

## 4. Décider de la réponse

Ouvre [decisions.js](decisions.js) à la fonction `decide`. Elle reçoit une question et la fiche et renvoie une réponse ou `null` (l’équivalent de `None`). C’est la partie la plus facile à tester seule.

1. `findField` trouve « Destination souhaitée » dans les `labels` du champ « Pays ».
2. `decide` parcourt les préférences de Camille. « Espagne » donne zéro correspondance. « Portugal » en donne une. La fonction renvoie « Portugal » immédiatement.
3. Si aucune préférence ne convient, `ifUnavailable` peut fournir une consigne au modèle Ollama. Le modèle doit être configuré. Il renvoie l’indice d’une option ou `-1` pour s’abstenir. Il peut aussi intervenir à la première étape si aucun libellé connu ne correspond.

Voici la boucle du projet en JavaScript.

```js
for (const preference of preferences) {
  const expected = normalize(preference)
  const matches = question.options.filter(option => normalize(option) === expected)
  if (matches.length === 1) return matches[0]
}
```

La même boucle en Python, en supposant que `normalize` existe déjà.

```python
for preference in preferences:
    expected = normalize(preference)
    matches = [option for option in question["options"] if normalize(option) == expected]
    if len(matches) == 1:
        return matches[0]
```

`for ... of` parcourt les valeurs. `option => ...` est une petite fonction, comme `lambda option: ...`. `filter` garde les options pour lesquelles cette fonction renvoie vrai. `===` compare sans convertir les types. La vérification de longueur exige une correspondance unique après normalisation.

**Essaie avec le vrai code.** Depuis le dossier du projet, tape `node` dans PowerShell, puis colle ces lignes dans la console JavaScript. Cet exemple fonctionne sans compte ni navigateur.

```js
const { decide } = await import('./decisions.js')
const profile = { fields: [{ labels: ['Pays', 'Destination souhaitée'], ranked: ['Espagne', 'Portugal', 'Italie'] }] }
const question = { label: 'Destination souhaitée', kind: 'choice', options: ['Italie', 'Portugal'] }
await decide(question, profile)
```

Résultat attendu : `'Portugal'`. Essaie ensuite `question.options = ['France']`, puis relance `await decide(question, profile)`. Tu obtiens `null` car la fiche de cet exercice autorise seulement les pays classés. Tape `.exit` pour quitter.

## 5. Remplir, vérifier, puis éventuellement envoyer

Reviens dans [forms.js](forms.js). `fill` appelle `decide` pour chaque question. `Promise.all` attend toutes les réponses en conservant leur ordre, comme `asyncio.gather` en Python. Les clics, eux, sont ensuite effectués dans l’ordre des questions.

- **Écrire.** `applyAnswer` reçoit l’élément HTML de la question et la réponse choisie. Pour un texte, il remplit le champ et signale le changement à la page. Pour « Portugal », il clique sur l’option correspondante. Si une réponse obligatoire manque, il lève une exception avec `throw`, comme `raise` en Python.
- **Relire.** `fill` demande à Chrome de relire la page. `answersMatch` vérifie que les valeurs affichées correspondent aux réponses calculées. La fonction renvoie ensuite le bouton d’envoi à `processForm`.
- **Terminer.** En simulation, `processForm` s’arrête avec le formulaire rempli. En mode `--submit`, il réserve l’envoi dans un fichier, clique et attend la confirmation de Google. Le fichier est créé avec `wx`, proche de `open(path, "x")` en Python. La création échoue si le fichier existe déjà. Même si le lien est republié après un redémarrage, le bot peut reconnaître le formulaire.

Pour voir un scénario complet, lis le dernier test de [test/bot.test.js](test/bot.test.js). Il ouvre un vrai Chrome avec des réponses réseau simulées et compte les envois. Le résultat attendu est zéro après la simulation, un après l’envoi, et toujours un après la seconde réception du lien.

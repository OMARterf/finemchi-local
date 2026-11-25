# Finemchi Local (Windows)

Application de bureau indépendante pour suivre des discussions WhatsApp et préparer des Google Forms. Elle n’utilise ni Telegram, ni tunnel, ni service administrateur du projet principal. Les données, les sessions et l’historique sont conservés sur ce PC.

## Installer et lancer

Prérequis : Windows 10/11 x64, Node.js 22.12 ou plus récent pour le développement, et Google Chrome installé. L’exécutable empaqueté n’exige pas Node.js. Depuis ce dossier :

```powershell
$env:PUPPETEER_SKIP_DOWNLOAD='1'
npm.cmd ci
npm.cmd start
```

Pour créer l’exécutable sans installation :

```powershell
npm.cmd run pack
```

Le fichier `dist/Finemchi-Local-0.1.0-x64.exe` peut être copié et lancé directement. Chrome reste nécessaire pour WhatsApp et les formulaires. Le premier lancement de l’application peut se faire hors ligne ; la connexion WhatsApp et l’ouverture de Google nécessitent ensuite Internet.

La description détaillée de chaque écran, de ses actions et de ses messages se trouve dans [UI.md](UI.md).

## Premier parcours

1. Dans **Ma fiche**, complétez les étapes du questionnaire et enregistrez votre fiche. Le bouton **Passer** permet de laisser un champ vide. Enregistrez aussi le classement des pays dans la même vue.
2. Dans **Discussions**, saisissez votre numéro international et copiez le code d’association. Dans WhatsApp, ouvrez **Appareils connectés → Connecter un appareil → Connecter plutôt avec un numéro de téléphone**, puis saisissez le code. Sélectionnez les groupes ou contacts à surveiller.
3. Dans **Documents PDF**, choisissez un dossier, puis associez chaque libellé de question à un PDF de ce dossier. Le fichier sélectionné est transmis à Google lorsqu’il est joint au formulaire.
4. Dans **Accueil**, démarrez l’écoute. Les liens reçus dans les discussions choisies arrivent dans la file d’attente. Finemchi prépare le formulaire dans Chrome. Quand elle a besoin d’une réponse, l’application ouvre **Questions** et affiche les choix proposés par le formulaire. **Annuler** interrompt le formulaire actif.
5. Finemchi passe à la section suivante après avoir rempli les champs de la page. Sur la dernière page, vérifiez les réponses dans Chrome, puis cliquez vous-même sur **Envoyer**. Revenez dans l’application et cliquez sur **Vérifier l’envoi**. Finemchi marque le formulaire terminé après avoir reconnu la confirmation Google.

### Renseigner la fiche et les pays

| Champ | Ce que vous renseignez |
| --- | --- |
| Statut de membre | **Nouveau membre** ou **Ancien membre**. |
| Année d’études | De la 1re à la 7e année et plus. Un formulaire peut afficher le même niveau sous la forme « 4A » ou « 4ème année Médecine Générale ». |
| Comité local | La fiche affiche la ville et son association ensemble. Finemchi utilise la ville, l’association ou le choix combiné selon le libellé et les options du formulaire. |
| Faculté | Tapez un nom ou un sigle, puis confirmez la suggestion voulue. L’UM6SS propose ses campus séparément. Vous pouvez confirmer votre saisie si votre faculté est absente de la liste. |
| Programme | **SCOPE**, **SCORE (GAP inclut)** ou **SCORE (GAP inclut) et SCOPE**, selon les libellés de la deuxième session. |
| Numéro étudiant | Le matricule figure sur votre carte ou certificat de scolarité. La saisie conserve les lettres et les zéros initiaux. |

Dans **Destinations, par priorité**, entrez un pays par ligne. Les questions de premier à cinquième choix utilisent les lignes 1 à 5 dans cet ordre. Une ligne intermédiaire vide réserve son rang. Pour une question de destination unique, Finemchi cherche la première préférence compatible avec le formulaire.

Si plusieurs contrats correspondent au même pays, par exemple l’Italie en mars et en juillet, choisissez le contrat demandé dans **Questions**. Si deux options portent exactement le même libellé et que votre réponse correspond aux deux, sélectionnez la bonne option directement dans Chrome, puis cliquez sur **Reprendre** dans Finemchi.

### Activer l’aide IA

Dans **Assistant IA**, choisissez un mode et configurez une clé API pour le fournisseur sélectionné. DeepSeek Flash est le fournisseur proposé par défaut. Cerebras est disponible avec GPT‑OSS 120B. Windows chiffre la clé enregistrée. Vous pouvez aussi fournir la clé au lancement via la variable d’environnement `DEEPSEEK_API_KEY` ou `CEREBRAS_API_KEY`. Les changements de réglage s’appliquent au prochain formulaire.

| Mode | Comportement |
| --- | --- |
| **Manuel** | La fiche répond ; sinon Finemchi pose la question dans **Questions**. Aucun appel IA. |
| **Assisté** | La fiche d’abord ; sinon l’IA propose une réponse dans **Questions** (signalée comme absente de la fiche). Vous la validez avec **OK** ou la corrigez (double-clic ou **Modifier**). |
| **IA** | Tout est rempli sans rien demander ; Finemchi signale les réponses proposées par l’IA et les questions laissées vides. Le formulaire reste ouvert dans Chrome : vérifiez-le puis cliquez vous-même sur **Envoyer**. |

Sur une question posée, la case **Retenir cette réponse pour les prochains formulaires** ajoute la réponse à votre fiche. Le dernier statut de l’appel IA (réussi, clé refusée, délai dépassé…) s’affiche dans **Assistant IA**.

Finemchi applique d’abord ses règles locales. Lorsqu’il reste des questions sur une page, il envoie au fournisseur sélectionné un seul lot avec les libellés, les choix et les données utiles à leur interprétation. Les fichiers PDF et leurs chemins restent sur le PC pendant cette étape. Si la clé manque, si le service dépasse cinq secondes ou si une proposition est inexploitable, Finemchi reprend via **Questions**. Le clic final sur **Envoyer** se fait dans Chrome.

### Connecter le compte Google

Pour les formulaires nécessitant un compte Google, utilisez **Ouvrir Google** dans **Discussions** et connectez-vous dans le Chrome dédié. Pour utiliser un autre Chrome, lancez une **instance séparée** avec un profil de données distinct :

```powershell
& 'C:\Program Files\Google\Chrome\Application\chrome.exe' --remote-debugging-port=9222 --user-data-dir="$env:LOCALAPPDATA\FinemchiChromeAttach"
```

Connectez-y le compte Google voulu, puis renseignez `http://127.0.0.1:9222` dans l’application. Chrome n’accepte plus le port de débogage sur son profil habituel ; la session de ce profil habituel n’est donc pas reprise automatiquement. [Précision de Chrome](https://developer.chrome.com/blog/remote-debugging-port/) La connexion Google se fait directement dans Chrome ; ne saisissez jamais votre mot de passe Google dans Finemchi.

## Données et sécurité

Les données sont stockées sous `%APPDATA%\finemchi-local\data` (le chemin exact dépend du profil Windows et du nom de l’application). Pour un essai isolé, définissez `FINEMCHI_LOCAL_DATA_DIR` avant le lancement. Cette variable doit viser un dossier privé et inscriptible. Chaque instance utilise un verrou pour éviter deux écritures concurrentes.

L’application ne soumet pas automatiquement les formulaires. Elle garde une trace des liens traités afin de limiter les doublons ; vérifiez toujours l’état réel dans Google Forms si une connexion a été interrompue. Testez d’abord avec une discussion et un formulaire de contrôle.

## Vérifier le paquet

Depuis le dossier `local`, `npm.cmd test` lance les tests de l’application. Les scénarios Chrome utilisent des formulaires de test pour vérifier les listes déroulantes, le classement, les sections successives et l’arrêt sur **Envoyer**.

Pour tester le premier lancement avec des données vierges :

```powershell
$env:FINEMCHI_LOCAL_DATA_DIR = Join-Path $env:TEMP 'finemchi-local-smoke'
& '.\dist\Finemchi-Local-0.1.0-x64.exe'
```

L’écran de fiche doit apparaître sans compte ni connexion Internet. Fermez l’application après l’essai et supprimez le dossier temporaire si vous le souhaitez.

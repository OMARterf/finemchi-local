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

## Premier parcours

1. Complétez votre fiche étape par étape. Vous pouvez passer un champ : un formulaire qui en a besoin vous le demandera. Classez les destinations, une par ligne, selon votre préférence.
2. Dans **Discussions**, saisissez votre numéro international et copiez le code d’association. Dans WhatsApp, ouvrez **Appareils connectés → Connecter un appareil → Connecter plutôt avec un numéro de téléphone**, puis saisissez le code. Sélectionnez les groupes ou contacts à surveiller.
3. Dans **Documents PDF**, choisissez un dossier, puis associez chaque libellé de question à un PDF de ce dossier. Le fichier sélectionné est transmis à Google lorsqu’il est joint au formulaire.
4. Dans **Accueil**, démarrez l’écoute. Les liens Google Forms reçus dans les discussions choisies arrivent dans la file d’attente. Les réponses incertaines sont demandées dans **Questions**, une à la fois ; **Annuler** interrompt le formulaire actif.
5. Le formulaire rempli s’ouvre dans une fenêtre Chrome visible. Vérifiez les réponses et cliquez vous-même sur **Envoyer** dans Google Forms. Revenez ensuite dans l’application et cliquez **Vérifier l’envoi**. Elle attend une confirmation de Google avant de marquer le formulaire terminé.

Pour les formulaires nécessitant un compte Google, utilisez **Ouvrir Google** dans **Discussions** et connectez-vous dans le Chrome dédié. Pour utiliser un autre Chrome, lancez une **instance séparée** avec un profil de données distinct :

```powershell
& 'C:\Program Files\Google\Chrome\Application\chrome.exe' --remote-debugging-port=9222 --user-data-dir="$env:LOCALAPPDATA\FinemchiChromeAttach"
```

Connectez-y le compte Google voulu, puis renseignez `http://127.0.0.1:9222` dans l’application. Chrome n’accepte plus le port de débogage sur son profil habituel ; la session de ce profil habituel n’est donc pas reprise automatiquement. [Précision de Chrome](https://developer.chrome.com/blog/remote-debugging-port/) La connexion Google se fait directement dans Chrome ; ne saisissez jamais votre mot de passe Google dans Finemchi.

## Données et sécurité

Les données sont stockées sous `%APPDATA%\finemchi-local\data` (le chemin exact dépend du profil Windows et du nom de l’application). Pour un essai isolé, définissez `FINEMCHI_LOCAL_DATA_DIR` avant le lancement. Cette variable doit viser un dossier privé et inscriptible. Chaque instance utilise un verrou pour éviter deux écritures concurrentes.

L’application ne soumet pas automatiquement les formulaires. Elle garde une trace des liens traités afin de limiter les doublons ; vérifiez toujours l’état réel dans Google Forms si une connexion a été interrompue. Testez d’abord avec une discussion et un formulaire de contrôle.

## Vérifier le paquet

Pour tester le premier lancement avec des données vierges :

```powershell
$env:FINEMCHI_LOCAL_DATA_DIR = Join-Path $env:TEMP 'finemchi-local-smoke'
& '.\dist\Finemchi-Local-0.1.0-x64.exe'
```

L’écran de fiche doit apparaître sans compte ni connexion Internet. Fermez l’application après l’essai et supprimez le dossier temporaire si vous le souhaitez.

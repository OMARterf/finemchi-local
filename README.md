# Inscriptions aux stages d’été

Le bot écoute les discussions WhatsApp choisies par chaque étudiant. À l’arrivée d’un lien Google Forms, il ouvre le formulaire dans Chrome, reporte les données de la fiche et choisit la première destination disponible dans l’ordre indiqué. Il dispose d’un mode simulation pour voir les réponses avant d’activer l’envoi automatique.

Pour suivre une inscription dans le code, de la réception du message au choix du pays, consulte le [guide de lecture pour développeurs Python, Java ou C++](LIRE-LE-CODE.md).

Pour voir les modules et le parcours complet d’un formulaire, ouvre les [schémas Mermaid du projet](ARCHITECTURE.md).

Le [suivi du projet](SUIVI-PROJET.md) rassemble l’objectif, les étapes livrées, les essais réalisés et les prochaines vérifications.

Pour travailler directement sur un PC Windows, **Finemchi Local** propose une application de bureau autonome. Elle suit les discussions WhatsApp choisies, remplit les pages du formulaire dans Chrome et laisse le clic sur **Envoyer** à l’étudiant. [Guide de Finemchi Local](local/README.md)

## Démarrer

Sur une nouvelle installation, installe Node.js 20 ou plus récent et Google Chrome, puis exécute ces commandes PowerShell depuis le dossier du projet.

```powershell
npm.cmd ci
Copy-Item profile.example.json profile.json
npm.cmd start
```

Au premier démarrage, `npm.cmd start` télécharge la version de cloudflared prévue par le projet, vérifie son empreinte et la conserve dans `node_modules/.cache/finemchi`. La commande ouvre le dashboard dès que Cloudflare confirme la connexion du tunnel. La nouvelle adresse peut mettre quelques instants à se propager. L’installation automatique est prévue pour Windows x64, Linux x64 et Linux ARM64. Le premier lancement nécessite Internet.

Si un formulaire exige un compte Google, lance `npm.cmd start -- --google` pour le compte principal, ou ajoute `--user alice` pour Alice. Connecte le compte Google dans Chrome puis ferme la fenêtre pour enregistrer la session.

### Lancer Finemchi Local sur Windows

Avec Google Chrome installé, ouvre le fichier portable `Finemchi-Local-0.1.0-x64.exe`. Pour lancer l’application depuis le code, utilise Node.js 22.12 ou plus récent et exécute ces commandes PowerShell à partir de la racine du dépôt.

```powershell
Set-Location .\local
$env:PUPPETEER_SKIP_DOWNLOAD='1'
npm.cmd ci
npm.cmd start
```

Dans ce même dossier, `npm.cmd run pack` crée le fichier portable sous `local/dist/` dans le dépôt. La fiche, le classement des pays et les sessions de l’application sont enregistrés sur le PC. [Configuration et parcours de Finemchi Local](local/README.md)

## Utiliser plusieurs comptes sur le même PC

### Lancer Finemchi pour un étudiant

1. Lance `npm.cmd start`. Le tunnel sert la Mini App sur le port 4318. Le dashboard reste accessible depuis ce PC sur le port 4317.
2. Ouvre le dashboard et vérifie que la mention **Finemchi activée** apparaît au-dessus des comptes. Clique sur **Démarrer** pour l’étudiant. À la toute première liaison, copie le lien privé affiché sur sa ligne et transmets-le à l’étudiant. Il ouvre le lien et appuie sur **Démarrer** dans Telegram. [Tableau de bord local](http://127.0.0.1:4317)
3. Le bot envoie **Ouvrir Finemchi** dans sa discussion privée. L’étudiant touche le bouton sur son téléphone. Il peut rouvrir l’application avec ce même bouton ou avec `/finemchi`. Chaque requête vérifie la signature de Telegram et le profil lié.
4. Finemchi ouvre chaque question sur un écran dédié. Pour associer WhatsApp, l’étudiant saisit son numéro, touche **Copier** à côté du code et le colle dans **WhatsApp → Appareils connectés**. De retour dans Finemchi, il sélectionne la discussion à surveiller et touche **Envoyer la réponse**. **Annuler** au premier choix arrête le démarrage. Pendant un ajout, **Annuler** conserve les discussions déjà suivies.
   Si sa fiche est incomplète, un questionnaire en sept étapes s’ouvre. L’étudiant peut revenir à l’étape précédente, vérifier les valeurs déjà renseignées et enregistrer sa fiche à la dernière étape. L’écran des destinations s’ouvre ensuite si nécessaire.
5. En mode **Manuel**, les questions restantes s’affichent sur un écran dédié. En mode **Lien prérempli**, le bot rouvre le formulaire pour vérifier les réponses et conserve son dernier lien dans la session locale du profil. L’étudiant touche **Ouvrir le formulaire**, vérifie ses réponses et l’envoie dans Google Forms.

Pendant l’écoute, **+ Ajouter** permet de suivre un autre groupe. Pour corriger une fiche déjà enregistrée, modifier le classement ou retirer une discussion, arrête l’écoute depuis l’accueil, enregistre les modifications puis relance-la. Le bouton de thème permet de passer du mode clair au mode sombre.

Garde le terminal ouvert pendant l’utilisation. Après chaque redémarrage, l’adresse temporaire change. Dans Telegram, envoie `/finemchi` pour recevoir un bouton avec la nouvelle adresse.

Pour utiliser une adresse HTTPS stable, dirige ton tunnel ou ton proxy vers `http://127.0.0.1:4318`, puis définis `FINEMCHI_URL` avant de lancer le dashboard. Le lanceur renouvelle lui-même les anciennes adresses `trycloudflare.com`. Pour ouvrir volontairement le dashboard avec le parcours par messages Telegram, lance `npm.cmd start -- --telegram-only`.

### Tableau de bord administrateur

Le tableau de bord retrouve le compte principal et les profils du dossier `users`. Pour ajouter un profil, clique sur **Nouveau compte** et saisis son identifiant. Tu peux saisir plusieurs IDs WhatsApp séparés par des virgules ou laisser l’étudiant choisir ses discussions au démarrage. [Tableau de bord local](http://127.0.0.1:4317)

L’administrateur choisit le mode d’envoi. Le propriétaire du compte choisit le mode de remplissage à chaque démarrage manuel.

| Réglage | Options |
| --- | --- |
| Envoi | **Lien prérempli** (par défaut) prépare le lien privé pour un envoi manuel. **Simulation** laisse le formulaire rempli dans Chrome. **Envoi réel** le soumet après vérification des réponses et attend la confirmation de Google. |
| Remplissage | **Manuel** reprend les données connues et demande les réponses manquantes. **Automatique (IA)** utilise la fiche et les préférences du compte. Pour un libellé inconnu, le modèle Ollama de la fiche ou, à défaut, la clé DeepSeek configurée peut identifier le champ correspondant. Une réponse obligatoire introuvable interrompt le formulaire. |

Sur Windows, le tableau de bord ouvre une fenêtre Chrome WhatsApp Web pour le profil. Pour lancer WhatsApp Web en arrière-plan, définis `WHATSAPP_HEADLESS=1` avant de démarrer le tableau de bord. Une session déjà connectée passe au choix de la discussion.

Tous les profils utilisent le bot configuré dans `.secrets/telegram.env`. Chaque profil a son propre lien de première liaison, sa propre discussion privée Telegram et sa propre session WhatsApp. Dans Telegram, une discussion avec un bot est propre au compte Telegram utilisé. Ouvre donc chaque lien avec le compte Telegram destiné au profil.

### Utiliser le parcours par messages Telegram quand Finemchi est désactivée

1. Dans le tableau de bord, crée un profil par numéro WhatsApp.
2. Au premier démarrage de chaque profil, clique sur **Copier le lien** et ouvre ce lien avec le compte Telegram correspondant, puis appuie sur **Démarrer**. Le démarrage en cours continue dans cette discussion. Tu peux aussi préparer la liaison avec `npm.cmd run telegram:lier -- --user alice` pour un profil nommé.
3. Aux démarrages suivants, envoie `/connecter` dans la discussion du profil pendant que le dashboard tourne. Cette commande démarre ce seul profil en mode lien prérempli sur Telegram et te demande le mode de remplissage. Si WhatsApp est déjà connecté, le bot reprend la session.
4. Si une liaison est nécessaire, appuie sur **Connecter WhatsApp** et réponds avec ton numéro international. Le bot envoie le code d’association à huit caractères dans ta discussion. Sur le même téléphone, ouvre WhatsApp et va dans **Appareils connectés → Connecter un appareil → Connecter plutôt avec un numéro de téléphone**. Vérifie l’appareil, puis saisis le code dans WhatsApp. Le mot de passe, le PIN et les codes SMS restent personnels. [Aide WhatsApp](https://faq.whatsapp.com/1324084875126592/)

5. Deux secondes après que WhatsApp est prêt, réponds dans Telegram avec le nom du groupe ou du contact. La recherche ignore les différences d’accents, de casse et de ponctuation. Appuie sur **Oui** ou réponds « oui » à la proposition pour écouter cette discussion. Avec **Non**, un nom ambigu ou un nom introuvable, tu reçois la liste numérotée des groupes et conversations privées de ce compte. Réponds avec le numéro de ton choix.

6. Appuie sur **Ajouter** pour écouter une autre discussion, puis sur **Terminer** pour enregistrer la liste. Au démarrage suivant, Telegram affiche les noms enregistrés. **Conserver** reprend la liste et **Modifier** permet de la refaire.

Telegram te demande les réponses manquantes de ta fiche au démarrage manuel, dont ton adresse e-mail. Le bot réutilise cette adresse pour les champs comme « Mail », « Adresse e-mail » et « Gmail ». Pour une ancienne fiche sans e-mail, renseigne-le une fois avant la prochaine reprise automatique.

Pour compléter ou corriger ta fiche, arrête l’écoute du profil en laissant le tableau de bord ouvert, puis envoie `/profil` dans sa discussion privée. Après les questions manquantes, choisis la réponse à corriger. Appuie sur **Fermer** quand tu as terminé, puis envoie `/connecter` pour reprendre en mode lien prérempli sur Telegram.

Utilise un profil distinct par numéro WhatsApp. Chaque profil conserve sa session et sa liste de discussions. Une reconnexion automatique reprend cette liste si les discussions sont disponibles. Tu peux aussi définir `groupIds` dans la fiche, par exemple `["123456789@g.us", "987654321@g.us"]`. Une ancienne fiche avec `groupId` fonctionne toujours.

**En écoute** apparaît quand les discussions sont prêtes. La table affiche leurs IDs WhatsApp. Clique sur le nom du compte pour suivre la liaison, l’attente sur Telegram et le résultat. **Arrêter** ferme uniquement ce compte. Un compte lancé depuis le terminal apparaît comme **Ouvert ailleurs** et se contrôle depuis son terminal.

Pour ajouter un groupe pendant l’écoute, envoie `/ajoutergroupe` dans la discussion Telegram privée du profil. Réponds avec le nom d’un groupe WhatsApp que tu as déjà rejoint, puis confirme le choix. Le bot actualise le message de surveillance et le tableau de bord, et détecte les nouveaux liens de ce groupe.

Pour retirer un profil ajouté, arrête-le, clique sur **Supprimer** sur sa ligne et confirme. Sa fiche, ses sessions locales, son historique d’envoi et ses liaisons Telegram sont effacés. Le compte principal reste disponible.

Fermer ou actualiser l’onglet laisse les comptes tourner. Ctrl+C dans le terminal du gestionnaire arrête les comptes qu’il pilote. Le journal conserve les 80 derniers événements de chaque compte pendant la vie du gestionnaire.

Finemchi affiche l’état du profil à l’accueil. Dans le parcours par messages, le bot signale l’arrêt dans la discussion privée.

`npm.cmd run admin` et `npm.cmd run profils` ouvrent aussi ce tableau de bord. Les fiches, les sessions et l’historique des envois sont propres à chaque profil.

### Reprendre l’écoute après une coupure

Active **Reprise auto** pour le profil dans le tableau de bord. Démarre-le une première fois et attends **En écoute**. Le tableau de bord réutilisera ensuite les discussions, le mode de remplissage et la session enregistrés. Pour reprendre une écoute en **Envoi réel**, coche aussi **Autoriser la reprise en réel** sur ce profil. Une écoute en simulation redémarre en simulation.

Utilise **Arrêter** pour désactiver la reprise du lancement en cours. Après avoir fermé le tableau de bord, relance-le avec `npm.cmd start` pour reprendre les profils qui étaient encore en écoute. Si une session expire ou qu’une configuration manque, vérifie le profil et démarre-le manuellement.

Lors d’une reprise, le bot traite les liens en attente et cherche les liens manqués parmi les 50 derniers messages de chaque discussion active. Le tableau de bord et le compte maître signalent un historique incomplet. Un démarrage manuel ouvre une nouvelle période de surveillance. Vérifie les envois marqués **À vérifier** dans Google Forms. Le marqueur local empêche une deuxième tentative automatique, même si le formulaire est publié dans plusieurs groupes.

### Superviser les profils depuis Telegram

1. Ouvre le bot dans Telegram avec le compte de supervision et envoie `/monid` pendant que le tableau de bord tourne.
2. Ajoute `TELEGRAM_MASTER_CHAT_ID=123456789` à `.secrets/telegram.env`, en remplaçant le nombre par l’identifiant retourné, puis relance le tableau de bord.
3. Envoie `/etat` pour consulter tous les profils, `/etat alice` pour un profil nommé ou `/etat @main` pour le compte principal.

Le compte maître reçoit les alertes d’arrêt volontaire, d’interruption persistante, d’intervention requise et de retour en écoute. Le tableau de bord et la connexion Telegram doivent être disponibles pour envoyer ces alertes. Les commandes de supervision permettent de consulter l’état des profils.

## Récupérer le projet sur un autre PC

Le dépôt contient une sauvegarde chiffrée, `migration-state.tar.gz.gpg`. Elle contient les fiches, les fichiers de configuration locaux, les liaisons Telegram, les profils Chrome utilisés par le projet et les marqueurs d’envoi. Garde une copie de la clé de restauration `.migration-key` dans un endroit privé que tu pourras ouvrir sur le nouveau PC.

Sur le nouveau PC Windows, installe Git pour Windows, Node.js et Chrome. Ferme le tableau de bord sur l’ancien PC. Clone le dépôt et ouvre PowerShell dans le dossier du projet avant de démarrer le bot.

```powershell
.\migration.ps1 -Action Restore -KeyFile 'C:\chemin\vers\.migration-key'
npm.cmd ci
npm.cmd start
```

Si Chrome redemande une connexion Google ou WhatsApp, reconnecte le compte dans sa fenêtre habituelle. Chrome peut lier certains identifiants à l’installation Windows d’origine. Les fiches et les liaisons Telegram se restaurent depuis la sauvegarde.

Pour actualiser la sauvegarde avant le départ, arrête les comptes puis lance `.\migration.ps1 -Action Backup` et `.\migration.ps1 -Action Verify`. Enregistre et pousse la nouvelle version de l’archive chiffrée. La commande `Backup` réutilise la clé existante.

## Activer les alertes privées Telegram

1. Dans Telegram, crée un seul bot auprès de @BotFather ou choisis un bot que tu possèdes déjà.
2. Sur une nouvelle installation Windows, exécute `.\init-telegram.ps1` depuis le projet. Le script crée le dossier privé et le fichier vide, et réserve les droits à ton compte Windows. Ouvre `.secrets/telegram.env`, colle le token après `TELEGRAM_BOT_TOKEN=`, puis enregistre. Le fichier reste local et Git l’ignore.
3. Démarre le profil depuis le tableau de bord et ouvre son lien privé dans Telegram. Le lien expire après trois minutes. Les lancements suivants réutilisent la liaison enregistrée.

### Compléter le profil avant le premier formulaire

Dans Finemchi, le questionnaire guide la première saisie. **Ma fiche** permet ensuite de relire les données et de les corriger lorsque l’écoute est arrêtée. En parcours par messages, le bot demande chaque réponse manquante dans Telegram et l’enregistre au fur et à mesure. Dans le fichier de profil, utilise `value` pour une réponse fixe, `ranked` pour un classement et `formTitle` pour filtrer les formulaires sur leur titre.

## Faire un essai puis activer l’envoi

### Vérifier un profil avec un groupe privé et un récapitulatif par e-mail

1. Crée un groupe WhatsApp privé dédié au profil, avec publication autorisée pour ses membres. Récupère l’invitation et l’ID `@g.us`. Un compte déjà membre peut lister ses groupes avec `npm.cmd run groups -- --user organisateur` si `organisateur` est son profil local.
2. Crée un Google Form d’essai sur une page, avec les champs à vérifier. Utilise un lien direct qui finit par `/viewform` et autorise plusieurs réponses si tu prévois de refaire l’essai. Les réponses seront enregistrées dans ce formulaire.
3. Ajoute à `.secrets/test-email.env` les deux lignes ci-dessous, avec une clé d’envoi Resend et une adresse sur un domaine vérifié. Le fichier reste local. [Configuration de l’envoi chez Resend](https://resend.com/docs/api-reference/emails/send-email)

   ```dotenv
   PROFILE_TEST_RESEND_API_KEY=re_remplacer
   PROFILE_TEST_EMAIL_FROM=essais@ton-domaine.fr
   ```

4. Sur la ligne du profil à l’arrêt, ouvre **Essai**, renseigne les trois champs et clique sur **Enregistrer**. L’administrateur ou l’étudiant peut ensuite choisir **Lancer l’essai** depuis le dashboard ou Finemchi. La commande `/essai` redonne accès à l’application.
5. Dans Finemchi, complète la fiche si nécessaire, confirme l’adresse de réception, ouvre l’invitation WhatsApp et choisis **J’ai rejoint**. Le bot publie le lien dans le groupe d’essai, soumet une réponse au formulaire d’essai et envoie son récapitulatif par e-mail. Reviens dans Finemchi pour choisir **Valider les réponses** ou **À corriger**. Quand la Mini App est désactivée, ces échanges se font par messages Telegram.

L’essai utilise la session du profil. Il se termine une fois le résultat connu. Les traces d’envoi d’essai sont séparées de celles de l’écoute habituelle. Si le tableau de bord affiche **Formulaire envoyé · e-mail à vérifier**, la réponse est déjà enregistrée dans Google Forms. Vérifie l’expéditeur et la réception avant de refaire un essai.

### Répondre aux questions manquantes

Dans le tableau de bord, démarre le profil en **Simulation**, puis choisis **Manuel** dans Finemchi. Dès que l’accueil affiche **Écoute active**, publie le lien d’essai dans la discussion WhatsApp choisie.

Le bot reprend les réponses disponibles dans ton profil. Pour chaque question restante, choisis une option ou saisis ta réponse à l’accueil. **Passer cette question** apparaît pour les champs facultatifs qui peuvent rester vides. En parcours par messages, réponds à la question Telegram ou utilise `/passer` quand le bot le propose. Une réponse propre au formulaire, comme la disponibilité pour un créneau, vaut pour cette inscription uniquement. Ce mode fonctionne sans Ollama.

Garde le programme et la fenêtre Google ouverts pendant l’échange. En simulation, tu peux vérifier le formulaire rempli dans Chrome. Pour l’envoyer automatiquement lors des prochaines détections, redémarre le profil avec **Envoi réel**.

### Utiliser la fiche seule ou avec Ollama

Choisis **Automatique (IA)** au démarrage. En simulation, Chrome affiche les réponses et tu peux les vérifier avant de cliquer sur **Envoyer**. Google peut enregistrer un brouillon pour un compte connecté. [Aide Google Forms](https://support.google.com/docs/answer/2839737)

Le bot tente une reconnexion si WhatsApp Web se déconnecte. À chaque connexion il relit les 50 derniers messages de chaque discussion surveillée et traite uniquement ceux reçus depuis le démarrage du programme. Les liens directs et les liens courts `forms.gle` sont pris en charge. Le journal distingue le formulaire rempli de la réponse confirmée par Google. Les durées commencent à la détection locale du message. La confirmation porte sur l’enregistrement de la réponse. L’attribution du pays dépend des organisateurs.

## Décisions du modèle

Dans **Destinations**, classe tes pays prioritaires et tes zones de repli, puis enregistre tes préférences. Pour le parcours par messages, confirme chaque pays dans Telegram, réponds `continent` pour passer aux zones ou `passer` pour terminer. Pour les continents, indique un nom, un numéro ou plusieurs numéros dans l’ordre, séparés par `>`.

Le bot prend le premier pays classé disponible. Ensuite il parcourt les zones dans ton ordre de préférence et prend **le premier pays affiché dans le formulaire** appartenant à la première zone représentée. Si toutes les zones classées sont absentes, il prend le premier pays reconnu du formulaire. Pour le découpage en deux zones européennes, l’Est correspond au groupe Europe orientale de la nomenclature M49, et l’Ouest regroupe ici le reste de l’Europe, y compris le Nord et le Sud. [Régions M49 de l’ONU](https://unstats.un.org/unsd/methodology/m49/overview/)

Pour activer les suggestions, crée une clé sur la plateforme DeepSeek et ajoute une ligne `DEEPSEEK_API_KEY=ta_clé` au fichier `.env` à la racine du projet. Cette clé sert à tous les comptes. Choisis **Automatique (IA)** au démarrage. Le modèle par défaut est `deepseek-flash`, avec le raisonnement désactivé. Tu peux choisir un autre modèle de l’API avec `DEEPSEEK_MODEL` dans le même fichier. [Accès à l’API DeepSeek](https://api-docs.deepseek.com/)

La fiche de destination est enregistrée dans le `profile.json` du compte. Si une option a un libellé inhabituel et que le premier pays préféré n’est pas déjà identifié, DeepSeek reçoit uniquement les deux classements et les options de cette question pour identifier les pays. Le bot applique ensuite la même règle de priorité aux options proposées. Les noms reconnus sont traités localement. Le délai d’attente de l’API est limité à une seconde. Sans réponse exploitable, le bot utilise les pays reconnus localement et demande un choix à l’étudiant si nécessaire en mode guidé. [Tarifs DeepSeek](https://api-docs.deepseek.com/quick_start/pricing/)

Pour associer une question à un champ inconnu en mode automatique, DeepSeek reçoit le libellé de la question et les noms des champs. Le bot lit ensuite la valeur correspondante dans la fiche locale. Si `model` est renseigné, Ollama réalise cette association et peut aussi appliquer une consigne `ifUnavailable` à un champ classé.

## Périmètre et vérification

- Cette version traite les formulaires sur une page avec bouton **Envoyer** ou **Submit**, champs texte, choix unique, liste déroulante et sélection d’une seule case par question. Les grilles, pièces jointes, sélections multiples obligatoires et parcours en plusieurs sections nécessitent une intervention.
- Les sessions, la fiche et les traces d’envoi sont stockées localement et incluses dans la sauvegarde chiffrée. Un marqueur dans `.sessions/submissions` empêche de soumettre deux fois le même formulaire, même via un autre lien ou après redémarrage. En cas d’envoi incertain, vérifier la réponse auprès de Google ou des organisateurs avant toute reprise manuelle.
- L’écoute repose sur la bibliothèque communautaire whatsapp-web.js et l’interface Web de WhatsApp. Leur évolution peut interrompre la détection. Tester avec le groupe et un formulaire représentatif avant la manche. [Projet whatsapp-web.js](https://wwebjs.dev/)
- `npm.cmd test` vérifie les filtres, les décisions et le parcours dans Chrome avec des réponses réseau simulées. Le délai réel inclut aussi l’acheminement du message, le chargement de Google Forms et la confirmation du serveur.

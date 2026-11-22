# Inscriptions aux stages d’été

Le bot écoute le groupe WhatsApp d’un étudiant. À l’arrivée d’un lien Google Forms, il ouvre le formulaire dans Chrome, reporte les données de la fiche et choisit la première destination disponible dans l’ordre indiqué. Il dispose d’un mode simulation pour voir les réponses avant d’activer l’envoi automatique.

Pour suivre une inscription dans le code, de la réception du message au choix du pays, consulte le [guide de lecture pour développeurs Python, Java ou C++](LIRE-LE-CODE.md).

Pour voir les modules et le parcours complet d’un formulaire, ouvre les [schémas Mermaid du projet](ARCHITECTURE.md).

Le [suivi du projet](SUIVI-PROJET.md) rassemble l’objectif, les étapes livrées, les essais réalisés et les prochaines vérifications.

## Préparer la troisième manche

Installer Node.js 20 ou plus récent et Google Chrome. Pour préparer le compte principal sur une nouvelle installation, exécuter ces commandes PowerShell depuis le dossier du projet.

```powershell
npm.cmd ci
Copy-Item profile.example.json profile.json
npm.cmd run groups
```

1. Scanner le QR affiché dans la fenêtre WhatsApp Web depuis les appareils connectés du téléphone. Le terminal affiche les noms et identifiants des groupes.
2. Dans `profile.json`, renseigner `groupId` et les données de l’étudiant. Un lien Google Forms seul suffit à déclencher la détection dans ce groupe. Pour limiter le remplissage à un formulaire précis, renseigner son titre dans `formTitle`. Un titre vide autorise le remplissage de tout formulaire compatible du groupe.
3. Renseigner les variantes de chaque question dans `labels`. Utiliser `value` pour une donnée fixe et `ranked` pour les choix par ordre de préférence. Dans le parcours Telegram, l’étudiant donne ses classements de destinations lors de la préparation du profil.

   Les cinq premières entrées de la fiche correspondent au nom complet, au téléphone, au statut de membre, à l’année et à l’université. Tu peux les renseigner dans `value` ou les compléter sur Telegram lors du démarrage de l’écoute.
4. Si le formulaire exige un compte Google, lancer `npm.cmd start -- --google`, connecter le compte étudiant, puis fermer cette fenêtre. La session est conservée pour le jour de la manche.

## Utiliser plusieurs comptes sur le même PC

### Tableau de bord administrateur

Depuis le dossier du projet, lance `npm.cmd run admin`, puis ouvre [le tableau de bord local](http://127.0.0.1:4317). Il retrouve le compte principal et les profils du dossier `users`. Pour ajouter un étudiant, clique sur **Nouveau compte**, saisis son identifiant. L’ID du groupe WhatsApp est facultatif. Les réponses personnelles de la nouvelle fiche sont initialement vides.

Avant de démarrer le compte, choisis ses deux réglages.

| Réglage | Options |
| --- | --- |
| Envoi | **Simulation** laisse le formulaire rempli dans Chrome. **Envoi réel** le soumet après vérification des réponses et attend la confirmation de Google. |
| Remplissage | **Manuel** reprend les données connues et pose les questions restantes sur Telegram. **Automatique (IA)** utilise la fiche et les préférences du compte. Pour un libellé inconnu, le modèle Ollama de la fiche ou, à défaut, la clé DeepSeek configurée peut identifier le champ correspondant. Une réponse obligatoire introuvable interrompt le formulaire. |

Clique sur **Démarrer** ou **Démarrer en réel**. À la première liaison, clique sur **Copier le lien** sur la ligne du compte et transmets-le à son propriétaire. L’étudiant ouvre le lien et appuie sur **Démarrer** dans Telegram. Il reçoit alors un message indiquant le compte démarré, le mode d’envoi et le mode de remplissage. Aux lancements suivants, il reçoit ce message directement dans la discussion déjà liée.

WhatsApp Web s’ouvre sur le PC du dashboard. Si le compte doit être lié, le bot demande au propriétaire du profil d’appuyer sur **Connecter WhatsApp** dans Telegram, puis de répondre avec son numéro au format international. Le dashboard saisit ce numéro dans WhatsApp Web et le valide. Quand WhatsApp affiche le code sur le PC, Telegram indique comment le saisir dans WhatsApp sur le téléphone. Une session déjà connectée passe directement à la suite.

Tous les comptes utilisent le bot commun configuré dans `.secrets/telegram.env`. Au premier lancement de cette version, transmets à chaque étudiant son nouveau lien de liaison, y compris pour les profils déjà créés. Chaque discussion privée est associée à un seul profil, sauf ta discussion personnelle si tu actives le mode ci-dessous. Les fiches et les sessions WhatsApp et Google sont conservées.

### Connecter tes propres comptes depuis ton téléphone

1. Sur le PC, lance `npm.cmd run telegram:lier` pour le compte principal ou `npm.cmd run telegram:lier -- --user alice` pour un profil nommé. Ouvre le lien dans ta discussion privée avec le bot si le profil est nouveau. La commande affiche l’identifiant numérique de la discussion liée. Utilise un profil lié à ton propre Telegram.
2. Ajoute `TELEGRAM_OWNER_CHAT_ID=ton_identifiant_numérique` dans `.secrets/telegram.env`, puis démarre ou redémarre le dashboard avec `npm.cmd run admin`. Pour associer un autre de tes profils à la même discussion, lance une fois la commande de liaison pour ce profil et ouvre son lien sur ton téléphone.
3. Tant que le dashboard tourne sur le PC, envoie `/connecter alice` au bot pour démarrer ce profil en simulation manuelle. La commande `/connecter` démarre le compte principal. Si WhatsApp est déjà connecté, le bot reprend la session.
4. Si une liaison est nécessaire, appuie sur **Connecter WhatsApp** et réponds avec ton numéro international. Le bot envoie le code d’association à huit caractères dans ta discussion. Sur le même téléphone, ouvre WhatsApp et va dans **Appareils connectés → Connecter un appareil → Connecter plutôt avec un numéro de téléphone**. Vérifie l’appareil, puis saisis le code dans WhatsApp. Le mot de passe, le PIN et les codes SMS restent personnels. [Aide WhatsApp](https://faq.whatsapp.com/1324084875126592/)

5. Deux secondes après que WhatsApp est prêt, réponds dans Telegram avec le nom du groupe ou du contact. Le bot cherche dans les discussions de ce numéro en tenant compte des accents, des majuscules et de la ponctuation. Appuie sur **Oui** pour écouter la discussion proposée. Avec **Non**, un nom ambigu ou un nom introuvable, tu reçois la liste numérotée des groupes et conversations privées. Réponds avec le numéro de ton choix.

Utilise un profil distinct par numéro WhatsApp. Chaque profil conserve sa session et la discussion choisie. Un démarrage à distance te redemande le nom. Une reconnexion automatique reprend la discussion enregistrée si elle est disponible.

**En écoute** apparaît quand la discussion est prête. La table affiche son ID WhatsApp. Clique sur le nom du compte pour suivre la liaison, l’attente sur Telegram et le résultat. **Arrêter** ferme uniquement ce compte. Un compte lancé depuis le terminal apparaît comme **Ouvert ailleurs** et se contrôle depuis son terminal.

Fermer ou actualiser l’onglet laisse les comptes tourner. Ctrl+C dans le terminal du gestionnaire arrête les comptes qu’il pilote. Le journal conserve les 80 derniers événements de chaque compte pendant la vie du gestionnaire.

### Menu dans le terminal

Dans `npm.cmd run profils`, tape **T** puis le numéro du compte pour configurer uniquement Telegram. Le terminal utilise le token commun, affiche le lien privé et se ferme après la liaison. Choisir directement le numéro du compte lance la simulation habituelle.

Lance `npm.cmd run profils` et tape le numéro du compte. La simulation réutilise sa session WhatsApp. Si une liaison est nécessaire, le bot demande le numéro et envoie le code avec ses instructions dans la discussion privée Telegram du compte. Il y demande ensuite le nom de la discussion à écouter, puis les réponses manquantes de la fiche et du formulaire.

Si Telegram reste à configurer pour le compte choisi, le gestionnaire te guide dans la même commande. À la première liaison, ouvre le lien affiché sur le PC et appuie sur **Démarrer** dans Telegram. La simulation continue automatiquement. Aux lancements suivants, le choix du compte suffit. Pour créer un profil qui ne figure pas encore dans la liste, utilise `npm.cmd run user:add -- alice`. Si Google demande une connexion pour Alice, utilise `npm.cmd start -- --user alice --google` avant le test.

La fenêtre Google de chaque personne est identifiée dans le titre de son onglet. En mode distant, WhatsApp Web tourne en arrière-plan. En simulation locale, sa fenêtre reste visible pendant la liaison. Les cookies, la fiche, le destinataire Telegram et les traces d’envoi sont propres au dossier de chaque personne. Fermer sa fenêtre Google arrête son instance. Toute personne ayant accès au compte Windows qui héberge le bot peut accéder aux fichiers locaux des profils.

### Connecter WhatsApp à distance depuis le téléphone

Sur le PC qui héberge le projet, configure le bot commun comme indiqué ci-dessous. Avec Node.js 20.12 ou plus récent, lance cette commande depuis le projet.

```powershell
npm.cmd run user:add -- alice
```

1. La commande crée le dossier et la fiche d’Alice. Transmets à Alice le lien Telegram affiché. Elle l’ouvre sur son téléphone et appuie sur **Démarrer**.
2. La commande lance automatiquement le bot en simulation et en mode manuel. WhatsApp Web tourne en arrière-plan. Quand une liaison est nécessaire, Alice appuie sur **Connecter WhatsApp** dans Telegram puis répond avec le numéro international de son compte WhatsApp, par exemple `+212…`. Sur la page de connexion, le bot utilise **Se connecter avec un numéro de téléphone**.
3. Le bot envoie le code temporaire et les instructions dans Telegram. Sur son téléphone, Alice ouvre WhatsApp, puis **Menu (⋮)** sur Android ou **Paramètres** sur iPhone. Elle choisit **Appareils connectés → Connecter un appareil → Connecter plutôt avec un numéro de téléphone** et saisit le code dans WhatsApp. Dès que WhatsApp accepte le code, le PC du bot se connecte à son compte. Le bot lui laisse jusqu’à cinq minutes pour terminer la liaison. Si le code expire, relance la même commande. [Aide WhatsApp](https://faq.whatsapp.com/1324084875126592/)
4. Quand WhatsApp Web est prêt, Alice donne le nom du groupe ou du contact dans Telegram. Elle confirme la correspondance ou choisit dans la liste numérotée. Le bot enregistre la discussion dans sa fiche, complète avec elle les réponses de profil manquantes, puis démarre l’écoute.

Relancer `npm.cmd run user:add -- alice` réutilise la liaison et les sessions existantes. Alice peut révoquer sa session depuis **Appareils connectés** dans WhatsApp. Après la configuration, la commande `npm.cmd start -- --user alice --remote --manual --submit` active l’envoi automatique si nécessaire.

## Activer les alertes privées Telegram

1. Dans Telegram, crée un seul bot auprès de @BotFather ou choisis un bot que tu possèdes déjà.
2. Sur une nouvelle installation Windows, exécute `.\init-telegram.ps1` depuis le projet. Le script crée le dossier privé et le fichier vide, et réserve les droits à ton compte Windows. Ouvre `.secrets/telegram.env`, colle le token après `TELEGRAM_BOT_TOKEN=`, puis enregistre. Le fichier reste local et Git l’ignore.
3. Lance le compte depuis le dashboard, ou tape **T** dans le menu `npm.cmd run profils`. Transmets son lien personnel à l’étudiant. Il ouvre la discussion privée du bot commun et appuie sur **Démarrer**. Le lien expire après trois minutes. Les lancements suivants réutilisent la liaison enregistrée pour ce profil et ce bot.

### Compléter le profil avant le premier formulaire

Avec Telegram lié, `npm.cmd start` te pose les questions génériques encore sans réponse avant d’activer l’écoute WhatsApp. Appuie sur **Répondre** dans Telegram et saisis ton nom complet, ton numéro de téléphone, le numéro du choix pour le statut et l’année, puis le nom ou le sigle de ton université. Le bot enregistre chaque réponse dans ta fiche locale dès réception. Si tu arrêtes pendant la préparation, le prochain démarrage reprend avec les réponses manquantes. Chaque utilisateur nommé complète sa fiche dans son propre dossier. Sans Telegram lié, tu peux renseigner directement `profile.json`.

## Faire un essai puis activer l’envoi

### Répondre aux questions manquantes sur Telegram

Le choix d’un compte dans `npm.cmd run profils` active ce mode. Dès que le bot confirme **Écoute active** dans Telegram, publie le lien du formulaire dans le groupe WhatsApp indiqué. Les questions arrivent dans ta discussion privée Telegram et tu peux vérifier les réponses dans la fenêtre Google sur le PC.

Après avoir lié ta discussion privée, lance le mode manuel en simulation.

```powershell
npm.cmd start -- --manual
```

Le bot reprend les réponses disponibles dans ton profil. Pour chaque question compatible qui reste à remplir, il envoie son intitulé et les choix éventuels dans ta discussion Telegram. Utilise **Répondre** sur la question et envoie du texte ou le numéro du choix. Tu peux envoyer `/passer` quand le bot le propose pour un champ facultatif. Il attend ta réponse avant de passer à la question suivante et t’indique le résultat à la fin. Les réponses aux questions propres au formulaire, comme la disponibilité pour un créneau, valent pour cette inscription uniquement. Ce mode fonctionne sans Ollama.

Garde le programme et la fenêtre Google ouverts pendant l’échange. En simulation, tu peux vérifier le formulaire rempli dans Chrome. Pour l’envoyer automatiquement après la dernière réponse et les vérifications, lance `npm.cmd start -- --manual --submit`. Pour un profil nommé, ajoute par exemple `--user alice`. Les réponses simultanées du bot commun sont distribuées selon la discussion privée et la question à laquelle chaque étudiant répond. Le mode manuel utilise Node.js 20.3 ou supérieur.

### Utiliser la fiche seule ou avec Ollama

Lancer `npm.cmd start` et attendre **Écoute active**. Publier un lien de formulaire d’essai correspondant aux filtres dans un groupe de test configuré dans la fiche. Chrome affiche les réponses et le terminal indique la durée du remplissage. Le mode simulation laisse le bouton Envoyer à l’utilisateur. Google peut enregistrer un brouillon pour un compte connecté. [Aide Google Forms](https://support.google.com/docs/answer/2839737)

Pour la manche réelle, arrêter la simulation avec Ctrl+C, mettre l’identifiant du vrai groupe dans la fiche et lancer **avant l’annonce** la commande suivante. Garder l’ordinateur éveillé, connecté et les fenêtres ouvertes.

```powershell
npm.cmd start -- --submit
```

Le bot tente une reconnexion si WhatsApp Web se déconnecte. À chaque connexion il relit les 50 derniers messages du groupe et traite uniquement ceux reçus depuis le démarrage du programme. Les liens directs et les liens courts `forms.gle` sont pris en charge. Le journal distingue le formulaire rempli de la réponse confirmée par Google. Les durées commencent à la détection locale du message. La confirmation porte sur l’enregistrement de la réponse. L’attribution du pays dépend des organisateurs.

## Décisions du modèle

Avant l’écoute, Telegram affiche les pays par zone et demande un seul nom par message. Chaque réponse est enregistrée en brouillon. À partir du cinquième pays, **OK · Ajouter un pays** permet de continuer et **Terminer** affiche le récapitulatif numéroté. Pour terminer plus tôt, réponds `/passer`. Vérifie l’ordre, puis choisis **Confirmer**, **Ajouter un pays** ou **Recommencer**. Telegram demande ensuite ton classement des zones, par noms ou numéros séparés par `>`. Une ancienne liste de pays est proposée à la confirmation. Une ancienne préférence « Europe » entraîne une nouvelle question sur l’ordre des zones.

Le bot prend le premier pays classé disponible. Ensuite il parcourt les zones dans ton ordre de préférence et prend **le premier pays affiché dans le formulaire** appartenant à la première zone représentée. Si toutes les zones classées sont absentes, il prend le premier pays reconnu du formulaire. Pour le découpage en deux zones européennes, l’Est correspond au groupe Europe orientale de la nomenclature M49, et l’Ouest regroupe ici le reste de l’Europe, y compris le Nord et le Sud. Le répertoire affiché dans Telegram donne la composition exacte. [Régions M49 de l’ONU](https://unstats.un.org/unsd/methodology/m49/overview/)

Pour activer les suggestions, crée une clé sur la plateforme DeepSeek et ajoute une ligne `DEEPSEEK_API_KEY=ta_clé` au fichier `.env` à la racine du projet. Cette clé sert à tous les comptes. Choisis **Automatique (IA)** avant de démarrer le compte dans le dashboard. Le modèle par défaut est `deepseek-flash`, avec le raisonnement désactivé. Tu peux choisir un autre modèle de l’API avec `DEEPSEEK_MODEL` dans le même fichier. [Accès à l’API DeepSeek](https://api-docs.deepseek.com/)

La fiche de destination est enregistrée dans le `profile.json` du compte. Si une option a un libellé inhabituel et que le premier pays préféré n’est pas déjà identifié, DeepSeek reçoit uniquement les deux classements et les options de cette question pour identifier les pays. Le bot applique ensuite la même règle de priorité aux options proposées. Les noms reconnus sont traités localement. Le délai d’attente de l’API est limité à une seconde. Sans réponse exploitable, le bot utilise les pays reconnus localement et sollicite Telegram si aucun choix n’est identifiable en mode guidé. [Tarifs DeepSeek](https://api-docs.deepseek.com/quick_start/pricing/)

Pour associer une question à un champ inconnu en mode automatique, DeepSeek reçoit le libellé de la question et les noms des champs. Le bot lit ensuite la valeur correspondante dans la fiche locale. Si `model` est renseigné, Ollama réalise cette association et peut aussi appliquer une consigne `ifUnavailable` à un champ classé. En mode manuel, Telegram demande les réponses qui manquent.

## Périmètre et vérification

- Cette version traite les formulaires sur une page avec bouton **Envoyer** ou **Submit**, champs texte, choix unique, liste déroulante et sélection d’une seule case par question. Les grilles, pièces jointes, sélections multiples obligatoires et parcours en plusieurs sections nécessitent une intervention.
- Les sessions, la fiche et les traces d’envoi restent sur cette machine et sont exclues de Git. Un marqueur dans `.sessions/submissions` empêche de soumettre deux fois le même formulaire, même via un autre lien ou après redémarrage. En cas d’envoi incertain, vérifier la réponse auprès de Google ou des organisateurs avant toute reprise manuelle.
- L’écoute repose sur la bibliothèque communautaire whatsapp-web.js et l’interface Web de WhatsApp. Leur évolution peut interrompre la détection. Tester avec le groupe et un formulaire représentatif avant la manche. [Projet whatsapp-web.js](https://wwebjs.dev/)
- `npm.cmd test` vérifie les filtres, les décisions et le parcours dans Chrome avec des réponses réseau simulées. Le délai réel inclut aussi l’acheminement du message, le chargement de Google Forms et la confirmation du serveur.

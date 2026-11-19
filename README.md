# Inscriptions aux stages d’été

Le bot écoute le groupe WhatsApp d’un étudiant. À l’arrivée d’un lien Google Forms, il ouvre le formulaire dans Chrome, reporte les données de la fiche et choisit la première destination disponible dans l’ordre indiqué. Il dispose d’un mode simulation pour voir les réponses avant d’activer l’envoi automatique.

Pour suivre une inscription dans le code, de la réception du message au choix du pays, consulte le [guide de lecture pour développeurs Python, Java ou C++](LIRE-LE-CODE.md).

Pour voir les modules et le parcours complet d’un formulaire, ouvre les [schémas Mermaid du projet](ARCHITECTURE.md).

## Préparer la troisième manche

Installer Node.js 20 ou plus récent et Google Chrome. Pour préparer le compte principal sur une nouvelle installation, exécuter ces commandes PowerShell depuis le dossier du projet.

```powershell
npm.cmd ci
Copy-Item profile.example.json profile.json
npm.cmd run groups
```

1. Scanner le QR affiché dans la fenêtre WhatsApp Web depuis les appareils connectés du téléphone. Le terminal affiche les noms et identifiants des groupes.
2. Dans `profile.json`, renseigner `groupId` et les données de l’étudiant. Un lien Google Forms seul suffit à déclencher la détection dans ce groupe. Pour limiter le remplissage à un formulaire précis, renseigner son titre dans `formTitle`. Un titre vide autorise le remplissage de tout formulaire compatible du groupe.
3. Renseigner les variantes de chaque question dans `labels`. Utiliser `value` pour une donnée fixe et `ranked` pour les choix par ordre de préférence. Si « Espagne » est en tête mais que seuls « Portugal » et « Italie » restent, la fiche d’exemple choisit « Portugal ».
4. Si le formulaire exige un compte Google, lancer `npm.cmd start -- --google`, connecter le compte étudiant, puis fermer cette fenêtre. La session est conservée pour le jour de la manche.

## Utiliser plusieurs comptes sur le même PC

Le lancement habituel utilise la fiche et les sessions du compte principal. Pour ajouter une personne, choisir un identifiant local, par exemple `alice`, puis utiliser **le même identifiant pour toutes ses commandes**.

1. Lancer `npm.cmd run groups -- --user alice`. Le programme crée `users/alice/profile.json` depuis le modèle. Scanner le QR avec le téléphone d’Alice, puis renseigner son groupe et ses réponses dans cette nouvelle fiche.
2. Si une connexion Google est nécessaire, lancer `npm.cmd start -- --user alice --google` et connecter son compte dans cette fenêtre.
3. Pour ses alertes Telegram, créer `users/alice/.env` avec son token et lancer `npm.cmd run telegram:lier -- --user alice`.
4. Dans un terminal dédié, lancer `npm.cmd start -- --user alice` en simulation. Ajouter `--submit` pour l’envoi automatique. Répéter dans un autre terminal avec un autre identifiant pour faire fonctionner les deux comptes simultanément.

Chaque personne a deux fenêtres Chrome identifiées dans le titre des onglets, une pour WhatsApp et une pour Google. Les cookies, la fiche, le destinataire Telegram et les traces d’envoi sont propres à son dossier. Fermer sa fenêtre Google arrête son instance. Ces dossiers organisent les sessions sur un même compte Windows. Toute personne ayant accès à ce compte Windows peut aussi accéder à leurs fichiers.

## Activer les alertes privées Telegram

1. Dans Telegram, créer un bot avec `/newbot` auprès de @BotFather.
2. Dans le fichier local `.env`, compléter la ligne `TELEGRAM_BOT_TOKEN=` avec le token. Si le projet vient d’être cloné, créer ce fichier à la racine. Node.js 20.12 ou plus récent lit le fichier automatiquement. Sur une version 20 antérieure, définir la variable système du même nom.
3. Lancer `npm.cmd run telegram:lier` depuis le dossier du projet. Ouvrir le lien affiché et appuyer sur **Démarrer**, ou envoyer la commande personnelle affichée en privé au bot depuis le téléphone. La liaison est enregistrée sous `.sessions`. Activer les notifications et le son de cette discussion sur le téléphone.
4. Lancer le bot comme ci-dessous. En simulation comme en envoi automatique, chaque nouveau message WhatsApp admissible déclenche une seule alerte **Formulaire Google reçu ✅**, même s’il contient plusieurs liens ou revient dans l’historique. L’alerte part à la détection, avant la vérification du titre. Le traitement des formulaires continue si Telegram est indisponible.

## Faire un essai puis activer l’envoi

Lancer `npm.cmd start` et attendre **Écoute active**. Publier un lien de formulaire d’essai correspondant aux filtres dans un groupe de test configuré dans la fiche. Chrome affiche les réponses et le terminal indique la durée du remplissage. Le mode simulation laisse le bouton Envoyer à l’utilisateur. Google peut enregistrer un brouillon pour un compte connecté. [Aide Google Forms](https://support.google.com/docs/answer/2839737)

Pour la manche réelle, arrêter la simulation avec Ctrl+C, mettre l’identifiant du vrai groupe dans la fiche et lancer **avant l’annonce** la commande suivante. Garder l’ordinateur éveillé, connecté et les fenêtres ouvertes.

```powershell
npm.cmd start -- --submit
```

Le bot tente une reconnexion si WhatsApp Web se déconnecte. À chaque connexion il relit les 50 derniers messages du groupe et traite uniquement ceux reçus depuis le démarrage du programme. Les liens directs et les liens courts `forms.gle` sont pris en charge. Le journal distingue le formulaire rempli de la réponse confirmée par Google. Les durées commencent à la détection locale du message. La confirmation porte sur l’enregistrement de la réponse. L’attribution du pays dépend des organisateurs.

## Décisions du modèle

Par défaut, les libellés et préférences de la fiche suffisent, sans délai d’inférence. Pour interpréter un intitulé inédit ou départager des destinations hors classement, installer Ollama sur la machine et choisir un modèle local déjà téléchargé. Par exemple, après `ollama pull llama3.2:3b`, renseigner `"model": "llama3.2:3b"`. Un lancement de `ollama run llama3.2:3b` avant la manche permet de charger le modèle en mémoire. [Documentation Ollama](https://docs.ollama.com/faq)

Pour un champ classé, `ifUnavailable` précise comment choisir si aucune préférence n’est proposée. Sans cette consigne, le bot s’abstient. Le modèle reçoit les libellés ou les options et la consigne, et renvoie un indice. Les identités et numéros de la fiche sont copiés directement. Une question obligatoire sans réponse exploitable suspend l’envoi et son libellé apparaît dans le terminal. [Sorties structurées Ollama](https://docs.ollama.com/capabilities/structured-outputs)

## Périmètre et vérification

- Cette version traite les formulaires sur une page avec bouton **Envoyer** ou **Submit**, champs texte, choix unique, liste déroulante et sélection d’une seule case par question. Les grilles, pièces jointes, sélections multiples obligatoires et parcours en plusieurs sections nécessitent une intervention.
- Les sessions, la fiche et les traces d’envoi restent sur cette machine et sont exclues de Git. Un marqueur dans `.sessions/submissions` empêche de soumettre deux fois le même formulaire, même via un autre lien ou après redémarrage. En cas d’envoi incertain, vérifier la réponse auprès de Google ou des organisateurs avant toute reprise manuelle.
- L’écoute repose sur la bibliothèque communautaire whatsapp-web.js et l’interface Web de WhatsApp. Leur évolution peut interrompre la détection. Tester avec le groupe et un formulaire représentatif avant la manche. [Projet whatsapp-web.js](https://wwebjs.dev/)
- `npm.cmd test` vérifie les filtres, les décisions et le parcours dans Chrome avec des réponses réseau simulées. Le délai réel inclut aussi l’acheminement du message, le chargement de Google Forms et la confirmation du serveur.

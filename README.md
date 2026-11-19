# Inscriptions aux stages d’été

Le bot écoute le groupe WhatsApp d’un étudiant. À l’arrivée d’un lien Google Forms, il ouvre le formulaire dans Chrome, reporte les données de la fiche et choisit la première destination disponible dans l’ordre indiqué. Il dispose d’un mode simulation pour voir les réponses avant d’activer l’envoi automatique.

Pour suivre une inscription dans le code, de la réception du message au choix du pays, consulte le [guide de lecture pour développeurs Python, Java ou C++](LIRE-LE-CODE.md).

Pour voir les modules, les quatre modes de lancement et le parcours complet d’un formulaire, ouvre les [schémas Mermaid du projet](ARCHITECTURE.md).

## Préparer la troisième manche

Utiliser une copie du projet par étudiant, avec Node.js 20 ou plus récent et Google Chrome installé. Dans PowerShell, depuis ce dossier, exécuter une fois les commandes suivantes sur une nouvelle installation.

```powershell
npm.cmd ci
Copy-Item profile.example.json profile.json
npm.cmd run groups
```

1. Scanner le QR affiché dans la fenêtre WhatsApp Web depuis les appareils connectés du téléphone. Le terminal affiche les noms et identifiants des groupes.
2. Dans `profile.json`, renseigner `groupId`, le nom du formulaire dans `formTitle` et les véritables données de l’étudiant. Si le titre est inconnu, remplacer `formTitle` par `"messagePhrase": "troisième manche"` avec une expression distinctive attendue dans **le même message que le lien**. Si les deux filtres sont présents, les deux doivent correspondre. Les accents, la casse et la ponctuation sont ignorés.
3. Renseigner les variantes de chaque question dans `labels`. Utiliser `value` pour une donnée fixe et `ranked` pour les choix par ordre de préférence. Si « Espagne » est en tête mais que seuls « Portugal » et « Italie » restent, la fiche d’exemple choisit « Portugal ».
4. Si le formulaire exige un compte Google, lancer `npm.cmd start -- --google`, connecter le compte étudiant, puis fermer cette fenêtre. La session est conservée pour le jour de la manche.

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

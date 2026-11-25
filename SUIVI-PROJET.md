# Suivi du projet — Inscriptions aux stages d’été

**Point au 25 novembre 2026.** Finemchi Local prépare les formulaires d’échange sur Windows à partir de la fiche et du classement des pays. Les essais automatisés utilisent Chrome et des services simulés. Le formulaire réel de la troisième session reste à vérifier. [Guide de Finemchi Local](local/README.md)

## But du projet

Lorsqu’un lien d’inscription paraît dans son groupe WhatsApp, l’étudiant veut être averti et retrouver un Google Forms rempli avec ses coordonnées et ses préférences de stage. Par exemple, s’il classe Espagne, Portugal, Italie et que seules l’Italie et le Portugal restent disponibles, le bot choisit le Portugal. La simulation permet de vérifier le résultat dans Chrome. L’envoi automatique s’active explicitement avec `--submit`.

À terme, l’objectif est de faire fonctionner **jusqu’à une dizaine d’utilisateurs sur le même PC Windows**. Chacun doit pouvoir utiliser ses comptes WhatsApp et Google, recevoir ses propres alertes et répondre au même formulaire indépendamment des autres.

## Parcours du tableau de bord

| Fonction | Comportement implémenté |
| --- | --- |
| Détection WhatsApp | Un lien Google Forms seul suffit dans le groupe configuré. Après une reconnexion, le bot relit jusqu’à 50 messages récents, écarte ceux qui précèdent son démarrage et reconnaît les identifiants déjà vus. |
| Alerte Telegram | Une discussion privée liée reçoit « Formulaire Google reçu ✅ » dès la détection. Cette alerte indique que le lien est arrivé. La confirmation d’envoi du formulaire intervient plus tard, dans le terminal. |
| Remplissage | Le bot utilise la fiche locale, les libellés connus et le classement des choix. Ollama est facultatif. Le titre du formulaire peut restreindre le remplissage. |
| Envoi | En simulation, le formulaire reste rempli à l’écran. Avec `--submit`, le bot vérifie les champs, réserve l’envoi sur disque et attend la confirmation de Google. Un envoi incertain garde le statut « à vérifier ». |
| Plusieurs utilisateurs | Chaque processus dispose de sa fiche, de ses sessions Chrome et de ses traces d’envoi. Les titres des onglets indiquent la personne et le service. Le compte principal conserve sa commande `npm.cmd start`. |

Le parcours du tableau de bord couvre les formulaires sur **une seule page** avec champs texte, choix simples, cases à sélection unique ou listes déroulantes.

## Parcours Windows avec Finemchi Local

- La fiche enregistre le comité local, la faculté et son campus, l’année d’études, le programme et le matricule.
- Les cinq premières positions du classement répondent aux questions de pays de premier à cinquième choix. Un contrat ambigu demande une réponse dans l’application.
- La préparation passe par les sections successives de Google Forms. Elle s’arrête sur **Envoyer** pour laisser l’étudiant vérifier et envoyer le formulaire dans Chrome.
- Un scénario Chrome de sept pages inspiré de la deuxième session a vérifié la préparation sans soumission. Le portable Windows a aussi été testé avec fermeture et reprise de la fiche et du classement.

## Vérifications et prochaines étapes

| État | Vérification | Résultat obtenu ou attendu |
| --- | --- | --- |
| Vérifié | Parcours dans Chrome avec réseau simulé | Le test compte zéro envoi après la simulation, un après l’envoi et toujours un après la seconde réception du lien. |
| Vérifié | Liaison Telegram avec API simulée | Seule la discussion privée qui présente le code de liaison reçoit l’alerte dans le test. |
| Vérifié | Deux profils Chrome simultanés | Chaque profil conserve ses propres cookies. Fermer le premier navigateur laisse le second actif. |
| Vérifié | Cinq questions génériques | Pour chaque libellé du formulaire d’exemple, le bot reprend la valeur du profil ou laisse la réponse vide, sans consulter l’IA. |
| Vérifié | Mode manuel | Les tests couvrent la succession de deux questions manquantes dans Chrome et, avec Telegram simulé, le rejet des réponses périmées, la correction d’un choix et le passage d’une question facultative. |
| Vérifié en simulation | Liaison WhatsApp à distance | Le test vérifie la réutilisation d’une session et le parcours par numéro, du bouton dans la bonne discussion jusqu’au choix du groupe. |
| À faire en premier | Un compte, un groupe de test, un lien seul, en simulation | Observer l’alerte sur le téléphone et les réponses de la bonne personne dans Chrome. |
| À confirmer | Envoi réel sur un formulaire d’essai | Vérifier côté Google qu’une seule réponse est enregistrée pour cet utilisateur après une nouvelle publication du lien. |
| À mesurer | Montée progressive jusqu’à dix utilisateurs sur le PC cible | Relever la mémoire utilisée, le délai entre détection et remplissage et les éventuelles déconnexions. |

## À vérifier plus tard

- [ ] **Compte Google affiché en haut du formulaire.** Sur deux formulaires d’essai, vérifier quel compte apparaît à côté de « Changer de compte » dans la fenêtre Chrome de chaque utilisateur. Contrôler ensuite, côté organisateur, si l’adresse accompagne la réponse dans chacun des deux cas : lorsque l’en-tête indique « Non partagé » et lorsque le formulaire collecte l’adresse e-mail vérifiée.
- [ ] **Code de liaison WhatsApp sur téléphone.** L’essai autorisé a atteint l’écran de liaison par numéro sur la page officielle. Aucun code n’y est apparu pendant les 45 secondes d’observation. Le bot sélectionne l’indicatif dans le formulaire et signale cet état séparément d’un numéro refusé.

## Journal d’avancement

| Date | Étape livrée | Repère |
| --- | --- | --- |
| 25/11/2026 | Prise en charge des champs d’échange, des pays classés et des formulaires à plusieurs sections dans Finemchi Local | [Parcours Windows](local/README.md#premier-parcours) |
| 21/11/2026 | Bot Telegram partagé, fichier de token privé et routage des réponses de plusieurs profils | [Configuration commune](README.md#activer-les-alertes-privées-telegram) |
| 21/11/2026 | Configuration Telegram d’un profil existant dans le dashboard ou avec l’option T du menu terminal | [Menu dans le terminal](README.md#menu-dans-le-terminal) |
| 21/11/2026 | Création de comptes depuis le dashboard, liaison Telegram et choix simulation/réel et manuel/automatique par compte | [Tableau de bord administrateur](README.md#tableau-de-bord-administrateur) |
| 21/11/2026 | Pilotage simultané des simulations, verrou par compte partagé avec le terminal et journal d’activité dans le dashboard | [Tableau de bord administrateur](README.md#tableau-de-bord-administrateur) |
| 18/11/2026 | Création du dépôt | `e1924a8` |
| 19/11/2026 | Première version du bot d’inscription WhatsApp → Google Forms | `8c41c2b` |
| 19/11/2026 | Documentation de l’architecture et du parcours d’un formulaire | `3fe193a` |
| 19/11/2026 | Détection par lien seul, alertes Telegram et sessions séparées par utilisateur | `62836b2` |
| 19/11/2026 | Ajout du nom complet, du téléphone, du statut de membre, de l’année et de l’université à renseigner dans la fiche | [Modèle de profil](profile.example.json) |
| 19/11/2026 | Mode manuel Telegram pour compléter un formulaire avec les réponses de son utilisateur | [Mode d’emploi](README.md#répondre-aux-questions-manquantes-sur-telegram) |
| 19/11/2026 | Préparation des cinq réponses du profil sur Telegram avant l’écoute | [Mode d’emploi](README.md#compléter-le-profil-avant-le-premier-formulaire) |
| 19/11/2026 | Liaison WhatsApp à distance par code et sélection du groupe depuis Telegram | [Mode d’emploi](README.md#connecter-whatsapp-à-distance-depuis-le-téléphone) |
| 19/11/2026 | Création guidée d’un utilisateur avec la commande `user:add` | [Mode d’emploi](README.md#connecter-whatsapp-à-distance-depuis-le-téléphone) |
| 19/11/2026 | WhatsApp Web tourne en arrière-plan et démarre directement la liaison par numéro en mode distant | [Mode d’emploi](README.md#connecter-whatsapp-à-distance-depuis-le-téléphone) |
| 19/11/2026 | Correction de la liaison sur la page WhatsApp Web `/login/`, vérifiée dans Chrome avec un code simulé | [Mode d’emploi](README.md#connecter-whatsapp-à-distance-depuis-le-téléphone) |

À chaque étape terminée, ajouter une ligne datée au journal et reporter le résultat observé dans le tableau des vérifications. Pour une mesure de charge, préciser le nombre d’utilisateurs actifs et le PC utilisé afin que le résultat puisse être comparé au prochain essai.

## Pour reprendre le travail

- Pour reprendre le chantier d’écoute continue après un compactage de la conversation, lire le plan ci-dessous.
- Installer le projet, lier les comptes ou lancer une simulation : [mode d’emploi](README.md).
- Retrouver les modules et suivre leurs échanges : [schémas Mermaid](ARCHITECTURE.md).
- Comprendre les fonctions JavaScript à partir d’un exemple : [guide de lecture Python, Java et C++](LIRE-LE-CODE.md).
- Relancer les vérifications locales : `npm.cmd test`. Les scénarios se trouvent dans le [dossier de tests](test/).

### Plan de reprise de l’écoute continue

Les trois lots ci-dessous sont implémentés sur le projet local. La [configuration de la reprise et du compte maître](README.md#reprendre-lécoute-après-une-coupure) est décrite dans le mode d’emploi. Le déploiement Ubuntu attend l’arrivée du VPS. Le plan a été préparé avec `gpt-6.2-sol` (`high`) puis exécuté par lot avec `gpt-6-luna` (`medium`).

1. **Reprise automatique.** Mémoriser par profil l’activation de la reprise, la discussion et les modes validés après une première mise en écoute. Au redémarrage du tableau de bord, reprendre les profils activés. Enregistrer l’arrêt volontaire avant d’arrêter le processus. Pour une panne récupérable, retenter avec un délai progressif. Pour une session expirée, demander une intervention. Autoriser explicitement la reprise en envoi réel pour chaque profil. Vérifier qu’un profil activé revient en écoute, qu’un arrêt volontaire persiste et que la simulation reste en simulation.
2. **Compte maître Telegram.** Autoriser localement l’identifiant d’une conversation privée personnelle sur le bot existant, indépendamment des liaisons de profil. Prévoir `/etat` et `/etat <profil>` en lecture seule, ainsi que des alertes dédupliquées pour les arrêts, les pannes persistantes, les interventions et les retours en écoute. Les propriétaires gardent leurs commandes habituelles. Tester le refus des demandes d’état global venant d’autres comptes. Une alerte pendant une panne complète de la machine dépendra d’une surveillance externe.
3. **Rattrapage des liens.** Enregistrer par profil les liens en attente avant de les ouvrir. Après une coupure imprévue, relire une fenêtre bornée de l’historique de la discussion et signaler toute lacune au compte maître. Après un arrêt volontaire, repartir de l’heure du nouveau démarrage. Dédupliquer les messages reçus en direct et dans l’historique. Conserver les marqueurs d’envoi Google Forms : une tentative dont la confirmation manque reste à vérifier. Tester qu’un lien reçu pendant la coupure puis en direct déclenche un seul envoi sur un formulaire de test.

### Plan 1 — Écouter plusieurs groupes WhatsApp

Exécution par `gpt-6.1-terra` (`medium`). Enregistrer la sélection de discussions par profil et reprendre les anciennes fiches qui contiennent un seul ID. Permettre à l’utilisateur de choisir plusieurs groupes sur Telegram avant l’écoute. Surveiller la sélection avec une seule session WhatsApp et une file de traitement par profil. Après une coupure, rattraper les liens de chaque groupe et conserver la protection contre les doubles envois. Vérifier l’écoute de deux groupes, le rejet d’une discussion hors sélection et la reprise d’un ancien profil.

### Plan 2 — Vérifier un profil de bout en bout

Exécution par `gpt-6.1-terra` (`medium`). Configurer un groupe WhatsApp privé et un Google Form d’essai contrôlé par l’administrateur. Après la saisie de la fiche, faire parvenir l’invitation sur Telegram et attendre que le propriétaire indique avoir rejoint le groupe. Publier le lien d’essai et traiter uniquement cette publication. Après confirmation de Google Forms, envoyer par e-mail le lien et les réponses effectivement saisies. Recueillir la validation du propriétaire sur Telegram. Vérifier l’isolation du groupe, du formulaire et des traces d’envoi, puis simuler le parcours complet et ses erreurs.

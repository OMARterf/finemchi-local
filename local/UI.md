# Finemchi Local : documentation de l'interface

État au 25 novembre 2026.

Finemchi Local est une application de bureau Windows (Electron). Elle surveille des discussions WhatsApp et ouvre les liens Google Forms reçus dans un Chrome dédié. Elle remplit ces formulaires depuis la fiche de l'utilisateur et s'arrête toujours avant « Envoyer ». Ce document décrit chaque écran du dossier `local/` : son rôle, son contenu, ses actions et ses messages. Chaque point est marqué **Existant** (déjà dans le code) ou **Besoin** (attendu mais absent ou incomplet).

## Vue d'ensemble

La fenêtre mesure 1080 × 760 (minimum 840 × 600). Elle se compose d'une barre latérale fixe et d'une zone de contenu. Une seule instance tourne à la fois : un second lancement remet la fenêtre existante au premier plan.

**Barre latérale (Existant)**

- Logo « finemchi LOCAL », libellé « ESPACE PERSONNEL ».
- Six onglets : Accueil, Ma fiche, Discussions, Documents PDF, Assistant IA, Questions. L'onglet Questions porte une pastille rouge « 1 » quand une question attend.
- En bas : un point vert ou gris avec le statut WhatsApp, puis le bouton de thème clair ou sombre (mémorisé sur le PC).

**En-tête (Existant)** : « APPLICATION LOCALE », le titre de la page et la mention fixe « Envoi manuel des formulaires ».

**Bandeau de notification (Existant)** : sous l'en-tête, un bandeau affiche le résultat d'une action (« Fiche enregistrée. ») ou son erreur, en rouge. Il disparaît après 6,5 secondes. Il n'affiche que les messages produits par l'écran lui-même ou par une action refusée.

**Besoin** : le bandeau doit aussi afficher les messages d'arrière-plan du moteur (déconnexion WhatsApp, historique incomplet, erreurs de tâche). Aujourd'hui, ces messages sont enregistrés mais jamais affichés (voir Écarts).

**Premier lancement (Existant)** : si la fiche est vide, l'application ouvre directement Ma fiche.

### Libellés de statut à afficher (Besoin)

Le code affiche ses codes internes en anglais. Les libellés français attendus sont les suivants.

| Code WhatsApp | Libellé attendu |
| --- | --- |
| idle | Non connecté |
| connecting | Connexion en cours |
| pairing | Code prêt, à saisir dans WhatsApp |
| needsPhone | Liaison à refaire |
| syncing | Synchronisation des discussions |
| ready | Connecté |
| disconnected | Déconnecté |
| error | Erreur de connexion |

| Code formulaire | Libellé attendu |
| --- | --- |
| queued | En attente |
| preparing | En préparation |
| question | Réponse nécessaire |
| ready | Prêt à envoyer dans Chrome |
| paused | En pause |
| uncertain | Envoi à vérifier |
| cancelled | Annulé |

| Code navigateur | Libellé attendu |
| --- | --- |
| idle / ready / disconnected | Non ouvert / Ouvert / Fermé |
| dedicated / existing | Chrome dédié / Chrome existant |

## Accueil (Tableau de bord)

**Rôle** : démarrer l'écoute et suivre chaque formulaire, du lien reçu jusqu'à la vérification de l'envoi.

### Carte « Prêt à suivre vos inscriptions » (Existant)

- Une liste de quatre étapes cliquables, cochées une fois faites : Créer ma fiche, Classer mes destinations, Connecter WhatsApp, Choisir les discussions. Chaque étape ouvre l'écran concerné.
- Le bouton **Démarrer l'écoute** reste grisé tant que WhatsApp n'est pas connecté ou qu'aucune discussion n'est choisie. Une fois l'écoute lancée, il devient **Arrêter l'écoute**.
- Une pastille « En écoute » ou « À l'arrêt ».
- Au démarrage de l'écoute, Finemchi relit les 50 derniers messages de chaque discussion choisie. Il remonte jusqu'à 5 minutes avant le début de l'écoute.

### Carte « Formulaire en cours » (Existant)

Sans formulaire, la carte affiche « Aucun formulaire en cours. ». Avec un formulaire, elle montre :

- son titre (ou son lien) et son statut ;
- en rouge, l'erreur qui l'a mis en pause ;
- un avis du formulaire, par exemple « Question obligatoire sans réponse : complète-la dans Chrome, puis continue le formulaire. » ou « Bouton non reconnu : continue le formulaire dans Chrome. » ;
- en mode IA, « Réponses proposées par l'IA (à vérifier) : … » et « Questions laissées vides : … » ;
- le rappel « L'envoi final se fait dans la fenêtre Chrome. L'application ne clique jamais sur « Envoyer ». ».

| Bouton | Visible quand | Effet |
| --- | --- | --- |
| Afficher dans Chrome | Toujours | Met l'onglet du formulaire au premier plan. |
| Reprendre | Statut autre que prêt ou à vérifier | Relance le remplissage là où il s'est arrêté, par exemple après une connexion Google ou une correction dans Chrome. |
| Vérifier l'envoi | Statut prêt | Cherche la page de confirmation Google. Si elle est là, le formulaire est terminé et retiré ; sinon, un message d'erreur s'affiche. |
| J'ai vérifié l'envoi dans Google Forms | Statut à vérifier | Marque le formulaire comme envoyé, sans contrôle. |
| Préparer à nouveau | Statut à vérifier | Ferme l'onglet et remet le formulaire en tête de file pour un nouveau remplissage. |
| Ignorer | Toujours | Abandonne le formulaire et le range dans « Formulaires annulés ». |

Un formulaire passe à « Envoi à vérifier » dans deux cas : son onglet a été fermé avant la vérification, ou l'application a été fermée alors qu'il était prêt.

**Besoin** : « Reprendre » ne devrait pas s'afficher pendant la préparation, car il répond alors « Le formulaire est encore en préparation. ». Le bouton « Ignorer » devrait s'appeler « Annuler », comme dans Questions et dans le README.

### Carte « Formulaires en attente » (Existant)

Elle n'apparaît que si elle contient au moins un formulaire. Quand un nouveau lien arrive alors que le formulaire en cours est prêt ou en pause, ce dernier est rangé ici avec son onglet Chrome, et le nouveau est préparé.

- Chaque ligne affiche le titre et le statut.
- Boutons : **Reprendre** ou **Vérifier l'envoi** ; pour un envoi à vérifier, **J'ai vérifié l'envoi** et **Préparer à nouveau** ; toujours **Ignorer**.
- Un clic ramène ce formulaire au premier plan. Si un autre formulaire est en préparation, le message est « Un autre formulaire est en préparation. ».

**Besoin** : garder sur chaque ligne la liste des réponses inventées et des questions vides. Aujourd'hui, ces listes ne s'affichent que sur la carte du formulaire en cours.

### Carte « Formulaires annulés » (Existant)

Elle liste les formulaires abandonnés avec Annuler ou Ignorer. Un bouton **Relancer** les remet en file d'attente.

**Besoin** : si le formulaire a déjà été envoyé, Relancer le retire sans rien dire. Il faut afficher « Ce formulaire a déjà été envoyé. ».

### Carte « File d'attente » (Existant)

Elle liste les liens détectés mais pas encore ouverts, chacun avec une pastille de statut. Vide, elle affiche « Les formulaires détectés apparaîtront ici. ». Un même formulaire n'est ajouté qu'une fois, même s'il revient sous un lien court forms.gle.

**Besoin** : afficher sous chaque lien le nom de la discussion d'origine. L'écran le prévoit, mais le moteur ne le fournit pas.

### Messages de l'Accueil

| Message | Quand |
| --- | --- |
| Choisis au moins une discussion WhatsApp. | Démarrer sans discussion |
| Connecte WhatsApp avant de démarrer la surveillance. | Démarrer sans connexion |
| La confirmation de ce formulaire Google Forms n'est pas visible. Termine l'envoi dans Chrome ou annule. | Vérifier l'envoi trop tôt |
| L'onglet du formulaire a été fermé. Vérifie l'envoi dans Google Forms avant de confirmer ou d'ignorer ce formulaire. | Onglet fermé avant la vérification |
| L'application a été fermée avant la vérification de l'envoi. Vérifie ce formulaire dans Google Forms avant de confirmer ou de l'ignorer. | Redémarrage avec un formulaire prêt |
| Vérifie dans Google Forms si ce formulaire a été envoyé, puis confirme ou ignore-le. | Reprendre un envoi à vérifier |
| Formulaire annulé introuvable. / Formulaire introuvable. | Liste périmée |
| Termine la connexion ou la vérification Google dans Chrome, puis réessaie. | Google demande une connexion |
| Le formulaire Google est inaccessible. | Formulaire fermé ou privé |
| Question à remplir manuellement : … | Question obligatoire d'un type non géré |
| Plusieurs choix identiques pour « … ». Sélectionne le bon choix directement dans Chrome, puis reprends le formulaire. | Deux options au même libellé |
| La section suivante ne s'est pas ouverte. Vérifie les champs dans Chrome. | Google refuse de passer à la page suivante |
| Google Forms signale une réponse invalide : … | Valeur refusée par le formulaire |

Une erreur de remplissage s'affiche en rouge sur la carte du formulaire, qui passe en pause. Un formulaire déjà envoyé est retiré sans message.

## Ma fiche

**Rôle** : saisir une fois les réponses personnelles que Finemchi réutilise dans chaque formulaire, et classer les destinations.

### Carte « Ma fiche, étape par étape » (Existant)

Un questionnaire de 10 étapes, une question à la fois. Il affiche une barre de progression et « Étape N sur 10 · X réponses renseignées ». Il s'ouvre sur la première étape vide.

| Étape | Contrôle |
| --- | --- |
| 1 Nom, 2 Prénom, 3 Téléphone | Champ texte |
| 4 Statut | Liste : Nouveau membre, Ancien membre |
| 5 Année d'études | Liste : 1re année à 7e année et plus |
| 6 Comité local | Liste « Ville — Association » |
| 7 Faculté | Champ texte avec suggestions à confirmer |
| 8 Programme | Liste des programmes |
| 9 Adresse e-mail | Champ texte |
| 10 Numéro étudiant | Champ texte (lettres et zéros initiaux conservés) |

- Boutons : **Retour**, **Passer** (laisse le champ vide), **Suivant**, puis **Enregistrer ma fiche** à la dernière étape.
- Faculté : il faut cliquer une suggestion ou **Garder « … » comme faculté**. Une fois la faculté confirmée, l'écran affiche « Faculté confirmée : … » et **Choisir une autre faculté**.
- Une valeur enregistrée absente de la liste reste visible sous la forme « Valeur enregistrée : … ».
- Rappel : « Les champs manquants pourront être demandés lors d'un formulaire. ».

### Carte « Destinations, par priorité » (Existant)

Une zone de texte avec un pays par ligne. Les lignes 1 à 5 répondent aux questions « 1er choix » à « 5e choix ». Une ligne vide garde son rang. Bouton **Enregistrer le classement**.

### Carte « Résumé » (Existant)

Les 10 champs, cochés ou non, et le nombre de destinations enregistrées.

### Messages

| Message | Quand |
| --- | --- |
| Fiche enregistrée. | Enregistrement réussi |
| Classement enregistré. | Enregistrement réussi |
| Choisissez une suggestion ou confirmez explicitement votre faculté. | Suivant sans faculté confirmée |
| Fiche de profil invalide. / Destinations invalides. | Données refusées par le moteur |

**Besoin** : les réponses ajoutées avec « Retenir cette réponse » rejoignent la fiche. Elles restent pourtant invisibles dans ce questionnaire, limité aux 10 champs fixes. Il faut une liste « Autres réponses retenues » pour les voir, les corriger ou les supprimer.

## Discussions WhatsApp

**Rôle** : lier le compte WhatsApp, choisir le Chrome qui ouvre les formulaires et cocher les discussions à surveiller.

### Carte « Connecter WhatsApp »

**Contenu (Existant)** :

- le champ « Numéro de téléphone » (exemple « +212 6... ») ;
- les boutons **Obtenir un code** et **Utiliser une session existante** ;
- quand il existe, le code d'association en gros caractères, avec **Copier** ;
- en bas, « Statut : … ».

Une fois connecté, la carte affiche « Votre compte WhatsApp est connecté. » et une pastille « Connecté », sans formulaire.

**Parcours de liaison attendu** (comportement cible du bouton « Obtenir un code ») :

1. L'utilisateur saisit son numéro international (+212…, 00212… ou 212… ; espaces, points et tirets acceptés). Un numéro invalide affiche tout de suite en rouge « Saisis un numéro international avec son indicatif, par exemple +212600000000. ».
2. Il clique **Obtenir un code**. Le statut passe à « Connexion en cours » et une fenêtre Chrome WhatsApp Web s'ouvre. Cette fenêtre doit rester ouverte.
3. En quelques secondes, le code à 8 caractères s'affiche sous la forme `ABCD-EFGH`, avec **Copier** (« Code copié. »). Le statut devient « Code prêt ». Le téléphone reçoit aussi une notification WhatsApp.
4. Sur le téléphone, l'utilisateur ouvre WhatsApp → **Appareils connectés** → **Connecter un appareil** → **Connecter plutôt avec un numéro de téléphone**, puis saisit le code.
5. Le code disparaît et le statut passe à « Synchronisation des discussions ».
6. Le statut devient « Connecté ». Le point de la barre latérale passe au vert et la liste des discussions se remplit.

**Autres cas**

- **Utiliser une session existante** reprend la liaison enregistrée sur ce PC, sans code. Si elle a expiré, le statut passe à « Liaison à refaire » et il faut redemander un code.
- Un échec d'authentification produit « Liaison WhatsApp à refaire : … ».
- Cliquer « Obtenir un code » alors que le compte est déjà connecté donne « WhatsApp est déjà connecté. ».
- Un échec de lancement met le statut en « Erreur de connexion ». Finemchi ne retente seul que si l'écoute est active ; pendant la première liaison, il faut recliquer. Ces messages ne sont pas affichés aujourd'hui (voir l'écart n° 1).

**Besoin** :

- Afficher clairement l'échec d'« Obtenir un code ». Aujourd'hui, seul « Statut : error » est visible, car le message d'erreur n'est jamais affiché.
- Indiquer combien de temps le code reste valable et proposer **Nouveau code**. Question ouverte : quelle est la durée de validité du code WhatsApp ?
- Prévenir que la fenêtre Chrome WhatsApp ne doit pas être fermée.
- Aucun bouton ne permet de délier le compte : pour changer de compte, il faut aujourd'hui le retirer depuis le téléphone. Une mention dans cette carte éviterait à l'utilisateur de chercher.

### Carte « Chrome pour les formulaires » (Existant)

- **Ouvrir Google** : ouvre accounts.google.com dans le Chrome dédié pour s'y connecter.
- **Utiliser Chrome dédié** : revient au Chrome géré par l'application.
- Le champ « Adresse de cette instance Chrome » (`http://127.0.0.1:9222`) et **Utiliser ce Chrome** : branchent l'application sur un Chrome lancé avec un port de débogage.
- Une ligne d'état, aujourd'hui sous la forme « idle dedicated » (voir les libellés attendus).

| Message | Quand |
| --- | --- |
| La connexion Chrome doit utiliser un port local. | Adresse non locale |
| Termine le formulaire ouvert avant de changer de session Chrome. | Changement avec un formulaire ouvert ou en attente |
| Reconnecte la session Chrome existante avant de reprendre. | Chrome existant fermé |

### Carte « Discussions à surveiller » (Existant)

- Une case à cocher par groupe ou contact, avec son nom et son identifiant, triés par nom. Chaque clic est enregistré aussitôt.
- Pour une discussion ajoutée pendant l'écoute, seuls les messages des 5 dernières minutes sont relus.
- **Actualiser** et le compteur « N sélectionnée(s) ».
- Liste vide : « Connectez WhatsApp pour afficher vos discussions. » ou « Aucune discussion trouvée. Attendez quelques instants puis actualisez. ».
- Erreur : « Discussion WhatsApp inconnue. ».

La carte affiche l'identifiant technique (`…@g.us`) sous chaque nom ; il ne sert qu'au diagnostic.

## Documents PDF

**Rôle** : indiquer quel PDF du PC joindre à chaque question de dépôt de fichier.

### Carte « Dossier des PDF » (Existant)

**Choisir un dossier** ouvre la boîte Windows « Choisir le dossier des PDF ». La carte affiche ensuite le chemin choisi (ou « Aucun dossier choisi ») et « N fichier(s) PDF trouvé(s) ».

### Carte « Associer les questions aux fichiers » (Existant)

- Une ligne par association : un champ « Libellé de la question » (exemple « CV (PDF) ») et une liste « Fichier PDF » remplie avec les PDF du dossier.
- **×** supprime une ligne, **+ Ajouter** en crée une, **Enregistrer** sauvegarde le dossier et les associations.
- Les libellés reconnus (CV, Lettre de motivation, Passeport, Attestation de scolarité, Relevé de notes, Diplôme, Carte d'identité, Certificat de langue…) servent aussi à l'IA. L'IA ne voit jamais les noms ni les chemins des fichiers.

| Message | Quand |
| --- | --- |
| Documents enregistrés. | Enregistrement réussi |
| Chaque association doit avoir un libellé et un fichier PDF. | Ligne incomplète |
| Dossier invalide | Dossier illisible |
| Choisis d'abord un dossier PDF. / Choisis un fichier PDF existant. / Le PDF doit se trouver dans le dossier choisi. | Pendant un formulaire, fichier manquant ou déplacé |

Quand aucune association ne correspond, Finemchi pose la question dans Questions avec la liste des PDF du dossier. En mode IA, une question de fichier sans association reste vide.

## Assistant IA

**Rôle** : choisir le mode de remplissage (Manuel, Assisté ou IA), le fournisseur et la clé API, et voir le résultat du dernier appel.

### Carte « Assistant IA pour les formulaires » (Existant)

- Un paragraphe résume les trois modes. Il précise que, hors Manuel, les questions non résolues et les données utiles de la fiche sont envoyées au fournisseur.
- Une ligne de statut du dernier appel IA (voir le tableau).
- **Mode** : « Manuel — la fiche, sinon une question », « Assisté — la fiche, sinon une réponse IA à valider », « IA — tout remplir sans rien demander ».
- **Fournisseur** : DeepSeek (modèle Flash, par défaut) ou Cerebras (GPT‑OSS 120B).
- **Clé API** (masquée) : à laisser vide pour garder la clé enregistrée. Windows la chiffre. Les variables `DEEPSEEK_API_KEY` et `CEREBRAS_API_KEY` sont prioritaires.
- « Une clé est disponible pour le fournisseur enregistré. » ou « Aucune clé disponible… », suivi de « Les changements s'appliquent au prochain formulaire. ».
- Boutons **Enregistrer** et **Effacer la clé enregistrée du fournisseur choisi**.

Un changement de réglage interrompt aussi l'appel IA en cours.

| Statut affiché | Cause |
| --- | --- |
| Dernier appel IA réussi | Réponse reçue et lisible |
| Clé API refusée | Erreur HTTP 401 ou 403 |
| Erreur du fournisseur (HTTP N) | Autre erreur HTTP |
| Délai dépassé | Pas de réponse en 5 secondes |
| Réponse illisible | Réponse hors format |
| Fournisseur injoignable | Pas de réseau ou serveur absent |
| Aucune clé API | Appel tenté sans clé |

Après un échec, la suite dépend du mode. En Assisté, les questions restantes sont posées comme en Manuel. En IA, rien n'est demandé : toute la page part dans « Questions laissées vides ». Seule une clé absente au début du formulaire fait passer tout le formulaire en Manuel.

| Message | Quand |
| --- | --- |
| Paramètres IA enregistrés. | Enregistrement réussi |
| Clé enregistrée effacée. Une variable d'environnement reste prioritaire. | Effacement réussi |
| Stockage sécurisé indisponible. | Windows ne peut pas chiffrer la clé |
| Paramètres IA invalides. / Fournisseur IA invalide. | Valeur refusée |

**Besoin** : en mode Assisté ou IA sans clé, l'application fonctionne en silence comme en Manuel. L'appel n'est même pas tenté, donc « Aucune clé API » ne s'affiche jamais. Il faut un avertissement visible dans cette carte et sur la carte du formulaire. Les erreurs IA doivent rester dans cette carte, sans bloquer le formulaire.

## Questions et modes de remplissage

**Rôle** : répondre à une question du formulaire que la fiche ne couvre pas, ou valider une proposition de l'IA.

Quand une question arrive, l'application bascule d'elle-même sur Questions et la pastille « 1 » apparaît. Tant que la question attend, les autres onglets ramènent à Questions : la navigation est bloquée. Sans question, l'écran affiche « Aucune question en attente ».

### Ordre de remplissage (Existant)

Pour chaque page, Finemchi remplit d'abord ce qu'il sait : les destinations classées, les champs de la fiche, les PDF associés et les correspondances mémorisées. Hors Manuel, il envoie ensuite les questions restantes à l'IA en un seul lot. Il applique alors le mode choisi, puis passe à la page suivante sans cliquer sur Envoyer.

| | Manuel | Assisté | IA |
| --- | --- | --- | --- |
| Appel IA | Jamais | Oui, questions restantes | Oui, questions restantes |
| Réponse tirée de la fiche par l'IA | — | Appliquée sans demander | Appliquée |
| Réponse inventée par l'IA | — | Affichée sous la question, à valider | Appliquée et listée « à vérifier » |
| Consentement ou déclaration | Question posée | Question posée | Laissé vide |
| Fichier sans association | Question posée | Question posée | Laissé vide |
| Question obligatoire sans réponse | Question posée | Question posée | Laissée vide ; arrêt sur la page |
| Fin | Formulaire prêt dans Chrome | Formulaire prêt dans Chrome | Formulaire prêt, avec les listes « inventées » et « vides » |

Il existe une exception en Manuel, et en Assisté quand l'IA ne propose rien. Une question **facultative** de type texte, date ou heure que la fiche ne couvre pas est alors sautée, sans rien demander ni signaler. Seules les questions obligatoires, les choix, les fichiers et les destinations classées sont posés. **Besoin** : au minimum, lister ces questions sautées comme en mode IA.

En mode IA, une question obligatoire laissée vide sur une page intermédiaire empêche Google de passer à la page suivante. Finemchi s'arrête alors et affiche « Question obligatoire sans réponse : complète-la dans Chrome, puis continue le formulaire. ». L'utilisateur continue ensuite seul dans Chrome.

### Écran « Une réponse est nécessaire » (Existant)

- En tête : le titre du formulaire, puis le libellé de la question et sa description.
- Selon le cas : « Réponse proposée par l'IA, absente de votre fiche » ; « Champs utilisés : … » ; la question reformulée par l'IA quand elle n'a pas su répondre.
- **Sans proposition** : le contrôle adapté (texte, date, heure, liste, cases à cocher ou liste de PDF) et le bouton **Envoyer la réponse**.
- **Avec proposition (mode Assisté)** : « Réponse proposée » s'affiche en lecture seule sous la question. **OK** la valide. Un double-clic sur la réponse ou **Modifier** ouvre le contrôle adapté, prérempli ; le bouton reste **OK**.
- **Retenir cette réponse pour les prochains formulaires** : visible sauf pour un fichier ou des cases multiples. Cette case ajoute la réponse à la fiche, sous le libellé de la question. Elle n'écrase jamais une valeur déjà remplie.
- **Mémoriser cette correspondance si la réponse proposée est conservée** : visible quand l'IA a relié la question à un champ de la fiche. Au prochain formulaire, cette question sera remplie depuis ce champ sans appel IA, dans tous les modes.
- **Annuler** : abandonne le formulaire, qui part dans « Formulaires annulés ». L'écran rappelle « Annuler interrompt ce formulaire. Aucun envoi automatique ne sera effectué. ».

| Message | Quand |
| --- | --- |
| Aucune question en attente ou réponse invalide. | Réponse envoyée après annulation |
| Choix indisponible : … | Option absente du formulaire |
| Valeur illisible (AAAA-MM-JJ ou JJ/MM/AAAA) : … | Date mal saisie |
| Réponse requise : … | Réponse vide à une question obligatoire |
| Google Forms n'a pas retenu la réponse : … | Google a ignoré la saisie |

Ces erreurs mettent le formulaire en pause ; on le reprend depuis l'Accueil.

**Besoin** :

- En mode IA, le formulaire reste déjà ouvert dans Chrome. Il manque l'affichage des réponses inventées et des questions vides une fois le formulaire rangé en attente.
- En mode IA, un appel IA raté (clé refusée, délai dépassé) vide toute la page sans rien demander. Le statut s'affiche dans la carte Assistant IA, mais la carte du formulaire doit aussi le signaler.

## Cycle de vie d'un formulaire

```mermaid
stateDiagram-v2
    [*] --> EnAttente : lien reçu
    EnAttente --> EnPreparation
    EnPreparation --> ReponseAttendue : question
    ReponseAttendue --> EnPreparation : réponse ou OK
    EnPreparation --> EnPause : erreur
    EnPause --> EnPreparation : Reprendre
    EnPreparation --> PretDansChrome : dernière page
    PretDansChrome --> Termine : Vérifier l'envoi
    PretDansChrome --> EnvoiAVerifier : onglet fermé ou redémarrage
    EnvoiAVerifier --> Termine : J'ai vérifié l'envoi
    EnvoiAVerifier --> EnAttente : Préparer à nouveau
    ReponseAttendue --> Annule : Annuler / Ignorer
    Annule --> EnAttente : Relancer
    Termine --> [*]

    EnAttente : En attente
    EnPreparation : En préparation
    ReponseAttendue : Réponse attendue
    EnPause : En pause
    PretDansChrome : Prêt dans Chrome
    EnvoiAVerifier : Envoi à vérifier
    Annule : Annulé
    Termine : Terminé
```

Un lien reçu attend son tour, se prépare page par page et s'arrête à l'état « Prêt dans Chrome ». L'utilisateur clique alors sur Envoyer, puis sur Vérifier l'envoi. Annuler (Questions) ou Ignorer (Accueil) mène à Annulé depuis n'importe quel état avant la fin. Quand un nouveau lien arrive, un formulaire prêt ou en pause peut aussi être rangé dans « Formulaires en attente ».

## Dialogues système et notifications Windows

| Fenêtre | Quand | Texte | Boutons |
| --- | --- | --- | --- |
| Boîte d'erreur « État local illisible » | Au démarrage, si le fichier d'état et sa copie sont corrompus | « Le fichier d'état local et sa copie de secours sont illisibles. », avec l'avertissement que la remise à zéro efface la liste anti-doublon et que le fichier corrompu est conservé | **Remettre à zéro**, **Quitter** (par défaut) |
| Boîte d'erreur « Démarrage impossible » | Toute erreur au lancement, y compris le refus ci-dessus (« Démarrage annulé : état local illisible. ») | Le message d'erreur | OK, puis fermeture |
| Avertissement « Formulaire prêt » | Fermeture de la fenêtre alors qu'un formulaire est prêt ou en pause | « Un formulaire préparé attend encore votre envoi. » + « Chrome restera ouvert pour que vous puissiez finir l'envoi. Au prochain démarrage, vérifiez ce formulaire dans Google Forms. » | **Quitter et laisser Chrome ouvert**, **Rester dans l'application** (par défaut, rouvre la fenêtre) |
| Notification Windows « Finemchi : surveillance interrompue » | Perte de WhatsApp pendant l'écoute | « Le navigateur WhatsApp a été fermé. Reconnexion en cours. » ou « WhatsApp déconnecté : … » | Aucun |
| Boîte Windows « Choisir le dossier des PDF » | Documents PDF | — | Choisir, Annuler |

**Reconnexion (Existant)** : après une perte de connexion pendant l'écoute, Finemchi retente au bout de 5 s, 15 s, 1 min, puis toutes les 3 min. Il ne retente pas si le compte a été délié depuis le téléphone. En reprenant, il relit les messages manqués. Si plus de 50 messages sont passés, il produit « Historique incomplet pour …. Vérifie les messages anciens dans WhatsApp. ».

**Fermeture (Existant)** : sans formulaire prêt ou en pause, l'application se ferme sans question et ferme le Chrome dédié. Avec « Quitter et laisser Chrome ouvert », Chrome reste ouvert ; au redémarrage, le formulaire passe à « Envoi à vérifier ».

**Besoin** :

- La confirmation de fermeture doit aussi couvrir un formulaire en préparation ou en attente de réponse. Aujourd'hui, fermer à ce moment-là quitte sans rien demander.
- Hors écoute, la perte de WhatsApp ne produit ni notification ni reconnexion. Seul le point gris de la barre latérale la montre.
- Les messages « Historique incomplet », « WhatsApp déconnecté » et « Liaison WhatsApp à refaire » doivent aussi s'afficher dans l'application, pas seulement dans la notification.

## Écarts entre la documentation et le code

L'écart le plus gênant est le premier : les messages du moteur ne s'affichent jamais dans la fenêtre. Les écarts sont classés par ordre d'impact.

| # | Sujet | Doc ou besoin | Code actuel | Fichier |
| --- | --- | --- | --- | --- |
| 1 | Messages d'arrière-plan | Les erreurs doivent être visibles | Le moteur produit un message (déconnexion, liaison à refaire, historique incomplet, erreur de lancement) que l'écran n'affiche nulle part | `renderer/app.js`, `runtime.js` |
| 2 | Mode Assisté | README : « sinon l'IA propose une réponse … vous la validez » | Seules les réponses inventées passent par OK ; une réponse que l'IA tire de la fiche est appliquée sans demander | `forms.js` |
| 3 | Mode Manuel | README et écran : « aucun appel IA » | Exact, mais les correspondances mémorisées s'appliquent aussi en Manuel, sans demander | `forms.js` |
| 4 | Clé absente | README : « si la clé manque, Finemchi reprend via Questions » | Clé absente : passage en Manuel, en silence (« Aucune clé API » ne s'affiche jamais). Appel raté ou délai dépassé : vrai en Assisté, faux en IA, où la page reste vide sans question | `runtime.js` |
| 5 | Listes du mode IA | Doivent rester visibles tant que le formulaire est ouvert | Visibles seulement sur la carte du formulaire en cours, perdues une fois le formulaire rangé « en attente » | `renderer/app.js` |
| 6 | Confirmation à la fermeture | Protéger tout formulaire en cours | Ne couvre que « prêt » et « en pause » | `main.js` |
| 7 | Alerte Windows | Prévenir quand le navigateur WhatsApp se ferme | Seulement pendant l'écoute | `runtime.js` |
| 8 | Libellés de statut | Interface en français | Codes bruts : « WhatsApp idle », « needsPhone », « paused », « uncertain », « idle dedicated » | `renderer/app.js` |
| 9 | Bouton d'abandon | README : « Annuler interrompt le formulaire actif » | « Annuler » dans Questions, « Ignorer » dans l'Accueil, avec le même effet | `renderer/app.js` |
| 10 | Listes en attente et annulés | Absentes du README | Existent, avec Reprendre, Vérifier l'envoi, J'ai vérifié l'envoi, Préparer à nouveau, Ignorer et Relancer | `README.md` |
| 11 | Relancer | — | Un formulaire déjà envoyé disparaît sans message | `runtime.js` |
| 12 | Mémoriser la correspondance | Absente du README | Deuxième case à cocher sur l'écran Questions | `README.md` |
| 13 | Retenir cette réponse | README : « ajoute la réponse à votre fiche » | N'écrase jamais une valeur existante ; la réponse ajoutée n'apparaît pas dans Ma fiche | `runtime.js`, `renderer/app.js` |
| 14 | Navigation | — | Bloquée sur Questions tant qu'une question attend | `renderer/app.js` |
| 15 | Reprendre | — | Visible pendant la préparation, et répond alors par une erreur | `renderer/app.js` |
| 16 | File d'attente | — | Le nom de la discussion d'origine est prévu à l'écran mais jamais fourni | `renderer/app.js`, `runtime.js` |
| 17 | Documentation de référence | SUIVI-PROJET.md et ARCHITECTURE.md cités comme sources | Absents de `local/`, où seul `README.md` existe. Les copies de la racine n'ont pas été lues, car elles sont hors périmètre | — |
| 18 | Questions facultatives | README : « sinon Finemchi pose la question » | En Manuel et en Assisté, une question facultative de type texte, date ou heure absente de la fiche est sautée sans être posée | `forms.js` |

Le parcours de liaison WhatsApp décrit plus haut est le comportement cible du bouton « Obtenir un code ».

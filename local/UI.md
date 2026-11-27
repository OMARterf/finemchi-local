# Finemchi Local : documentation de l'interface

État au 27 novembre 2026.

Finemchi Local est une application de bureau Windows (Electron). On lui donne le lien d'un Google Form et son heure d'ouverture. Elle recharge le lien jusqu'à ce que le formulaire s'ouvre, puis le remplit depuis la fiche de l'utilisateur. Elle s'arrête toujours avant « Envoyer », que l'utilisateur clique lui-même dans Chrome. La surveillance d'un groupe WhatsApp reste disponible en option, mais elle est désactivée par défaut.

Ce document décrit chaque écran du dossier `local/` : son rôle, son contenu, ses actions et ses messages. Chaque point est marqué **Existant** (déjà dans le code) ou **Besoin** (attendu mais absent ou incomplet). Depuis le 27 novembre 2026, `renderer/` est l’interface pixel V2 (l’ancienne V1 reste au tag git `ui-v1`). Son design est fixé dans `maquette-v2/DIRECTION.md`.

## Vue d'ensemble

La fenêtre mesure 1080 × 760 (minimum 840 × 600). Une seule instance tourne à la fois : un second lancement remet la fenêtre existante au premier plan.

**Barre du haut (Existant)**

- Le nom « finemchi_ ».
- Deux onglets : **Accueil** et **Réglages**.
- Le choix du thème : **Sombre** (par défaut), **Gris** ou **Clair**, mémorisé sur le PC.
- Le bouton **Journal**, qui ouvre un panneau latéral. Ce panneau affiche le dernier message du moteur et le statut du dernier appel IA. Sans message : « Aucun événement à afficher. ». **Fermer** ou la touche Échap le referment.

**Bandeau de notification (Existant)** : sous la barre du haut, un bandeau affiche le résultat d'une action (« Fiche enregistrée. ») ou son erreur, en rouge. Il affiche aussi chaque nouveau message du moteur (déconnexion WhatsApp, formulaire déjà envoyé…). Il disparaît après 6,5 secondes.

**Premier lancement (Existant)** : si la fiche est vide et qu'aucun formulaire n'est en cours ni programmé, l'application s'ouvre sur Réglages.

**Libellés de statut (Existant)** : l'interface affiche des libellés en français.

| Code WhatsApp | Libellé | Code formulaire | Libellé |
| --- | --- | --- | --- |
| idle | Non connecté | queued | En attente |
| connecting | Connexion en cours | preparing | En préparation |
| pairing | Code prêt, à saisir dans WhatsApp | question | Réponse nécessaire |
| needsPhone | Liaison à refaire | ready | Prêt à envoyer dans Chrome |
| syncing | Synchronisation des discussions | paused | En pause |
| ready | Connecté | uncertain | Envoi à vérifier |
| disconnected | Déconnecté | cancelled | Annulé |
| error | Erreur de connexion | | |

Pour le Chrome des formulaires : « Chrome dédié » ou « Chrome existant », avec « Non ouvert », « Ouvert » ou « Fermé ».

**Un seul formulaire à la fois (Existant)** : programmer un nouveau lien remplace le formulaire précédent. Les onglets ouverts sont fermés, et les listes « en attente » et « annulés » sont vidées. La liste anti-doublon des formulaires déjà envoyés est conservée.

## Accueil

**Rôle** : programmer un formulaire, suivre son ouverture et son remplissage, et répondre aux questions que la fiche ne couvre pas.

L'Accueil a une colonne principale et une colonne latérale.

### Carte « Programmer un formulaire » (Existant)

Elle s'affiche quand aucun formulaire n'est programmé.

- Le champ **Lien du formulaire** (`https://forms.gle/…` ou `docs.google.com/forms/…`).
- Le champ **Heure d'ouverture** (heures et minutes). Une heure passée de plus d'une heure est prise pour le lendemain.
- Le bouton **Programmer**, avec le rappel « Si le formulaire ne s'ouvre pas dans l'heure, Finemchi abandonne. ».

| Message | Quand |
| --- | --- |
| Colle un lien Google Forms (forms.gle/… ou docs.google.com/forms/…). | Lien absent ou invalide |
| Choisis une heure d'ouverture valide. | Heure absente |
| Choisis une ouverture dans les 7 prochains jours. | Heure trop lointaine |
| L'heure d'ouverture est passée depuis plus d'une heure. | Heure trop ancienne |
| Ce formulaire a déjà été envoyé. | Lien présent dans la liste anti-doublon |

L'erreur s'affiche sous le champ du lien, et le curseur revient dans ce champ.

### Attente de l'ouverture (Existant)

Une fois le lien programmé, la carte affiche :

- une ligne d'informations : « Ouverture prévue HH:MM », « Rechargements N », puis « Ouvert à HH:MM:SS » une fois le formulaire ouvert ;
- le titre « En attente de l'ouverture », puis « Le formulaire n'est pas encore ouvert » une fois l'heure passée ;
- quatre étapes : **Ouverture du lien**, **Rechargement n° N**, **Formulaire ouvert, remplissage**, **Prêt, clique sur Envoyer dans Chrome** ;
- avant l'heure, un compte à rebours « Ouverture dans HH:MM:SS » et une pastille « En attente » ; ensuite, la pastille devient « Rechargement n° N » ;
- les boutons **Recharger maintenant** et **Annuler**.

**Fonctionnement (Existant)**

1. Finemchi ouvre le lien dans Chrome 20 secondes avant l'heure prévue.
2. Tant que Google indique que le formulaire n'accepte pas de réponses, il recharge la page toutes les 3 secondes avant l'heure, puis toutes les secondes.
3. Dès que le formulaire s'ouvre, le remplissage commence dans le même onglet.
4. Si le formulaire ne s'ouvre pas dans l'heure qui suit l'heure prévue, Finemchi abandonne. Une notification Windows l'indique.
5. La programmation survit à une fermeture de l'application. À la réouverture, l'attente reprend, sauf si l'heure d'abandon est déjà passée.

| Message sous les étapes | Cause |
| --- | --- |
| Connecte-toi à Google dans Chrome. | Google demande une connexion |
| Chrome n'a pas pu charger le formulaire. | Page d'erreur de Chrome |
| La page ouverte ne contient pas le formulaire de réponse. | Page inattendue |
| Google Forms a répondu avec le code HTTP N. | Erreur du serveur Google |
| Impossible de charger le formulaire : … | Délai de chargement dépassé ou navigation impossible |

Ces erreurs n'arrêtent pas les rechargements. Si le formulaire qui s'ouvre a déjà été envoyé, la programmation est retirée avec « Ce formulaire a déjà été envoyé. ».

**Abandon (Existant)** : le titre devient « Formulaire abandonné », avec « Aucune ouverture en 1 h. » et le bouton **Reprogrammer**. Celui-ci revient à la carte de programmation, avec le lien déjà rempli.

### Formulaire en cours (Existant)

Pendant et après le remplissage, la carte affiche :

- un titre selon l'état : « N questions à répondre », « Remplissage en cours » (avec une barre de progression), « Application des réponses », « Formulaire en pause », « Envoi à vérifier », « Tout est rempli » ou « Prêt dans Chrome » ;
- le titre du formulaire ;
- les quatre étapes, soit celles de la programmation, soit pour un lien reçu par WhatsApp : **Lien reçu**, **Remplissage**, **Questions**, **Envoi dans Chrome** ;
- en rouge, l'erreur qui a mis le formulaire en pause ;
- un avis du formulaire, par exemple « Question obligatoire sans réponse : complète-la dans Chrome, puis continue le formulaire. » ou « Bouton non reconnu : continue le formulaire dans Chrome. » ;
- en mode IA, « Réponses proposées par l'IA (à vérifier) · … » et « Questions laissées vides · … » ;
- une fois prêt : « Il ne reste qu'à cliquer sur Envoyer dans Chrome. », ou « Vérifie les réponses, puis continue dans Chrome. » s'il reste un avis ou des questions vides.

| Bouton | Visible quand | Effet |
| --- | --- | --- |
| Afficher dans Chrome | Formulaire en cours | Met l'onglet du formulaire au premier plan. |
| Reprendre | En pause | Relance le remplissage là où il s'est arrêté. |
| J'ai vérifié l'envoi | Envoi à vérifier | Marque le formulaire comme envoyé et l'ajoute à la liste anti-doublon. |
| Préparer à nouveau | Envoi à vérifier | Ferme l'onglet et remplit à nouveau le formulaire. |
| Annuler | Toujours | Abandonne le formulaire et le range dans « Formulaires annulés ». |

Un formulaire passe à « Envoi à vérifier » quand l'application a été fermée alors qu'il était prêt.

### Infos du compte à compléter (Existant)

Tant qu'aucun formulaire n'est en cours de remplissage, programmé et en attente compris, l'Accueil fait un bilan de la fiche et pose une bulle par info manquante, sous la carte du formulaire.

- **Quelles infos** : chaque champ de **Ma fiche** encore vide, facultatifs compris (date de naissance en sélecteur de date, engagement et niveau d’anglais en liste), plus **Destinations** si aucun pays n'est classé et **Régions préférées** si aucune région n'est classée (ces deux bulles ouvrent le réglage Destinations). Les documents PDF n'y figurent pas : la colonne latérale affiche déjà « à compléter ».
- **Forme** : la même bulle que les questions, bordée d'or et avec un liseré doré à gauche pour la distinguer. Titre : le nom du champ ; aide : « Info du compte à compléter avant le lancement. ».
- **Réponse** : une case de texte, ou la liste de choix pour Statut, Année d'études, Comité local et Programme, puis **OK**. La valeur est enregistrée dans la fiche (« Prénom enregistré. ») et la bulle disparaît. Réponse vide : « Réponds avant de valider. ».
- **Faculté** et **Destinations** n'ont qu'un bouton **Compléter**, qui ouvre leur réglage : la faculté demande une confirmation, les destinations un classement.
- Les bulles disparaissent dès qu'un formulaire est en cours de remplissage et reviennent ensuite si une info manque toujours. Au tout premier lancement, une fiche entièrement vide ouvre directement **Ma fiche**.

### Questions (Existant)

Après le remplissage automatique d'une page, toutes les questions restantes de cette page s'affichent ensemble, une carte par question. La carte de programmation passe alors sous les questions.

- Chaque carte montre le libellé de la question et sa description.
- Le contrôle dépend du type : champ texte, date ou heure, boutons radio pour un choix unique, cases à cocher pour un choix multiple.
- En mode Assisté, la proposition de l'IA est déjà remplie ou cochée, marquée d'une étoile « Proposé par l'IA ». Selon le cas, la carte ajoute « Proposition de l'IA à vérifier. », « Champs utilisés · … » ou la question reformulée par l'IA.
- **Retenir cette réponse pour les prochains formulaires** (sauf pour les choix multiples) : ajoute la réponse à la fiche sous le libellé de la question. Une valeur déjà remplie n'est jamais écrasée.
- **Mémoriser cette correspondance si tu gardes la réponse proposée** : visible quand l'IA a relié la question à un champ de la fiche. Au prochain formulaire, cette question sera remplie depuis ce champ, sans appel IA.
- **OK** inscrit la réponse dans la page aussitôt. La carte se replie alors en ligne « ✓ question · réponse » (ou « Laissé vide »), avec **Modifier** pour la rouvrir tant que la page n'est pas terminée.
- Une réponse refusée par Google laisse la carte ouverte avec son erreur en rouge.
- Quand toutes les cartes de la page sont validées, Finemchi passe à la page suivante.

| Message sur une carte | Quand |
| --- | --- |
| Réponse requise : … | Réponse vide à une question obligatoire |
| Choisis une réponse : … | Choix unique déjà coché puis vidé |
| Choix indisponible : … | Option absente du formulaire |
| Valeur illisible (AAAA-MM-JJ ou JJ/MM/AAAA) : … | Date ou heure mal saisie |
| Google Forms n'a pas retenu la réponse : … | Google a ignoré la saisie |
| Google Forms signale une réponse invalide : … | Valeur refusée par le formulaire |
| « … » est déjà choisi sur une autre ligne : cette grille n'accepte qu'une réponse par colonne (…). | Grille limitée à une réponse par colonne, valeur déjà cochée sur une autre ligne |
| Google Forms n'a pas retenu le choix pour cette liste : … | Liste déroulante restée vide après 3 tentatives d'ouverture |
| Chrome est réduit ou caché : affiche la fenêtre du formulaire, puis reprends. | Fenêtre Chrome réduite que Finemchi n'a pas pu réafficher |

Une grille Google affiche une carte par ligne, intitulée « Titre — ligne » (par exemple « Classez vos destinations — 1er choix »).

### Fenêtre « Quel PDF pour cette question ? » (Existant)

Elle s'ouvre quand une question de dépôt de fichier ne correspond à aucune case de Documents, ou à plusieurs. La carte de la question porte aussi un bouton **Choisir un PDF** pour la rouvrir.

- Le libellé de la question et sa description.
- La liste des PDF déposés dans Documents, sous le nom de leur case. Le fichier est déposé dans Google sous son nom d'origine, par glisser-déposer dans la fenêtre « Insert file ». Sans PDF : « Aucun PDF disponible dans tes documents. ».
- Boutons **Fermer**, **Laisser vide** et **OK**.
- Erreurs : « Choisis un PDF disponible. », « Google Forms ne confirme pas la pièce jointe « … ». ».

### Formulaires en attente et annulés (Existant)

Sous la carte principale, deux listes repliables n'apparaissent que si elles contiennent au moins un formulaire.

- **N formulaires en attente** : les formulaires rangés pendant qu'un autre était rempli, et les liens WhatsApp pas encore ouverts. Chaque ligne affiche le titre, le statut, les avis et les listes du mode IA. Ses boutons sont **Reprendre**, **J'ai vérifié l'envoi**, **Préparer à nouveau** et **Annuler**, selon le statut.
- **N formulaires annulés · Afficher** : chaque ligne porte un bouton **Relancer**, qui remet le formulaire en file d'attente.

### Surveillance WhatsApp (Existant, si activée)

Ce bloc n'apparaît que si WhatsApp est activé dans les Réglages.

- Le nom du groupe écouté, ou « Aucun groupe sélectionné. ».
- **Démarrer l'écoute** ou **Arrêter l'écoute**, grisé tant que WhatsApp n'est pas connecté ou qu'aucun groupe n'est choisi.
- La pastille « En écoute » ou « À l'arrêt », et le lien **Choisir le groupe**.

Les liens Google Forms reçus dans le groupe entrent dans la file d'attente. Ils ne sont ouverts qu'une fois la programmation en cours terminée.

### Colonne latérale (Existant)

Quand aucun formulaire n’est en cours, le bloc **Tout est prêt ?** affiche quatre boutons carrés en haut de la colonne latérale. Ils indiquent si les champs obligatoires de la fiche sont remplis, le nombre de pays et de régions classés, le fournisseur IA et l’état de sa clé, ainsi que le nombre de PDF prêts sur cinq. Le bouton **Pays** passe au vert dès qu’un pays ou une région est classé. Chaque bouton ouvre la rubrique correspondante des réglages.

- **Formulaire programmé** : le lien, avec **Ouvrir** et **Copier**, ou « Aucun formulaire programmé. ». Une fois le formulaire ouvert, Ouvrir affiche l'onglet du formulaire. La rubrique « N champs remplis depuis ta fiche » liste chaque champ et sa valeur.
- **Lien reçu** : la même chose pour un formulaire arrivé par WhatsApp.
- **Réglages actifs** :
  - **Mode**, avec trois boutons **Manuel**, **Assisté** et **IA**, et une phrase d'aide. Le mode change aussitôt.
  - « Sans clé API, Finemchi utilise le mode Manuel. » quand le mode n'est pas Manuel et qu'aucune clé n'est enregistrée.
  - **Documents** : « N/5 PDF prêts », avec « à compléter » ou « ok ».
  - **WhatsApp** : le statut, si WhatsApp est activé.
  - Le lien **Tous les réglages**.

| Mode | Phrase d'aide |
| --- | --- |
| Manuel | Ta fiche répond. S'il manque une réponse, tu la saisis. |
| Assisté | L'IA propose. Tu valides ou corriges avec OK. |
| IA | L'IA remplit. Tu vérifies et tu envoies dans Chrome. |

### Comment chaque mode remplit une page (Existant)

Finemchi remplit d'abord ce qu'il sait : les destinations, les champs de la fiche, les documents et les correspondances mémorisées. Hors Manuel, il envoie ensuite toutes les questions restantes à l'IA en un seul lot, y compris les choix de pays classés et les questions qui portent déjà un brouillon Google, puis applique le mode. L'IA reçoit les valeurs de la fiche, les destinations dans l'ordre et les réponses déjà données dans le formulaire, pour garder le classement et ne pas répéter un pays. En Assisté, elle propose plutôt que de demander : l'utilisateur voit toujours la proposition.

| | Manuel | Assisté | IA |
| --- | --- | --- | --- |
| Appel IA | Jamais | Oui, questions restantes | Oui, questions restantes |
| Réponse tirée de la fiche par l'IA | — | Appliquée sans demander | Appliquée |
| Réponse inventée par l'IA | — | Proposée sur la carte, à valider | Appliquée et listée « à vérifier » |
| Consentement ou déclaration | Carte de question | Carte avec la proposition de l'IA, jamais cochée seule | Laissé vide |
| Choix de pays classé (« 1er choix »…) | Destination de ce rang, sinon carte | Destination de ce rang, sinon carte avec la proposition de l'IA | Destination de ce rang, sinon proposition appliquée |
| Brouillon Google déjà rempli | Carte avec le brouillon | Carte avec la proposition de l'IA, sinon le brouillon | Proposition appliquée |
| Réponse refusée par Google à « Suivant » | Arrêt sur la page | Carte avec l'erreur et une valeur corrigée par l'IA, puis nouvel essai | Carte avec l'erreur et une valeur corrigée, puis nouvel essai |
| Fichier sans case correspondante | Fenêtre PDF | Fenêtre PDF | Laissé vide |
| Question obligatoire sans réponse | Carte de question | Carte de question | Laissée vide ; arrêt sur la page |

En mode IA, une question obligatoire laissée vide sur une page intermédiaire empêche Google de passer à la suite. Finemchi s'arrête alors avec « Question obligatoire sans réponse : complète-la dans Chrome, puis continue le formulaire. ».

### Autres messages possibles pendant le remplissage

| Message | Quand |
| --- | --- |
| Termine la connexion ou la vérification Google dans Chrome, puis réessaie. | Google demande une connexion |
| Le formulaire Google est inaccessible. | Formulaire fermé ou privé |
| Question à remplir manuellement : … | Question obligatoire d'un type non géré |
| Plusieurs choix identiques pour « … ». Sélectionne le bon choix directement dans Chrome, puis reprends le formulaire. | Deux options au même libellé |
| La section suivante ne s'est pas ouverte. Vérifie les champs dans Chrome. | Google refuse de passer à la page suivante |
| L'onglet du formulaire a été fermé dans Chrome. | Onglet fermé pendant les questions |
| Un autre formulaire est en préparation. | Action sur un formulaire rangé pendant un remplissage |
| Le formulaire est encore en préparation. | Reprendre trop tôt |

Une erreur de remplissage met le formulaire en pause ; il se reprend avec **Reprendre**.

## Réglages

**Rôle** : préparer la fiche, les destinations, les documents, l'IA et, en option, WhatsApp et Chrome.

Une colonne de rubriques mène à chaque panneau. Chacune affiche un compteur : fiche « N/12 », nombre de destinations, documents « N/5 », « Clé active » ou « Sans clé », « Connecté » pour WhatsApp.

### Ma fiche (Existant)

« Tes réponses de base, reprises dans chaque formulaire. » Un seul formulaire avec 15 champs et le bouton **Enregistrer ma fiche**.

| Champ | Contrôle |
| --- | --- |
| Nom, Prénom, Téléphone | Champ texte |
| Statut | Liste : Nouveau membre, Ancien membre |
| Année d'études | Liste : 1re année à 7e année et plus |
| Comité local | Liste « Ville — Association » |
| Faculté | Champ texte avec suggestions à confirmer |
| Programme | Liste : SCOPE, SCORE (GAP inclut), SCORE (GAP inclut) et SCOPE |
| Adresse e-mail, Numéro étudiant | Champ texte |
| *Facultatif* : Niveau d'anglais | Liste : A1 à C2 |
| *Facultatif* : Numéro de CIN | Champ texte |
| *Facultatif* : Date de naissance | Champ date |
| *Facultatif* : Engagement | Liste à un choix : « J’accepte les chartes et engagements des formulaires d’échange » |

- Faculté : il faut cliquer une suggestion ou **Garder « … » comme faculté**. Une fois la faculté confirmée, l'écran affiche « Faculté confirmée · … » et **Choisir une autre faculté**. Sans saisie : « Saisis le nom ou le sigle de ta faculté. ».
- Une valeur enregistrée absente d'une liste reste visible sous la forme « Valeur enregistrée · … ».

| Message | Quand |
| --- | --- |
| Fiche enregistrée. | Enregistrement réussi |
| Choisis une suggestion ou confirme explicitement ta faculté. | Faculté non confirmée |
| Choisis un programme dans la liste. | Programme hors liste |
| Choisis un niveau d'anglais dans la liste. | Niveau hors liste |
| Fiche de profil invalide. | Données refusées par le moteur |

### Destinations (Existant)

« Trois choix, du 1er au 3e. Une ligne vide = Aucun. » Trois champs (**1er choix**, **2e choix**, **3e choix**) et **Enregistrer le classement**.

- Un pays saisi deux fois affiche « Un pays apparaît deux fois. » et grise le bouton.
- Chaque champ propose la liste des pays en français pendant la saisie. Une saisie hors liste affiche « Choisis un pays dans la liste ou confirme ta saisie. », grise le bouton et propose **Garder « … » tel quel**. Une saisie qui correspond à un pays, sans tenir compte des majuscules ni des accents, est enregistrée avec le nom officiel (« japon » → « Japon »).
- Messages : « Classement enregistré. », « Trois destinations au plus. », « Destinations invalides. ».

Sous **Régions préférées**, cinq listes permettent de classer les régions de la **1re région** à la **5e région**. Une région choisie est grisée dans les autres listes. **Enregistrer les régions** garde les choix dans l’ordre et ignore les lignes vides.

- Pour une question de classement, si le pays enregistré est absent des options ou si aucun pays n’est prévu à ce rang, Finemchi prend le premier pays disponible du formulaire dans la première région qui en propose, en suivant l’ordre des régions. Il évite les pays déjà attribués ou réservés à un autre rang.
- Si le rang n’a pas de pays enregistré et qu’aucune région ne fournit de pays disponible, Finemchi coche « Aucun » ou « None » si le formulaire le propose.

### Documents (Existant)

« Glisse un PDF sur sa case ou clique pour le choisir. Chaque fichier peut faire jusqu'à 20 Mo. » Il y a cinq cases fixes.

| Case | Mots reconnus dans la question |
| --- | --- |
| Scolarité ou carte étudiant | scolarité, carte étudiant, inscription, certificat de scolarité |
| CIN | CIN, carte d'identité, carte nationale, CNI, pièce d'identité |
| Certificat d'anglais | anglais, English, TOEFL, IELTS, TOEIC, Cambridge, certificat de langue |
| Engagement sur l'honneur | honneur |
| Charte | charte |

- Case vide : « Glisse le PDF ici ou clique ». Un clic ouvre la boîte Windows « Choisir un PDF ».
- Case remplie : une coche, le nom du fichier, **Remplacer** et **Retirer**.
- Le PDF est copié dans le dossier de données de l'application. L'original peut ensuite être déplacé.

| Message | Quand |
| --- | --- |
| Choisis un fichier PDF. | Fichier absent, illisible ou qui n'est pas un PDF |
| Ce PDF dépasse 20 Mo. | Fichier trop lourd |
| Impossible de copier ce PDF. Réessaie. | Échec de la copie |
| Impossible de retirer ce PDF. Réessaie. | Échec de la suppression |

### Assistant IA (Existant)

Ce panneau rappelle qu'en mode Assisté ou IA, les questions restantes, toutes les valeurs de la fiche, les destinations et les réponses déjà données sont envoyées au fournisseur. Les noms des fichiers PDF ne partent jamais. Le mode se choisit sur l'Accueil.

- **Fournisseur** : DeepSeek · Flash (par défaut) ou Cerebras · GPT-OSS 120B.
- **Clé API** (masquée) : à laisser vide pour garder la clé enregistrée. Windows la chiffre. Les variables `DEEPSEEK_API_KEY` et `CEREBRAS_API_KEY` sont prioritaires.
- « Une clé est disponible pour le fournisseur enregistré. » ou « Aucune clé disponible… », et le statut du dernier appel.
- Boutons **Enregistrer** et **Effacer la clé du fournisseur choisi**.

La clé est vérifiée par un appel minimal à l'enregistrement, au lancement, au début de chaque formulaire et quand le rechargement d'un formulaire programmé est armé. Un échec déclenche aussi une notification Windows.

| Statut du dernier appel | Cause |
| --- | --- |
| Clé IA vérifiée | Vérification de la clé réussie |
| Dernier appel IA réussi | Réponse reçue et lisible |
| Clé API refusée | Erreur HTTP 401 ou 403 |
| Crédit du fournisseur épuisé | Erreur HTTP 402 |
| Modèle ou requête refusé par le fournisseur (HTTP N) | Erreur HTTP 400 ou 404 |
| Erreur du fournisseur (HTTP N) | Autre erreur HTTP |
| Délai dépassé | Pas de réponse en 20 secondes |
| Réponse illisible | Réponse hors format |
| Fournisseur injoignable | Pas de réseau ou serveur absent |

Après un échec, les questions restantes passent en cartes en mode Assisté. En mode IA, elles restent vides et apparaissent dans « Questions laissées vides ».

Messages : « Paramètres IA enregistrés. », « Clé enregistrée effacée. Une variable d'environnement reste prioritaire. », « Stockage sécurisé indisponible. », « Paramètres IA invalides. ».

### WhatsApp et Chrome (Existant)

**Interrupteur « Surveiller un groupe WhatsApp »** : il est désactivé par défaut. Le désactiver arrête l'écoute et ferme la session WhatsApp. Une fois activé, deux blocs apparaissent.

**Connecter WhatsApp**

- Le statut, le champ **Numéro de téléphone**, **Obtenir un code** et **Utiliser une session existante**.
- Le code d'association s'affiche sous la forme `ABCD-EFGH` avec **Copier** (« Code copié. »). La consigne suit : « Sur ton téléphone, ouvre WhatsApp, puis Appareils connectés → Connecter un appareil → Connecter plutôt avec un numéro de téléphone. Saisis le code et laisse la fenêtre Chrome de WhatsApp ouverte. ».
- Parcours : numéro → « Connexion en cours » (une fenêtre Chrome WhatsApp s'ouvre) → code affiché → saisie sur le téléphone → « Synchronisation des discussions » → « Connecté ».

**Groupe à écouter** : un seul groupe, choisi par un bouton radio. **Actualiser** recharge la liste. Liste vide : « Connecte WhatsApp pour afficher tes groupes. » ou « Aucun groupe trouvé. Patiente quelques instants, puis actualise. ».

| Message | Quand |
| --- | --- |
| Saisis un numéro international avec son indicatif, par exemple +212600000000. | Numéro invalide |
| WhatsApp est déjà connecté. | Code demandé déjà connecté |
| Active WhatsApp dans les réglages. | Action WhatsApp avec l'interrupteur coupé |
| Liaison WhatsApp à refaire : … | Liaison expirée ou refusée |
| Discussion WhatsApp inconnue. | Groupe disparu de la liste |
| Choisis au moins une discussion WhatsApp. / Connecte WhatsApp avant de démarrer la surveillance. | Écoute démarrée trop tôt |
| Historique incomplet pour …. Vérifie les messages anciens dans WhatsApp. | Plus de 50 messages manqués |

**Chrome pour les formulaires** (toujours visible) : en « Chrome dédié », Finemchi lance lui-même le Chrome installé avec son profil `dataDir\chrome` et s'y branche ; Google y accepte la connexion. Ce Chrome se ferme avec l'application : ses onglets sont d'abord fermés, puis Chrome. Chrome s'ouvre au lancement de l'application, toujours sur un seul onglet vierge, sans rouvrir les anciens onglets ni afficher « Restaurer les pages ? », même après un plantage ou un arrêt forcé. Le bloc montre l'état du Chrome utilisé, avec la phrase d'aide « Finemchi ouvre son propre Chrome. Connecte-toi une fois à Google ici. » puis **Ouvrir Google**, toujours visible en premier. Le branchement sur un autre Chrome est replié par défaut sous « Avancé : utiliser un autre Chrome » (élément `<details>`) : il contient le champ « Adresse de cette instance Chrome » (`http://127.0.0.1:9222`) avec **Utiliser ce Chrome**, et **Utiliser Chrome dédié**. Messages : « La connexion Chrome doit utiliser un port local. », « Aucun Chrome trouvé à cette adresse. Inutile en temps normal : Finemchi ouvre son propre Chrome. », « Termine le formulaire ouvert avant de changer de session Chrome. », « Reconnecte la session Chrome existante avant de reprendre. », « Chrome n'a pas pu démarrer : ferme la fenêtre Chrome de Finemchi déjà ouverte, puis réessaie. », « Google Chrome est introuvable. Installe-le puis réessaie. ».

## Cycle de vie d'un formulaire

```mermaid
stateDiagram-v2
    [*] --> Programme : Programmer
    Programme --> Rechargement : 20 s avant l'heure
    Rechargement --> Rechargement : pas encore ouvert
    Rechargement --> Abandonne : 1 h après l'heure
    Abandonne --> [*] : Reprogrammer
    Rechargement --> EnPreparation : formulaire ouvert
    EnAttente --> EnPreparation : lien WhatsApp
    EnPreparation --> Questions : questions restantes
    Questions --> EnPreparation : toutes validées
    EnPreparation --> EnPause : erreur
    EnPause --> EnPreparation : Reprendre
    EnPreparation --> PretDansChrome : dernière page
    PretDansChrome --> EnvoiAVerifier : application fermée
    EnvoiAVerifier --> Termine : J'ai vérifié l'envoi
    EnvoiAVerifier --> EnPreparation : Préparer à nouveau
    Questions --> Annule : Annuler
    Annule --> EnAttente : Relancer

    Programme : Programmé (compte à rebours)
    Rechargement : Rechargement n° N
    Abandonne : Abandonné
    EnAttente : En attente (WhatsApp)
    EnPreparation : En préparation
    Questions : Questions à répondre
    EnPause : En pause
    PretDansChrome : Prêt dans Chrome
    EnvoiAVerifier : Envoi à vérifier
    Annule : Annulé
    Termine : Terminé
```

Annuler mène à Annulé depuis n'importe quel état avant la fin. L'envoi final se fait toujours à la main dans Chrome.

## Dialogues système et notifications Windows

| Fenêtre | Quand | Texte | Boutons |
| --- | --- | --- | --- |
| Boîte d'erreur « État local illisible » | Au démarrage, si le fichier d'état et sa copie sont corrompus | « Le fichier d'état local et sa copie de secours sont illisibles. », avec l'avertissement que la remise à zéro efface la liste anti-doublon | **Remettre à zéro**, **Quitter** (par défaut) |
| Boîte d'erreur « Démarrage impossible » | Toute erreur au lancement | Le message d'erreur | OK, puis fermeture |
| Avertissement « Formulaire prêt » | Fermeture alors qu'un formulaire est prêt ou en pause | « Un formulaire préparé attend encore votre envoi. » + « Chrome restera ouvert pour que vous puissiez finir l'envoi. Au prochain démarrage, vérifiez ce formulaire dans Google Forms. » | **Quitter et laisser Chrome ouvert**, **Rester dans l'application** (par défaut) |
| Notification « Finemchi : formulaire abandonné » | Formulaire programmé pas ouvert 1 h après l'heure | « Le formulaire ne s'est pas ouvert dans l'heure. » | Aucun |
| Notification « Finemchi : surveillance interrompue » | Perte de WhatsApp pendant l'écoute | « Le navigateur WhatsApp a été fermé. Reconnexion en cours. » ou « WhatsApp déconnecté : … » | Aucun |
| Boîte Windows « Choisir un PDF » | Clic sur une case de Documents | — | Ouvrir, Annuler |

**Reconnexion WhatsApp (Existant)** : pendant l'écoute, Finemchi retente au bout de 5 s, 15 s, 1 min, puis toutes les 3 min. Il ne retente pas si le compte a été délié depuis le téléphone.

## Écarts et points à trancher

Les écarts relevés le 25 novembre sur l'ancienne interface sont presque tous réglés : les messages du moteur s'affichent, les statuts sont en français, le bouton s'appelle partout « Annuler », la navigation n'est plus bloquée et l'absence de clé est signalée. Voici ce qui reste.

| # | Sujet | Attendu | Code actuel | Fichier |
| --- | --- | --- | --- | --- |
| 1 | Formulaire envoyé | La liste anti-doublon se remplit après chaque envoi | Aucun bouton ne confirme un envoi depuis l'état « Prêt ». La liste ne se remplit que via « J'ai vérifié l'envoi », après un redémarrage. Un même lien peut donc être programmé à nouveau | `renderer/app.js` |
| 2 | Programmer un lien | Remplacer le formulaire précédent | Vide aussi la liste « Formulaires annulés », sans avertissement | `runtime.js` |
| 3 | Confirmation à la fermeture | Protéger tout formulaire en cours | Ne couvre ni un formulaire programmé en attente, ni un formulaire en préparation ou en questions | `main.js` |
| 4 | Mode IA après un appel raté | Signaler l'échec sur le formulaire | La page reste vide sans question ; l'échec n'apparaît que dans le Journal et les Réglages | `forms.js` |
| 5 | Mode Assisté | « L'IA propose. Tu valides » | Une réponse que l'IA tire de la fiche est appliquée sans carte | `forms.js` |
| 6 | Mode Manuel | « Ta fiche répond » | Les correspondances mémorisées s'appliquent aussi en Manuel | `forms.js` |
| 7 | Questions facultatives | Une carte pour chaque question sans réponse | En Manuel et en Assisté, une question facultative de type texte, date ou heure absente de la fiche est sautée sans carte | `forms.js` |
| 8 | Retenir cette réponse | Réponse visible dans la fiche | La réponse est enregistrée mais n'apparaît pas dans Ma fiche, limitée à 15 champs | `renderer/app.js` |
| 9 | Journal | Historique des événements | Ne montre que le dernier message du moteur et le dernier statut IA | `renderer/app.js` |
| 10 | Relancer | Message si déjà envoyé | Un formulaire déjà envoyé disparaît sans message | `runtime.js` |
| 11 | Groupe WhatsApp | Seulement des groupes | La liste peut aussi montrer des contacts ; le filtre sur les groupes ne s'applique qu'au redémarrage | `runtime.js` |
| 12 | Alerte WhatsApp | Prévenir quand le navigateur WhatsApp se ferme | Seulement pendant l'écoute | `runtime.js` |

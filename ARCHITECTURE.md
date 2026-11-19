# Du message WhatsApp à l’inscription Google Forms

Le bot surveille un groupe, repère les liens de formulaire et remplit un onglet Chrome avec les réponses de la fiche étudiante. Le lancement ordinaire s’arrête après le remplissage. Seul le mode `--submit` peut cliquer sur **Envoyer**.

Un processus correspond à un utilisateur. Avec `--user alice`, tous les chemins locaux du schéma partent de `users/alice/`. Sans cette option, ils partent du dossier du projet. Les deux profils Chrome de chaque processus séparent WhatsApp et Google, et leurs titres d’onglet indiquent l’utilisateur.

## 1. Où se trouve chaque responsabilité ?

Les flèches indiquent ce que le composant de départ utilise. Les trois dossiers sous `.sessions` sont locaux.

```mermaid
flowchart LR
    CLI["package.json<br/>npm start ou npm run groups"] --> Bot["bot.js<br/>démarrage, écoute et file d’attente"]
    Bot -->|lit| Fiche["profile.json<br/>créé depuis profile.example.json"]
    Bot --> Profil["profile.js<br/>validate et normalize"]
    Bot --> WA["whatsapp-web.js<br/>client WhatsApp Web"]
    WA --> AuthWA[(".sessions/whatsapp")]
    Bot --> Chrome["Puppeteer<br/>onglet Google dans Chrome"]
    Chrome --> AuthG[(".sessions/google")]
    Bot --> Msg["messages.js<br/>filtrer les messages et identifier les liens"]
    Bot --> TG["telegram.js<br/>avertir la discussion privée liée"]
    Bot --> Form["forms.js<br/>lire, remplir, vérifier et envoyer"]
    Form --> Chrome
    Form --> Marque[(".sessions/submissions")]
    Form --> Msg
    Form --> Dec["decisions.js<br/>choisir une réponse"]
    Form --> Profil
    Dec --> Profil
    Dec -. si configuré .-> IA["Ollama local<br/>127.0.0.1:11434"]
```

## 2. Que démarre chaque commande ?

```mermaid
flowchart TD
    Start["node bot.js"] --> Mode{"Argument reçu ?"}
    Mode -->|--groups| G["Ouvrir WhatsApp Web, afficher les noms et identifiants des groupes, puis quitter"]
    Mode -->|--google| A["Ouvrir le profil Chrome Google pour la connexion manuelle"]
    Mode -->|--telegram| TG["Lier le bot à sa discussion Telegram privée puis quitter"]
    A --> Close["Fermeture de la fenêtre → fin"]
    Mode -->|aucun ou --submit| P["loadProfile → validate"]
    Mode -->|autre ou plusieurs| Err["Afficher une erreur et quitter"]
    P -->|fiche invalide ou absente| Err
    P -->|fiche valide| W["Préparer l’onglet Forms et démarrer WhatsApp Web"]
    W --> R["À la connexion, rechercher le groupe configuré"]
    R -->|groupe inaccessible| Err
    R -->|groupe trouvé| Listen["Écouter les messages en direct et relire les 50 derniers"]
    Listen -->|perte de WhatsApp| Retry["Attendre 5 secondes"]
    Retry --> WAs["Recréer le client WhatsApp"]
    WAs --> R
    Listen -->|Ctrl+C ou fermeture du navigateur Google| Stop["Terminer l’écoute et fermer les sessions actives"]
```

La fiche exige un identifiant de groupe et des champs dont les alias sont uniques après normalisation. Le titre facultatif limite le remplissage après détection du lien. Si la lecture de l’historique échoue, le bot continue à écouter en direct.

## 3. Comment un lien arrive-t-il dans Chrome ?

```mermaid
sequenceDiagram
    participant W as WhatsApp Web
    participant B as bot.js · receive
    participant M as messages.js
    participant T as Telegram
    participant Q as File de promesses
    participant F as forms.js
    participant C as Onglet Chrome
    W->>B: message_create ou message relu dans l’historique
    B->>M: linksFromMessage(message, profil, démarrage)
    M->>M: Vérifier le groupe, l’horodatage et les URL
    M-->>B: Liens répondant viewform ou forms.gle, uniques dans le message
    alt Aucun lien accepté ou identifiant de message déjà vu
        B->>B: Ignorer le message
    else Nouveau message avec liens
        B->>B: Mémoriser son identifiant pour cette exécution
        opt Discussion Telegram liée
            B-)T: Formulaire Google reçu ✅
        end
        loop Pour chaque lien, après le précédent
            B->>Q: Ajouter le traitement
            Q->>F: processForm
            F->>C: Ouvrir le lien et suivre la redirection éventuelle
            C-->>F: URL finale
            F->>F: Vérifier formId et consulter le marqueur
            opt Formulaire reconnu sans marqueur
                F->>F: Remplir puis terminer selon le mode
            end
            F-->>Q: Résultat ou erreur à afficher
        end
    end
```

Pour un message écrit par l’utilisateur, le groupe est lu dans `message.to`. Pour un message reçu, il est lu dans `message.from`. L’horodatage est comparé à la seconde de démarrage de l’écoute, y compris après reconnexion. L’onglet partagé autorise les navigations principales vers `forms.gle`, `docs.google.com` et `accounts.google.com`. Pour commencer le remplissage, l’URL finale doit identifier un formulaire répondant.

## 4. Comment le bot choisit-il une réponse ?

```mermaid
flowchart TD
    Q["decide reçoit une question lue dans Chrome"] --> K{"Type pris en charge ?"}
    K -->|non| N["Renvoyer null"]
    K -->|oui| Alias{"Libellé identique à un alias normalisé ?"}
    Alias -->|oui| Field["Champ de la fiche identifié"]
    Alias -->|non| Model{"Modèle configuré ?"}
    Model -->|non| N
    Model -->|oui| Ask["Ollama choisit un indice parmi les champs"]
    Ask -->|indice valide| Field
    Ask -->|abstention| N
    Field --> Type{"Champ texte ?"}
    Type -->|oui| Text["Utiliser value ou le premier élément de ranked"]
    Type -->|non| Rank{"Une préférence correspond à une option unique ?"}
    Rank -->|oui| Pick["Prendre la première préférence qui convient"]
    Rank -->|non| Fall{"Consigne ifUnavailable, modèle et options présents ?"}
    Fall -->|non| N
    Fall -->|oui| Choice["Ollama choisit parmi les options affichées"]
    Choice -->|indice valide| Opt["Utiliser cette option"]
    Choice -->|abstention| N
```

**Exemple.** La fiche classe Espagne, Portugal, Italie. Si Chrome affiche Italie puis Portugal, le bot choisit **Portugal**, car il parcourt le classement de la fiche. Les correspondances ignorent casse, accents et ponctuation. La saisie conserve la valeur originale. Si un appel à Ollama échoue, l’erreur interrompt le traitement du formulaire.

## 5. À quel moment une réponse est-elle envoyée ?

```mermaid
flowchart TD
    ID["processForm identifie le formulaire après ouverture"] --> Exists{"Marqueur présent sur disque ?"}
    Exists -->|oui| Skip["Signaler que le formulaire a déjà été traité ou reste à vérifier"]
    Exists -->|non| Read["fill vérifie la destination, lit les questions avec readForm et contrôle le titre configuré"]
    Read --> Button["Repérer le bouton Envoyer ou Submit"]
    Button --> Decide["Calculer les réponses avec decide en parallèle"]
    Decide --> Apply["applyAnswer remplit les questions dans leur ordre"]
    Apply --> Check["Relire le DOM, comparer avec answersMatch et vérifier la validité des champs"]
    Check --> Mode{"Mode actif ?"}
    Mode -->|simulation| Sim["Laisser le formulaire rempli dans Chrome"]
    Mode -->|--submit| Lock["Créer exclusivement le marqueur avec le statut « à vérifier »"]
    Lock -->|déjà réservé| Skip
    Lock -->|réservation réussie| Click["Cliquer sur Envoyer"]
    Click --> Ack{"Confirmation Google reconnue sous 15 secondes ?"}
    Ack -->|oui| OK["Écrire « confirmé » dans le marqueur"]
    Ack -->|non| Unknown["Conserver « à vérifier » pour contrôle manuel"]
```

`readForm` s’exécute dans la page. Il décrit les champs texte, boutons radio, cases et listes déroulantes. `applyAnswer` laisse une question sans réponse uniquement si elle est facultative et déjà vide. Un champ obligatoire non résolu, une sélection incompatible, un bouton manquant ou une valeur invalide interrompt ce formulaire. La file journalise l’erreur et peut traiter le lien suivant.

Le nom du marqueur est le SHA-256 de l’identifiant du formulaire, suivi de `.json`. Un lien court et un lien direct vers le même formulaire partagent donc la réservation. Si le clic échoue ou si la confirmation manque, le marqueur subsiste au redémarrage. Il faut vérifier l’enregistrement côté Google avant toute reprise manuelle.

## Repères dans le dépôt

| Pour retrouver… | Ouvrir |
| --- | --- |
| Les commandes npm, les dépendances et le choix du Chrome installé | [package.json](package.json), [.puppeteerrc.cjs](.puppeteerrc.cjs) |
| Le démarrage, la reconnexion et la file des liens | [bot.js](bot.js) |
| Les champs de la fiche et leurs règles | [profile.example.json](profile.example.json), [profile.js](profile.js) |
| Les filtres WhatsApp et les URL acceptées | [messages.js](messages.js) |
| Le classement des réponses et les appels facultatifs à Ollama | [decisions.js](decisions.js) |
| Les contrôles dans Chrome et la réservation de l’envoi | [forms.js](forms.js) |
| Les tests des filtres, des décisions et du parcours simulation → envoi → doublon, avec réseau simulé | [test/bot.test.js](test/bot.test.js) |
| L’installation et un exemple expliqué pas à pas | [README.md](README.md), [LIRE-LE-CODE.md](LIRE-LE-CODE.md) |

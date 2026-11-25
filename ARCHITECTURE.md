# Du message WhatsApp à l’inscription Google Forms

Le bot surveille une discussion WhatsApp et remplit les formulaires détectés dans Chrome. Le tableau de bord démarre chaque profil en simulation ou en envoi réel.

Un processus correspond à un utilisateur. Avec `--user alice`, tous les chemins locaux du schéma partent de `users/alice/`. Sans cette option, ils partent du dossier du projet. Les deux profils Chrome de chaque processus séparent WhatsApp et Google, et leurs titres d’onglet indiquent l’utilisateur.

Les sections 1 à 5 décrivent le parcours du tableau de bord. L’application de bureau est décrite dans [Finemchi Local](#6-finemchi-local).

## 1. Où se trouve chaque responsabilité ?

Les flèches indiquent ce que le composant de départ utilise. Les trois dossiers sous `.sessions` sont locaux.

```mermaid
flowchart LR
    CLI["npm start"] --> Admin["admin.js<br/>tableau de bord et commande /connecter"]
    Admin --> Worker["admin-worker.js<br/>un processus par profil"]
    Worker --> Bot["bot.js<br/>démarrage, écoute et file d’attente"]
    Bot -->|lit| Fiche["profile.json<br/>créé depuis profile.example.json"]
    Bot --> Profil["profile.js<br/>validate et normalize"]
    Bot --> WA["whatsapp-client.js<br/>liaison par numéro et client WhatsApp Web"]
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

## 2. Comment un profil démarre-t-il ?

```mermaid
flowchart TD
    Dashboard["Démarrer dans le tableau de bord"] --> Start["Démarrer le processus du profil"]
    Telegram["/connecter dans la discussion liée"] --> Start
    Start --> Bind["Charger la fiche et ouvrir la discussion Telegram du profil"]
    Bind --> WhatsApp["Ouvrir sa session WhatsApp Web"]
    WhatsApp -->|Session à lier| Pair["Demander le numéro et envoyer le code dans Telegram"]
    Pair --> Ready["WhatsApp prêt"]
    WhatsApp -->|Session active| Ready
    Ready --> Select["Choisir et confirmer la discussion dans Telegram"]
    Select --> Listen["Écouter en direct et relire les 50 derniers messages"]
    Listen -->|Déconnexion| Retry["Rouvrir WhatsApp et reprendre la discussion enregistrée"]
    Retry --> Listen
    Listen -->|Arrêt demandé| Stop["Fermer les navigateurs du profil"]
```

La fiche conserve l’identifiant du groupe ou de la conversation privée. Si la lecture de l’historique échoue, le bot continue à écouter en direct. Les commandes de maintenance pour Google, Telegram et l’affichage des groupes passent par le même point d’entrée npm.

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

## 6. Finemchi Local

L’application de bureau démarre depuis le dossier `local/` ou depuis son exécutable Windows. Electron affiche la fiche et les questions. Le processus principal transmet les actions de l’interface au runtime local.

| Module | Responsabilité |
| --- | --- |
| [local/main.js](local/main.js) et [local/preload.cjs](local/preload.cjs) | Créent la fenêtre et transmettent les actions et les mises à jour d’état entre Electron et l’interface. |
| [local/runtime.js](local/runtime.js), [local/runtime-whatsapp.js](local/runtime-whatsapp.js) et [local/runtime-store.js](local/runtime-store.js) | Gèrent la liaison WhatsApp, les discussions suivies, la file des formulaires et la sauvegarde locale de l’état. |
| [local/exchange-options.js](local/exchange-options.js) et [local/exchange-fields.js](local/exchange-fields.js) | Décrivent les options de la fiche et font correspondre les libellés de comité, de faculté, d’année et de programme aux réponses du profil. |
| [local/ranked-destinations.js](local/ranked-destinations.js) | Associe les questions de pays du premier au cinquième choix aux rangs de la fiche. |
| [local/forms.js](local/forms.js) | Contrôle le formulaire dans Chrome, applique les réponses, vérifie les champs et passe à la section suivante. Sur la dernière page, il attend l’envoi manuel. |
| [local/form-ai.js](local/form-ai.js) | Envoie au fournisseur choisi les questions non résolues d’une page et valide les décisions structurées. |

Le runtime transmet au moteur de remplissage la fiche, le classement et le mode IA. Le moteur résout d’abord les questions connues. Avec l’IA active, il regroupe les questions restantes de la page pour un appel à DeepSeek ou Cerebras. En mode assisté, **Questions** présente les propositions à valider ou à corriger. En mode auto, le moteur contrôle les réponses et recueille les informations manquantes dans **Questions**. La préparation s’arrête sur **Envoyer**. Une fois le formulaire envoyé par l’utilisateur, le runtime vérifie la page de confirmation avant de clôturer le traitement. [Guide de Finemchi Local](local/README.md)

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

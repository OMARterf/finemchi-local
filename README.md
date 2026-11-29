# Finemchi Local (Windows)

Application de bureau 100 % locale pour préparer des Google Forms à l’heure de leur ouverture. Les données, les sessions et l’historique sont conservés sur ce PC.

## Installer et lancer

Prérequis : Windows 10/11 x64, Node.js 22.12 ou plus récent pour le développement, et Google Chrome installé. L’exécutable empaqueté n’exige pas Node.js. Depuis la racine du dépôt :

```powershell
$env:PUPPETEER_SKIP_DOWNLOAD='1'
npm.cmd ci
npm.cmd start
```

Pour créer l’installateur Windows :

```powershell
npm.cmd run pack
```

Lancez `dist/Finemchi-Local-Setup-<version>.exe` pour installer l’application. Si une ancienne installation est détectée, l’assistant propose de la supprimer avant de continuer. La fiche, les réglages, les clés et le profil Chrome sont conservés. Une ancienne copie portable se retire manuellement.

Chrome reste nécessaire pour les formulaires. Le premier lancement de l’application peut se faire hors ligne. L’ouverture des formulaires nécessite ensuite Internet.

La description détaillée de chaque écran, de ses actions et de ses messages se trouve dans [UI.md](UI.md).

## Premier parcours

1. Dans **Réglages → Ma fiche**, remplissez les 15 champs et cliquez sur **Enregistrer ma fiche**. Le niveau d’anglais, le numéro de CIN, la ville de résidence, la date de naissance et l’engagement sont facultatifs.
2. Dans **Réglages → Destinations**, saisissez jusqu’à trois pays, du 1er au 3e choix, choisissez-les dans la liste proposée et indiquez pour chacun **Bilatéral** ou **Unilatéral**. Finemchi prend une option sans type ou du type voulu, jamais l'autre type. Une saisie hors liste doit être confirmée avec **Garder « … » tel quel**. Une ligne vide vaut « Aucun ».
3. Dans **Réglages → Documents**, glissez un PDF, une image PNG/JPG ou les deux sur chacune des six cases (scolarité ou carte étudiant, CIN, passeport, certificat d’anglais, engagement sur l’honneur, charte), ou cliquez sur une case pour le choisir. Finemchi envoie le format que la question Google accepte. Chaque fichier fait au plus 20 Mo ; Finemchi en garde une copie sous son nom d’origine, et c’est ce nom que Google Forms affiche. Le dépôt se fait par glisser-déposer dans la fenêtre « Insert file » de Google.
4. Sur l’**Accueil**, collez le lien du formulaire et son heure d’ouverture, puis cliquez sur **Programmer**. Finemchi ouvre le lien 20 secondes avant l’heure et le recharge jusqu’à l’ouverture : toutes les 3 secondes avant l’heure, puis chaque seconde. Il abandonne si le formulaire ne s’ouvre pas dans l’heure.
5. Dès l’ouverture, Finemchi remplit chaque page. Les questions qu’il ne sait pas remplir s’affichent ensemble sur l’Accueil ; répondez à chacune avec **OK**. Sur la dernière page, vérifiez les réponses dans Chrome, puis cliquez vous-même sur **Envoyer**.

Un seul formulaire est suivi à la fois : programmer un nouveau lien remplace le précédent.

Avant le lancement, l’Accueil pose en bulles dorées tous les champs de la fiche encore vides, facultatifs compris, ainsi que les destinations si aucune n’est classée. Répondez avec **OK** ; pour la faculté et les destinations, **Compléter** ouvre le réglage.

### Renseigner la fiche et les pays

| Champ | Ce que vous renseignez |
| --- | --- |
| Statut | **Nouveau membre** ou **Ancien membre**. |
| Année d’études | De la 1re à la 7e année et plus. Un formulaire peut afficher le même niveau sous la forme « 4A » ou « 4ème année Médecine Générale ». |
| Comité local | La fiche affiche la ville et son association ensemble. Finemchi utilise la ville, l’association ou le choix combiné selon le libellé et les options du formulaire. |
| Faculté | Tapez un nom ou un sigle, puis confirmez la suggestion voulue. L’UM6SS propose ses campus séparément. Vous pouvez confirmer votre saisie si votre faculté est absente de la liste. |
| Programme | **SCOPE**, **SCORE (GAP inclut)** ou **SCORE (GAP inclut) et SCOPE**. |
| Numéro étudiant | Le matricule figure sur votre carte ou certificat de scolarité. La saisie conserve les lettres et les zéros initiaux. |
| Niveau d’anglais | Facultatif, de A1 à C2. |
| Numéro de CIN | Facultatif. |
| Ville de résidence | Facultatif. Répond à « Ville de résidence » ou « Lieu de résidence » ; « Ville » seule reste le comité local. |
| Date de naissance | Facultatif. Champ date. Répond à « Date de naissance », « Né(e) le », « Date of birth », « Birth date » ou « DOB » ; jamais à « Lieu de naissance ». |
| Engagement | Facultatif. Une seule case « J’accepte les chartes et engagements des formulaires d’échange », cochée seulement si la question a une seule option « J’accepte… ». |

Dans **Réglages → Destinations → Régions préférées**, classez jusqu’à cinq régions et cliquez sur **Enregistrer les régions**. Si le pays prévu manque ou que le rang est vide, Finemchi prend le premier pays disponible en parcourant vos régions dans l’ordre. Si le rang est vide et qu’aucun pays ne correspond, il coche « Aucun » si le formulaire le propose.

#### Questions reconnues depuis la fiche

Sans IA, Finemchi relie une question à un champ de la fiche par ses libellés et une liste de synonymes intégrée, après avoir retiré accents, ponctuation, parenthèses et formules (« Quel est votre… », « Veuillez indiquer… »). Exemples : « Mail », « E-mail », « Gmail » ou « Courriel » pour l’e-mail ; « Tel », « GSM », « WhatsApp » ou « Numéro (+212) » pour le téléphone (formaté +212… si l’intitulé le demande) ; « Statut » pour le statut de membre ; « CNI » ou « Carte nationale » pour la CIN. « Nom Prénom », « Prénom Nom », « Nom et prénom » ou « Nom complet » sont composés à partir des deux champs, dans l’ordre de l’intitulé (Prénom Nom quand l’ordre n’est pas précisé), en majuscules si demandé.

Restent volontairement posées : une question ambiguë (« Numéro » ou « Code » seul, « Année » seule en texte), un identifiant absent de la fiche (CNE, code Massar, Apogée) et toute question sur un tiers (contact d’urgence, parent, responsable). Une réponse restée d’un brouillon Google n’est jamais gardée telle quelle au premier remplissage : elle est remplacée par la fiche, ou proposée sur la carte pour validation.

Quand une question de dépôt ne correspond à aucune case, ou à plusieurs, la fenêtre **Quel PDF pour cette question ?** vous laisse choisir parmi vos documents. Si deux options portent exactement le même libellé, sélectionnez la bonne option directement dans Chrome, puis cliquez sur **Reprendre**.

### Choisir le mode de remplissage

Le mode se choisit sur l’Accueil, dans **Réglages actifs**. Le fournisseur et la clé API se règlent dans **Réglages → Assistant IA**. DeepSeek Flash est proposé par défaut ; Cerebras est disponible avec GPT‑OSS 120B. Windows chiffre la clé enregistrée. Vous pouvez aussi fournir la clé au lancement via la variable d’environnement `DEEPSEEK_API_KEY` ou `CEREBRAS_API_KEY`. Sans clé, Finemchi utilise le mode Manuel.

| Mode | Comportement |
| --- | --- |
| **Manuel** | La fiche répond ; sinon une carte de question s’affiche. Aucun appel IA. |
| **Assisté** | La fiche d’abord ; sinon l’IA propose une réponse pour chaque question restante (choix de pays classés et brouillons Google compris), déjà remplie sur la carte et marquée d’une étoile. Vous la validez ou la corrigez, puis **OK**. Si Google refuse une réponse (par exemple un téléphone au mauvais format), l’IA propose une valeur corrigée sur une carte, puis Finemchi réessaie la page suivante. |
| **IA** | L’IA remplit tout ce qu’elle peut ; seules les questions obligatoires sans réponse sont posées dans Finemchi. Finemchi liste les réponses proposées par l’IA et les questions facultatives laissées vides. Vérifiez le formulaire dans Chrome, puis cliquez vous-même sur **Envoyer**. |

La clé est vérifiée par un appel minimal (quelques jetons) à l’enregistrement, au lancement de l’application, au début de chaque formulaire et, pour un formulaire programmé, dès que le rechargement est armé. Un échec (clé refusée, crédit épuisé, modèle refusé, fournisseur injoignable) s’affiche dans **Réglages → Assistant IA** et déclenche une notification, avant l’ouverture du formulaire.

Sur une carte, la case **Retenir cette réponse pour les prochains formulaires** ajoute la réponse à votre fiche. Le statut du dernier appel IA (réussi, clé refusée, délai dépassé…) s’affiche dans **Réglages → Assistant IA** et dans le **Journal**.

Hors Manuel, Finemchi envoie au fournisseur un seul lot par page, avec les libellés, les choix et les données utiles de la fiche. Les PDF et leurs chemins restent sur le PC. Le clic final sur **Envoyer** se fait dans Chrome.

### Connecter le compte Google

Finemchi ouvre lui-même le **Chrome installé** (et non un Chrome d’automatisation), avec son propre profil sous `dataDir\chrome`, puis s’y branche. Google accepte donc la connexion dans cette fenêtre, et la session est gardée d’un lancement à l’autre. Pour les formulaires nécessitant un compte Google (dépôt de fichiers notamment), utilisez une fois **Ouvrir Google** dans **Réglages → Chrome**, et connectez-vous. Chrome s’ouvre au lancement de l’application, et le branchement sur un autre Chrome se trouve sous « Avancé ». Ce Chrome se ferme avec l’application, après fermeture de ses onglets, et se rouvre toujours sur un seul onglet vierge, sans proposer de restaurer les pages, même après un plantage. Si Chrome refuse de démarrer, fermez la fenêtre Chrome de Finemchi restée ouverte, puis réessayez.

Pour utiliser un autre Chrome à la place (facultatif), lancez une **instance séparée** avec un profil de données distinct :

```powershell
& 'C:\Program Files\Google\Chrome\Application\chrome.exe' --remote-debugging-port=9222 --user-data-dir="$env:LOCALAPPDATA\FinemchiChromeAttach"
```

Connectez-y le compte Google voulu, puis renseignez `http://127.0.0.1:9222` dans l’application. Chrome n’accepte plus le port de débogage sur son profil habituel ; la session de ce profil habituel n’est donc pas reprise automatiquement. [Précision de Chrome](https://developer.chrome.com/blog/remote-debugging-port/) La connexion Google se fait directement dans Chrome ; ne saisissez jamais votre mot de passe Google dans Finemchi.

## Données et sécurité

Les données sont stockées sous `%APPDATA%\finemchi-local\data` (le chemin exact dépend du profil Windows et du nom de l’application). Pour un essai isolé, définissez `FINEMCHI_LOCAL_DATA_DIR` avant le lancement. Cette variable doit viser un dossier privé et inscriptible. Chaque instance utilise un verrou pour éviter deux écritures concurrentes.

L’application ne soumet pas automatiquement les formulaires. Elle garde une trace des liens traités afin de limiter les doublons ; vérifiez toujours l’état réel dans Google Forms si une connexion a été interrompue. Testez d’abord avec un formulaire de contrôle.

## Limites connues

- Chaque ligne d’une grille Google (« Grille à choix multiples ») est traitée comme une question à part, « Titre — ligne » : une grille de classement (« 1er choix », « 2e choix »…) reprend vos destinations. L’option « Autre » n’est pas remplie : complétez-la dans Chrome.
- Le Journal n’affiche que le dernier message, pas l’historique des questions posées.
- Le branchement sur un Chrome existant (`http://127.0.0.1:9222`) n’est pas gardé après un redémarrage de l’application.

## Vérifier le paquet

Depuis la racine du dépôt, `npm.cmd test` lance les tests de l’application. Les scénarios Chrome utilisent des formulaires de test pour vérifier les listes déroulantes, le classement, les sections successives et l’arrêt sur **Envoyer**.

Pour essayer le moteur sur un vrai formulaire sans passer par l’application (fermez-la d’abord, elle partage le même Chrome) :

```powershell
node outils/moteur-labo.mjs <lien du formulaire> --vider --tours 3
```

Il reprend votre fiche et vos documents, répond aux cartes avec la première option, et n’envoie jamais le formulaire. Options : `--vider` efface le brouillon Google avant chaque tour, `--sans-pdf` ne dépose aucun PDF, `--ville <ville>` ajoute une ville de résidence en mémoire seulement, et `--trace` enregistre une capture et l’état de la fenêtre de dépôt en cas d’erreur. `outils/listes-labo.mjs` teste seulement les listes déroulantes de la page affichée, et `outils/etat-onglet.mjs` indique si l’onglet est visible.

Après avoir exécuté l’installateur, fermez Finemchi Local. Pour tester le premier lancement avec des données vierges depuis PowerShell :

```powershell
$env:FINEMCHI_LOCAL_DATA_DIR = Join-Path $env:TEMP 'finemchi-local-smoke'
& "$env:LOCALAPPDATA\Programs\Finemchi Local\Finemchi Local.exe"
```

L’écran des réglages doit apparaître sans compte ni connexion Internet. Fermez l’application après l’essai et supprimez le dossier temporaire si vous le souhaitez.

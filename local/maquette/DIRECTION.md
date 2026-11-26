# Direction de la maquette Finemchi Local

À relire avant toute retouche (méthode Impeccable). Ne pas copier ce texte dans le HTML.

- **Priorité** : l'écran sert à répondre aux questions que la fiche ne couvre pas. Tout le reste est secondaire. Le chrono, le titre du formulaire, les boutons Chrome et la file d'attente ont été retirés, car l'utilisateur n'en a pas besoin.
- **Univers** : un terminal sans costume. Fond graphite (thème sombre), plus un thème gris et un thème clair. Martian Mono pour les titres et les données, Geist pour tout ce qui se lit. Angles de 2 px, filets de 1 px, aucune lueur ni dégradé.
- **Veille, état « questions »** : à gauche, « N questions à répondre », puis une carte par question : la question, le champ avec la réponse proposée, et OK. Une réponse validée se replie en une ligne avec Modifier. À droite : le lien reçu (Ouvrir, Copier), puis les réglages actifs (groupe écouté, mode Manuel, Assisté ou IA, modifiable directement).
- **L'IA reste discrète** : une petite icône à côté de la réponse proposée, jamais un badge coloré. C'est la réponse qui compte.
- **Un seul groupe WhatsApp** est écouté. Il se choisit dans Réglages › WhatsApp.
- **Couleurs à rôle fixe** : vert = action principale et état connecté, ambre = ce qui demande ton attention, cyan = remplissage en cours.
- **Texte** : 4 tailles (titre 28, question 18, texte 15, petit 13). Espacement en base 4 : serré dans un groupe, large entre les groupes.

## Nouvelle version : formulaire programmé

- L'Accueil part d'un lien et d'une heure d'ouverture (bouton Programmer). Ensuite : attente avec compte à rebours, rechargements, remplissage, puis questions.
- Les 4 étapes s'affichent en haut de l'Accueil. La 2e devient « Abandon après 1 h » en rouge si le formulaire ne s'ouvre pas.
- Documents : 5 cases fixes (scolarité ou carte étudiant, CIN, certificat d'anglais, engagement sur l'honneur, charte). L'indicateur « N/5 PDF prêts » est sur l'Accueil.
- Destinations : 3 lignes, ligne vide = Aucun, erreur si un pays apparaît deux fois.
- WhatsApp est désactivé par défaut. Un interrupteur dans Réglages le réactive, avec le groupe et ses messages sur l'Accueil.
- Une fenêtre « Quel PDF pour cette question ? » s'ouvre quand un dépôt n'est pas reconnu.

# Écarts entre l'ancienne maquette et l'app (constat du 2026-11-26)

> **Historique (2026-11-27).** `renderer/` est maintenant l’interface V2 : cette maquette copie l’ancienne V1 (tag git `ui-v1`) et ne sert plus de référence. Les polices sont livrées dans `renderer/fonts/` ; le défaut ci-dessous ne concerne que la V1. Voir `maquette-v2/`.

L'ancienne maquette (`index.html` d'un seul fichier, voir `git show 4f46214:local/maquette/index.html`) n'était plus fidèle à `renderer/`.
Elle est remplacée par une copie exacte de `renderer/` (`index.html`, `styles.css`, `app.js`) pilotée par `mock-bridge.js`.
Pour comparer plus tard : `git diff --no-index renderer/styles.css maquette/styles.css` (idem pour `app.js`).

## Bug réel de l'app

- **Polices absentes.** `renderer/styles.css` charge `fonts/Geist.woff2` et `fonts/MartianMono.woff2`, mais le dossier `renderer/fonts/` n'existe pas, ni dans `dist/`. L'app s'affiche donc en Segoe UI et Consolas, pas en Geist et Martian Mono. La maquette reproduit volontairement ce défaut.

## Ce que l'ancienne maquette montrait autrement

| Zone | Ancienne maquette | App réelle |
|---|---|---|
| Bandeau | aucun | bandeau `#notice` sous la barre du haut (vert, rouge, ambre) |
| Grille Accueil | colonne droite 360 px, écart 64 px, 1 colonne sous 1000 px | colonne droite 240–360 px, écart 48 px, 2 colonnes jusqu'à 660 px |
| Ligne d'infos | barre pleine largeur avec filet, « Rempli en 11 s » | ligne au-dessus du titre, « Rechargements » toujours affiché, pas de durée |
| Programmer | 2 colonnes, gros bouton | 1 colonne (540 px max), bouton normal, autre phrase d'intro |
| Attente | compteur 64 px fin et étroit, badge en capitales, phrase d'aide | compteur `clamp(32–64 px)`, badge en casse normale, pas de phrase d'aide |
| Abandon | compteur « — », badge, phrase d'aide | seulement « Aucune ouverture en 1 h. » et Reprogrammer |
| Étape 2 | « Rechargement n° 1 » au minimum | « Rechargement n° 0 » avant le 1er rechargement |
| Remplissage | barre qui avance, « page X sur 5 » | barre indéterminée animée, titre du formulaire sous le h1 |
| Questions | note « Garde la proposition… », étape 4 active | cases « Retenir cette réponse… » et « Mémoriser… », étape 3 active, titre du formulaire, avertissements IA |
| Question PDF | — | carte avec « Choisir un PDF » en plus de la fenêtre |
| Sous les questions | — | boutons « Afficher dans Chrome » et « Annuler » |
| Prêt | lien « Ouvrir le formulaire » | « Afficher dans Chrome » + « Annuler », « Prêt dans Chrome » si l'IA a inventé ou laissé vide |
| Colonne droite | textes de mode différents, nom du groupe, « Messages du groupe » | textes de mode différents, statut de connexion WhatsApp, pas de messages |
| WhatsApp à gauche | — | bloc « Surveillance WhatsApp » (Démarrer/Arrêter l'écoute) et listes de formulaires en attente/annulés |
| Journal | 5 lignes horodatées | seulement l'avis du moteur et le statut IA, sans heure |
| Fenêtre PDF | 2 boutons, ombre | 3 boutons (Fermer, Laisser vide, OK), pas d'ombre |
| Réglages, compteurs | 10/10, 2/3, « clé ok », « activé » | N/12, nombre seul, « Clé active »/« Sans clé », « Connecté » ou rien |
| Ma fiche | 10 champs, listes simplifiées | 12 champs, années « 1re année… 7e année et plus », suggestions et confirmation de la faculté, « Enregistrer ma fiche » |
| Destinations | « Enregistrer » | « Enregistrer le classement », message d'erreur plus court |
| Documents | icône flèche, cases pointillées | icône fichier, limite de 20 Mo dans l'intro, survol vert |
| Assistant IA | clé visible masquée | champ mot de passe vide, phrase sur les données envoyées, note sur les variables d'environnement |
| WhatsApp | interrupteur encadré, liste de groupes | interrupteur simple, connexion par code, liste avec identifiants, bloc « Chrome pour les formulaires » toujours visible |
| 1er lancement | — | sans fiche remplie, l'app ouvre directement Réglages › Ma fiche |

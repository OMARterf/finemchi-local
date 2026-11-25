# Démo Finemchi

Depuis la racine du dépôt :

```powershell
node admin/finemchi-demo/serve.js
```

Ouvrir http://127.0.0.1:4320. Arrêter avec Ctrl+C.

Sur l’accueil, **Essayer le parcours complet** ouvre les scénarios. On peut suivre une première connexion, reprendre un profil existant, traiter un formulaire, simuler une coupure ou faire un essai avec un récapitulatif par e-mail.

Dans **Recevoir un formulaire**, choisis **Lien prérempli sur Telegram**. Une fois les réponses prêtes, **Retrouver le lien sur l’accueil** mène à la carte qui permet de rouvrir le formulaire fictif.

Le bouton lune ou soleil en haut de la démo change le thème. Le navigateur mémorise ce choix.

Les scénarios utilisent des données fictives et ne contactent ni Telegram, ni WhatsApp, ni Google Forms. Les données de la visite sont réinitialisées au rechargement. Une police système prend le relais hors ligne.

Les drapeaux 4:3 correspondent aux 250 pays et territoires reconnus dans `destinations.js`. Ils viennent de [flag-icons 7.3.2](https://github.com/lipis/flag-icons/tree/v7.3.2), avec la licence MIT dans `flags/LICENSE`. Le pictogramme vert de WhatsApp provient du [kit de marque de Meta](https://www.meta.com/brand/resources/whatsapp/whatsapp-brand/).

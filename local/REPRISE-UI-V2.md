# Reprise : passage à l'interface V2 (note temporaire, 2026-11-27)

À supprimer une fois la bascule terminée.

## Où on en est

- **Retour arrière** : le tag git local `ui-v1` pointe sur l'app avant tout changement (non poussé).
- **`renderer-v2/`** (commit `eb85ae2`) : nouvelle interface pixel = `maquette-v2/` fusionnée sur le `renderer/` actuel.
  - Garde ce que la maquette avait perdu : « Ville de résidence », les messages d'erreur IA 402/400/404 et « Avancé : utiliser un autre Chrome ».
  - CSP d'origine, polices locales dans `renderer-v2/fonts/` (Geist, Martian Mono, Pixelify Sans, Press Start 2P), plus `pixel.js` et `sprites/`.
  - `renderer/` (l'ancienne interface) n'a pas changé.
- **Interrupteur** : `FINEMCHI_UI=v2` fait charger `renderer-v2/` par `main.js` et par les tests `test/renderer.test.js` et `test/profile.test.js`.
- **Bug moteur corrigé** (commit `4a6d61b`) : un formulaire programmé réutilisait son onglet en mode « reprise ». Le brouillon Google du compte (« test », « MA – Maroc »…) était alors gardé à la place de la fiche et des destinations, sans poser de question. L'onglet est maintenant réutilisé mais rempli comme une page neuve. Un test de régression est ajouté dans `test/forms.test.js`.
- **Tests** : suite complète à 131/131 ; tests d'interface à 6/6 en V1 et 6/6 en V2.
- Rien n'est poussé.

## Lancer la V2 (avec des données de test, sans toucher aux vraies)

Fermer d'abord Finemchi Local installé : l'app n'accepte qu'une seule instance.

```powershell
$env:FINEMCHI_UI='v2'; $env:FINEMCHI_LOCAL_DATA_DIR="$env:TEMP\finemchi-v2-test"; npm.cmd start
```

Electron n'était pas installé dans `node_modules` : son script d'installation plante avec Node 20.17. Il a été décompressé à la main depuis `%LOCALAPPDATA%\electron\Cache` (v45.4.1). Après un `npm ci`, il faudra refaire la même chose ou passer à Node 22.

## Reste à faire, dans l'ordre

1. **Refaire l'essai réel** dans la V2 sur le formulaire de test « Essai technique », avec le moteur corrigé.
   - Dans Destinations, cliquer **Enregistrer le classement**. Lors du 1er essai, France/Espagne/Japon étaient affichés mais pas enregistrés (`destinations: []`).
   - Attendu : la fiche et les destinations écrasent le brouillon ; contact d'urgence, date de naissance, etc. sont **posés** avec « Brouillon Google : … ».
2. **Bascule**, après validation :
   - renommer `renderer/` en `renderer-v1/`, puis `renderer-v2/` en `renderer/` ;
   - retirer l'interrupteur `FINEMCHI_UI` dans `main.js` et dans les 2 tests ;
   - lancer `npm.cmd test`, puis supprimer `renderer-v1/` (le tag `ui-v1` le garde).
3. **Documentation** : mettre à jour `UI.md`, `maquette-v2/DIRECTION.md` (la note « Polices » n'est plus vraie) et `maquette/ECARTS.md`. Supprimer cette note.
4. **Idée, non décidée** : indiquer dans Destinations qu'une modification n'est pas encore enregistrée.
5. **Écart visuel mineur** : avec la vraie police Geist, « 3 Remplissage » passe sur deux lignes dans la barre d'étapes.

## Méthode suivie

Je découpe le travail. Codex (`gpt-6.2-sol`, binaire de l'app WindowsApps, `codex exec -s workspace-write -C local/`) exécute chaque morceau. Claude vérifie derrière : diff et tests. Le bac à sable de Codex ne peut pas lancer Chrome (EPERM), donc les tests Puppeteer sont lancés hors de Codex.

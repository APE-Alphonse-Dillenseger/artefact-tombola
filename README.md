# Tombola de l'APE Alphonse Dillenseger

Outils du tirage au sort de la tombola américaine de l'APE (feuilles papier de 12 cases + billets HelloAsso), utilisés pour le tirage du 8 décembre 2026.

| Outil | Rôle | Où il tourne |
|---|---|---|
| `apps-script/tombola.gs` | Contrôle la saisie dans la Google Sheet, calcule la recette, fige la liste (empreinte SHA-256) et exporte `liste.json` | Google Sheets › Extensions › Apps Script |
| `scans/` → `preparation-scans.html` | Lit le numéro de chaque feuille scannée, le compare à `liste.json` et range les images dans `feuilles/` | Navigateur (Chrome ou Edge), en local |
| `tirage/` → `tirage-tombola.html` | Application de tirage projetée : chronomètre déclenché par les élèves, résultats, journal vérifiable, export | Navigateur sur le portable du tirage, en local |
| `docs/` | Explication du tirage pour les familles et le bureau (PDF) | — |

Les pages construites sont publiées sur GitHub Pages : <https://ape-alphonse-dillenseger.github.io/artefact-tombola/>

## Aucune donnée personnelle dans ce dépôt

Le dépôt est public. Il ne contient que du code et des données fictives (démonstration). La liste des participants (`liste.json`), les scans, les journaux de tirage et les exports restent sur l'ordinateur du bureau ; le `.gitignore` les bloque. Les outils publiés ne téléchargent ni n'envoient aucune donnée : ils lisent les fichiers choisis sur l'ordinateur.

## Construire et tester

Prérequis : Python 3 (bibliothèque standard seulement) et Node 22.

```sh
npm ci
npx playwright install chromium   # une fois ; ou CHROME_PATH=/chemin/vers/chrome
npm test                          # construit dist/ puis lance les tests
```

`outils/construire.py` assemble chaque page en un seul fichier HTML autonome : il remplace les marqueurs `@POLICE:…@` (polices de `commun/polices/`), `@IMAGE:…@` et `@BUILD@`. Il produit dans `dist/` :

- `tirage-tombola.html` : version à utiliser le jour du tirage (`BUILD = 'local'`) ;
- `tirage-tombola-demo.html` : démonstration (`BUILD = 'artifact'`, pas de fenêtre de projection séparée ni de sauvegarde sur disque) ;
- `preparation-scans.html`, `tombola.gs`, le PDF et la page d'accueil du site.

Les tests (`tests/tirage.test.js`) vérifient :

- que la page s'ouvre sans erreur ;
- que le SHA-256 de l'application est exact ;
- que le script Google Sheet et l'application calculent la même empreinte de liste ;
- qu'une séance complète tire sans remise, se rejoue à l'identique et détecte un journal falsifié ;
- l'égalité des chances (test du chi²).

À chaque push sur `main`, GitHub Actions construit, teste et publie `dist/` sur GitHub Pages. Il faut activer Pages une fois : **Settings › Pages › Source = GitHub Actions**.

## Principe du tirage

- Une participation = une case cochée d'une feuille papier (`P|feuille|case`) ou un billet en ligne (`W|uid|n`).
- La liste canonique (papier triées par feuille puis case, puis billets triés par UID puis n, séparés par `\n`) donne l'empreinte SHA-256 affichée au gel de la liste.
- Le tirage est sans remise sur toute la séance (Fisher-Yates partiel). Il est piloté par une clé enchaînée :
  - `clé0 = SHA256(empreinte|ouverture|instant)` ;
  - `clé_k = SHA256(clé_{k-1}|tirage|départ|arrêt)`, avec des instants publics au format `HH:MM:SS,mmm`.
- Chaque nombre aléatoire = 48 bits de `SHA256(clé|compteur)`, avec rejet des valeurs au-delà du plus grand multiple de `m` : aucun biais de modulo.
- Le journal (`tombola-ape-journal/2`) permet de recalculer tous les gagnants à partir de la liste figée.

Le détail est commenté dans `tirage/tirage-tombola.src.html` (classe `Moteur`, fonction `rejouerJournal`).

## Limites connues

- La lecture des numéros par gabarits a été réglée sur le numéroteur des feuilles de 2026 (3 chiffres, encre rouge, scan couleur 200 dpi). Les numéros à 4 chiffres (feuilles reconstituées 1001, 1002) passent par le lecteur de secours : à contrôler dans l'écran de vérification.
- La source HTML du PDF d'explication n'a pas été conservée : seul le PDF est versionné.

## Licences

Polices : Baloo 2, Nunito et Caveat, sous licence SIL Open Font License 1.1.

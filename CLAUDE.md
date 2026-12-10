# Consignes pour ce dépôt

- Tout est en français : code (noms de fonctions et de variables), commentaires, messages de commit, textes des outils.
- Le dépôt est **public** : jamais de donnée réelle de participant (noms, téléphones, scans, `liste.json`, journaux, exports, classeur). Pour les tests et les exemples, utiliser `genererDemo()` ou des données inventées. Vérifier `git status` avant chaque commit.
- On modifie les sources (`tirage/*.src.html`, `scans/*.src.html`, `apps-script/`), jamais `dist/`. On reconstruit avec `npm test`, qui doit passer avant toute PR.
- Les pages restent autonomes : un seul fichier HTML, sans serveur, ouvrable depuis le disque (`file://`). Les bibliothèques externes (pdf.js, tesseract.js, JSZip) ne sont chargées depuis un CDN qu'au moment où on en a besoin.
- Repérer les données par leurs en-têtes ou par des délimiteurs plutôt que par des positions fixes (colonnes de la Sheet, découpage de texte).
- Ne pas changer le calcul du tirage (`Moteur`, `construireListe`, format de l'empreinte) sans le signaler clairement : un journal officiel déjà enregistré ne se rejouerait plus. Le script Google Sheet et l'application doivent toujours produire la même empreinte (test dédié).
- Travailler sur une branche et ouvrir une pull request ; le trésorier relit avant de fusionner.
- La démo publiée sur claude.ai se republie à partir de `dist/tirage-tombola-demo.html`.

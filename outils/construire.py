#!/usr/bin/env python3
"""Construit les pages autonomes (un seul fichier HTML chacune) à partir des sources.

    python3 outils/construire.py            # écrit dans dist/

Les sources contiennent des marqueurs remplacés ici :
  @POLICE:nom@             contenu base64 de commun/polices/nom.woff2
  @IMAGE:fichier.jpg@      contenu base64 de l'image, cherchée à côté de la source
  @BUILD@                  'local' (fichier ouvert sur le portable) ou 'artifact' (démo publiée sur claude.ai)

Aucune dépendance : bibliothèque standard Python uniquement.
"""
import base64
import pathlib
import re
import shutil
import sys

RACINE = pathlib.Path(__file__).resolve().parent.parent
POLICES = RACINE / 'commun' / 'polices'

# (source, fichier produit, valeur de BUILD)
CIBLES = [
    ('tirage/tirage-tombola.src.html', 'tirage-tombola.html', 'local'),
    ('tirage/tirage-tombola.src.html', 'tirage-tombola-demo.html', 'artifact'),
    ('scans/preparation-scans.src.html', 'preparation-scans.html', None),
]
FICHIERS_COPIES = [
    ('apps-script/tombola.gs', 'tombola.gs'),
    ('docs/Tirage tombola - explications.pdf', 'Tirage tombola - explications.pdf'),
    ('site/index.html', 'index.html'),
]


def b64(chemin):
    return base64.b64encode(chemin.read_bytes()).decode('ascii')


def construire(source, build):
    texte = source.read_text(encoding='utf-8')
    texte = re.sub(r'@POLICE:([a-z0-9-]+)@', lambda m: b64(POLICES / f'{m.group(1)}.woff2'), texte)
    texte = re.sub(r'@IMAGE:([\w.-]+)@', lambda m: b64(source.parent / m.group(1)), texte)
    if build is not None:
        if texte.count('@BUILD@') != 1:
            raise SystemExit(f'{source} : marqueur @BUILD@ attendu une fois')
        texte = texte.replace('@BUILD@', build)
    reste = re.findall(r'@(?:POLICE|IMAGE|BUILD)[^@]*@', texte)
    if reste:
        raise SystemExit(f'{source} : marqueurs non remplacés {reste[:3]}')
    return texte


def main(dest=RACINE / 'dist'):
    dest = pathlib.Path(dest)
    dest.mkdir(parents=True, exist_ok=True)
    for src, nom, build in CIBLES:
        sortie = dest / nom
        sortie.write_text(construire(RACINE / src, build), encoding='utf-8')
        print(f'{sortie.relative_to(RACINE) if sortie.is_relative_to(RACINE) else sortie}  ({sortie.stat().st_size // 1024} Ko)')
    for src, nom in FICHIERS_COPIES:
        shutil.copyfile(RACINE / src, dest / nom)


if __name__ == '__main__':
    main(*sys.argv[1:])

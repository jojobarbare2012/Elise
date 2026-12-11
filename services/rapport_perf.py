"""
Résumé des mesures d'une séance (étape 1.6), depuis la racine du projet :

    python -m services.rapport_perf [chemin du journal]

Lit seulement les lignes [PERF] du journal (logs/web.log par défaut, remplacé
à chaque lancement d'Élise : lancer le résumé avant de la relancer). Le
contenu des échanges n'y figure pas.
"""

import re
import statistics
import sys
from pathlib import Path

import config


REPONSE = re.compile(
    r"\[PERF\] Réponse entendue (?P<total>[\d.]+) s après la fin de ta parole "
    r"\(écoute (?P<ecoute>[\d.-]+), mémoire (?P<memoire>[\d.-]+), "
    r"modèle (?P<modele>[\d.-]+), voix (?P<voix>[\d.-]+)\)"
)
INTERRUPTION = re.compile(r"\[PERF\] Interruption : (?P<delai>[\d.]+) s")
COUPURE = re.compile(r"\[PERF\] Coupure : (?P<coupure>\d+) ms \+ (?P<latence>\d+) ms")

OBJECTIF_REPONSE_S = 1.0


def resume(valeurs):
    if not valeurs:
        return "aucune mesure"

    valeurs = sorted(valeurs)
    neuf_dixiemes = valeurs[min(len(valeurs) - 1, int(0.9 * len(valeurs)))]

    return (
        f"médiane {statistics.median(valeurs):.2f} s, 9 sur 10 sous {neuf_dixiemes:.2f} s, "
        f"pire {valeurs[-1]:.2f} s ({len(valeurs)} mesures)"
    )


def analyser(lignes):
    reponses, interruptions, coupures = [], [], []

    for ligne in lignes:
        if "[PERF]" not in ligne:
            continue

        trouve = REPONSE.search(ligne)

        if trouve:
            reponses.append({nom: float(valeur) for nom, valeur in trouve.groupdict().items()})
            continue

        trouve = INTERRUPTION.search(ligne)

        if trouve:
            interruptions.append(float(trouve["delai"]))
            continue

        trouve = COUPURE.search(ligne)

        if trouve:
            coupures.append((int(trouve["coupure"]) + int(trouve["latence"])) / 1000)

    return reponses, interruptions, coupures


def main():
    chemin = Path(sys.argv[1]) if len(sys.argv) > 1 else config.FICHIER_LOG_WEB

    with open(chemin, encoding="utf-8", errors="replace") as fichier:
        reponses, interruptions, coupures = analyser(fichier)

    print(f"Journal : {chemin}\n")
    print("Réponse entendue après la fin de ta parole (objectif : moins d'une seconde)")
    print(f"  total   : {resume([r['total'] for r in reponses])}")

    if reponses:
        sous_objectif = sum(r["total"] < OBJECTIF_REPONSE_S for r in reponses)
        print(f"  sous 1 s : {sous_objectif} sur {len(reponses)}")

        for nom, cle in (("écoute", "ecoute"), ("mémoire", "memoire"), ("modèle", "modele"), ("voix", "voix")):
            print(f"  {nom:<8}: {resume([r[cle] for r in reponses])}")

    print("\nInterruption (début de ta parole → Élise se tait, sortie audio en plus)")
    print(f"  détection : {resume(interruptions)}")
    print(f"  silence   : {resume(coupures)} (coupure + latence de sortie, puis fondu)")


if __name__ == "__main__":
    main()

"""
Essai de la latence du modèle (étape 1.6), depuis la racine du projet :

    python -m services.modele.essai_latence

Compare, pour Haiku (conversation), la réflexion adaptative (réglage validé
en phase 0) et la réflexion désactivée : temps jusqu'au premier texte, et
réponses complètes pour juger la qualité (et repérer un appel d'outil écrit
dans le texte au lieu d'être fait, défaut connu sans réflexion).

Mêmes prompt, outils et contexte du moment qu'Élise ; questions fixes, sans
donnée personnelle ; aucune mémoire ni historique. Coût : une vingtaine de
requêtes Haiku avec le prompt en cache, moins d'un centime, compté dans
data/depenses.json comme les vraies réponses.
"""

import argparse
import statistics
import time

import config
from services.modele.anthropic_api import FournisseurAnthropic
from services.modele.budget import CompteurDepenses
from services.modele.outils import decrire_outils, pour_anthropic
from services.modele.prompt import contexte_du_moment, lire_prompt


QUESTIONS = (
    "Bonjour, ça va ?",
    "Combien font 15 % de 240 ?",
    "C'est quoi la capitale de l'Australie ?",
    "Donne-moi une idée de dîner rapide.",
    "Ça veut dire quoi RNP ?",
    "Explique-moi en deux phrases ce qu'est un transistor.",
    "Quel jour on est ?",
    "Raconte-moi une blague courte.",
    "Merci beaucoup.",
    "Combien de grammes de protéines dans un œuf ?",
)


def outils_d_elise():
    """Les mêmes outils que l'interface (interfaces/web.py) : même cache."""
    from modules.applications import lancer_application_locale
    from modules.calendrier import (
        outil_ajouter_evenement,
        outil_lister_evenements,
        outil_modifier_evenement,
        outil_rechercher_evenements,
        outil_resoudre_date_relative,
        outil_supprimer_evenement,
    )
    from modules.memoire import outil_chercher_memoire, outil_oublier, outil_retenir
    from modules.spotify import outil_spotify_controle, outil_spotify_jouer
    from modules.taches import (
        outil_ajouter_tache,
        outil_lister_taches,
        outil_modifier_statut,
        outil_supprimer_tache,
    )

    return pour_anthropic(decrire_outils([
        lancer_application_locale,
        outil_ajouter_tache,
        outil_lister_taches,
        outil_modifier_statut,
        outil_supprimer_tache,
        outil_ajouter_evenement,
        outil_lister_evenements,
        outil_modifier_evenement,
        outil_supprimer_evenement,
        outil_rechercher_evenements,
        outil_resoudre_date_relative,
        outil_spotify_jouer,
        outil_spotify_controle,
        outil_retenir,
        outil_oublier,
        outil_chercher_memoire,
    ]))


def mesurer(fournisseur, systeme, outils, question, compteur):
    etat = fournisseur.nouvelle_conversation(systeme, [], question, contexte_du_moment(), outils)
    premier = []
    debut = time.perf_counter()

    tour = fournisseur.appeler(
        etat,
        lambda morceau: premier.append(time.perf_counter()) if morceau and not premier else None,
    )
    total = time.perf_counter() - debut

    if tour.usage:
        compteur.ajouter(fournisseur.nom(), tour.usage)

    return {
        "premier_texte": (premier[0] - debut) if premier else None,
        "total": total,
        "texte": tour.texte.strip(),
        "outils": [appel.nom for appel in tour.appels],
    }


def main():
    analyseur = argparse.ArgumentParser(description="Latence de Haiku : réflexion adaptative ou désactivée.")
    analyseur.add_argument("--tours", type=int, default=1, help="nombre de passages sur les questions")
    arguments = analyseur.parse_args()

    systeme = lire_prompt().systeme
    outils = outils_d_elise()
    compteur = CompteurDepenses()
    versions = {
        "adaptative": FournisseurAnthropic(config.MODELE_CONVERSATION, config.EFFORT_CONVERSATION, reflexion=True),
        "désactivée": FournisseurAnthropic(config.MODELE_CONVERSATION, config.EFFORT_CONVERSATION, reflexion=False),
    }
    resultats = {nom: [] for nom in versions}

    for nom, fournisseur in versions.items():
        usage = fournisseur.prechauffer(systeme, outils)
        compteur.ajouter(fournisseur.nom(), usage)
        print(f"[ESSAI] Cache préchauffé ({nom}).", flush=True)

    for _ in range(arguments.tours):
        for question in QUESTIONS:
            # En alternance : les deux réglages voient le même état du réseau.
            for nom, fournisseur in versions.items():
                mesure = mesurer(fournisseur, systeme, outils, question, compteur)
                resultats[nom].append((question, mesure))
                premier = mesure["premier_texte"]
                print(
                    f"[ESSAI] {nom:>10} | {premier if premier is not None else float('nan'):.2f} s | {question}",
                    flush=True,
                )

    print("\n=== Temps jusqu'au premier texte ===")

    for nom, lignes in resultats.items():
        temps = [mesure["premier_texte"] for _, mesure in lignes if mesure["premier_texte"] is not None]

        if temps:
            print(
                f"{nom:>10} : médiane {statistics.median(temps):.2f} s, "
                f"pire {max(temps):.2f} s ({len(temps)} réponses)"
            )

    print("\n=== Réponses (pour juger la qualité) ===")

    for indice, question in enumerate(QUESTIONS):
        print(f"\n« {question} »")

        for nom, lignes in resultats.items():
            mesure = lignes[indice][1]
            texte = mesure["texte"].replace("\n", " ")
            outils_appeles = f" [outil : {', '.join(mesure['outils'])}]" if mesure["outils"] else ""
            print(f"  {nom:>10} : {texte[:220]}{outils_appeles}")

    etat = compteur.etat()
    print(f"\nDépense du mois : {etat['depense_euros']:.2f} / {etat['plafond_euros']} €")


if __name__ == "__main__":
    main()

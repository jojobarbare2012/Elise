"""
Essai de la voix d'Élise (validation de l'étape 1.2), depuis la racine du
projet, au casque :

    python -m services.voix --essai            # phrases mesurées, puis une coupure
    python -m services.voix "Texte à dire."    # dit une phrase
    python -m services.voix --texte-seul "Rendez-vous le 2026-12-08T14:00."
                                               # affiche le texte préparé, sans voix

Mesures : premier son (de l'envoi de la phrase au premier échantillon joué)
et coupure (de la demande au silence, latence du périphérique comprise).
"""

import argparse
import statistics
import time

PHRASES_ESSAI = [
    "C'est noté : rendez-vous mardi 8 décembre à 14 h 30.",
    "La salade fait 20 g de pomme et 40 g d'endive, soit 60 g en tout, et 0,3 g de sel.",
    "Un enfant de 9 ans a besoin de 14 g de fibres par jour : l'âge plus 5 g, et 75 mg de vitamine C entre 4 et 6 ans.",
    "La broche fournit 40 mA au maximum, ton moteur 12 V en tire bien plus.",
]

PHRASE_COUPEE = (
    "Je vais t'expliquer le pont en H en détail. Quatre interrupteurs sont "
    "disposés en H, le moteur au milieu, et selon la diagonale fermée le "
    "courant le traverse dans un sens ou dans l'autre, ce qui change le sens "
    "de rotation. Tu ne devrais pas entendre la fin de cette phrase."
)


def attendre_fin(gestionnaire, delai_max=60):
    debut = time.perf_counter()

    while gestionnaire.est_occupe() and time.perf_counter() - debut < delai_max:
        time.sleep(0.05)


def essai(gestionnaire):
    for phrase in PHRASES_ESSAI:
        print(f"\n[ESSAI] {phrase}", flush=True)
        gestionnaire.nouvelle_reponse()
        gestionnaire.envoyer(phrase)
        attendre_fin(gestionnaire)
        time.sleep(0.3)

    print("\n[ESSAI] Phrase longue, coupée au bout de 1,5 s de son.", flush=True)
    gestionnaire.nouvelle_reponse()
    gestionnaire.envoyer(PHRASE_COUPEE)

    debut = time.perf_counter()
    while gestionnaire.lecteur.instant_debut_son is None or not gestionnaire.lecteur.reste_a_jouer():
        if time.perf_counter() - debut > 20:
            break
        time.sleep(0.01)

    time.sleep(1.5)
    gestionnaire.interrompre()
    time.sleep(0.5)

    premiers = gestionnaire.mesures["premier_son"]
    coupures = gestionnaire.mesures["coupure"]

    print("\n=== RÉSULTATS ===")
    if premiers:
        print(
            f"Premier son : médiane {statistics.median(premiers):.3f} s "
            f"(de {min(premiers):.3f} à {max(premiers):.3f} s, {len(premiers)} phrases)"
        )
    if coupures:
        print(f"Coupure : {coupures[-1] * 1000:.0f} ms, latence de sortie comprise")
    print("Dis aussi à l'oreille : voix reconnaissable ? nombres bien lus ? fin de la phrase longue bien coupée ?")


def main():
    analyseur = argparse.ArgumentParser(description="Essai de la voix d'Élise.")
    analyseur.add_argument("texte", nargs="?", help="phrase à dire")
    analyseur.add_argument("--essai", action="store_true", help="phrases mesurées, puis une coupure")
    analyseur.add_argument("--texte-seul", action="store_true", help="affiche le texte préparé, sans voix")
    arguments = analyseur.parse_args()

    from services.tts import nettoyer_texte
    from services.voix.normalisation import normaliser_pour_la_voix

    if arguments.texte_seul:
        for phrase in [arguments.texte] if arguments.texte else PHRASES_ESSAI:
            print(nettoyer_texte(normaliser_pour_la_voix(phrase)))
        return

    if not arguments.essai and not arguments.texte:
        analyseur.print_help()
        return

    from services.tts import GestionnaireTTS
    from services.voix.pocket import charger_moteur

    moteur = charger_moteur()

    if moteur is None:
        raise SystemExit("[ESSAI] Pocket TTS n'a pas pu être chargé (voir le message ci-dessus).")

    gestionnaire = GestionnaireTTS(moteur)

    try:
        if arguments.essai:
            essai(gestionnaire)
        else:
            gestionnaire.envoyer(arguments.texte)
            attendre_fin(gestionnaire)
            time.sleep(0.3)

    finally:
        gestionnaire.lecteur.arreter()


if __name__ == "__main__":
    main()

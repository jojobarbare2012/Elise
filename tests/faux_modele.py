"""
Faux fournisseur de modèle pour les tests : aucun réseau, aucun Ollama.
Les réponses sont données à l'avance (TourModele) et chaque appel est noté.
"""

import copy

from services.modele.communs import AppelOutil, TourModele


def tour_texte(texte):
    return TourModele(texte=texte, modele="faux")


def tour_outil(nom, arguments=None, texte="", identifiant="appel_1"):
    return TourModele(
        texte=texte,
        appels=[AppelOutil(id=identifiant, nom=nom, arguments=arguments or {})],
        arret="outils",
        modele="faux",
    )


class ReponseLongue:
    """Tour qui ne finit que si la réponse est annulée (test des coupures)."""

    def __init__(self, debut="Alors, un pont en H"):
        import threading

        self.debut = debut
        self.commencee = threading.Event()


class FauxFournisseur:
    def __init__(self, tours=None, payant=False, usage=None, nom="faux"):
        self.tours = list(tours or [])
        self.payant = payant
        self.usage = usage
        self._nom = nom
        # Une copie de l'état à chaque appel : systeme, historique,
        # message (avec la mémoire), contexte, resultats d'outils.
        self.requetes = []

    def nom(self):
        return self._nom

    def nouvelle_conversation(self, systeme, historique, message, contexte, outils):
        return {
            "systeme": systeme,
            "historique": copy.deepcopy(historique),
            "message": message,
            "contexte": contexte,
            "outils": outils,
            "resultats": [],
        }

    def appeler(self, etat, sur_texte, arret=None):
        self.requetes.append(copy.deepcopy(etat))

        if not self.tours:
            raise AssertionError("FauxFournisseur : aucune réponse prévue")

        tour = self.tours.pop(0)

        if isinstance(tour, Exception):
            raise tour

        if isinstance(tour, ReponseLongue):
            # Écrit son début, puis attend d'être coupée.
            sur_texte(tour.debut)
            tour.commencee.set()

            if arret is None or not arret.wait(5):
                raise AssertionError("ReponseLongue jamais coupée")

            return TourModele(
                texte=tour.debut,
                arret="annule",
                modele=self._nom,
                usage=dict(self.usage) if self.usage is not None else None,
            )

        if self.usage is not None:
            tour = copy.copy(tour)
            tour.usage = dict(self.usage)
            tour.modele = self._nom

        if tour.texte:
            sur_texte(tour.texte)

        return tour

    def ajouter_resultats(self, etat, tour, resultats):
        etat["resultats"].extend(
            (appel.nom, contenu, est_erreur)
            for appel, contenu, est_erreur in resultats
        )

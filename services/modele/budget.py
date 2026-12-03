"""
Compteur des dépenses de l'API (D96, D98).

C'est une estimation locale, calculée à partir des tokens que l'API renvoie
après chaque appel et des prix de config.PRIX_MODELES. La facture réelle
est sur la console Anthropic.

Le fichier (config.CHEMIN_DEPENSES) ne contient que des montants, par mois :
{"2026-12": {"dollars": 0.42, "appels": 310, "alerte_envoyee": false}}
"""

import json
from datetime import datetime
from threading import Lock

import config


def cout_dollars(modele, usage):
    """
    Coût d'un appel. `usage` : dictionnaire de l'API (input_tokens,
    output_tokens, cache_read_input_tokens, cache_creation_input_tokens).
    Modèle inconnu : 0, avec un message, pour ne pas bloquer la réponse.
    """
    prix = config.PRIX_MODELES.get(modele)

    if prix is None:
        print(f"[BUDGET] Prix inconnu pour {modele} : coût non compté.", flush=True)
        return 0.0

    tokens = {
        cle: usage.get(cle) or 0
        for cle in (
            "input_tokens",
            "output_tokens",
            "cache_read_input_tokens",
            "cache_creation_input_tokens",
        )
    }

    return (
        tokens["input_tokens"] * prix["entree"]
        + tokens["output_tokens"] * prix["sortie"]
        + tokens["cache_read_input_tokens"] * prix["cache_lu"]
        + tokens["cache_creation_input_tokens"] * prix["cache_ecrit"]
    ) / 1_000_000


class CompteurDepenses:
    def __init__(self, chemin=None, horloge=datetime.now):
        self.chemin = chemin or config.CHEMIN_DEPENSES
        self.horloge = horloge
        self._verrou = Lock()

    def _mois(self):
        return self.horloge().strftime("%Y-%m")

    def _lire(self):
        try:
            with open(self.chemin, "r", encoding="utf-8") as fichier:
                return json.load(fichier)

        except FileNotFoundError:
            return {}

        except (OSError, ValueError) as erreur:
            # Un fichier illisible ne doit pas bloquer Élise ; il sera
            # réécrit au prochain appel.
            print(f"[BUDGET] Fichier des dépenses illisible : {erreur!r}", flush=True)
            return {}

    def _ecrire(self, donnees):
        temporaire = self.chemin.with_suffix(".tmp")

        with open(temporaire, "w", encoding="utf-8") as fichier:
            json.dump(donnees, fichier, indent=2)

        temporaire.replace(self.chemin)

    def _entree_du_mois(self, donnees):
        return donnees.setdefault(
            self._mois(),
            {"dollars": 0.0, "appels": 0, "alerte_envoyee": False}
        )

    def ajouter(self, modele, usage):
        """
        Ajoute le coût d'un appel. Renvoie (coût en dollars, alerte), où
        alerte vaut True une seule fois par mois : quand la dépense
        franchit le seuil d'alerte.
        """
        cout = cout_dollars(modele, usage)

        with self._verrou:
            donnees = self._lire()
            entree = self._entree_du_mois(donnees)
            entree["dollars"] += cout
            entree["appels"] += 1

            alerte = (
                not entree["alerte_envoyee"]
                and self._ratio(entree["dollars"]) >= config.SEUIL_ALERTE_BUDGET
            )

            if alerte:
                entree["alerte_envoyee"] = True

            self._ecrire(donnees)

        return cout, alerte

    @staticmethod
    def _ratio(dollars):
        return dollars * config.EUROS_PAR_DOLLAR / config.PLAFOND_MENSUEL_EUROS

    def etat(self):
        with self._verrou:
            entree = self._lire().get(self._mois(), {})

        dollars = entree.get("dollars", 0.0)
        euros = dollars * config.EUROS_PAR_DOLLAR

        return {
            "mois": self._mois(),
            "depense_euros": round(euros, 4),
            "plafond_euros": config.PLAFOND_MENSUEL_EUROS,
            "ratio": round(self._ratio(dollars), 4),
            "appels": entree.get("appels", 0),
            "plafond_atteint": self._ratio(dollars) >= 1.0,
        }

    def plafond_atteint(self):
        return self.etat()["plafond_atteint"]

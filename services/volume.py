"""
Volume des voix pour le logo animé (D126) : la trame suit la voix de Jonathan
quand il parle et celle d'Élise quand elle répond.

Seul un nombre entre 0 et 1 part vers l'interface, quelques dizaines de fois
par seconde et seulement pendant la parole : jamais l'audio (D100).
"""

import time
from threading import Thread

import numpy as np

import config


class Niveau:
    """Force du son depuis la dernière lecture (valeur efficace la plus haute)."""

    def __init__(self):
        self._crete = 0.0

    def noter(self, audio):
        """Appelé aussi par le fil de la carte son : court, sans verrou."""
        bloc = np.asarray(audio, dtype=np.float32).reshape(-1)

        if len(bloc):
            self._crete = max(self._crete, float(np.sqrt(np.dot(bloc, bloc) / len(bloc))))

    def lire(self):
        crete, self._crete = self._crete, 0.0
        return crete


class Etalonnage:
    """
    Ramène une voix entre 0 et 1, quel que soit le micro ou le volume : 1 est
    le niveau le plus fort entendu récemment. Ce repère redescend lentement,
    sans jamais aller jusqu'au bruit de fond.
    """

    # Décibels sous le repère à partir desquels on affiche 0 : entre deux
    # syllabes, une voix baisse de 10 à 20 dB.
    ETENDUE_DB = 24.0
    REPERE_DEPART_DB = -30.0
    REPERE_MIN_DB = -45.0
    DESCENTE_DB_PAR_S = 1.5

    def __init__(self):
        self._repere = self.REPERE_DEPART_DB
        self._instant = None

    def convertir(self, niveau, maintenant):
        if self._instant is not None:
            ecoule = max(0.0, maintenant - self._instant)
            self._repere = max(self.REPERE_MIN_DB, self._repere - ecoule * self.DESCENTE_DB_PAR_S)

        self._instant = maintenant

        if niveau <= 0.0:
            return 0.0

        decibels = 20 * np.log10(niveau)
        self._repere = max(self._repere, decibels)
        part = 1 + (decibels - self._repere) / self.ETENDUE_DB

        # Puissance : creuse l'écart entre syllabes fortes et faibles.
        return float(min(1.0, max(0.0, part)) ** 1.5)


class DiffuseurVolume:
    """
    etat() : état montré par l'interface ("SPEAKING", "LISTENING"…).
    voix : {état: Niveau} ; envoyer(evenement) : vers l'interface.
    """

    def __init__(self, etat, voix, envoyer):
        self.etat = etat
        self.voix = voix
        self.envoyer = envoyer
        self._etalonnages = {cle: Etalonnage() for cle in voix}

    def demarrer(self):
        Thread(target=self._boucle, daemon=True).start()

    def tour(self, maintenant):
        # Tous lus à chaque fois : un son d'avant la parole ne compte pas.
        niveaux = {cle: niveau.lire() for cle, niveau in self.voix.items()}
        etat = self.etat()

        if etat not in niveaux:
            return

        volume = self._etalonnages[etat].convertir(niveaux[etat], maintenant)
        self.envoyer({"type": "volume", "niveau": round(volume, 2)})

    def _boucle(self):
        while True:
            time.sleep(1 / config.VOLUMES_PAR_SECONDE)

            try:
                self.tour(time.monotonic())
            except Exception as erreur:
                print("[VOLUME] Erreur :", repr(erreur), flush=True)
                time.sleep(1)

"""
Lecture de l'audio par petits blocs, vidable instantanément.

Le flux de sortie reste ouvert en permanence (du silence quand Élise se tait) :
l'ouvrir à chaque phrase coûterait du temps au premier son. Chaque bloc dure
config.DUREE_BLOC_AUDIO_S (20 ms) : c'est le délai maximal entre une coupure
et le silence, plus la latence du périphérique.
"""

import time
from collections import deque
from threading import Lock

import config
from services.volume import Niveau


class LecteurAudio:
    def __init__(self, frequence):
        self.frequence = frequence
        self.taille_bloc = max(1, int(frequence * config.DUREE_BLOC_AUDIO_S))
        self.latence_sortie = None

        self._verrou = Lock()
        self._morceaux = deque()
        self._position = 0
        self._restants = 0
        self._en_silence = True
        self._coupure_demandee = None

        # Mesures, lues par le gestionnaire (instants time.perf_counter()).
        self.instant_debut_son = None
        self.duree_derniere_coupure = None

        # Reçoit une copie de chaque bloc joué (suppression d'écho).
        self.sur_son = None
        # Force de ce qui est joué, pour le logo animé.
        self.niveau = Niveau()

        self._flux = None

    def demarrer(self):
        import sounddevice as sd

        from services.audio import ouvrir_flux

        self._flux = ouvrir_flux(
            sd.OutputStream,
            entree=False,
            samplerate=self.frequence,
            channels=1,
            dtype="float32",
            blocksize=self.taille_bloc,
            latency="low",
            callback=self._remplir,
        )
        self._flux.start()
        self.latence_sortie = self._flux.latency

        print(
            f"[VOIX] Sortie audio ouverte, latence {self.latence_sortie * 1000:.0f} ms.",
            flush=True
        )

    def arreter(self):
        if self._flux is not None:
            self._flux.stop()
            self._flux.close()
            self._flux = None

    def ajouter(self, audio):
        if len(audio) == 0:
            return

        with self._verrou:
            self._morceaux.append(audio)
            self._restants += len(audio)

    def vider(self, duree_fondu=0.0):
        """
        Coupe : ce qui reste à jouer est jeté. Avec un fondu, les
        `duree_fondu` secondes suivantes sont gardées et s'éteignent
        progressivement (moins brutal qu'un arrêt net).
        """
        import numpy as np

        with self._verrou:
            a_garder = int(self.frequence * duree_fondu)
            gardes = []
            pris = 0

            for numero, morceau in enumerate(self._morceaux):
                if pris >= a_garder:
                    break

                debut = self._position if numero == 0 else 0
                partie = morceau[debut:debut + a_garder - pris]
                gardes.append(partie)
                pris += len(partie)

            self._morceaux.clear()
            self._position = 0
            self._restants = 0

            if pris:
                fondu = np.concatenate(gardes).astype(np.float32)
                # Courbe en cosinus : douce au début comme à la fin.
                fondu *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, len(fondu)))).astype(np.float32)
                self._morceaux.append(fondu)
                self._restants = len(fondu)

            self._coupure_demandee = time.perf_counter()

    def reste_a_jouer(self):
        with self._verrou:
            return self._restants > 0

    def _remplir(self, sortie, nombre, _infos_temps, statut):
        """Appelé par la carte son pour chaque bloc : jamais d'attente ici."""
        rempli = 0

        with self._verrou:
            if self._coupure_demandee is not None:
                self.duree_derniere_coupure = time.perf_counter() - self._coupure_demandee
                self._coupure_demandee = None

            while rempli < nombre and self._morceaux:
                morceau = self._morceaux[0]
                disponible = len(morceau) - self._position
                pris = min(disponible, nombre - rempli)

                sortie[rempli:rempli + pris, 0] = morceau[self._position:self._position + pris]
                rempli += pris
                self._position += pris

                if self._position >= len(morceau):
                    self._morceaux.popleft()
                    self._position = 0

            self._restants -= rempli

            if rempli and self._en_silence:
                self.instant_debut_son = time.perf_counter()

            self._en_silence = rempli == 0

        sortie[rempli:, 0] = 0.0

        if rempli:
            self.niveau.noter(sortie[:, 0])

        if self.sur_son is not None:
            try:
                self.sur_son(sortie[:, 0])
            except Exception:
                # Jamais d'erreur dans le fil de la carte son.
                self.sur_son = None

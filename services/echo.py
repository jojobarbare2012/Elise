"""
Suppression d'écho (D14, demandée par Jonathan pendant l'essai de 1.5) : la
voix d'Élise captée par le micro (à travers le casque) est retirée avant le
détecteur de voix et la transcription. Sinon, Élise se coupe elle-même et
répond à ce qu'elle vient de dire.

Moteur : l'annulation d'écho de WebRTC (AEC3), par la bibliothèque LiveKit
(locale, sans connexion). Le lecteur audio donne une copie exacte de ce qu'il
joue (la « référence ») ; le micro est nettoyé par tranches de 10 ms.
L'algorithme trouve seul le décalage entre la sortie et le micro, jusqu'à
environ 0,45 s ; au-delà (casque Bluetooth, longue chaîne audio), la
référence est retenue de config.RETARD_REFERENCE_ECHO_MS (mesuré par
python -m services.essai_ecoute --echo).

Tout reste en mémoire (D100) : rien n'est écrit sur le disque.
"""

from collections import deque
from threading import Lock

import numpy as np

import config


TRANCHE_S = 0.01


def _en_int16(audio):
    return (np.clip(audio, -1.0, 1.0) * 32767).astype(np.int16)


class SuppresseurEcho:
    """
    frequence_micro : celle du micro (16 kHz) ; frequence_voix : celle de la
    sortie audio (24 kHz). apm : module de traitement (remplaçable dans les
    tests), créé avec LiveKit si absent.
    """

    def __init__(self, frequence_micro, frequence_voix, apm=None, cadre=None, retard_ms=None):
        if apm is None:
            from livekit import rtc

            apm = rtc.AudioProcessingModule(echo_cancellation=True, high_pass_filter=True)
            cadre = rtc.AudioFrame

        self._apm = apm
        self._cadre = cadre
        self._apm.set_stream_delay_ms(config.DELAI_ECHO_MS)

        self.frequence_micro = frequence_micro
        self.frequence_voix = frequence_voix
        self._tranche_micro = int(frequence_micro * TRANCHE_S)
        self._tranche_voix = int(frequence_voix * TRANCHE_S)

        # Référence : remplie par la carte son, vidée par le fil d'écoute.
        self._verrou = Lock()
        self._reference = deque()
        self._taille_reference = 0
        # Retenue : les dernières `retard_ms` de référence restent en réserve
        # (du silence au départ), la voix jouée est comparée plus tard.
        self.retard_ms = config.RETARD_REFERENCE_ECHO_MS if retard_ms is None else retard_ms
        self._taille_retenue = int(frequence_voix * self.retard_ms / 1000)
        self._max_reference = int(frequence_voix * config.REFERENCE_ECHO_MAX_S) + self._taille_retenue
        self._reference_restante = self._retenue()

        # Micro : ce qui n'a pas encore fait une tranche entière, et une
        # tranche de silence d'avance pour rendre des blocs de même taille
        # (10 ms de retard, sans effet sur l'écoute).
        self._a_vider = False
        self._remettre_a_zero_micro()

    # ------------------------------------------------------------
    # Côté sortie (carte son) : jamais d'attente
    # ------------------------------------------------------------

    def reference(self, audio):
        """Ce que la sortie vient de jouer (silence compris), à frequence_voix."""
        with self._verrou:
            self._reference.append(np.array(audio, dtype=np.float32).reshape(-1))
            self._taille_reference += len(self._reference[-1])

            # Micro en pause : on ne garde que le plus récent.
            while self._taille_reference > self._max_reference and len(self._reference) > 1:
                self._taille_reference -= len(self._reference.popleft())

    # ------------------------------------------------------------
    # Côté micro (fil d'écoute)
    # ------------------------------------------------------------

    def nettoyer(self, bloc):
        """Renvoie le bloc du micro sans l'écho, même taille et même forme."""
        if self._a_vider:
            self._a_vider = False
            self._remettre_a_zero_micro()

        forme = bloc.shape
        entree = np.concatenate([self._micro_restant, bloc.reshape(-1).astype(np.float32)])
        nombre = len(entree) // self._tranche_micro
        reference = self._prendre_reference()
        tranches_voix = max(0, len(reference) - self._taille_retenue) // self._tranche_voix
        donnees = 0
        nettoye = []

        for indice in range(nombre):
            # La référence est répartie entre les tranches du micro, dans
            # l'ordre, et toujours donnée avant le micro qui peut en contenir
            # l'écho (arrondi au-dessus).
            jusqu_a = -(-(indice + 1) * tranches_voix // nombre)

            while donnees < jusqu_a:
                debut = donnees * self._tranche_voix
                self._apm.process_reverse_stream(self._cadre_de(
                    reference[debut:debut + self._tranche_voix], self.frequence_voix
                ))
                donnees += 1

            debut = indice * self._tranche_micro
            tranche = self._cadre_de(entree[debut:debut + self._tranche_micro], self.frequence_micro)
            self._apm.process_stream(tranche)
            nettoye.append(np.frombuffer(tranche.data, dtype=np.int16).astype(np.float32) / 32767)

        # Référence pas encore utilisée (la retenue, plus moins d'une
        # tranche) : gardée pour la suite.
        self._remettre_reference(reference[donnees * self._tranche_voix:])
        self._micro_restant = entree[nombre * self._tranche_micro:]

        if nettoye:
            self._sortie = np.concatenate([self._sortie, *nettoye])

        taille = len(bloc.reshape(-1))
        resultat, self._sortie = self._sortie[:taille], self._sortie[taille:]

        return resultat.reshape(forme)

    def vider(self):
        """
        Après une pause du micro : on repart de zéro. Le côté micro est remis
        à zéro par le fil d'écoute lui-même, au bloc suivant.
        """
        with self._verrou:
            self._reference.clear()
            self._taille_reference = 0
            self._reference_restante = self._retenue()

        self._a_vider = True

    def _retenue(self):
        return np.zeros(self._taille_retenue, dtype=np.float32)

    def _remettre_a_zero_micro(self):
        self._micro_restant = np.zeros(0, dtype=np.float32)
        self._sortie = np.zeros(self._tranche_micro, dtype=np.float32)

    def _prendre_reference(self):
        with self._verrou:
            morceaux = [self._reference_restante, *self._reference]
            self._reference.clear()
            self._taille_reference = 0

        return np.concatenate(morceaux)

    def _remettre_reference(self, reste):
        with self._verrou:
            self._reference_restante = reste

    def _cadre_de(self, audio, frequence):
        return self._cadre(_en_int16(audio).tobytes(), frequence, 1, len(audio))


def creer_suppresseur(frequence_micro, lecteur):
    """
    Branche la suppression d'écho sur le lecteur audio d'Élise, si elle est
    activée et disponible. Renvoie None sinon (l'écoute marche sans).
    """
    if not config.SUPPRESSION_ECHO:
        print("[ECHO] Suppression d'écho désactivée (config).", flush=True)
        return None

    if lecteur is None:
        return None

    try:
        suppresseur = SuppresseurEcho(frequence_micro, lecteur.frequence)
    except Exception as erreur:
        print("[ECHO] Suppression d'écho indisponible :", repr(erreur), flush=True)
        return None

    lecteur.sur_son = suppresseur.reference
    print("[ECHO] Suppression d'écho active.", flush=True)
    return suppresseur

"""
Écoute permanente (étape 1.4, D14) : le micro reste ouvert, y compris
pendant qu'Élise parle, et un fil annonce ce qu'il entend :

- sur_debut(instant) : Jonathan commence à parler ;
- sur_parole_soutenue(instant) : il parle depuis config.SEUIL_INTERRUPTION_S ;
- sur_texte_partiel(texte) : texte provisoire ;
- sur_phrase(texte, audio) : phrase finie, transcrite et corrigée ("" si rien
  de clair), avec son audio (en mémoire, pour un second avis éventuel).

Avec un suppresseur d'écho (services.echo), la voix d'Élise est retirée du
micro avant tout le reste.

L'audio reste en mémoire (D100). En pause, le micro est fermé.
"""

import queue
from threading import Event, Lock, Thread

import sounddevice as sd

from services.audio import ouvrir_flux
from services.stt import DetecteurPhrase
from services.volume import Niveau


class EcoutePermanente:
    def __init__(self, moteur, sur_debut=None, sur_parole_soutenue=None,
                 sur_texte_partiel=None, sur_phrase=None, echo=None):
        self.moteur = moteur
        self.echo = echo
        self.sur_debut = sur_debut
        self.sur_parole_soutenue = sur_parole_soutenue
        self.sur_texte_partiel = sur_texte_partiel
        self.sur_phrase = sur_phrase

        # Instant (perf_counter) où Jonathan a fini de parler, latence du
        # micro retirée : départ de la mesure de bout en bout (étape 1.6).
        self.fin_parole = None
        # Force de la voix de Jonathan, écho retiré, pour le logo animé.
        self.niveau = Niveau()

        self._active = Event()
        self._file = queue.Queue()
        self._verrou = Lock()
        self._flux = None

        Thread(target=self._boucle, daemon=True).start()

    # ------------------------------------------------------------
    # Marche et pause
    # ------------------------------------------------------------

    def _recevoir(self, indata, frames, time_info, status):
        if status:
            print("[STT AUDIO]", status, flush=True)

        self._file.put(indata.copy())

    def demarrer(self):
        with self._verrou:
            if self._flux is None:
                self._flux = ouvrir_flux(
                    sd.InputStream,
                    entree=True,
                    samplerate=self.moteur.frequence,
                    channels=1,
                    dtype="float32",
                    blocksize=self.moteur.taille_bloc,
                    callback=self._recevoir,
                )
                self._flux.start()

            if self.echo is not None:
                self.echo.vider()

            self._active.set()

        print(
            f"[ECOUTE] Micro ouvert, écoute permanente (latence {self._latence_micro() * 1000:.0f} ms).",
            flush=True
        )

    def pause(self):
        with self._verrou:
            self._active.clear()

            if self._flux is not None:
                self._flux.stop()
                self._flux.close()
                self._flux = None

        self._vider()
        print("[ECOUTE] En pause, micro fermé.", flush=True)

    def est_active(self):
        return self._active.is_set()

    def _vider(self):
        while True:
            try:
                self._file.get_nowait()
            except queue.Empty:
                return

    # ------------------------------------------------------------
    # Boucle
    # ------------------------------------------------------------

    def _boucle(self):
        detecteur = DetecteurPhrase(
            self.moteur,
            sur_texte_partiel=self._relayer(self.sur_texte_partiel),
            sur_debut=self._relayer(self.sur_debut),
            sur_parole_soutenue=self._relayer(self.sur_parole_soutenue),
        )

        while True:
            if not self._active.is_set():
                detecteur.nouvelle_phrase()
                self._active.wait()
                continue

            try:
                bloc = self._file.get(timeout=0.2)
            except queue.Empty:
                continue

            try:
                if self.echo is not None:
                    bloc = self.echo.nettoyer(bloc)

                self.niveau.noter(bloc)
                finie = detecteur.traiter(bloc)

            except Exception as erreur:
                print("[ECOUTE] Erreur :", repr(erreur), flush=True)
                detecteur.nouvelle_phrase()
                continue

            if finie:
                texte = detecteur.texte or ""
                audio = detecteur.audio_phrase
                fin = detecteur.instant_derniere_voix
                detecteur.nouvelle_phrase()
                self.fin_parole = None if fin is None else fin - self._latence_micro()
                self._relayer(self.sur_phrase)(texte, audio)

    def _latence_micro(self):
        latence = getattr(self._flux, "latency", None)
        return latence if isinstance(latence, (int, float)) else 0.0

    @staticmethod
    def _relayer(callback):
        """Une erreur dans un callback ne doit jamais arrêter l'écoute."""
        if callback is None:
            return None

        def relais(*arguments):
            try:
                callback(*arguments)
            except Exception as erreur:
                print("[ECOUTE] Erreur d'un callback :", repr(erreur), flush=True)

        return relais

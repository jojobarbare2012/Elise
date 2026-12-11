"""
Voix d'Élise : file des phrases, synthèse en flux et lecture, coupables à
tout moment (étape 1.2).

Chaque phrase est préparée (nombres, heures, unités en lettres, puis
nettoyage de la V0), synthétisée morceau par morceau et jouée dès le premier
morceau. interrompre() jette tout ce qui est en attente, arrête la synthèse
et rend la sortie silencieuse au bloc suivant.
"""

import re
import time

from collections import deque
from queue import Empty, Queue
from threading import Thread, Event, Lock

import config
from core.moment import est_nuit
from services.voix.normalisation import normaliser_pour_la_voix


EMOJI_PATTERN = re.compile(
    "["
    "\U0001F300-\U0001F5FF"
    "\U0001F600-\U0001F64F"
    "\U0001F680-\U0001F6FF"
    "\U0001F700-\U0001F77F"
    "\U0001F780-\U0001F7FF"
    "\U0001F800-\U0001F8FF"
    "\U0001F900-\U0001F9FF"
    "\U0001FA00-\U0001FAFF"
    "\U00002600-\U000026FF"
    "\U00002700-\U000027BF"
    "]+",
    flags=re.UNICODE,
)


def nettoyer_texte(texte):
    texte = re.sub(r"\*\*(.*?)\*\*", r"\1", texte)
    texte = re.sub(r"\*(.*?)\*", r"\1", texte)
    texte = re.sub(r"`([^`]*)`", r"\1", texte)
    texte = re.sub(r"\s+([,.;:!?])", r"\1", texte)
    texte = re.sub(r"([,.;:!?])(?=\S)", r"\1 ", texte)
    texte = EMOJI_PATTERN.sub("", texte)

    texte = texte.replace("(", ", ")
    texte = texte.replace(")", ", ")

    texte = texte.replace('"', "")
    texte = texte.replace("“", "")
    texte = texte.replace("”", "")

    remplacements = {
        "HTTPS": "H T T P S",
        "HTTP": "H T T P",
        "TCP": "T C P",
        "UDP": "U D P",
        "API": "A P I",
        "URL": "U R L",
        "HTML": "H T M L",
        "CSS": "C S S",
        "CPU": "C P U",
        "GPU": "G P U",
        "USB": "U S B",
        "PDF": "P D F",
        "PWM": "P W M",
        "RNP": "R N P",
        "WebSocket": "Web Socket",
    }

    for original, remplacement in remplacements.items():
        # Mot entier seulement : « RAPIDE » ne contient pas « API ».
        texte = re.sub(rf"\b{original}\b", remplacement, texte)

    texte = re.sub(r"\s+", " ", texte)
    texte = re.sub(r",\s*,+", ",", texte)

    return texte.strip(" ,")


class GestionnaireTTS:
    """
    moteur : services.voix.pocket.MoteurPocket (ou None : rien n'est dit).
    lecteur : services.voix.lecture.LecteurAudio, créé si absent.
    """

    PERIODE_VEILLE_S = 0.02

    def __init__(self, moteur=None, lecteur=None, horloge=None):
        self.moteur = moteur
        self.lecteur = lecteur
        # Pour la voix de nuit (remplaçable dans les tests).
        self.est_nuit = horloge or (lambda: est_nuit())

        self.file_phrases = Queue()
        self._verrou = Lock()
        self._phrases_restantes = 0
        # Incrémenté à chaque coupure : les phrases d'avant sont abandonnées.
        self._generation = 0
        self._arret_courant = None
        # Après une coupure, la fin de la réponse coupée n'est pas dite.
        self._ignorer = False
        self._debut_attente = None
        # Ce qu'Élise vient de dire (filet de sécurité contre l'écho) et
        # l'instant où elle s'est tue.
        self._phrases_dites = deque(maxlen=12)
        self._fin_parole = None

        self.callback_debut_lecture = None
        self.callback_fin_lecture = None
        # sur_premier_son(instant) : chaque fois que le son repart après un
        # silence (instant perf_counter, latence de sortie non comprise).
        self.sur_premier_son = None

        # Dernières mesures, en secondes (pour l'essai et les journaux).
        self.mesures = {"premier_son": [], "coupure": []}

        if self.moteur is None:
            print(
                "[TTS] Aucun moteur de synthèse : réponses à l'écran seulement.",
                flush=True
            )
            return

        if self.lecteur is None:
            from services.voix.lecture import LecteurAudio

            self.lecteur = LecteurAudio(self.moteur.frequence)
            self.lecteur.demarrer()

        Thread(target=self._worker_generation, daemon=True).start()
        Thread(target=self._veille, daemon=True).start()

    # ------------------------------------------------------------
    # Commandes
    # ------------------------------------------------------------

    def envoyer(self, phrase):
        if self.moteur is None or self._ignorer:
            return

        texte = nettoyer_texte(normaliser_pour_la_voix(phrase))

        if not texte:
            return

        with self._verrou:
            self._phrases_restantes += 1

            if self._debut_attente is None:
                self._debut_attente = time.perf_counter()

            self.file_phrases.put((self._generation, texte, self.est_nuit()))

    def nouvelle_reponse(self):
        """À appeler avant une nouvelle réponse : la voix reparle après une coupure."""
        self._ignorer = False

    def interrompre(self):
        """Silence immédiat ; la suite de la réponse en cours n'est pas dite."""
        if self.moteur is None:
            return

        with self._verrou:
            self._generation += 1
            self._ignorer = True
            self._phrases_restantes = 0
            self._debut_attente = None

            if self._arret_courant is not None:
                self._arret_courant.set()

            while True:
                try:
                    self.file_phrases.get_nowait()
                except Empty:
                    break

            # Sous le verrou : aucun morceau ne peut s'ajouter après.
            self.lecteur.vider(config.DUREE_FONDU_COUPURE_S)

        print("[TTS] Coupure demandée.", flush=True)

    def est_occupe(self):
        if self.moteur is None:
            return False

        with self._verrou:
            restantes = self._phrases_restantes

        return restantes > 0 or self.lecteur.reste_a_jouer()

    def phrases_recentes(self, fenetre):
        """
        Les dernières phrases d'Élise, si elle parle encore ou s'est tue il y
        a moins de `fenetre` secondes ; sinon une liste vide.
        """
        if self.moteur is None:
            return []

        fin = self._fin_parole
        recente = fin is not None and time.perf_counter() - fin <= fenetre

        if not (self.est_occupe() or recente):
            return []

        with self._verrou:
            return list(self._phrases_dites)

    # ------------------------------------------------------------
    # Fils de travail
    # ------------------------------------------------------------

    def _worker_generation(self):
        while True:
            generation, texte, nuit = self.file_phrases.get()
            arret = Event()
            volume = config.VOLUME_NUIT if nuit else 1.0

            with self._verrou:
                if generation != self._generation:
                    continue

                self._arret_courant = arret
                self._phrases_dites.append(texte)

            try:
                for morceau in self.moteur.generer(texte, arret, nuit=nuit):
                    with self._verrou:
                        if generation != self._generation:
                            break

                        self.lecteur.ajouter(morceau * volume if volume != 1.0 else morceau)

            except Exception as erreur:
                print("[TTS] Erreur de synthèse :", repr(erreur), flush=True)

            finally:
                with self._verrou:
                    self._arret_courant = None

                    if generation == self._generation:
                        self._phrases_restantes -= 1

    def _veille(self):
        """Repère le début et la fin de la parole, et note les mesures."""
        parle = False
        debut_son_vu = None
        coupure_vue = None

        while True:
            time.sleep(self.PERIODE_VEILLE_S)

            debut_son = self.lecteur.instant_debut_son
            coupure = self.lecteur.duree_derniere_coupure

            if coupure is not None and coupure is not coupure_vue:
                coupure_vue = coupure
                latence = self.lecteur.latence_sortie or 0.0
                self.mesures["coupure"].append(coupure + latence)
                print(
                    f"[PERF] Coupure : {coupure * 1000:.0f} ms "
                    f"+ {latence * 1000:.0f} ms de latence de sortie "
                    f"(puis fondu de {config.DUREE_FONDU_COUPURE_S * 1000:.0f} ms)",
                    flush=True
                )

            if debut_son is not None and debut_son is not debut_son_vu:
                debut_son_vu = debut_son

                with self._verrou:
                    attente = self._debut_attente
                    self._debut_attente = None

                if attente is not None and debut_son >= attente:
                    self.mesures["premier_son"].append(debut_son - attente)
                    print(
                        f"[PERF] Premier son : {debut_son - attente:.3f}s",
                        flush=True
                    )

                if self.sur_premier_son is not None:
                    try:
                        self.sur_premier_son(debut_son)
                    except Exception as erreur:
                        print("[TTS] Erreur de callback :", repr(erreur), flush=True)

                if not parle:
                    parle = True
                    self._appeler(self.callback_debut_lecture)

            if parle and not self.est_occupe():
                parle = False
                self._fin_parole = time.perf_counter()

                with self._verrou:
                    self._debut_attente = None

                self._appeler(self.callback_fin_lecture)

    @staticmethod
    def _appeler(callback):
        if callback:
            try:
                callback()
            except Exception as erreur:
                print("[TTS] Erreur de callback :", repr(erreur), flush=True)

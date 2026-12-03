import re

from queue import Queue
from threading import Thread, Event, Lock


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
        "WebSocket": "Web Socket",
    }

    for original, remplacement in remplacements.items():
        texte = texte.replace(original, remplacement)

    texte = re.sub(r"\s+", " ", texte)
    texte = re.sub(r",\s*,+", ",", texte)

    return texte.strip(" ,")


class GestionnaireTTS:
    """
    File de synthèse : génération et lecture en parallèle.

    `moteur` doit fournir generer(texte) -> audio et jouer(audio).
    Sans moteur (de l'étape 1.0 à l'étape 1.2, Fish Speech retiré et
    Pocket TTS pas encore branché), les phrases sont ignorées : Élise
    répond à l'écran seulement.
    """

    def __init__(self, moteur=None):
        self.client = moteur

        self.file_tts = Queue()
        self.file_audio = Queue()

        self.en_cours = Event()

        # Nombre de phrases envoyées et pas encore terminées
        # (en attente, en génération ou en lecture).
        self._verrou_compteur = Lock()
        self._phrases_restantes = 0

        Thread(
            target=self._worker_generation,
            daemon=True
        ).start()

        Thread(
            target=self._worker_lecture,
            daemon=True
        ).start()

        self.callback_debut_lecture = None
        self.callback_fin_lecture = None

        if self.client is None:
            print(
                "[TTS] Aucun moteur de synthèse : réponses à l'écran seulement.",
                flush=True
            )

    def envoyer(self, phrase):
        if self.client is None:
            return

        phrase = nettoyer_texte(phrase)

        if not phrase:
            return

        with self._verrou_compteur:
            self._phrases_restantes += 1

        self.file_tts.put(phrase)

    def _phrase_terminee(self):
        with self._verrou_compteur:
            self._phrases_restantes -= 1

    def est_occupe(self):
        with self._verrou_compteur:
            restantes = self._phrases_restantes

        return restantes > 0 or self.en_cours.is_set()

    def _worker_generation(self):
        while True:
            phrase = self.file_tts.get()

            try:
                audio_wav = self.client.generer(phrase)
                self.file_audio.put(audio_wav)

            except Exception as erreur:
                print(
                    "[TTS] Erreur génération :",
                    erreur
                )

                # Cette phrase ne sera jamais jouée.
                self._phrase_terminee()

            finally:
                self.file_tts.task_done()

    def _worker_lecture(self):
        while True:
            audio_wav = self.file_audio.get()

            self.en_cours.set()

            try:
                if self.callback_debut_lecture:
                    self.callback_debut_lecture()

                self.client.jouer(audio_wav)

            except Exception as erreur:
                print(
                    "[TTS] Erreur lecture :",
                    erreur
                )

            finally:
                if self.callback_fin_lecture:
                    self.callback_fin_lecture()

                self.en_cours.clear()
                self._phrase_terminee()
                self.file_audio.task_done()
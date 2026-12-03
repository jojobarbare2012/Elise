"""
Écoute (étape 1.3) : micro -> détection de parole (Silero, gardée de la V0)
-> Parakeet TDT 0.6B v3 sur le processeur (D134) -> couche de correction.

- L'audio reste en mémoire : rien n'est écrit sur le disque (D100).
- Fin de phrase après config.FIN_DE_PHRASE_S de silence (1,3 s dans la V0),
  avec une marge si la phrase semble inachevée (« et… », « parce que… »).
- Pendant que Jonathan parle, un texte partiel est transcrit à intervalles
  réguliers, dans un fil à part, pour l'interface.
"""

import queue
import time
from collections import deque
from threading import Lock, Thread

import numpy as np
import sounddevice as sd
import torch
from silero_vad import load_silero_vad

import config
from core.journal import apercu
from services.correction_stt import corriger, semble_inachevee


SEUIL_VOIX = 0.5

_stt = None
_stt_lock = Lock()


class TextePartiel:
    """Transcriptions provisoires, dans un fil à part, sans ralentir l'écoute."""

    def __init__(self, moteur, callback):
        self.moteur = moteur
        self.callback = callback
        self._verrou = Lock()
        self._actif = True
        self._occupe = False
        self._derniere_duree = 0.0

    def proposer(self, blocs):
        duree = len(blocs) * self.moteur.duree_bloc

        if self._occupe or duree - self._derniere_duree < self.moteur.intervalle_partiel:
            return

        self._derniere_duree = duree
        self._occupe = True
        audio = np.concatenate(blocs, axis=0).reshape(-1)

        Thread(target=self._transcrire, args=(audio,), daemon=True).start()

    def _transcrire(self, audio):
        try:
            texte = self.moteur.transcrire(audio)

            with self._verrou:
                # Jamais de texte partiel après le texte final.
                if self._actif and texte:
                    self.callback(texte)

        except Exception as erreur:
            print("[STT] Erreur du texte partiel :", repr(erreur), flush=True)

        finally:
            self._occupe = False

    def terminer(self):
        with self._verrou:
            self._actif = False


class STT:
    def __init__(self, modele=None, vad=None):
        """modele et vad : remplacés par des faux dans les tests."""
        debut = time.perf_counter()

        prechauffer = modele is None

        if modele is None:
            import onnx_asr

            modele = onnx_asr.load_model(config.MODELE_STT)

        self.modele = modele
        self.vad_model = vad or load_silero_vad(onnx=True)

        self.frequence = 16000
        self.taille_bloc = 512
        self.duree_bloc = self.taille_bloc / self.frequence
        self.duree_silence = config.FIN_DE_PHRASE_S
        self.marge_inachevee = config.MARGE_PHRASE_INACHEVEE_S
        self.intervalle_partiel = config.INTERVALLE_TEXTE_PARTIEL_S
        self.duree_max = config.DUREE_MAX_PHRASE_S

        # Mesures de la dernière phrase (secondes), pour l'essai.
        self.derniere_mesure = None

        if prechauffer:
            # La première transcription est plus lente (0,73 s contre 0,16 s
            # mesuré) : on la fait au démarrage, sur une seconde de silence.
            self.transcrire(np.zeros(self.frequence, dtype=np.float32))

        print(f"[STT] Écoute prête en {time.perf_counter() - debut:.1f} s.", flush=True)

    def transcrire(self, audio):
        """Tableau float32 mono à 16 kHz -> texte brut."""
        return (self.modele.recognize(audio, sample_rate=self.frequence) or "").strip()

    def ecouter(self, stop_event=None, interruption=None, sur_texte_partiel=None):
        """
        Attend une phrase de Jonathan et la renvoie, transcrite et corrigée.

        stop_event : écoute annulée (retour None) dès qu'il n'est plus levé.
        interruption : Event qui fait rendre la main (retour None) tant
        que Jonathan n'a pas commencé à parler. S'il parle, on le laisse finir.
        sur_texte_partiel(texte) : texte provisoire pendant qu'il parle.
        """
        file_audio = queue.Queue()

        def callback(indata, frames, time_info, status):
            if status:
                print("[STT AUDIO]", status, flush=True)

            file_audio.put(indata.copy())

        audio_enregistre = []
        pre_buffer = deque(maxlen=max(5, round(config.PRE_ENREGISTREMENT_S / self.duree_bloc)))
        partiel = TextePartiel(self, sur_texte_partiel) if sur_texte_partiel else None

        a_commence = False
        silence = 0.0
        blocs_voix = 0
        attente = self.duree_silence
        texte_provisoire = None
        duree_transcription = 0.0
        instant_derniere_voix = None

        print("[STT] Ouverture micro...", flush=True)

        try:
            with sd.InputStream(
                    samplerate=self.frequence,
                    channels=1,
                    dtype="float32",
                    blocksize=self.taille_bloc,
                    callback=callback,
            ):
                print("[STT] Micro ouvert.", flush=True)

                while True:
                    if stop_event is not None and not stop_event.is_set():
                        print("[STT] Écoute annulée.", flush=True)
                        return None

                    if (
                            interruption is not None
                            and interruption.is_set()
                            and not a_commence
                    ):
                        print("[STT] Écoute interrompue.", flush=True)
                        return None

                    try:
                        bloc = file_audio.get(timeout=0.1)

                    except queue.Empty:
                        continue

                    probabilite_voix = self.vad_model(
                        torch.from_numpy(bloc.squeeze()),
                        self.frequence
                    ).item()

                    if probabilite_voix > 0.15:
                        print(f"[VAD] {probabilite_voix:.3f}", flush=True)

                    if not a_commence:
                        pre_buffer.append(bloc)
                        blocs_voix = blocs_voix + 1 if probabilite_voix > SEUIL_VOIX else 0

                        if blocs_voix >= 3:
                            print("[STT] Début de parole détecté.", flush=True)
                            a_commence = True
                            audio_enregistre.extend(pre_buffer)
                            instant_derniere_voix = time.perf_counter()

                        continue

                    audio_enregistre.append(bloc)

                    if probabilite_voix > SEUIL_VOIX:
                        silence = 0.0
                        attente = self.duree_silence
                        texte_provisoire = None
                        instant_derniere_voix = time.perf_counter()

                        if partiel is not None:
                            partiel.proposer(audio_enregistre)

                    else:
                        silence += self.duree_bloc

                    if len(audio_enregistre) * self.duree_bloc >= self.duree_max:
                        print("[STT] Phrase trop longue, coupée.", flush=True)
                        break

                    if silence < attente:
                        continue

                    if texte_provisoire is None:
                        debut_transcription = time.perf_counter()
                        texte_provisoire = self.transcrire(
                            np.concatenate(audio_enregistre, axis=0).reshape(-1)
                        )
                        duree_transcription = time.perf_counter() - debut_transcription

                        if attente == self.duree_silence and semble_inachevee(texte_provisoire):
                            print("[STT] Phrase qui semble inachevée, j'attends encore.", flush=True)
                            attente = self.duree_silence + self.marge_inachevee
                            continue

                    print("[STT] Fin de parole détectée.", flush=True)
                    break

        finally:
            if partiel is not None:
                partiel.terminer()

        if not audio_enregistre:
            return None

        if texte_provisoire is None:
            debut_transcription = time.perf_counter()
            texte_provisoire = self.transcrire(
                np.concatenate(audio_enregistre, axis=0).reshape(-1)
            )
            duree_transcription = time.perf_counter() - debut_transcription

        texte = corriger(texte_provisoire)
        apres_parole = time.perf_counter() - instant_derniere_voix

        self.derniere_mesure = {
            "apres_parole": apres_parole,
            "transcription": duree_transcription,
            "texte_brut": texte_provisoire,
        }

        print(
            f"[PERF] Texte prêt {apres_parole:.2f} s après la fin de la parole "
            f"(transcription {duree_transcription:.2f} s)",
            flush=True
        )
        print("[STT] Transcription :", apercu(texte), flush=True)

        return texte or None


def est_actif():
    return _stt is not None


def obtenir():
    return _stt


def demarrer():
    global _stt

    with _stt_lock:
        if _stt is not None:
            return True

        try:
            print("[STT] Chargement de Parakeet...", flush=True)
            _stt = STT()
            return True

        except Exception as erreur:
            _stt = None
            print("[STT] Erreur chargement :", repr(erreur), flush=True)
            return False

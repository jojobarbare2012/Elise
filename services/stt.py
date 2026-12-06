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
import re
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


class CanaryFrancais:
    """Canary 1B v2 avec le français imposé (il ne bascule pas en anglais)."""

    def __init__(self):
        import onnx_asr

        debut = time.perf_counter()

        try:
            self.modele = onnx_asr.load_model(config.MODELE_STT_FRANCAIS, quantization="int8")
            version = "int8"
        except Exception as erreur:
            print(f"[STT] Canary : pas de version int8 ({erreur!r}), version complète.", flush=True)
            self.modele = onnx_asr.load_model(config.MODELE_STT_FRANCAIS)
            version = "complète"

        print(f"[STT] Canary ({version}) chargé en {time.perf_counter() - debut:.1f} s.", flush=True)

    def recognize(self, audio, sample_rate):
        return self.modele.recognize(
            audio, sample_rate=sample_rate, language="fr", target_language="fr", pnc=True
        )


def texte_apres(resultat, debut_s):
    """Texte des seuls morceaux (tokens) prononcés après debut_s secondes."""
    if not resultat.tokens or not resultat.timestamps:
        return (resultat.text or "").strip()

    morceaux = "".join(
        morceau
        for morceau, instant in zip(resultat.tokens, resultat.timestamps)
        if instant >= debut_s
    )
    # Même règle d'espaces qu'onnx-asr : « ▁ » devenu espace en début de mot.
    return re.sub(r"\A\s|\s\B|(\s)\b", lambda c: " " if c.group(1) else "", morceaux).strip()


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

        # Second avis en français pour le réveil (voir charger_second_avis).
        self.second_avis = None

        # Amorce en français (voir definir_amorce).
        self._amorce = None
        self._fin_amorce_s = 0.0
        self._modele_horodate = None

        if prechauffer:
            # La première transcription est plus lente (0,73 s contre 0,16 s
            # mesuré) : on la fait au démarrage, sur une seconde de silence.
            self.transcrire(np.zeros(self.frequence, dtype=np.float32))

        print(f"[STT] Écoute prête en {time.perf_counter() - debut:.1f} s.", flush=True)

    def charger_second_avis(self, modele=None):
        """Canary, pour réentendre « Élise » quand Parakeet l'a raté."""
        self.second_avis = modele or CanaryFrancais()

    def transcrire_en_francais(self, audio):
        """Second avis : texte corrigé, ou None si Canary n'est pas chargé."""
        if self.second_avis is None:
            return None

        debut = time.perf_counter()
        texte = corriger((self.second_avis.recognize(audio, sample_rate=self.frequence) or "").strip())
        print(f"[PERF] Second avis (Canary) : {time.perf_counter() - debut:.2f} s", flush=True)
        return texte

    def definir_amorce(self, audio, frequence):
        """
        Amorce en français (audio de la voix d'Élise) placée avant les phrases
        courtes : Parakeet reste en français. Ses mots sont retirés du texte.
        """
        from math import gcd

        from scipy.signal import resample_poly

        diviseur = gcd(self.frequence, frequence)
        audio = resample_poly(
            np.asarray(audio, dtype=np.float32), self.frequence // diviseur, frequence // diviseur
        ).astype(np.float32)
        silence = np.zeros(int(0.3 * self.frequence), dtype=np.float32)

        self._modele_horodate = self.modele.with_timestamps()
        self._amorce = np.concatenate([audio, silence])
        # Au milieu du silence : avant, l'amorce ; après, Jonathan.
        self._fin_amorce_s = (len(audio) + len(silence) / 2) / self.frequence

        texte = self._modele_horodate.recognize(self._amorce, sample_rate=self.frequence).text
        print(f"[STT] Amorce en français prête ({len(self._amorce) / self.frequence:.1f} s) : {texte!r}", flush=True)

    def transcrire(self, audio):
        """Tableau float32 mono à 16 kHz -> texte brut."""
        if self._amorce is not None and len(audio) / self.frequence <= config.DUREE_MAX_AMORCE_S:
            resultat = self._modele_horodate.recognize(
                np.concatenate([self._amorce, audio]), sample_rate=self.frequence
            )
            return texte_apres(resultat, self._fin_amorce_s)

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

        detecteur = DetecteurPhrase(self, sur_texte_partiel=sur_texte_partiel)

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
                            and not detecteur.a_commence
                    ):
                        print("[STT] Écoute interrompue.", flush=True)
                        return None

                    try:
                        bloc = file_audio.get(timeout=0.1)

                    except queue.Empty:
                        continue

                    if detecteur.traiter(bloc):
                        return detecteur.texte or None

        finally:
            detecteur.terminer()


class DetecteurPhrase:
    """
    Découpe le flux du micro en phrases, bloc par bloc (32 ms) : début de
    parole, texte partiel, fin de phrase (avec la marge des phrases
    inachevées), transcription et correction. Sert à l'écoute d'une phrase
    (STT.ecouter) comme à l'écoute permanente (services.ecoute).
    """

    def __init__(self, moteur, sur_texte_partiel=None, sur_debut=None, sur_parole_soutenue=None):
        self.audio_phrase = None
        """
        sur_debut(instant) : Jonathan commence à parler (instant perf_counter
            du premier bloc de voix).
        sur_parole_soutenue(instant) : il parle depuis config.SEUIL_INTERRUPTION_S.
        """
        self.moteur = moteur
        self.sur_texte_partiel = sur_texte_partiel
        self.sur_debut = sur_debut
        self.sur_parole_soutenue = sur_parole_soutenue
        self.texte = None
        self._reinitialiser()

    def _reinitialiser(self):
        self.a_commence = False
        self.audio = []
        self.pre_buffer = deque(
            maxlen=max(5, round(config.PRE_ENREGISTREMENT_S / self.moteur.duree_bloc))
        )
        self.partiel = (
            TextePartiel(self.moteur, self.sur_texte_partiel)
            if self.sur_texte_partiel else None
        )
        self.silence = 0.0
        self.blocs_voix = 0
        self.duree_voix = 0.0
        self.soutenue_signalee = False
        self.attente = self.moteur.duree_silence
        self.texte_provisoire = None
        self.duree_transcription = 0.0
        self.instant_debut = None
        self.instant_derniere_voix = None

    def terminer(self):
        if self.partiel is not None:
            self.partiel.terminer()

    def traiter(self, bloc):
        """Ajoute un bloc. Renvoie True quand une phrase est finie (self.texte)."""
        moteur = self.moteur

        probabilite_voix = moteur.vad_model(
            torch.from_numpy(bloc.squeeze()),
            moteur.frequence
        ).item()

        if probabilite_voix > 0.15 and config.JOURNAUX_DETAILLES:
            print(f"[VAD] {probabilite_voix:.3f}", flush=True)

        voix = probabilite_voix > SEUIL_VOIX

        if not self.a_commence:
            self.pre_buffer.append(bloc)
            self.blocs_voix = self.blocs_voix + 1 if voix else 0

            if self.blocs_voix >= 3:
                print("[STT] Début de parole détecté.", flush=True)
                self.a_commence = True
                self.audio.extend(self.pre_buffer)
                maintenant = time.perf_counter()
                # Le premier des trois blocs de voix.
                self.instant_debut = maintenant - 2 * moteur.duree_bloc
                self.instant_derniere_voix = maintenant
                self.duree_voix = 3 * moteur.duree_bloc

                if self.sur_debut:
                    self.sur_debut(self.instant_debut)

            return False

        self.audio.append(bloc)

        if voix:
            self.silence = 0.0
            self.attente = moteur.duree_silence
            self.texte_provisoire = None
            self.instant_derniere_voix = time.perf_counter()
            self.duree_voix += moteur.duree_bloc

            if self.partiel is not None:
                self.partiel.proposer(self.audio)

            if (
                    not self.soutenue_signalee
                    and self.duree_voix >= config.SEUIL_INTERRUPTION_S
                    and self.sur_parole_soutenue
            ):
                self.soutenue_signalee = True
                self.sur_parole_soutenue(self.instant_debut)

        else:
            self.silence += moteur.duree_bloc

        if len(self.audio) * moteur.duree_bloc >= moteur.duree_max:
            print("[STT] Phrase trop longue, coupée.", flush=True)
            return self._finir()

        if self.silence < self.attente:
            return False

        if self.texte_provisoire is None:
            self._transcrire()

            if self.attente == moteur.duree_silence and semble_inachevee(self.texte_provisoire):
                print("[STT] Phrase qui semble inachevée, j'attends encore.", flush=True)
                self.attente = moteur.duree_silence + moteur.marge_inachevee
                return False

        print("[STT] Fin de parole détectée.", flush=True)
        return self._finir()

    def _transcrire(self):
        debut = time.perf_counter()
        self.texte_provisoire = self.moteur.transcrire(
            np.concatenate(self.audio, axis=0).reshape(-1)
        )
        self.duree_transcription = time.perf_counter() - debut

    def _finir(self):
        self.terminer()

        if self.texte_provisoire is None:
            self._transcrire()

        self.texte = corriger(self.texte_provisoire)
        # Gardé pour un éventuel second avis, puis jeté avec la phrase suivante.
        self.audio_phrase = np.concatenate(self.audio, axis=0).reshape(-1)
        apres_parole = time.perf_counter() - self.instant_derniere_voix

        self.moteur.derniere_mesure = {
            "apres_parole": apres_parole,
            "transcription": self.duree_transcription,
            "texte_brut": self.texte_provisoire,
        }

        print(
            f"[PERF] Texte prêt {apres_parole:.2f} s après la fin de la parole "
            f"(transcription {self.duree_transcription:.2f} s)",
            flush=True
        )
        print("[STT] Transcription :", apercu(self.texte), flush=True)

        return True

    def nouvelle_phrase(self):
        """Prêt pour la phrase suivante (écoute permanente)."""
        self.terminer()
        self.texte = None
        self.audio_phrase = None
        self._reinitialiser()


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

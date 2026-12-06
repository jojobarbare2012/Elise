"""
Synthèse vocale : Pocket TTS (Kyutai, licence MIT) sur le processeur, avec la
voix de la V0 clonée (D131, D132). Premier son mesuré à 0,08 s en phase 0.

Le clonage demande un compte Hugging Face ayant accepté les conditions du
modèle (phase0/voix/GUIDE.md, section 1 bis). La voix clonée est gardée dans
data/voices/ pour ne pas la recalculer à chaque démarrage.
"""

import time

import config


class MoteurPocket:
    def __init__(self):
        self.modele = None
        self.etat_voix = None
        # Voix de nuit : même voix, débit normal (config.VITESSE_VOIX_NUIT).
        self.etat_voix_nuit = None
        self.frequence = None

    def charger(self):
        from pocket_tts import TTSModel

        debut = time.perf_counter()
        self.modele = TTSModel.load_model(language=config.LANGUE_VOIX)
        self.frequence = self.modele.sample_rate
        self.etat_voix = self._etat_voix(config.VITESSE_VOIX)

        if not config.VOIX_NUIT_ACTIVE or abs(config.VITESSE_VOIX_NUIT - config.VITESSE_VOIX) < 1e-3:
            self.etat_voix_nuit = self.etat_voix
        else:
            self.etat_voix_nuit = self._etat_voix(config.VITESSE_VOIX_NUIT)

        print(
            f"[VOIX] Pocket TTS prêt en {time.perf_counter() - debut:.1f} s "
            f"({self.frequence} Hz).",
            flush=True
        )

    def _etat_voix(self, vitesse):
        """Voix clonée : relue depuis le cache, sinon calculée puis gardée."""
        from pocket_tts import export_model_state

        source = config.CHEMIN_VOIX_SOURCE
        cache = avec_vitesse(config.CHEMIN_VOIX_ETAT, vitesse)

        if cache.exists() and cache.stat().st_mtime >= source.stat().st_mtime:
            try:
                return self.modele.get_state_for_audio_prompt(cache)

            except Exception as erreur:
                # Cache d'une ancienne version de Pocket, par exemple.
                print(f"[VOIX] Cache de la voix illisible, recalcul : {erreur!r}", flush=True)

        etat = self.modele.get_state_for_audio_prompt(preparer_reference(vitesse))

        try:
            export_model_state(etat, cache)

        except Exception as erreur:
            print(f"[VOIX] Cache de la voix non écrit : {erreur!r}", flush=True)

        return etat

    def generer(self, texte, arret, nuit=False):
        """
        Audio en flux (tableaux numpy float32, mono), morceau par morceau.
        `arret` (threading.Event) interrompt la génération au morceau suivant.
        `nuit` : voix au débit normal. Pas utilisable par deux fils à la fois.
        """
        etat = self.etat_voix_nuit if nuit and self.etat_voix_nuit is not None else self.etat_voix

        for morceau in self.modele.generate_audio_stream(etat, texte, stop=arret):
            yield morceau.detach().float().cpu().numpy().reshape(-1)


def avec_vitesse(chemin, vitesse=None):
    """« voix_elise.safetensors » -> « voix_elise_x1.15.safetensors » (si vitesse ≠ 1)."""
    vitesse = config.VITESSE_VOIX if vitesse is None else vitesse

    if abs(vitesse - 1.0) < 1e-3:
        return chemin

    return chemin.with_name(f"{chemin.stem}_x{vitesse:.2f}{chemin.suffix}")


def synthetiser(moteur, texte):
    """Phrase entière en un seul tableau (pour l'amorce de l'écoute)."""
    import numpy as np
    from threading import Event

    return np.concatenate(list(moteur.generer(texte, Event())))


def preparer_reference(vitesse=None):
    """
    La voix de la V0 en WAV mono, coupée à 15 s (comme en phase 0), puis
    accélérée de `vitesse` (config.VITESSE_VOIX par défaut) sans changer la
    hauteur.
    """
    import soundfile as sf

    from .vitesse import accelerer

    vitesse = config.VITESSE_VOIX if vitesse is None else vitesse
    source = config.CHEMIN_VOIX_SOURCE
    reference = avec_vitesse(config.CHEMIN_VOIX_REFERENCE, vitesse)

    if reference.exists() and reference.stat().st_mtime >= source.stat().st_mtime:
        return reference

    audio, frequence = sf.read(str(source), always_2d=True, dtype="float32")
    audio = audio.mean(axis=1)[: int(config.DUREE_REFERENCE_VOIX_S * frequence)]
    audio = accelerer(audio, vitesse, frequence)
    sf.write(str(reference), audio, frequence, subtype="PCM_16")

    print(
        f"[VOIX] Référence préparée : {reference.name} ({len(audio) / frequence:.1f} s, "
        f"vitesse x{vitesse:.2f})",
        flush=True
    )
    return reference


def charger_moteur():
    """Le moteur prêt à parler, ou None (Élise répond alors à l'écran seulement)."""
    moteur = MoteurPocket()

    try:
        moteur.charger()

    except Exception as erreur:
        print(
            f"[VOIX] Pocket TTS indisponible, réponses à l'écran seulement : {erreur!r}",
            flush=True
        )
        return None

    return moteur

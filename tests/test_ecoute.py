"""
Tests de l'écoute (étape 1.3) : fin de phrase, phrase inachevée, texte
partiel et couche de correction. Ni micro ni Parakeet : simulés.

Depuis la racine du projet :
    python -m unittest tests.test_ecoute
"""

import threading
import time
import types
import unittest
from unittest import mock

import numpy as np

from services import correction_stt, stt
from tests.test_confirmation_vocale import FauxMicro


VOIX = np.ones((512, 1), dtype=np.float32)
SILENCE = np.zeros((512, 1), dtype=np.float32)


def vad_simple(bloc, frequence):
    return types.SimpleNamespace(item=lambda: float(bloc.abs().max()))


class FauxParakeet:
    """Texte selon la durée de l'audio reçu (en blocs) ; note chaque appel."""

    def __init__(self, textes):
        self.textes = textes
        self.durees = []

    def recognize(self, audio, sample_rate):
        blocs = len(audio) // 512
        self.durees.append(blocs)
        return self.textes(blocs)


class TestCorrection(unittest.TestCase):
    def test_vocabulaire(self):
        self.assertEqual(
            correction_stt.corriger("Ouvre v s code et lance le terminal."),
            "Ouvre VS Code et lance le terminal."
        )
        self.assertEqual(
            correction_stt.corriger("Mets cent cinquante hommes sans série avec la LED."),
            "Mets cent cinquante ohms en série avec la LED."
        )
        self.assertEqual(correction_stt.corriger("le lance toile"), "le lance-toile")
        self.assertEqual(correction_stt.corriger("Élyse, ajoute ça."), "Élise, ajoute ça.")

    def test_pas_de_correction_hors_contexte(self):
        self.assertEqual(correction_stt.corriger("Les hommes sont là."), "Les hommes sont là.")

    def test_commandes_par_ressemblance(self):
        self.assertEqual(correction_stt.corriger("Élise, mode nuit."), "Élise, mode muet.")
        self.assertEqual(correction_stt.corriger("Top."), "Stop.")
        self.assertEqual(correction_stt.corriger("Merci ces bons."), "Merci, c'est bon.")

    def test_pas_de_commande_pour_une_vraie_phrase(self):
        for texte in (
                "Quelle heure est-il ?",
                "Élise, menu.",          # trop loin de « mode muet » (phase 0)
                "Mets de la musique.",
                "Mode muet pour la soirée s'il te plaît, et baisse la lumière.",
        ):
            self.assertEqual(correction_stt.corriger(texte), texte)

    def test_phrase_inachevee(self):
        for texte in ("Ouvre le terminal et", "Je voudrais que", "Euh...", "attends, non,"):
            self.assertTrue(correction_stt.semble_inachevee(texte), texte)

        for texte in ("Quelle heure est-il ?", "Ouvre VS Code.", ""):
            self.assertFalse(correction_stt.semble_inachevee(texte), texte)


class TestAmorce(unittest.TestCase):
    def test_mots_de_l_amorce_retires(self):
        resultat = types.SimpleNamespace(
            text="Bon, je t'écoute. Élise, mode muet.",
            tokens=[" Bon", ",", " je", " t'", "écoute", ".", " É", "lise", ",", " mode", " mu", "et", "."],
            timestamps=[0.1, 0.2, 0.4, 0.6, 0.7, 0.9, 1.5, 1.6, 1.7, 1.9, 2.1, 2.2, 2.3],
        )

        self.assertEqual(stt.texte_apres(resultat, 1.2), "Élise, mode muet.")

    def test_transcription_avec_amorce_pour_les_phrases_courtes(self):
        recus = []

        class FauxHorodate:
            def recognize(self, audio, sample_rate):
                recus.append(len(audio))
                return types.SimpleNamespace(
                    text="Bon. Oui.", tokens=[" Bon", ".", " Oui", "."],
                    timestamps=[0.1, 0.2, 1.4, 1.5],
                )

        modele = types.SimpleNamespace(
            recognize=lambda audio, sample_rate: "phrase longue",
            with_timestamps=lambda: FauxHorodate(),
        )
        moteur = stt.STT(modele=modele, vad=vad_simple)
        moteur.definir_amorce(np.zeros(24000, dtype=np.float32), 24000)   # 1 s

        self.assertEqual(moteur.transcrire(np.zeros(16000, dtype=np.float32)), "Oui.")
        # 1 s d'amorce + 0,3 s de silence + 1 s de phrase.
        self.assertEqual(recus[-1], 16000 + 4800 + 16000)
        self.assertEqual(moteur.transcrire(np.zeros(16000 * 10, dtype=np.float32)), "phrase longue")


class TestEcoute(unittest.TestCase):
    def moteur(self, blocs, textes):
        parakeet = FauxParakeet(textes)
        moteur = stt.STT(modele=parakeet, vad=vad_simple)
        moteur.duree_silence = 0.1
        moteur.marge_inachevee = 0.1
        moteur.intervalle_partiel = 0.2

        def flux(callback, **options):
            return FauxMicro(blocs, callback)

        remplacement = mock.patch.object(stt.sd, "InputStream", flux)
        remplacement.start()
        self.addCleanup(remplacement.stop)

        actif = threading.Event()
        actif.set()
        return moteur, parakeet, actif

    def test_phrase_complete_corrigee_et_mesuree(self):
        moteur, parakeet, actif = self.moteur(
            [VOIX] * 10,
            lambda blocs: "Élise, mode nuit."
        )

        self.assertEqual(moteur.ecouter(actif), "Élise, mode muet.")
        self.assertEqual(moteur.derniere_mesure["texte_brut"], "Élise, mode nuit.")
        self.assertGreater(moteur.derniere_mesure["apres_parole"], 0)
        self.assertEqual(len(parakeet.durees), 1)

    def test_phrase_inachevee_attend_la_suite(self):
        # « Ouvre le terminal et » ... pause ... « lance la musique. »
        blocs = [VOIX] * 10 + [SILENCE] * 5 + [VOIX] * 10

        def textes(nombre_blocs):
            return "Ouvre le terminal et" if nombre_blocs < 20 else "Ouvre le terminal et lance la musique."

        moteur, parakeet, actif = self.moteur(blocs, textes)

        self.assertEqual(moteur.ecouter(actif), "Ouvre le terminal et lance la musique.")
        # Une transcription à la pause, puis une à la vraie fin.
        self.assertEqual(len(parakeet.durees), 2)

    def test_phrase_inachevee_sans_suite(self):
        moteur, parakeet, actif = self.moteur(
            [VOIX] * 10,
            lambda blocs: "Ouvre le terminal et"
        )

        self.assertEqual(moteur.ecouter(actif), "Ouvre le terminal et")
        # La marge n'a pas demandé de nouvelle transcription.
        self.assertEqual(len(parakeet.durees), 1)

    def test_texte_partiel_pendant_la_parole(self):
        partiels = []

        def textes(nombre_blocs):
            time.sleep(0.005)
            return f"{nombre_blocs} blocs"

        moteur, parakeet, actif = self.moteur([VOIX] * 60, textes)
        texte = moteur.ecouter(actif, sur_texte_partiel=partiels.append)

        self.assertTrue(partiels)
        self.assertTrue(all(partiel != texte for partiel in partiels))
        time.sleep(0.05)
        nombre = len(partiels)
        time.sleep(0.05)
        self.assertEqual(len(partiels), nombre)   # plus rien après le texte final

    def test_debut_et_parole_soutenue_signales(self):
        from services.stt import DetecteurPhrase
        import config

        moteur = stt.STT(modele=FauxParakeet(lambda blocs: "oui"), vad=vad_simple)
        moteur.duree_silence = 0.1
        debuts, soutenues = [], []
        detecteur = DetecteurPhrase(
            moteur,
            sur_debut=debuts.append,
            sur_parole_soutenue=soutenues.append,
        )

        blocs_pour_seuil = int(config.SEUIL_INTERRUPTION_S / moteur.duree_bloc) + 1

        for _ in range(3):
            detecteur.traiter(VOIX)
        self.assertEqual(len(debuts), 1)
        self.assertEqual(soutenues, [])

        for _ in range(blocs_pour_seuil):
            detecteur.traiter(VOIX)
        self.assertEqual(soutenues, debuts)   # même instant de début

        finie = False
        while not finie:
            finie = detecteur.traiter(SILENCE)
        self.assertEqual(detecteur.texte, "oui")

        # Phrase suivante : tout repart de zéro.
        detecteur.nouvelle_phrase()
        self.assertFalse(detecteur.a_commence)
        self.assertIsNone(detecteur.texte)

    def test_rien_n_est_ecrit_sur_le_disque(self):
        moteur, parakeet, actif = self.moteur([VOIX] * 10, lambda blocs: "oui")

        with mock.patch("builtins.open", side_effect=AssertionError("écriture")):
            self.assertEqual(moteur.ecouter(actif), "oui")


if __name__ == "__main__":
    unittest.main()


class FauxFluxPermanent:
    """Micro ouvert en continu : une phrase, puis du silence, jusqu'à stop()."""

    def __init__(self, blocs, callback, **options):
        self.blocs = blocs
        self.callback = callback
        self.fini = threading.Event()
        self.ferme = False

    def start(self):
        def debiter():
            for bloc in self.blocs:
                if self.fini.wait(0.001):
                    return
                self.callback(bloc, 512, None, None)
            while not self.fini.wait(0.001):
                self.callback(SILENCE, 512, None, None)

        threading.Thread(target=debiter, daemon=True).start()

    def stop(self):
        self.fini.set()

    def close(self):
        self.ferme = True


class TestEcoutePermanente(unittest.TestCase):
    def test_phrases_annoncees_puis_pause(self):
        from services import ecoute

        moteur = stt.STT(modele=FauxParakeet(lambda blocs: "Élise, bonjour."), vad=vad_simple)
        moteur.duree_silence = 0.1
        flux = []

        def fabrique(**options):
            flux.append(FauxFluxPermanent([VOIX] * 15, options["callback"]))
            return flux[-1]

        phrases, debuts = [], []

        with mock.patch.object(ecoute.sd, "InputStream", fabrique):
            permanente = ecoute.EcoutePermanente(
                moteur, sur_debut=debuts.append,
                sur_phrase=lambda texte, audio: phrases.append(texte)
            )
            permanente.demarrer()

            debut = time.perf_counter()
            while not phrases and time.perf_counter() - debut < 3:
                time.sleep(0.01)

            permanente.pause()

        self.assertEqual(phrases, ["Élise, bonjour."])
        self.assertEqual(len(debuts), 1)
        self.assertFalse(permanente.est_active())
        self.assertTrue(flux[0].ferme)

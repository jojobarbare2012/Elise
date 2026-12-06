"""
Tests de la suppression d'écho et du filet de sécurité (ajoutés à l'étape
1.5, le 2026-12-06). Ni micro ni carte son : simulés. Un essai avec le vrai
moteur WebRTC (LiveKit) tourne s'il est installé.

Depuis la racine du projet :
    python -m unittest tests.test_echo
"""

import threading
import time
import unittest
from unittest import mock

import numpy as np

import config
from core.dialogue import est_echo
from services import echo, stt, tts
from services.voix.lecture import LecteurAudio
from tests import test_dialogue, test_ecoute, test_voix


class FauxCadre:
    def __init__(self, donnees, frequence, canaux, nombre):
        self.data = bytearray(donnees)
        self.frequence = frequence
        self.nombre = nombre


class FauxAPM:
    """Note l'ordre des appels ; « annule » le micro tant que la référence n'est pas muette."""

    def __init__(self):
        self.appels = []
        self.delai = None
        self.reference_active = False

    def set_stream_delay_ms(self, delai):
        self.delai = delai

    def process_reverse_stream(self, cadre):
        self.appels.append(("sortie", cadre.frequence, cadre.nombre))
        self.reference_active = any(cadre.data)

    def process_stream(self, cadre):
        self.appels.append(("micro", cadre.frequence, cadre.nombre))

        if self.reference_active:
            cadre.data[:] = bytes(len(cadre.data))


def suppresseur(apm=None):
    return echo.SuppresseurEcho(16000, 24000, apm=apm or FauxAPM(), cadre=FauxCadre)


class TestSuppresseur(unittest.TestCase):
    def test_meme_taille_et_meme_forme(self):
        nettoyeur = suppresseur()

        for _ in range(10):
            bloc = np.full((512, 1), 0.25, dtype=np.float32)
            sortie = nettoyeur.nettoyer(bloc)
            self.assertEqual(sortie.shape, (512, 1))

        # Sans référence, le micro passe (10 ms de retard au début).
        self.assertAlmostEqual(float(sortie[-1, 0]), 0.25, places=3)

    def test_reference_donnee_avant_le_micro_correspondant(self):
        apm = FauxAPM()
        nettoyeur = suppresseur(apm)
        # 20 ms joués (deux tranches de 240 à 24 kHz), puis 32 ms de micro.
        nettoyeur.reference(np.full(480, 0.5, dtype=np.float32))
        nettoyeur.nettoyer(np.zeros((512, 1), dtype=np.float32))

        sorties = [i for i, appel in enumerate(apm.appels) if appel[0] == "sortie"]
        micros = [i for i, appel in enumerate(apm.appels) if appel[0] == "micro"]
        self.assertEqual(len(sorties), 2)
        self.assertEqual(len(micros), 3)   # 512 = 3 tranches de 160 + un reste
        self.assertLess(sorties[0], micros[0])
        self.assertTrue(all(appel[1:] == (24000, 240) for appel in apm.appels if appel[0] == "sortie"))
        self.assertTrue(all(appel[1:] == (16000, 160) for appel in apm.appels if appel[0] == "micro"))

    def test_reste_de_reference_garde_pour_la_suite(self):
        apm = FauxAPM()
        nettoyeur = suppresseur(apm)
        nettoyeur.reference(np.ones(300, dtype=np.float32))   # une tranche et 60 échantillons
        nettoyeur.nettoyer(np.zeros((512, 1), dtype=np.float32))
        nettoyeur.reference(np.ones(180, dtype=np.float32))   # complète la seconde
        nettoyeur.nettoyer(np.zeros((512, 1), dtype=np.float32))

        self.assertEqual(sum(1 for appel in apm.appels if appel[0] == "sortie"), 2)

    def test_retenue_de_la_reference(self):
        apm = FauxAPM()
        nettoyeur = echo.SuppresseurEcho(16000, 24000, apm=apm, cadre=FauxCadre, retard_ms=100)
        joue = 0

        # 100 ms de retenue : les 10 premières tranches données sont du silence,
        # puis la voix arrive, avec 100 ms de retard sur sa lecture.
        for _ in range(6):
            nettoyeur.reference(np.ones(768, dtype=np.float32))
            joue += 768
            nettoyeur.nettoyer(np.zeros((512, 1), dtype=np.float32))

        sorties = [appel for appel in apm.appels if appel[0] == "sortie"]
        self.assertEqual(len(sorties), (joue - 2400) // 240 + 10)
        self.assertEqual(nettoyeur._taille_retenue, 2400)

    def test_la_voix_jouee_est_retiree(self):
        nettoyeur = suppresseur()
        sortie = None

        for _ in range(5):
            nettoyeur.reference(np.full(768, 0.5, dtype=np.float32))
            sortie = nettoyeur.nettoyer(np.full((512, 1), 0.3, dtype=np.float32))

        self.assertEqual(float(np.abs(sortie).max()), 0.0)

    def test_reference_bornee_quand_le_micro_est_en_pause(self):
        nettoyeur = suppresseur()

        for _ in range(500):   # 10 s jouées sans que le micro lise
            nettoyeur.reference(np.zeros(480, dtype=np.float32))

        self.assertLessEqual(nettoyeur._taille_reference, 24000 * config.REFERENCE_ECHO_MAX_S)

    def test_vider(self):
        apm = FauxAPM()
        nettoyeur = suppresseur(apm)
        nettoyeur.reference(np.ones(4800, dtype=np.float32))
        nettoyeur.nettoyer(np.ones((100, 1), dtype=np.float32))

        nettoyeur.vider()
        apm.appels.clear()
        sortie = nettoyeur.nettoyer(np.zeros((512, 1), dtype=np.float32))

        self.assertFalse(any(appel[0] == "sortie" for appel in apm.appels))
        self.assertEqual(sortie.shape, (512, 1))

    def test_desactivee_ou_indisponible(self):
        lecteur = LecteurAudio(24000)

        with mock.patch.object(config, "SUPPRESSION_ECHO", False):
            self.assertIsNone(echo.creer_suppresseur(16000, lecteur))

        self.assertIsNone(echo.creer_suppresseur(16000, None))

        with mock.patch.object(echo, "SuppresseurEcho", side_effect=ImportError("livekit")):
            self.assertIsNone(echo.creer_suppresseur(16000, lecteur))

        self.assertIsNone(lecteur.sur_son)


try:
    from livekit import rtc  # noqa: F401
    LIVEKIT = True
except ImportError:
    LIVEKIT = False


@unittest.skipUnless(LIVEKIT, "LiveKit non installé")
class TestWebRTC(unittest.TestCase):
    def test_echo_simule_reduit(self):
        """Voix jouée à 24 kHz, captée retardée et atténuée par le micro à 16 kHz."""
        generateur = np.random.default_rng(0)
        duree = 4.0
        temps = np.arange(int(24000 * duree)) / 24000
        # Signal proche de la parole : sons voisés modulés, entrecoupés de pauses.
        voix = (np.sin(2 * np.pi * 180 * temps) + 0.5 * np.sin(2 * np.pi * 360 * temps))
        voix *= (np.sin(2 * np.pi * 3 * temps) > -0.3)
        voix = (0.3 * voix + 0.02 * generateur.normal(size=len(voix))).astype(np.float32)

        micro = voix[::3].repeat(2)[: int(16000 * duree)]   # 24 kHz -> 16 kHz (grossier)
        retard = int(0.08 * 16000)
        micro = 0.2 * np.concatenate([np.zeros(retard, np.float32), micro])[: int(16000 * duree)]

        nettoyeur = echo.SuppresseurEcho(16000, 24000)
        sorties = []

        for numero in range(len(micro) // 512):
            nettoyeur.reference(voix[numero * 768:(numero + 1) * 768])
            sorties.append(nettoyeur.nettoyer(micro[numero * 512:(numero + 1) * 512].reshape(-1, 1)))

        sortie = np.concatenate(sorties).reshape(-1)
        fin = slice(len(sortie) // 2, None)   # après la convergence

        def niveau(audio):
            return 10 * np.log10(np.mean(audio ** 2) + 1e-12)

        self.assertGreater(niveau(micro[: len(sortie)][fin]) - niveau(sortie[fin]), 10.0)

    def test_decalage_long_rattrape_par_la_retenue(self):
        """Casque Bluetooth : 0,8 s de décalage, hors de portée sans retenue."""
        generateur = np.random.default_rng(1)
        duree = 6.0
        temps = np.arange(int(24000 * duree)) / 24000
        voix = (np.sin(2 * np.pi * 180 * temps) + 0.5 * np.sin(2 * np.pi * 360 * temps))
        voix *= (np.sin(2 * np.pi * 3 * temps) > -0.3)
        voix = (0.3 * voix + 0.02 * generateur.normal(size=len(voix))).astype(np.float32)
        micro = voix[::3].repeat(2)[: int(16000 * duree)]
        micro = 0.2 * np.concatenate([np.zeros(int(0.8 * 16000), np.float32), micro])[: int(16000 * duree)]

        def reduction(retard_ms):
            nettoyeur = echo.SuppresseurEcho(16000, 24000, retard_ms=retard_ms)
            sorties = []

            for numero in range(len(micro) // 512):
                nettoyeur.reference(voix[numero * 768:(numero + 1) * 768])
                sorties.append(nettoyeur.nettoyer(micro[numero * 512:(numero + 1) * 512].reshape(-1, 1)))

            sortie = np.concatenate(sorties).reshape(-1)
            fin = slice(len(sortie) * 2 // 3, None)
            avant = micro[: len(sortie)][fin]
            return 10 * np.log10(np.mean(avant ** 2) / (np.mean(sortie[fin] ** 2) + 1e-12))

        self.assertGreater(reduction(500) - reduction(0), 10.0)


class TestChoixRetenue(unittest.TestCase):
    def test_moins_de_voix_detectee(self):
        from services.essai_ecoute import choisir_retenue

        voix = {0: 0.30, 300: 0.0, 500: 0.0, 800: 0.12}
        reductions = {0: 5, 300: 40, 500: 55, 800: 9}
        self.assertEqual(choisir_retenue(voix, reductions, actuel=0), 500)

    def test_reglage_actuel_garde_s_il_est_parmi_les_meilleurs(self):
        """Premier essai de Jonathan : 0 ms marchait, 800 ms était conseillé à tort."""
        from services.essai_ecoute import choisir_retenue

        voix = {0: 0.0, 400: 0.0, 800: 0.05}
        reductions = {0: 8, 400: 9, 800: 10}
        self.assertEqual(choisir_retenue(voix, reductions, actuel=0), 0)


class TestLecteur(unittest.TestCase):
    def test_copie_de_chaque_bloc_joue(self):
        lecteur = LecteurAudio(1000)
        recus = []
        lecteur.sur_son = lambda audio: recus.append(np.array(audio))
        lecteur.ajouter(np.arange(30, dtype=np.float32))
        sortie = np.zeros((20, 1), dtype=np.float32)

        lecteur._remplir(sortie, 20, None, None)
        lecteur._remplir(sortie, 20, None, None)
        lecteur._remplir(sortie, 20, None, None)

        self.assertEqual(list(recus[0]), list(range(20)))
        self.assertEqual(list(recus[1]), list(range(20, 30)) + [0.0] * 10)
        self.assertEqual(float(recus[2].sum()), 0.0)   # le silence aussi

    def test_erreur_de_la_copie_sans_effet_sur_le_son(self):
        lecteur = LecteurAudio(1000)
        lecteur.sur_son = mock.Mock(side_effect=RuntimeError("panne"))
        lecteur.ajouter(np.ones(20, dtype=np.float32))
        sortie = np.zeros((20, 1), dtype=np.float32)

        lecteur._remplir(sortie, 20, None, None)

        self.assertEqual(float(sortie.sum()), 20.0)
        self.assertIsNone(lecteur.sur_son)


class TestEcoutePermanente(unittest.TestCase):
    def test_micro_nettoye_avant_l_ecoute(self):
        from services import ecoute

        class EchoRetire:
            """La « voix d'Élise » (valeur 0.5) est retirée ; celle de Jonathan (1.0) passe."""

            def __init__(self):
                self.vidages = 0

            def nettoyer(self, bloc):
                return np.where(np.isclose(bloc, 0.5), 0.0, bloc).astype(np.float32)

            def vider(self):
                self.vidages += 1

        moteur = stt.STT(modele=test_ecoute.FauxParakeet(lambda blocs: "Bonjour."), vad=test_ecoute.vad_simple)
        moteur.duree_silence = 0.1
        voix_elise = np.full((512, 1), 0.5, dtype=np.float32)
        nettoyeur = EchoRetire()
        phrases, debuts = [], []

        def fabrique(**options):
            return test_ecoute.FauxFluxPermanent(
                [voix_elise] * 20 + [test_ecoute.VOIX] * 15, options["callback"]
            )

        with mock.patch.object(ecoute.sd, "InputStream", fabrique):
            permanente = ecoute.EcoutePermanente(
                moteur, sur_debut=debuts.append,
                sur_phrase=lambda texte, audio: phrases.append(texte),
                echo=nettoyeur,
            )
            permanente.demarrer()

            debut = time.perf_counter()
            while not phrases and time.perf_counter() - debut < 3:
                time.sleep(0.01)

            permanente.pause()

        self.assertEqual(phrases, ["Bonjour."])
        # Un seul début de parole : celui de Jonathan, pas la voix d'Élise.
        self.assertEqual(len(debuts), 1)
        self.assertEqual(nettoyeur.vidages, 1)


class TestPhrasesRecentes(unittest.TestCase):
    def setUp(self):
        self.moteur = test_voix.FauxMoteur(morceaux_par_phrase=2)
        self.lecteur = test_voix.FauxLecteur()
        self.addCleanup(self.lecteur.arreter)
        self.gestionnaire = tts.GestionnaireTTS(self.moteur, self.lecteur)
        self.fins = []
        self.gestionnaire.callback_fin_lecture = lambda: self.fins.append(True)

    def test_phrases_dites_puis_oubliees(self):
        self.assertEqual(self.gestionnaire.phrases_recentes(3.0), [])

        self.gestionnaire.envoyer("Il est 14 h.")
        self.assertTrue(test_voix.attendre(lambda: self.fins))

        self.assertEqual(self.gestionnaire.phrases_recentes(3.0), ["Il est quatorze heures."])
        self.assertEqual(self.gestionnaire.phrases_recentes(0.0), [])

    def test_sans_moteur(self):
        self.assertEqual(tts.GestionnaireTTS().phrases_recentes(3.0), [])


class TestFiletEcho(unittest.TestCase):
    DITES = ["Il est quatorze heures et le soleil brille.", "Je regarde."]

    def test_reprise_de_ce_qu_elle_a_dit(self):
        self.assertTrue(est_echo("Il est quatorze heures et le soleil", self.DITES))
        self.assertTrue(est_echo("est 14 heures et le soleil brille", self.DITES))
        self.assertTrue(est_echo("Je regarde.", self.DITES))

    def test_phrases_de_jonathan_gardees(self):
        self.assertFalse(est_echo("Oui.", self.DITES))
        self.assertFalse(est_echo("Il fait quel temps demain ?", self.DITES))
        self.assertFalse(est_echo("Regarde.", self.DITES))
        self.assertFalse(est_echo("Il est quatorze heures et le soleil", []))
        self.assertFalse(est_echo("", self.DITES))


class FauxTTSParlant(test_dialogue.FauxTTS):
    def __init__(self):
        super().__init__()
        self.recentes = []

    def phrases_recentes(self, fenetre):
        return list(self.recentes)


class TestDialogueEcho(test_dialogue.AvecDialogue):
    def setUp(self):
        super().setUp()
        self.tts = FauxTTSParlant()
        self.dialogue.tts = self.tts
        self.dialogue._ouvrir()

    def test_echo_ignore(self):
        self.tts.recentes = ["Je te propose de faire une pause de dix minutes."]

        self.dire("te propose de faire une pause de dix")

        time.sleep(0.05)
        self.assertEqual(self.assistant.messages, [])
        self.assertEqual(self.types()[-1], "transcription_ignoree")

    def test_vraie_question_traitee(self):
        self.tts.recentes = ["Je te propose de faire une pause de dix minutes."]

        self.dire("Non, rappelle-moi plutôt dans une heure.")

        self.attendre_reponse(1)

    def test_commandes_jamais_prises_pour_un_echo(self):
        self.tts.recentes = ["Merci, c'est bon."]

        self.dire("Merci, c'est bon.")

        self.assertFalse(self.dialogue.conversation_ouverte)


if __name__ == "__main__":
    unittest.main()

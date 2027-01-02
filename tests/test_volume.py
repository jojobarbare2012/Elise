"""
Tests du volume des voix envoyé au logo animé. Ni micro ni carte son.

Depuis la racine du projet :
    python -m unittest tests.test_volume
"""

import time
import unittest
from unittest import mock

import numpy as np

from services.voix.lecture import LecteurAudio
from services.volume import DiffuseurVolume, Etalonnage, Niveau
from tests import test_ecoute


class TestNiveau(unittest.TestCase):
    def test_le_plus_fort_depuis_la_derniere_lecture(self):
        niveau = Niveau()
        niveau.noter(np.full(480, 0.1))
        niveau.noter(np.full((512, 1), -0.4))
        niveau.noter(np.zeros(480))

        self.assertAlmostEqual(niveau.lire(), 0.4, places=5)
        self.assertEqual(niveau.lire(), 0.0)

    def test_bloc_vide(self):
        niveau = Niveau()
        niveau.noter(np.zeros(0))
        self.assertEqual(niveau.lire(), 0.0)


class TestEtalonnage(unittest.TestCase):
    SYLLABES = [0.05, 0.3, 0.1, 0.25, 0.02, 0.3]

    def suite(self, gain):
        etalonnage = Etalonnage()
        # Le temps de trouver le repère, puis la phrase.
        for i in range(20):
            etalonnage.convertir(0.3 * gain, i * 0.05)
        return [etalonnage.convertir(v * gain, 1 + i * 0.05) for i, v in enumerate(self.SYLLABES)]

    def test_entre_zero_et_un_et_dans_le_bon_ordre(self):
        valeurs = self.suite(1.0)

        self.assertTrue(all(0.0 <= v <= 1.0 for v in valeurs))
        self.assertGreater(valeurs[1], 0.95)
        self.assertGreater(valeurs[1] - valeurs[2], 0.3)
        self.assertLess(valeurs[4], 0.05)

    def test_micro_faible_ou_fort_meme_affichage(self):
        for faible, fort in zip(self.suite(0.1), self.suite(1.0)):
            self.assertAlmostEqual(faible, fort, delta=0.05)

    def test_bruit_de_fond_jamais_amplifie(self):
        etalonnage = Etalonnage()
        # Une minute de souffle à -70 dB.
        valeurs = [etalonnage.convertir(0.0003, i * 0.05) for i in range(1200)]
        self.assertEqual(max(valeurs), 0.0)

    def test_silence(self):
        self.assertEqual(Etalonnage().convertir(0.0, 0.0), 0.0)


class TestDiffuseur(unittest.TestCase):
    def setUp(self):
        self.etat = "IDLE"
        self.elise, self.jonathan = Niveau(), Niveau()
        self.envois = []
        self.diffuseur = DiffuseurVolume(
            lambda: self.etat,
            {"SPEAKING": self.elise, "LISTENING": self.jonathan},
            self.envois.append,
        )

    def tour(self, maintenant=0.0):
        self.diffuseur.tour(maintenant)

    def test_rien_hors_de_la_parole(self):
        for etat in ("IDLE", "THINKING"):
            self.etat = etat
            self.jonathan.noter(np.full(512, 0.5))
            self.tour()

        self.assertEqual(self.envois, [])

        # Ce bruit d'avant ne compte pas quand la parole commence.
        self.etat = "LISTENING"
        self.tour()
        self.assertEqual(self.envois, [{"type": "volume", "niveau": 0.0}])

    def test_la_voix_de_celui_qui_parle(self):
        self.etat = "SPEAKING"
        self.elise.noter(np.full(480, 0.5))
        self.tour()
        self.jonathan.noter(np.full(512, 0.5))
        self.tour(0.05)

        self.assertEqual([e["niveau"] for e in self.envois], [1.0, 0.0])

    def test_un_nombre_et_rien_d_autre(self):
        self.etat = "SPEAKING"
        self.elise.noter(np.full(480, 0.5))
        self.tour()

        self.assertEqual(set(self.envois[0]), {"type", "niveau"})
        self.assertIsInstance(self.envois[0]["niveau"], float)


class TestBranchements(unittest.TestCase):
    def test_ce_qui_est_joue(self):
        lecteur = LecteurAudio(1000)
        lecteur.ajouter(np.full(20, 0.5, dtype=np.float32))
        sortie = np.zeros((20, 1), dtype=np.float32)

        lecteur._remplir(sortie, 20, None, None)
        self.assertAlmostEqual(lecteur.niveau.lire(), 0.5, places=5)

        lecteur._remplir(sortie, 20, None, None)
        self.assertEqual(lecteur.niveau.lire(), 0.0)

    def test_micro_mesure_apres_le_retrait_de_l_echo(self):
        from services import ecoute, stt

        class EchoRetire:
            def nettoyer(self, bloc):
                return np.zeros_like(bloc)

            def vider(self):
                pass

        moteur = stt.STT(modele=test_ecoute.FauxParakeet(lambda blocs: ""), vad=test_ecoute.vad_simple)

        for echo, attendu in ((None, 1.0), (EchoRetire(), 0.0)):
            with mock.patch.object(
                    ecoute.sd, "InputStream",
                    lambda **options: test_ecoute.FauxFluxPermanent([test_ecoute.VOIX] * 20, options["callback"]),
            ):
                permanente = ecoute.EcoutePermanente(moteur, sur_phrase=lambda texte, audio: None, echo=echo)
                permanente.demarrer()
                time.sleep(0.15)
                permanente.pause()

            self.assertAlmostEqual(permanente.niveau.lire(), attendu, places=5)


if __name__ == "__main__":
    unittest.main()

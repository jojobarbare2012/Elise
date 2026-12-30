"""
Tests de l'état montré par l'interface (logo animé, D126).

Depuis la racine du projet :
    python -m unittest tests.test_etat
"""

import unittest

from core.etat import EtatElise, etat_visible
from tests import test_dialogue


class TestEtatVisible(unittest.TestCase):
    def test_au_repos(self):
        self.assertEqual(etat_visible("IDLE", False, False), "IDLE")

    def test_elise_parle_encore_quand_le_texte_est_fini(self):
        self.assertEqual(etat_visible("IDLE", True, False), "SPEAKING")

    def test_jonathan_parle_apres_une_interruption(self):
        self.assertEqual(etat_visible("IDLE", False, True), "LISTENING")
        # Tant qu'elle n'est pas coupée, c'est encore elle qui parle.
        self.assertEqual(etat_visible("IDLE", True, True), "SPEAKING")

    def test_les_autres_etats_passent_tels_quels(self):
        for etat in EtatElise.ETATS_AUTORISES[1:]:
            self.assertEqual(etat_visible(etat, True, True), etat)


class TestInterruption(test_dialogue.AvecDialogue):
    def visible(self):
        return etat_visible(
            self.assistant.etat.obtenir(), self.tts.est_occupe(), self.dialogue.jonathan_parle()
        )

    def test_du_debut_a_la_fin(self):
        self.dialogue._ouvrir()
        self.tts.occupe = True
        self.assertEqual(self.visible(), "SPEAKING")

        self.dialogue.sur_debut_parole(0.0)
        self.assertEqual(self.visible(), "SPEAKING")

        self.dialogue.sur_parole_soutenue(0.0)
        self.assertEqual(self.visible(), "LISTENING")

        # Hésitation : pas de réponse, retour au repos.
        self.dialogue.sur_phrase("Euh.")
        self.assertEqual(self.visible(), "IDLE")


if __name__ == "__main__":
    unittest.main()

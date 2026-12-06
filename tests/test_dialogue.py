"""
Tests de la conversation (étape 1.4) : réveil par « Élise », fenêtre de
conversation, « merci, c'est bon », interruption, questions de la mémoire.
Ni micro, ni modèle, ni voix : tout est simulé.

Depuis la racine du projet :
    python -m unittest tests.test_dialogue
"""

import threading
import time
import unittest
from unittest import mock

import numpy as np

from core import dialogue as module_dialogue
from core.confirmation_vocale import ConfirmationVocale
from core.dialogue import Dialogue, adresse_a_elise, est_fermeture, est_hesitation
from core.etat import EtatElise


class FauxAssistant:
    def __init__(self):
        self.etat = EtatElise()
        self.id_modification_proposee = None
        self.messages = []
        self.annulations = 0
        self.bloquer = False
        self._en_cours = False
        self._coupee = threading.Event()

    def repondre(self, message, callback=None, callback_stream=None,
                 callback_confirmation=None, source="web"):
        self._en_cours = True
        self.messages.append(message)

        try:
            if self.bloquer:
                self._coupee.wait(5)
            if callback:
                callback(f"Réponse à : {message}")
        finally:
            self._en_cours = False

    def reponse_en_cours(self):
        return self._en_cours

    def annuler(self):
        self.annulations += 1
        self._coupee.set()


class FauxTTS:
    def __init__(self):
        self.occupe = False
        self.coupures = 0
        self.nouvelles_reponses = 0

    def est_occupe(self):
        return self.occupe

    def interrompre(self):
        self.coupures += 1
        self.occupe = False

    def nouvelle_reponse(self):
        self.nouvelles_reponses += 1


def attendre(condition, delai=2.0):
    debut = time.perf_counter()
    while not condition():
        if time.perf_counter() - debut > delai:
            return False
        time.sleep(0.005)
    return True


class TestReconnaissance(unittest.TestCase):
    def test_adresse_a_elise(self):
        for texte in ("Élise, quelle heure est-il ?", "Dis Élise, ouvre VS Code.", "elise ajoute ça"):
            self.assertTrue(adresse_a_elise(texte), texte)

        for texte in ("Tu viens manger ?", "Je parlais de la reine Élisabeth.", "", "Alors bon je disais que Élise"):
            self.assertFalse(adresse_a_elise(texte), texte)

    def test_nom_deforme_par_la_transcription(self):
        for texte in ("Elisa, quelle heure est-il ?", "Lise, ouvre VS Code.", "Alise ajoute ça."):
            self.assertTrue(adresse_a_elise(texte), texte)

        for texte in ("Elle arrive demain.", "Les courses sont faites.", "L'église est fermée."):
            self.assertFalse(adresse_a_elise(texte), texte)

    def test_fermeture(self):
        self.assertTrue(est_fermeture("Merci, c'est bon."))
        self.assertTrue(est_fermeture("Élise, merci c'est bon."))
        self.assertFalse(est_fermeture("Merci, c'est bon pour le rendez-vous de demain ?"))

    def test_hesitations(self):
        self.assertTrue(est_hesitation("Mm."))
        self.assertTrue(est_hesitation("Euh, hum..."))
        self.assertFalse(est_hesitation("Oui."))


class AvecDialogue(unittest.TestCase):
    def setUp(self):
        self.assistant = FauxAssistant()
        self.tts = FauxTTS()
        self.evenements = []
        self.dits = []
        self.confirmation = ConfirmationVocale()
        self.temps = [1000.0]

        remplacement = mock.patch.object(Dialogue, "PERIODE_VEILLE_S", 0.01)
        remplacement.start()
        self.addCleanup(remplacement.stop)

        self.dialogue = Dialogue(
            self.assistant,
            self.tts,
            envoyer_evenement=self.evenements.append,
            envoyer_au_tts=self.dits.append,
            confirmation_vocale=self.confirmation,
            horloge=lambda: self.temps[0],
        )

    def types(self):
        return [evenement["type"] for evenement in self.evenements]

    def dire(self, texte):
        self.dialogue.sur_debut_parole(time.perf_counter())
        self.dialogue.sur_phrase(texte)

    def attendre_reponse(self, nombre):
        self.assertTrue(attendre(lambda: len(self.assistant.messages) == nombre))
        self.assertTrue(attendre(lambda: not self.assistant.reponse_en_cours()))


class TestFenetre(AvecDialogue):
    def test_phrase_pas_pour_elise_ignoree(self):
        self.dire("Tu viens manger ?")

        time.sleep(0.05)
        self.assertEqual(self.assistant.messages, [])
        self.assertIn("transcription_ignoree", self.types())
        self.assertNotIn("transcription", self.types())
        self.assertFalse(self.dialogue.conversation_ouverte)

    def test_reveil_puis_conversation_sans_redire_elise(self):
        self.dire("Élise, quelle heure est-il ?")
        self.attendre_reponse(1)

        self.assertTrue(self.dialogue.conversation_ouverte)
        self.assertIn({"type": "conversation", "ouverte": True}, self.evenements)
        self.assertEqual(self.dits, ["Réponse à : Élise, quelle heure est-il ?"])

        self.dire("Et demain ?")
        self.attendre_reponse(2)
        self.assertEqual(self.assistant.messages[-1], "Et demain ?")

    def test_fermeture_apres_le_silence(self):
        self.dire("Élise, bonjour.")
        self.attendre_reponse(1)
        time.sleep(0.05)   # la veille démarre le compte à rebours

        self.temps[0] += 29
        time.sleep(0.05)
        self.assertTrue(self.dialogue.conversation_ouverte)

        self.temps[0] += 2
        self.assertTrue(attendre(lambda: not self.dialogue.conversation_ouverte))

        self.dire("Et demain ?")
        time.sleep(0.05)
        self.assertEqual(len(self.assistant.messages), 1)

    def test_le_silence_compte_depuis_la_fin_de_la_reponse(self):
        self.tts.occupe = True
        self.dire("Élise, explique-moi le pont en H.")
        self.attendre_reponse(1)

        # Élise parle encore : la fenêtre ne se ferme pas.
        self.temps[0] += 60
        time.sleep(0.05)
        self.assertTrue(self.dialogue.conversation_ouverte)

        self.tts.occupe = False
        time.sleep(0.05)
        self.temps[0] += 31
        self.assertTrue(attendre(lambda: not self.dialogue.conversation_ouverte))

    def test_appel_seul_puis_la_suite(self):
        self.dire("Élise.")
        time.sleep(0.05)

        self.assertEqual(self.assistant.messages, [])
        self.assertTrue(self.dialogue.conversation_ouverte)

        self.dire("Quelle heure est-il ?")
        self.attendre_reponse(1)
        self.assertEqual(self.assistant.messages, ["Quelle heure est-il ?"])

    def test_merci_c_est_bon(self):
        self.dire("Élise, bonjour.")
        self.attendre_reponse(1)

        self.dire("Merci, c'est bon.")

        self.assertFalse(self.dialogue.conversation_ouverte)
        time.sleep(0.05)
        self.assertEqual(len(self.assistant.messages), 1)

    def test_hesitation_sans_reponse(self):
        self.dire("Élise, bonjour.")
        self.attendre_reponse(1)

        self.dire("Mm.")
        time.sleep(0.05)
        self.assertEqual(len(self.assistant.messages), 1)

    def test_texte_partiel_seulement_pour_elise(self):
        self.dialogue.sur_texte_partiel("Tu viens")
        self.dialogue.sur_texte_partiel("Élise, quelle")

        partiels = [e["contenu"] for e in self.evenements if e["type"] == "transcription_partielle"]
        self.assertEqual(partiels, ["Élise, quelle"])


class TestSecondAvis(AvecDialogue):
    def setUp(self):
        super().setUp()
        self.appels_second_avis = []
        self.reponse_second_avis = "Élise, quelle heure est-il ?"

        def second_avis(audio):
            self.appels_second_avis.append(len(audio))
            return self.reponse_second_avis

        self.dialogue.second_avis = second_avis
        self.dialogue.frequence_audio = 16000

    def test_elise_reentendue_sur_une_phrase_courte(self):
        self.dialogue.sur_phrase("It is.", audio=np.zeros(16000, dtype=np.float32))

        self.attendre_reponse(1)
        self.assertEqual(self.assistant.messages, ["Élise, quelle heure est-il ?"])
        self.assertEqual(self.appels_second_avis, [16000])

    def test_toujours_ignoree_si_le_second_avis_ne_l_entend_pas(self):
        self.reponse_second_avis = "Il est là."
        self.dialogue.sur_phrase("It is.", audio=np.zeros(16000, dtype=np.float32))

        time.sleep(0.05)
        self.assertEqual(self.assistant.messages, [])

    def test_pas_de_second_avis_inutile(self):
        # Phrase longue : Parakeet reste en français, pas de second avis.
        self.dialogue.sur_phrase("Tu viens manger ?", audio=np.zeros(16000 * 4, dtype=np.float32))
        # Déjà adressée : rien à réentendre.
        self.dialogue.sur_phrase("Élise, bonjour.", audio=np.zeros(8000, dtype=np.float32))
        self.attendre_reponse(1)
        # Conversation ouverte : tout est déjà traité.
        self.dialogue.sur_phrase("Et demain ?", audio=np.zeros(8000, dtype=np.float32))
        self.attendre_reponse(2)

        self.assertEqual(self.appels_second_avis, [])


class TestPhraseAttente(AvecDialogue):
    def setUp(self):
        super().setUp()
        for nom, valeur in (("DELAI_PHRASE_ATTENTE_S", 0.05), ("PHRASE_ATTENTE_SEULEMENT_SONNET", False)):
            remplacement = mock.patch.object(module_dialogue.config, nom, valeur)
            remplacement.start()
            self.addCleanup(remplacement.stop)

    def test_seulement_avec_sonnet(self):
        """Réglage par défaut (choix de Jonathan) : rien avec Haiku, même s'il tarde."""
        self.assistant.bloquer = True

        def attentes():
            return [phrase for phrase in self.dits if phrase in module_dialogue.config.PHRASES_ATTENTE]

        with mock.patch.object(module_dialogue.config, "PHRASE_ATTENTE_SEULEMENT_SONNET", True):
            self.dire("Élise, combien font 15 % de 240 ?")
            time.sleep(0.2)
            self.assertEqual(attentes(), [])
            self.assistant.annuler()
            self.attendre_reponse(1)

            self.assistant._coupee.clear()
            self.dire("Élise, réfléchis bien à ça.")
            self.assertTrue(attendre(lambda: len(attentes()) == 1))
            self.assistant.annuler()
            self.attendre_reponse(2)

    def test_dite_si_le_modele_tarde(self):
        self.assistant.bloquer = True
        self.dire("Élise, combien font 15 % de 240 ?")

        self.assertTrue(attendre(lambda: len(self.dits) == 1))
        self.assertIn(self.dits[0], module_dialogue.config.PHRASES_ATTENTE)

        self.assistant.annuler()
        self.attendre_reponse(1)

    def test_pas_dite_si_le_texte_arrive_vite(self):
        self.dire("Élise, bonjour.")
        self.attendre_reponse(1)
        time.sleep(0.1)

        self.assertEqual(self.dits, ["Réponse à : Élise, bonjour."])

    def test_jamais_deux_fois_la_meme(self):
        self.assistant.bloquer = True

        attente = module_dialogue.config.PHRASES_ATTENTE

        def dites():
            return [phrase for phrase in self.dits if phrase in attente]

        for numero in range(1, 5):
            self.assertTrue(attendre(lambda: not self.assistant.reponse_en_cours()))
            self.assistant._coupee.clear()
            self.dire("Élise, réfléchis bien à ça.")
            self.assertTrue(attendre(lambda: len(dites()) == numero))
            # La réponse doit avoir commencé avant d'être relâchée.
            self.assertTrue(attendre(lambda: len(self.assistant.messages) == numero))
            self.assistant._coupee.set()

        phrases = dites()

        self.assertTrue(all(a != b for a, b in zip(phrases, phrases[1:])))


class TestMuet(AvecDialogue):
    def test_entrer_et_sortir(self):
        changements = []
        self.dialogue.sur_changement = lambda: changements.append(self.dialogue.muet)

        self.dire("Élise, mute.")

        self.assertTrue(self.dialogue.muet)
        self.assertEqual(self.tts.coupures, 1)
        self.assertIn({"type": "muet", "actif": True}, self.evenements)

        # En muet : elle répond à l'écran, sans voix.
        self.dire("Quelle heure est-il ?")
        self.attendre_reponse(1)
        self.assertEqual(self.dits, [])

        self.dire("Élise, reviens.")
        self.assertFalse(self.dialogue.muet)
        self.assertIn(True, changements)
        self.assertEqual(changements[-1], False)

        self.dire("Et demain ?")
        self.attendre_reponse(2)
        self.assertEqual(self.dits, ["Réponse à : Et demain ?"])

    def test_autres_formules(self):
        for formule in ("Élise, silence.", "Élise, tais-toi."):
            self.dialogue.desactiver_muet()
            self.dire(formule)
            self.assertTrue(self.dialogue.muet, formule)

    def test_reviens_hors_muet_est_une_phrase_normale(self):
        self.dire("Élise, reviens.")
        self.attendre_reponse(1)
        self.assertEqual(self.assistant.messages, ["Élise, reviens."])


class TestInterruption(AvecDialogue):
    def test_couper_elise_qui_parle(self):
        self.assistant.bloquer = True
        self.dire("Élise, explique-moi le pont en H.")
        self.assertTrue(attendre(self.assistant.reponse_en_cours))

        self.dialogue.sur_debut_parole(time.perf_counter())
        self.dialogue.sur_parole_soutenue(time.perf_counter() - 0.3)

        self.assertEqual(self.tts.coupures, 1)
        # L'annulation part dans un fil à part (l'écoute ne bloque jamais).
        self.assertTrue(attendre(lambda: self.assistant.annulations == 1))
        self.assertGreaterEqual(self.dialogue.mesures["interruption"][0], 0.3)
        self.assertIn("interruption", self.types())

        # La phrase qui a coupé est traitée ensuite, normalement.
        self.dialogue.sur_phrase("Non, plutôt le transistor.")
        self.attendre_reponse(2)
        self.assertEqual(self.assistant.messages[-1], "Non, plutôt le transistor.")

    def test_rien_a_couper(self):
        self.dialogue.sur_parole_soutenue(time.perf_counter())

        self.assertEqual(self.tts.coupures, 0)
        self.assertEqual(self.assistant.annulations, 0)


class TestConfirmationEtPause(AvecDialogue):
    def test_question_de_la_memoire_lue_quand_elise_est_libre(self):
        self.assistant.id_modification_proposee = 7
        self.tts.occupe = True
        self.confirmation.proposer(7, "Je mets à jour ma mémoire ?")

        time.sleep(0.05)
        self.assertEqual(self.dits, [])

        self.tts.occupe = False
        self.assertTrue(attendre(lambda: self.dits == ["Je mets à jour ma mémoire ?"]))
        # « oui » sera entendu sans dire « Élise ».
        self.assertTrue(self.dialogue.conversation_ouverte)

    def test_pause(self):
        ecoute = mock.Mock()
        ecoute.est_active.return_value = False
        self.dialogue.ecoute = ecoute
        self.dire("Élise, bonjour.")
        self.attendre_reponse(1)

        self.dialogue.pause_ecoute()

        ecoute.pause.assert_called_once()
        self.assertEqual(self.tts.coupures, 1)
        self.assertFalse(self.dialogue.conversation_ouverte)
        self.assertFalse(self.dialogue.ecoute_active())


if __name__ == "__main__":
    unittest.main()

"""
Tests des mesures et des leviers de rapidité (étape 1.6) : mesure de bout en
bout, mémoire anticipée, premier morceau à la virgule, réflexion de Haiku,
WASAPI, résumé du journal. Sans réseau, sans carte son.

Depuis la racine du projet :
    python -m unittest tests.test_rapidite
"""

import threading
import time
import unittest
from unittest import mock

import config
from core import elise as module_elise
from core.elise import SortieTexte, couper_premier_morceau, textes_proches
from services import audio, rapport_perf
from tests import test_dialogue, test_modele


class TestPremierMorceau(unittest.TestCase):
    def test_coupe_a_la_premiere_virgule_assez_loin(self):
        morceau, reste = couper_premier_morceau("Alors pour ton dîner de ce soir, je te propose des pâtes")

        self.assertEqual(morceau, "Alors pour ton dîner de ce soir,")
        self.assertEqual(reste, "je te propose des pâtes")

    def test_pas_de_coupe(self):
        # Virgule trop tôt, phrase déjà finie, nombre à virgule, virgule en fin de morceau.
        for texte in ("Oui, bien sûr", "C'est fait. Et ensuite, on verra", "Il fait 3,5 degrés dehors ce matin", "Alors pour ton dîner de ce soir,"):
            self.assertEqual(couper_premier_morceau(texte), ("", texte), texte)

    def test_seulement_au_debut_de_la_reponse(self):
        dits = []
        sortie = SortieTexte(callback=dits.append)

        for morceau in ("Alors pour ton dîner de ce soir, ", "je te propose des pâtes. ", "Ensuite, avec un peu de temps, une salade. "):
            sortie.texte(morceau)

        sortie.fin_appel()

        self.assertEqual(dits, [
            "Alors pour ton dîner de ce soir,",
            "je te propose des pâtes.",
            "Ensuite, avec un peu de temps, une salade.",
        ])

    def test_desactivable(self):
        dits = []
        sortie = SortieTexte(callback=dits.append)

        with mock.patch.object(config, "PREMIER_MORCEAU_A_LA_VIRGULE", False):
            sortie.texte("Alors pour ton dîner de ce soir, je te propose des pâtes. ")
            sortie.fin_appel()

        self.assertEqual(dits, ["Alors pour ton dîner de ce soir, je te propose des pâtes."])


class FausseElise(module_elise.Elise):
    """Juste la recherche anticipée : sans couche du modèle ni base."""

    def __init__(self):
        self.conversation = []
        self.recherches = []
        self.lente = threading.Event()
        self.lente.set()
        self._preparation = threading.Condition()
        self._texte_a_preparer = None
        self._en_preparation = None
        self._memoire_preparee = None

    def _recuperer_contexte_memoire(self, message, message_precedent=None):
        self.lente.wait(2)
        self.recherches.append(message)
        return f"souvenirs pour : {message}"


class TestMemoireAnticipee(unittest.TestCase):
    def setUp(self):
        self.elise = FausseElise()

    def attendre_fin(self):
        debut = time.perf_counter()
        while self.elise._en_preparation is not None and time.perf_counter() - debut < 2:
            time.sleep(0.005)

    def test_textes_proches(self):
        self.assertTrue(textes_proches("Élise, quelle heure est-il", "Élise, quelle heure est-il ?"))
        self.assertTrue(textes_proches("combien font quinze pour cent de deux cent", "Combien font quinze pour cent de deux cent quarante ?"))
        self.assertFalse(textes_proches("Élise, ajoute du pain", "Élise, ajoute du pain à la liste des courses de demain"))
        self.assertFalse(textes_proches("", "Bonjour"))

    def test_resultat_repris_si_la_phrase_finale_est_proche(self):
        self.elise.preparer_memoire("Élise, quelle heure est-il")
        self.attendre_fin()

        trouvee, contexte = self.elise._prendre_memoire_preparee("Élise, quelle heure est-il ?", None)

        self.assertTrue(trouvee)
        self.assertEqual(contexte, "souvenirs pour : Élise, quelle heure est-il")
        # Servi une seule fois.
        self.assertEqual(self.elise._prendre_memoire_preparee("Élise, quelle heure est-il ?", None), (False, None))

    def test_ignore_si_la_phrase_a_change(self):
        self.elise.preparer_memoire("Élise, ajoute du pain")
        self.attendre_fin()

        self.assertEqual(
            self.elise._prendre_memoire_preparee("Élise, ajoute du pain à la liste des courses de demain", None),
            (False, None),
        )

    def test_ignore_si_le_message_precedent_a_change(self):
        self.elise.preparer_memoire("Et lui il fait quoi")
        self.attendre_fin()
        self.elise.conversation.append({"role": "user", "content": "Parle-moi de Hugo."})

        self.assertEqual(
            self.elise._prendre_memoire_preparee("Et lui il fait quoi ?", "Parle-moi de Hugo."),
            (False, None),
        )

    def test_attend_une_recherche_en_cours_sur_la_meme_phrase(self):
        self.elise.lente.clear()
        self.elise.preparer_memoire("Élise, quelle heure est-il")
        threading.Timer(0.1, self.elise.lente.set).start()

        trouvee, contexte = self.elise._prendre_memoire_preparee("Élise, quelle heure est-il ?", None)

        self.assertTrue(trouvee)
        self.assertIn("quelle heure", contexte)

    def test_une_seule_recherche_a_la_fois_la_derniere_gagne(self):
        self.elise.lente.clear()

        for texte in ("Élise", "Élise, quelle", "Élise, quelle heure", "Élise, quelle heure est-il"):
            self.elise.preparer_memoire(texte)

        self.elise.lente.set()
        self.attendre_fin()

        # La première, puis seulement la plus récente.
        self.assertEqual(self.elise.recherches, ["Élise", "Élise, quelle heure est-il"])

    def test_desactivee(self):
        with mock.patch.object(config, "MEMOIRE_ANTICIPEE", False):
            self.elise.preparer_memoire("Élise, quelle heure est-il")

        self.assertEqual(self.elise.recherches, [])
        self.assertIsNone(self.elise._en_preparation)


class FauxTTSMesure(test_dialogue.FauxTTS):
    def __init__(self):
        super().__init__()
        self.sur_premier_son = None
        self.lecteur = mock.Mock(latence_sortie=0.1)


class TestMesureDeBoutEnBout(test_dialogue.AvecDialogue):
    def setUp(self):
        super().setUp()
        self.tts = FauxTTSMesure()
        self.dialogue = test_dialogue.Dialogue(
            self.assistant,
            self.tts,
            envoyer_evenement=self.evenements.append,
            envoyer_au_tts=self.dits.append,
            horloge=lambda: self.temps[0],
        )
        self.dialogue._ouvrir()
        self.assistant.duree_memoire = 0.2
        self.ecoute = mock.Mock(fin_parole=None)
        self.dialogue.ecoute = self.ecoute

    def test_reponse_mesuree_avec_ses_etapes(self):
        self.assertEqual(self.tts.sur_premier_son, self.dialogue._noter_premier_son)
        self.ecoute.fin_parole = time.perf_counter() - 0.6

        self.dialogue.sur_phrase("Quelle heure est-il ?")
        self.attendre_reponse(1)
        self.dialogue._noter_premier_son(time.perf_counter())

        mesure = self.dialogue.mesures["reponse"][0]
        self.assertAlmostEqual(mesure["écoute"], 0.6, delta=0.1)
        self.assertAlmostEqual(mesure["mémoire"], 0.2)
        self.assertGreaterEqual(mesure["voix"], 0.1)
        self.assertAlmostEqual(
            mesure["total"], mesure["écoute"] + mesure["mémoire"] + mesure["modèle"] + mesure["voix"], places=6
        )

    def test_une_seule_mesure_par_reponse(self):
        self.ecoute.fin_parole = time.perf_counter()
        self.dialogue.sur_phrase("Quelle heure est-il ?")
        self.attendre_reponse(1)

        self.dialogue._noter_premier_son(time.perf_counter())
        self.dialogue._noter_premier_son(time.perf_counter())

        self.assertEqual(len(self.dialogue.mesures["reponse"]), 1)

    def test_son_d_avant_la_reponse_non_compte(self):
        """Phrase d'attente (Sonnet), jouée avant la première phrase de la réponse."""
        self.ecoute.fin_parole = time.perf_counter()
        self.assistant.bloquer = True
        self.dialogue.sur_phrase("Réfléchis bien à ça.")
        time.sleep(0.05)

        self.dialogue._noter_premier_son(time.perf_counter())
        self.assertEqual(self.dialogue.mesures["reponse"], [])

        self.assistant.annuler()
        self.attendre_reponse(1)

    def test_sans_instant_de_fin_de_parole(self):
        self.dialogue.sur_phrase("Quelle heure est-il ?")
        self.attendre_reponse(1)
        self.dialogue._noter_premier_son(time.perf_counter())

        self.assertEqual(self.dialogue.mesures["reponse"], [])


class TestReflexion(unittest.TestCase):
    def appeler(self, **options):
        final = test_modele.message_final([test_modele.bloc(type="text", text="Salut.")])
        client = test_modele.FauxClient([test_modele.FauxFlux([test_modele.bloc(type="text", text="Salut.")], final)])
        fournisseur = module_elise.CoucheModele.__init__.__globals__["FournisseurAnthropic"](
            "claude-haiku-5-5", "low", client=client, **options
        )
        fournisseur.appeler(fournisseur.nouvelle_conversation("S", [], "bonjour", "C", []), lambda morceau: None)
        return client.parametres[0]["thinking"]

    def test_adaptative_par_defaut(self):
        self.assertEqual(self.appeler(), {"type": "adaptive"})

    def test_desactivee(self):
        self.assertEqual(self.appeler(reflexion=False), {"type": "disabled"})


class TestWasapi(unittest.TestCase):
    def test_rien_hors_windows(self):
        with mock.patch.object(audio.sys, "platform", "linux"):
            self.assertEqual(audio.reglages_wasapi(entree=True), {})

    def test_repli_si_wasapi_refuse(self):
        ouverts = []

        def fabrique(**options):
            if "extra_settings" in options:
                raise RuntimeError("Invalid sample rate")
            ouverts.append(options)
            return "flux"

        reglages = {"device": 7, "latency": "low", "extra_settings": object()}

        with mock.patch.object(audio, "reglages_wasapi", return_value=reglages):
            flux = audio.ouvrir_flux(fabrique, entree=False, samplerate=24000, latency="low")

        self.assertEqual(flux, "flux")
        self.assertEqual(ouverts, [{"samplerate": 24000, "latency": "low"}])

    def test_wasapi_utilise_si_accepte(self):
        ouverts = []
        reglages = {"device": 7, "latency": "low", "extra_settings": "wasapi"}

        with mock.patch.object(audio, "reglages_wasapi", return_value=reglages):
            audio.ouvrir_flux(lambda **options: ouverts.append(options), entree=True, samplerate=16000)

        self.assertEqual(ouverts, [{"samplerate": 16000, **reglages}])


class TestRapport(unittest.TestCase):
    JOURNAL = [
        "[STT] Transcription : <14 caractères>",
        "[PERF] Réponse entendue 0.95 s après la fin de ta parole (écoute 0.45, mémoire 0.00, modèle 0.38, voix 0.12)",
        "[PERF] Réponse entendue 1.40 s après la fin de ta parole (écoute 0.62, mémoire 0.20, modèle 0.45, voix 0.13)",
        "[PERF] Interruption : 0.29 s après le début de ta parole (+ la latence de la sortie audio)",
        "[PERF] Coupure : 8 ms + 20 ms de latence de sortie (puis fondu de 120 ms)",
    ]

    def test_lignes_reconnues(self):
        reponses, interruptions, coupures = rapport_perf.analyser(self.JOURNAL)

        self.assertEqual([r["total"] for r in reponses], [0.95, 1.40])
        self.assertEqual(reponses[1]["memoire"], 0.20)
        self.assertEqual(interruptions, [0.29])
        self.assertEqual(coupures, [0.028])

    def test_format_de_la_ligne_ecrite_par_le_dialogue(self):
        """Le résumé doit relire exactement ce que le dialogue écrit."""
        etapes = {"écoute": 0.5, "mémoire": 0.1, "modèle": 0.4, "voix": 0.1}
        detail = ", ".join(f"{nom} {duree:.2f}" for nom, duree in etapes.items())
        ligne = f"[PERF] Réponse entendue 1.10 s après la fin de ta parole ({detail})"

        self.assertEqual(len(rapport_perf.analyser([ligne])[0]), 1)

    def test_resume(self):
        self.assertEqual(rapport_perf.resume([]), "aucune mesure")
        self.assertIn("médiane 1.00 s", rapport_perf.resume([0.5, 1.0, 2.0]))


class TestFinDeParole(unittest.TestCase):
    def test_instant_note_avant_la_phrase(self):
        from services import ecoute, stt
        from tests import test_ecoute

        moteur = stt.STT(modele=test_ecoute.FauxParakeet(lambda blocs: "Bonjour."), vad=test_ecoute.vad_simple)
        moteur.duree_silence = 0.1
        vus = []

        def fabrique(**options):
            flux = test_ecoute.FauxFluxPermanent([test_ecoute.VOIX] * 10, options["callback"])
            flux.latency = 0.05
            return flux

        with mock.patch.object(ecoute.sd, "InputStream", fabrique):
            permanente = ecoute.EcoutePermanente(
                moteur, sur_phrase=lambda texte, audio: vus.append((time.perf_counter(), permanente.fin_parole))
            )
            permanente.demarrer()

            debut = time.perf_counter()
            while not vus and time.perf_counter() - debut < 3:
                time.sleep(0.01)

            permanente.pause()

        maintenant, fin = vus[0]
        # Fin de la voix, moins la latence du micro, avant l'annonce de la phrase.
        self.assertIsNotNone(fin)
        self.assertLess(fin, maintenant - 0.05)


if __name__ == "__main__":
    unittest.main()


class TestEssaiLatence(unittest.TestCase):
    def test_deroulement_complet_avec_un_faux_modele(self):
        """Le modèle reçoit le prompt système en texte (premier essai : objet Prompt envoyé)."""
        import sys
        import tempfile
        from pathlib import Path

        from services.modele import essai_latence
        from services.modele.budget import CompteurDepenses
        from services.modele.communs import TourModele

        recus = []

        class FauxModele:
            def __init__(self, modele, effort, reflexion=True):
                self.reflexion = reflexion

            def nom(self):
                return "claude-haiku-5-5"

            def prechauffer(self, systeme, outils):
                recus.append(systeme)
                return {"input_tokens": 10, "output_tokens": 0}

            def nouvelle_conversation(self, systeme, historique, message, contexte, outils):
                recus.append(systeme)
                return {}

            def appeler(self, etat, sur_texte):
                sur_texte("Bonjour !")
                return TourModele(texte="Bonjour !", usage={"input_tokens": 5, "output_tokens": 3})

        chemin = Path(tempfile.mkdtemp()) / "depenses.json"

        with mock.patch.object(essai_latence, "FournisseurAnthropic", FauxModele), \
                mock.patch.object(essai_latence, "CompteurDepenses", lambda: CompteurDepenses(chemin)), \
                mock.patch.object(sys, "argv", ["essai_latence"]), \
                mock.patch("builtins.print"):
            essai_latence.main()

        self.assertTrue(recus)
        self.assertTrue(all(isinstance(systeme, str) and systeme for systeme in recus))

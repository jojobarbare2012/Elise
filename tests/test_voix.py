"""
Tests de la voix (étape 1.2) : préparation du texte, lecture coupable et file
des phrases. Sans carte son ni Pocket TTS : moteur et sortie simulés.

Depuis la racine du projet :
    python -m unittest tests.test_voix
"""

import threading
import time
import unittest
from datetime import date

import numpy as np

from services import tts
from services.voix.lecture import LecteurAudio
from services.voix.normalisation import (
    nombre_en_lettres,
    normaliser_pour_la_voix,
    ordinal_en_lettres,
)


AUJOURD_HUI = date(2026, 12, 3)


def voix(texte):
    return normaliser_pour_la_voix(texte, AUJOURD_HUI)


# ---------------------------------------------------------------------------
# Préparation du texte
# ---------------------------------------------------------------------------

class TestNombres(unittest.TestCase):
    def test_entiers(self):
        attendus = {
            0: "zéro", 1: "un", 17: "dix-sept", 21: "vingt-et-un", 71: "soixante-et-onze",
            80: "quatre-vingts", 81: "quatre-vingt-un", 99: "quatre-vingt-dix-neuf",
            100: "cent", 200: "deux-cents", 280: "deux-cent-quatre-vingts",
            1000: "mille", 2026: "deux-mille-vingt-six", 80_000: "quatre-vingt-mille",
            1_500_000: "un-million-cinq-cent-mille", 2_000_000_000: "deux-milliards",
        }

        for nombre, lettres in attendus.items():
            self.assertEqual(nombre_en_lettres(nombre), lettres)

    def test_ordinaux(self):
        self.assertEqual(ordinal_en_lettres(1), "premier")
        self.assertEqual(ordinal_en_lettres(1, feminin=True), "première")
        self.assertEqual(ordinal_en_lettres(5), "cinquième")
        self.assertEqual(ordinal_en_lettres(9), "neuvième")
        self.assertEqual(ordinal_en_lettres(4), "quatrième")
        self.assertEqual(ordinal_en_lettres(21), "vingt-et-unième")
        self.assertEqual(ordinal_en_lettres(80), "quatre-vingtième")

    def test_decimales_et_milliers(self):
        self.assertEqual(voix("0,15"), "zéro virgule quinze")
        self.assertEqual(voix("0,05"), "zéro virgule zéro cinq")
        self.assertEqual(voix("1.5"), "un virgule cinq")
        self.assertEqual(voix("10 000 habitants"), "dix-mille habitants")

    def test_signes(self):
        self.assertEqual(voix("-3 et ~20"), "moins trois et environ vingt")
        self.assertEqual(voix("3 > 2"), "trois supérieur à deux")
        self.assertEqual(voix("x = 5"), "x égale cinq")

    def test_feminin(self):
        self.assertEqual(voix("21 minutes et 21 élèves"), "vingt-et-une minutes et vingt-et-un élèves")
        self.assertEqual(voix("1 min"), "une minute")


class TestHeuresEtDates(unittest.TestCase):
    def test_heures(self):
        self.assertEqual(voix("à 14 h"), "à quatorze heures")
        self.assertEqual(voix("à 14h30"), "à quatorze heures trente")
        self.assertEqual(voix("à 7:05"), "à sept heures cinq")
        self.assertEqual(voix("à 1 h"), "à une heure")
        self.assertEqual(voix("à 21 h"), "à vingt-et-une heures")
        self.assertEqual(voix("à 12 h"), "à midi")

    def test_dates_sans_annee_en_cours(self):
        self.assertEqual(voix("le 2026-12-08"), "le mardi huit décembre")
        self.assertEqual(voix("le 2026-12-08T14:00:00"), "le mardi huit décembre à quatorze heures")
        self.assertEqual(voix("le 01/01/2027"), "le vendredi premier janvier deux-mille-vingt-sept")

    def test_date_impossible_sans_plantage(self):
        texte = voix("le 2026-02-30")

        self.assertNotIn("février", texte)
        self.assertNotIn("2026", texte)


class TestUnites(unittest.TestCase):
    def test_unites_courantes(self):
        self.assertEqual(voix("5 g"), "cinq grammes")
        self.assertEqual(voix("0,3 g"), "zéro virgule trois gramme")
        self.assertEqual(voix("15 µg"), "quinze microgrammes")
        self.assertEqual(voix("600 UI"), "six-cents unités internationales")
        self.assertEqual(voix("40 mA à 5 V"), "quarante milliampères à cinq volts")
        self.assertEqual(voix("0,15 Ω"), "zéro virgule quinze ohm")
        self.assertEqual(voix("87 dB(A)"), "quatre-vingt-sept décibels A")
        self.assertEqual(voix("-3 °C"), "moins trois degrés Celsius")
        self.assertEqual(voix("20 %"), "vingt pour cent")
        self.assertEqual(voix("0,0047 $"), "zéro virgule zéro zéro quarante-sept dollar")

    def test_unites_composees(self):
        self.assertEqual(voix("16 m/s"), "seize mètres par seconde")
        self.assertEqual(voix("800 N/m"), "huit-cents newtons par mètre")
        self.assertEqual(voix("75 mg/j"), "soixante-quinze milligrammes par jour")

    def test_pas_d_unite_dans_un_mot(self):
        self.assertEqual(voix("4 gâteaux"), "quatre gâteaux")
        self.assertEqual(voix("2 mois"), "deux mois")


class TestNettoyage(unittest.TestCase):
    def test_sigles_mots_entiers(self):
        self.assertEqual(tts.nettoyer_texte("Une API RAPIDE"), "Une A P I RAPIDE")

    def test_chaine_complete(self):
        texte = tts.nettoyer_texte(voix("**16 m/s** sans pertes."))

        self.assertEqual(texte, "seize mètres par seconde sans pertes.")


# ---------------------------------------------------------------------------
# Débit
# ---------------------------------------------------------------------------

class TestVitesse(unittest.TestCase):
    def test_plus_court_meme_hauteur(self):
        from services.voix.vitesse import accelerer

        frequence = 24000
        temps = np.arange(frequence * 3) / frequence
        audio = (np.sin(2 * np.pi * 200 * temps) * (0.5 + 0.5 * np.sin(2 * np.pi * 4 * temps))).astype("float32")

        resultat = accelerer(audio, 1.2, frequence)

        self.assertAlmostEqual(len(resultat) / frequence, 2.5, delta=0.02)
        frequences = np.fft.rfftfreq(len(resultat), 1 / frequence)
        hauteur = frequences[np.argmax(np.abs(np.fft.rfft(resultat)))]
        self.assertAlmostEqual(hauteur, 200, delta=2)

    def test_vitesse_normale_inchangee(self):
        from services.voix.vitesse import accelerer

        audio = np.random.default_rng(0).standard_normal(1000).astype("float32")

        np.testing.assert_array_equal(accelerer(audio, 1.0, 24000), audio)


# ---------------------------------------------------------------------------
# Lecture
# ---------------------------------------------------------------------------

class TestLecteur(unittest.TestCase):
    def setUp(self):
        self.lecteur = LecteurAudio(1000)   # blocs de 20 échantillons

    def bloc(self):
        sortie = np.full((self.lecteur.taille_bloc, 1), 9.0, dtype="float32")
        self.lecteur._remplir(sortie, len(sortie), None, None)
        return sortie[:, 0]

    def test_lecture_par_blocs(self):
        self.lecteur.ajouter(np.arange(30, dtype="float32"))

        self.assertTrue(self.lecteur.reste_a_jouer())
        self.assertEqual(list(self.bloc()), list(range(20)))
        self.assertIsNotNone(self.lecteur.instant_debut_son)
        self.assertEqual(list(self.bloc()), list(range(20, 30)) + [0.0] * 10)
        self.assertFalse(self.lecteur.reste_a_jouer())

    def test_coupure_silence_au_bloc_suivant(self):
        self.lecteur.ajouter(np.ones(500, dtype="float32"))
        self.bloc()

        self.lecteur.vider()

        self.assertFalse(self.lecteur.reste_a_jouer())
        self.assertEqual(self.bloc().sum(), 0.0)
        self.assertIsNotNone(self.lecteur.duree_derniere_coupure)

    def test_coupure_en_fondu(self):
        self.lecteur.ajouter(np.ones(500, dtype="float32"))
        self.bloc()

        self.lecteur.vider(duree_fondu=0.04)   # 40 échantillons à 1000 Hz

        premier = self.bloc()
        second = self.bloc()
        self.assertAlmostEqual(premier[0], 1.0, places=2)
        self.assertTrue(all(np.diff(np.concatenate([premier, second])) <= 1e-6))
        self.assertAlmostEqual(second[-1], 0.0, places=2)
        self.assertEqual(self.bloc().sum(), 0.0)
        self.assertFalse(self.lecteur.reste_a_jouer())

    def test_silence_sans_audio(self):
        self.assertEqual(self.bloc().sum(), 0.0)
        self.assertIsNone(self.lecteur.instant_debut_son)


# ---------------------------------------------------------------------------
# File des phrases et coupure
# ---------------------------------------------------------------------------

class FauxMoteur:
    """Produit un morceau toutes les 10 ms ; respecte le signal d'arrêt."""

    frequence = 1000

    def __init__(self, morceaux_par_phrase=5):
        self.morceaux_par_phrase = morceaux_par_phrase
        self.textes = []
        self.arrets = []

    def generer(self, texte, arret, nuit=False):
        self.textes.append(texte)
        self.arrets.append(arret)
        self.nuits = getattr(self, "nuits", []) + [nuit]

        for _ in range(self.morceaux_par_phrase):
            if arret.is_set():
                return
            time.sleep(0.01)
            yield np.ones(20, dtype="float32")


class FauxLecteur(LecteurAudio):
    """Lecteur sans carte son : un fil consomme un bloc toutes les 5 ms."""

    def __init__(self):
        super().__init__(1000)
        self.latence_sortie = 0.0
        self._actif = True
        threading.Thread(target=self._consommer, daemon=True).start()

    def _consommer(self):
        sortie = np.zeros((self.taille_bloc, 1), dtype="float32")

        while self._actif:
            self._remplir(sortie, len(sortie), None, None)
            time.sleep(0.005)

    def arreter(self):
        self._actif = False


def attendre(condition, delai=3.0):
    debut = time.perf_counter()

    while not condition():
        if time.perf_counter() - debut > delai:
            return False
        time.sleep(0.005)

    return True


class TestGestionnaire(unittest.TestCase):
    def setUp(self):
        self.moteur = FauxMoteur()
        self.lecteur = FauxLecteur()
        self.addCleanup(self.lecteur.arreter)
        self.gestionnaire = tts.GestionnaireTTS(self.moteur, self.lecteur)
        self.evenements = []
        self.gestionnaire.callback_debut_lecture = lambda: self.evenements.append("debut")
        self.gestionnaire.callback_fin_lecture = lambda: self.evenements.append("fin")

    def test_phrase_preparee_dite_puis_fin(self):
        self.gestionnaire.envoyer("Rendez-vous à 14 h.")

        self.assertTrue(attendre(lambda: self.evenements == ["debut", "fin"]))
        self.assertEqual(self.moteur.textes, ["Rendez-vous à quatorze heures."])
        self.assertFalse(self.gestionnaire.est_occupe())
        self.assertEqual(len(self.gestionnaire.mesures["premier_son"]), 1)

    def test_coupure(self):
        self.moteur.morceaux_par_phrase = 200
        self.gestionnaire.envoyer("Une longue phrase.")
        self.gestionnaire.envoyer("Une autre phrase en attente.")
        self.assertTrue(attendre(lambda: "debut" in self.evenements))

        self.gestionnaire.interrompre()

        self.assertTrue(self.moteur.arrets[0].is_set())
        self.assertTrue(attendre(lambda: not self.gestionnaire.est_occupe(), 0.5))
        self.assertTrue(attendre(lambda: self.evenements[-1] == "fin"))
        # La phrase en attente n'est jamais générée.
        time.sleep(0.05)
        self.assertEqual(len(self.moteur.textes), 1)
        self.assertTrue(attendre(lambda: self.gestionnaire.mesures["coupure"]))

    def test_suite_de_la_reponse_coupee_ignoree(self):
        self.gestionnaire.interrompre()
        self.gestionnaire.envoyer("Suite de la réponse coupée.")
        time.sleep(0.05)
        self.assertEqual(self.moteur.textes, [])

        self.gestionnaire.nouvelle_reponse()
        self.gestionnaire.envoyer("Nouvelle réponse.")
        self.assertTrue(attendre(lambda: self.moteur.textes == ["Nouvelle réponse."]))

    def test_voix_de_nuit_plus_basse(self):
        recus = []
        self.lecteur.ajouter = lambda audio: recus.append(float(audio.max()))
        self.gestionnaire.est_nuit = lambda: True

        self.gestionnaire.envoyer("Bonne nuit.")

        self.assertTrue(attendre(lambda: len(recus) == self.moteur.morceaux_par_phrase))
        self.assertEqual(self.moteur.nuits, [True])
        import config
        self.assertTrue(all(abs(valeur - config.VOLUME_NUIT) < 1e-6 for valeur in recus))

    def test_sans_moteur(self):
        gestionnaire = tts.GestionnaireTTS()

        gestionnaire.envoyer("Bonjour.")
        gestionnaire.interrompre()

        self.assertFalse(gestionnaire.est_occupe())


if __name__ == "__main__":
    unittest.main()


class TestNuit(unittest.TestCase):
    def test_heures_de_nuit(self):
        from datetime import datetime

        from unittest import mock

        import config
        from core.moment import est_nuit

        self.assertFalse(est_nuit(datetime(2026, 12, 6, 23, 30)))   # désactivée par défaut

        remplacement = mock.patch.object(config, "VOIX_NUIT_ACTIVE", True)
        remplacement.start()
        self.addCleanup(remplacement.stop)

        self.assertTrue(est_nuit(datetime(2026, 12, 6, 23, 30)))
        self.assertTrue(est_nuit(datetime(2026, 12, 6, 3, 0)))
        self.assertFalse(est_nuit(datetime(2026, 12, 6, 7, 0)))
        self.assertFalse(est_nuit(datetime(2026, 12, 6, 18, 0)))

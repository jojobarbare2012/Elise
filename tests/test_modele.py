"""
Tests de la couche d'abstraction du modèle (étape 1.1). Sans réseau, sans
Ollama, sans clé API : les fournisseurs et leurs clients sont simulés.

Depuis la racine du projet :
    python -m unittest tests.test_modele
"""

import json
import shutil
import tempfile
import types
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

import config
from services.modele import anthropic_api, couche, ollama_local
from services.modele.budget import CompteurDepenses, cout_dollars
from services.modele.communs import ErreurModeleIndisponible, TourModele
from services.modele.couche import (
    CoucheModele,
    TEXTE_AUCUN_MODELE,
    TEXTE_COUPURE,
    TEXTE_LIMITE_OUTILS,
    TEXTE_REFUS,
    TEXTE_SECOURS,
    choisir_niveau,
    tronquer_historique,
)
from services.modele.outils import (
    decrire_outil,
    decrire_outils,
    pour_anthropic,
    valider_arguments,
)
from services.modele.prompt import Prompt, contexte_du_moment, lire_prompt
from tests.faux_modele import FauxFournisseur, tour_outil, tour_texte


# ---------------------------------------------------------------------------
# Outils
# ---------------------------------------------------------------------------

def outil_exemple(titre: str, priorite: int, lieu: str | None = None, urgent: bool = False):
    """
    Ajoute quelque chose.

    À utiliser seulement sur demande.

    Args:
        titre: Nom court,
            sur deux lignes.
        priorite:
            Entre 1 et 10.
        lieu: Lieu, si connu.

    Returns:
        Un dictionnaire.
    """


def outil_sans_argument():
    """Liste tout."""


class TestOutils(unittest.TestCase):
    def test_description_et_parametres(self):
        outil = decrire_outil(outil_exemple)

        self.assertEqual(outil["nom"], "outil_exemple")
        self.assertEqual(
            outil["description"],
            "Ajoute quelque chose.\n\nÀ utiliser seulement sur demande."
        )

        proprietes = outil["parametres"]["properties"]
        self.assertEqual(proprietes["titre"], {"type": "string", "description": "Nom court, sur deux lignes."})
        self.assertEqual(proprietes["priorite"], {"type": "integer", "description": "Entre 1 et 10."})
        self.assertEqual(proprietes["lieu"]["type"], "string")
        self.assertEqual(proprietes["urgent"], {"type": "boolean"})

    def test_parametres_avec_valeur_par_defaut_facultatifs(self):
        outil = decrire_outil(outil_exemple)

        self.assertEqual(outil["parametres"]["required"], ["titre", "priorite"])

    def test_sans_argument(self):
        outil = decrire_outil(outil_sans_argument)

        self.assertEqual(outil["parametres"]["properties"], {})
        self.assertEqual(outil["parametres"]["required"], [])

    def test_ordre_stable(self):
        noms = [outil["nom"] for outil in decrire_outils([outil_sans_argument, outil_exemple])]

        self.assertEqual(noms, ["outil_exemple", "outil_sans_argument"])

    def test_format_anthropic(self):
        outil = pour_anthropic([decrire_outil(outil_exemple)])[0]

        self.assertEqual(outil["name"], "outil_exemple")
        self.assertIn("properties", outil["input_schema"])
        self.assertTrue(outil["eager_input_streaming"])

    def test_validation(self):
        outil = decrire_outil(outil_exemple)

        self.assertIsNone(valider_arguments(outil, {"titre": "x", "priorite": 3}))
        self.assertIsNone(valider_arguments(outil, {"titre": "x", "priorite": 3, "lieu": None}))
        self.assertIn("manquant", valider_arguments(outil, {"titre": "x"}))
        self.assertIn("mauvais type", valider_arguments(outil, {"titre": "x", "priorite": "3"}))
        self.assertIn("mauvais type", valider_arguments(outil, {"titre": "x", "priorite": True}))
        self.assertIn("inconnu", valider_arguments(outil, {"titre": "x", "priorite": 3, "autre": 1}))
        self.assertIn("illisibles", valider_arguments(outil, "titre=x"))

    def test_outils_d_elise(self):
        from modules.calendrier import outil_ajouter_evenement

        outil = decrire_outil(outil_ajouter_evenement)

        self.assertEqual(outil["parametres"]["required"], ["titre", "debut"])
        self.assertIn("ISO 8601", outil["parametres"]["properties"]["debut"]["description"])


# ---------------------------------------------------------------------------
# Prompt
# ---------------------------------------------------------------------------

class TestPrompt(unittest.TestCase):
    def test_prompt_valide_lu_dans_le_fichier(self):
        prompt = lire_prompt()

        self.assertTrue(prompt.systeme.startswith("Tu es Élise"))
        self.assertIn("=== EXEMPLES ===", prompt.systeme)
        self.assertNotIn("(nouveau)", prompt.systeme)
        self.assertNotIn("Nous sommes le", prompt.systeme)
        self.assertTrue(prompt.secours.startswith("=== MODE SECOURS ==="))

    def test_contexte_du_moment(self):
        moment = datetime(2026, 12, 1, 18, 30, 12)

        self.assertEqual(
            contexte_du_moment(moment),
            "Nous sommes le mardi 2026-12-01, 18:30."
        )
        self.assertIn("Mode muet actif", contexte_du_moment(moment, muet=True))
        self.assertIn("Il fait nuit", contexte_du_moment(moment, nuit=True))


# ---------------------------------------------------------------------------
# Budget
# ---------------------------------------------------------------------------

class Temporaire(unittest.TestCase):
    def setUp(self):
        self.dossier = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dossier, ignore_errors=True)
        self.moment = datetime(2026, 12, 3, 10, 0)
        self.compteur = CompteurDepenses(
            self.dossier / "depenses.json",
            horloge=lambda: self.moment
        )


class TestBudget(Temporaire):
    def test_cout_haiku(self):
        usage = {
            "input_tokens": 1_000_000,
            "output_tokens": 1_000_000,
            "cache_read_input_tokens": 1_000_000,
            "cache_creation_input_tokens": 1_000_000,
        }

        self.assertAlmostEqual(cout_dollars("claude-haiku-5-5", usage), 0.10 + 0.50 + 0.01 + 0.125)

    def test_modele_inconnu_gratuit(self):
        self.assertEqual(cout_dollars("inconnu", {"input_tokens": 10}), 0.0)

    def test_depense_persistante(self):
        self.compteur.ajouter("claude-haiku-5-5", {"output_tokens": 2_000_000})

        autre = CompteurDepenses(self.dossier / "depenses.json", horloge=lambda: self.moment)
        etat = autre.etat()

        self.assertAlmostEqual(etat["depense_euros"], 1.0 * config.EUROS_PAR_DOLLAR)
        self.assertEqual(etat["appels"], 1)
        self.assertEqual(etat["mois"], "2026-12")

    def test_alerte_une_seule_fois(self):
        # 16 $ = 80 % de 20 €, au taux de config.
        usage = {"output_tokens": int(16 / 0.50 * 1_000_000 / config.EUROS_PAR_DOLLAR)}

        _, alerte = self.compteur.ajouter("claude-haiku-5-5", usage)
        self.assertTrue(alerte)

        _, alerte = self.compteur.ajouter("claude-haiku-5-5", {"output_tokens": 10})
        self.assertFalse(alerte)
        self.assertFalse(self.compteur.plafond_atteint())

    def test_plafond_et_nouveau_mois(self):
        usage = {"output_tokens": int(20 / 0.50 * 1_000_000 / config.EUROS_PAR_DOLLAR) + 10}
        self.compteur.ajouter("claude-haiku-5-5", usage)

        self.assertTrue(self.compteur.plafond_atteint())

        self.moment = datetime(2027, 1, 1, 0, 5)
        self.assertFalse(self.compteur.plafond_atteint())

    def test_fichier_illisible_sans_plantage(self):
        (self.dossier / "depenses.json").write_text("{pas du json", encoding="utf-8")

        self.assertFalse(self.compteur.plafond_atteint())
        self.compteur.ajouter("claude-haiku-5-5", {"output_tokens": 10})
        self.assertEqual(self.compteur.etat()["appels"], 1)

    def test_aucun_contenu_dans_le_fichier(self):
        self.compteur.ajouter("claude-haiku-5-5", {"output_tokens": 10})
        donnees = json.loads((self.dossier / "depenses.json").read_text(encoding="utf-8"))

        self.assertEqual(set(donnees["2026-12"]), {"dollars", "appels", "alerte_envoyee"})


# ---------------------------------------------------------------------------
# Historique et choix du modèle
# ---------------------------------------------------------------------------

def echange(numero):
    return [
        {"role": "user", "content": f"message {numero}"},
        {"role": "assistant", "content": f"réponse {numero}"},
    ]


class TestHistorique(unittest.TestCase):
    def test_rien_sous_le_maximum(self):
        historique = sum((echange(n) for n in range(5)), [])

        self.assertEqual(tronquer_historique(historique, maximum=5, gardes=3), 0)
        self.assertEqual(len(historique), 10)

    def test_coupe_par_paquet_au_debut_d_un_message(self):
        historique = sum((echange(n) for n in range(6)), [])
        historique.insert(3, {"role": "assistant", "content": "confirmation mémoire"})

        retires = tronquer_historique(historique, maximum=5, gardes=3)

        self.assertEqual(retires, 7)
        self.assertEqual(historique[0], {"role": "user", "content": "message 3"})
        self.assertEqual(len(historique), 6)

        # Le paquet suivant ne coupe qu'au-delà du maximum : le début reste stable.
        historique += echange(6)
        self.assertEqual(tronquer_historique(historique, maximum=5, gardes=3), 0)

    def test_choix_du_niveau(self):
        self.assertEqual(choisir_niveau("Quelle heure est-il ?"), "conversation")
        self.assertEqual(choisir_niveau("Réfléchis bien : combien d'ohms ?"), "complexe")
        self.assertEqual(choisir_niveau("UTILISE SONNET pour ça"), "complexe")


# ---------------------------------------------------------------------------
# Couche
# ---------------------------------------------------------------------------

def outil_ajouter(titre: str):
    """Ajoute un élément.

    Args:
        titre: Titre.
    """


PROMPT_TEST = Prompt(systeme="SYSTÈME", secours="=== MODE SECOURS ===")
MOMENT = datetime(2026, 12, 1, 18, 30)


class AvecCouche(Temporaire):
    def setUp(self):
        super().setUp()
        self.conversation = FauxFournisseur(nom="haiku")
        self.complexe = FauxFournisseur(nom="sonnet")
        self.secours = FauxFournisseur(nom="secours")
        self.executes = []
        self.textes = []
        self.fins = 0
        self.evenements = []
        self.couche = self.creer_couche()

    def creer_couche(self):
        def executer(nom, arguments):
            self.executes.append((nom, arguments))
            return {"succes": True, "nom": nom}

        couche_modele = CoucheModele(
            decrire_outils([outil_ajouter]),
            executer,
            conversation=self.conversation,
            complexe=self.complexe,
            secours=self.secours,
            compteur=self.compteur,
            prompt=PROMPT_TEST,
            horloge=lambda: MOMENT,
        )
        couche_modele.abonner(self.evenements.append)
        return couche_modele

    def repondre(self, message="bonjour", historique=None, memoire=None):
        def fin():
            self.fins += 1

        return self.couche.repondre(
            historique or [],
            message,
            contexte_memoire=memoire,
            sur_texte=self.textes.append,
            sur_fin_appel=fin,
        )


class TestCouche(AvecCouche):
    def test_reponse_simple(self):
        self.conversation.tours.append(tour_texte("Salut."))

        reponse = self.repondre(memoire="[Mémoire] allergie")

        self.assertEqual(reponse.texte, "Salut.")
        self.assertEqual(reponse.nouveaux_messages, [
            {"role": "user", "content": "bonjour"},
            {"role": "assistant", "content": "Salut."},
        ])
        self.assertIsNone(reponse.secours)

        requete = self.conversation.requetes[0]
        self.assertEqual(requete["systeme"], "SYSTÈME")
        self.assertEqual(requete["message"], "bonjour\n\n[Mémoire] allergie")
        self.assertEqual(requete["contexte"], "Nous sommes le mardi 2026-12-01, 18:30.")
        self.assertEqual(self.textes, ["Salut."])
        self.assertEqual(self.evenements[-1]["type"], "budget")

    def test_boucle_d_outils(self):
        self.conversation.tours += [
            tour_outil("outil_ajouter", {"titre": "dentiste"}, texte="Je l'ajoute."),
            tour_texte("C'est fait."),
        ]

        reponse = self.repondre()

        self.assertEqual(self.executes, [("outil_ajouter", {"titre": "dentiste"})])
        self.assertEqual(reponse.texte, "Je l'ajoute. C'est fait.")
        self.assertEqual(self.textes, ["Je l'ajoute.", " C'est fait."])
        # La voix dit « Je l'ajoute. » avant que l'outil tourne.
        self.assertEqual(self.fins, 2)

        roles = [message["role"] for message in reponse.nouveaux_messages]
        self.assertEqual(roles, ["user", "assistant", "outil", "assistant"])
        self.assertEqual(reponse.nouveaux_messages[1]["appels"][0]["nom"], "outil_ajouter")
        self.assertEqual(
            json.loads(reponse.nouveaux_messages[2]["contenu"]),
            {"succes": True, "nom": "outil_ajouter"}
        )

        # La mémoire reste dans le message pendant toute la réponse.
        self.assertEqual(self.conversation.requetes[1]["message"], "bonjour")
        self.assertEqual(len(self.conversation.requetes[1]["resultats"]), 1)

    def test_arguments_invalides_non_executes(self):
        self.conversation.tours += [
            tour_outil("outil_ajouter", {"titre": 3}),
            tour_texte("Raté."),
        ]

        reponse = self.repondre()

        self.assertEqual(self.executes, [])
        self.assertTrue(reponse.nouveaux_messages[2]["erreur"])
        self.assertIn("mauvais type", reponse.nouveaux_messages[2]["contenu"])

    def test_outil_inconnu(self):
        self.conversation.tours += [tour_outil("outil_supprimer_tout"), tour_texte("Non.")]

        reponse = self.repondre()

        self.assertEqual(self.executes, [])
        self.assertIn("outil inconnu", reponse.nouveaux_messages[2]["contenu"])

    def test_limite_de_tours(self):
        self.conversation.tours += [
            tour_outil("outil_ajouter", {"titre": str(n)}, identifiant=f"a{n}")
            for n in range(couche.MAX_TOURS_OUTILS + 1)
        ]

        reponse = self.repondre()

        self.assertEqual(len(self.executes), couche.MAX_TOURS_OUTILS)
        self.assertTrue(reponse.texte.endswith(TEXTE_LIMITE_OUTILS))
        # Le dernier appel, non exécuté, n'est pas gardé dans l'historique.
        self.assertNotIn("appels", reponse.nouveaux_messages[-2])

    def test_refus(self):
        self.conversation.tours.append(TourModele(texte="", arret="refus", detail_refus="cyber"))

        self.assertEqual(self.repondre().texte, TEXTE_REFUS)

    def test_reponse_coupee_outils_non_executes(self):
        tour = tour_outil("outil_ajouter", {"titre": "x"})
        tour.arret = "limite"
        self.conversation.tours.append(tour)

        self.repondre()

        self.assertEqual(self.executes, [])

    def test_sonnet_sur_demande(self):
        self.complexe.tours.append(tour_texte("Voilà."))

        self.repondre("Réfléchis bien à ça.")

        self.assertEqual(len(self.complexe.requetes), 1)
        self.assertEqual(self.conversation.requetes, [])


class TestAnnulation(AvecCouche):
    def test_reponse_coupee_en_cours(self):
        from services.modele.couche import MARQUE_COUPEE
        from tests.faux_modele import ReponseLongue
        import threading

        longue = ReponseLongue("Alors, un pont en H")
        self.conversation.tours.append(longue)
        resultat = {}

        fil = threading.Thread(target=lambda: resultat.update(r=self.repondre()))
        fil.start()
        self.assertTrue(longue.commencee.wait(2))

        self.couche.annuler()
        fil.join(2)

        reponse = resultat["r"]
        self.assertTrue(reponse.annulee)
        self.assertEqual(reponse.texte, "Alors, un pont en H")
        self.assertEqual(
            reponse.nouveaux_messages[-1]["content"],
            "Alors, un pont en H " + MARQUE_COUPEE
        )
        self.assertEqual(self.secours.requetes, [])

    def test_pas_de_nouvel_appel_apres_une_coupure_pendant_un_outil(self):
        def executer(nom, arguments):
            self.couche.annuler()   # coupée pendant l'outil
            return {"succes": True}

        self.couche.executer_outil = executer
        self.conversation.tours += [tour_outil("outil_ajouter", {"titre": "x"}), tour_texte("Fait.")]

        reponse = self.repondre()

        self.assertTrue(reponse.annulee)
        self.assertEqual(len(self.conversation.requetes), 1)

    def test_reponse_coupee_payante_comptee(self):
        from tests.faux_modele import ReponseLongue
        import threading

        longue = ReponseLongue("Alors")
        payant = FauxFournisseur([longue], payant=True,
                                 usage={"output_tokens": 2_000_000}, nom="claude-haiku-5-5")
        couche_modele = CoucheModele(
            [], lambda nom, arguments: None,
            conversation=payant, complexe=payant, secours=FauxFournisseur(),
            compteur=self.compteur, prompt=PROMPT_TEST, horloge=lambda: MOMENT,
        )
        resultat = {}
        fil = threading.Thread(target=lambda: resultat.update(r=couche_modele.repondre([], "m")))
        fil.start()
        self.assertTrue(longue.commencee.wait(2))
        couche_modele.annuler()
        fil.join(2)

        self.assertTrue(resultat["r"].annulee)
        self.assertAlmostEqual(resultat["r"].cout_dollars, 1.0)

    def test_annulation_oubliee_apres_la_reponse(self):
        self.conversation.tours += [tour_texte("Un."), tour_texte("Deux.")]
        self.couche.annuler()
        self.repondre()

        # La réponse suivante n'est pas coupée.
        self.couche.nouvelle_reponse()
        self.assertFalse(self.repondre().annulee)


class TestCacheChaud(AvecCouche):
    def test_prechauffage(self):
        appels = []

        class FauxAvecCache(FauxFournisseur):
            def prechauffer(self, systeme, outils):
                appels.append((systeme, outils))
                return {"cache_creation_input_tokens": 1_000_000}

        self.couche.fournisseurs["conversation"] = FauxAvecCache(payant=True, nom="claude-haiku-5-5")

        self.assertTrue(self.couche.prechauffer())
        self.assertEqual(appels[0][0], "SYSTÈME")
        self.assertEqual(appels[0][1], self.couche.outils_anthropic)
        self.assertAlmostEqual(self.compteur.etat()["depense_euros"], 0.125 * config.EUROS_PAR_DOLLAR)

    def test_pas_de_prechauffage_sans_api(self):
        self.assertFalse(self.couche.prechauffer())

    def test_quand_rafraichir(self):
        self.couche.dernier_appel_api = 1000.0
        self.couche.derniere_activite = 1000.0

        self.assertFalse(self.couche.doit_rafraichir_cache(1000.0 + 100))
        self.assertTrue(self.couche.doit_rafraichir_cache(1000.0 + 270))
        # Plus servi depuis plus de deux heures : on laisse expirer.
        self.assertFalse(self.couche.doit_rafraichir_cache(1000.0 + 3 * 3600))

    def test_nuit_desactivee_par_defaut(self):
        self.couche.horloge = lambda: datetime(2026, 12, 1, 23, 30)
        self.conversation.tours.append(tour_texte("Oui."))

        self.repondre()

        self.assertNotIn("Il fait nuit", self.conversation.requetes[0]["contexte"])

    @mock.patch.object(config, "VOIX_NUIT_ACTIVE", True)
    def test_nuit_et_muet_dans_le_contexte(self):
        self.couche.horloge = lambda: datetime(2026, 12, 1, 23, 30)
        self.couche.mode_muet = True
        self.conversation.tours.append(tour_texte("Oui."))

        self.repondre()

        contexte = self.conversation.requetes[0]["contexte"]
        self.assertIn("Il fait nuit", contexte)
        self.assertIn("Mode muet actif", contexte)


class TestSecours(AvecCouche):
    def test_api_injoignable(self):
        self.conversation.tours += [ErreurModeleIndisponible("APIConnectionError"), tour_texte("OK.")]
        self.secours.tours += [tour_texte("Réponse locale."), tour_texte("Encore local.")]

        reponse = self.repondre()

        self.assertEqual(reponse.secours, "connexion")
        self.assertEqual(reponse.texte, TEXTE_SECOURS["connexion"] + " Réponse locale.")
        self.assertEqual(
            self.secours.requetes[0]["systeme"],
            "SYSTÈME\n\n=== MODE SECOURS ==="
        )

        # Toujours en panne : on ne le répète pas.
        self.conversation.tours.insert(0, ErreurModeleIndisponible("APIConnectionError"))
        self.assertEqual(self.repondre().texte, "Encore local.")

        # L'API revient : plus de secours.
        reponse = self.repondre()
        self.assertEqual(reponse.texte, "OK.")
        self.assertIsNone(self.couche.motif_secours)

    def test_coupure_apres_une_action_pas_de_secours(self):
        self.conversation.tours += [
            tour_outil("outil_ajouter", {"titre": "x"}),
            ErreurModeleIndisponible("APIConnectionError"),
        ]

        reponse = self.repondre()

        self.assertEqual(len(self.executes), 1)
        self.assertEqual(self.secours.requetes, [])
        self.assertTrue(reponse.texte.endswith(TEXTE_COUPURE))

    def test_aucun_modele(self):
        self.conversation.tours.append(ErreurModeleIndisponible("APIConnectionError"))
        self.secours.tours.append(ErreurModeleIndisponible("Ollama : ConnectError"))

        # Pas d'annonce du secours puisqu'il ne répond pas non plus.
        self.assertEqual(self.repondre().texte, TEXTE_AUCUN_MODELE)
        self.assertIsNone(self.couche.motif_secours)

    def test_annonce_avant_le_premier_mot_du_secours(self):
        self.conversation.tours.append(ErreurModeleIndisponible("APIConnectionError"))
        self.secours.tours += [tour_outil("outil_ajouter", {"titre": "x"}), tour_texte("Ajouté.")]

        reponse = self.repondre()

        self.assertEqual(self.textes, [TEXTE_SECOURS["connexion"], " Ajouté."])
        self.assertEqual(reponse.nouveaux_messages[1]["content"], TEXTE_SECOURS["connexion"])

    def test_plafond_atteint(self):
        usage = {"output_tokens": int(20 / 0.50 * 1_000_000 / config.EUROS_PAR_DOLLAR) + 10}
        self.compteur.ajouter("claude-haiku-5-5", usage)
        self.secours.tours.append(tour_texte("Local."))

        reponse = self.repondre()

        self.assertEqual(self.conversation.requetes, [])
        self.assertEqual(reponse.secours, "budget")
        self.assertTrue(reponse.texte.startswith(TEXTE_SECOURS["budget"]))
        self.assertTrue(self.evenements[-1]["plafond_atteint"])


class TestDepenses(Temporaire):
    def test_alerte_dite_une_fois(self):
        presque = int(15.9 / 0.50 * 1_000_000 / config.EUROS_PAR_DOLLAR)
        self.compteur.ajouter("claude-haiku-5-5", {"output_tokens": presque})

        payant = FauxFournisseur(
            [tour_texte("Un."), tour_texte("Deux.")],
            payant=True,
            usage={"output_tokens": 400_000},
            nom="claude-haiku-5-5",
        )
        couche_modele = CoucheModele(
            [], lambda nom, arguments: None,
            conversation=payant, complexe=payant, secours=FauxFournisseur(),
            compteur=self.compteur, prompt=PROMPT_TEST, horloge=lambda: MOMENT,
        )

        premiere = couche_modele.repondre([], "a")
        seconde = couche_modele.repondre([], "b")

        self.assertIn("80 % du budget", premiere.texte)
        self.assertNotIn("budget", seconde.texte)
        self.assertAlmostEqual(premiere.cout_dollars, 0.2)


# ---------------------------------------------------------------------------
# Fournisseur Anthropic (client simulé)
# ---------------------------------------------------------------------------

def bloc(**champs):
    return types.SimpleNamespace(**champs)


class FauxFlux:
    def __init__(self, evenements, final, erreur=None):
        self.evenements = evenements
        self.final = final
        self.erreur = erreur

    def __enter__(self):
        return self

    def __exit__(self, *arguments):
        return False

    def __iter__(self):
        for evenement in self.evenements:
            yield evenement

        if self.erreur:
            raise self.erreur

    def get_final_message(self):
        return self.final


def message_final(contenu, stop_reason="end_turn"):
    usage = mock.Mock()
    usage.model_dump.return_value = {"input_tokens": 10, "output_tokens": 5}

    return types.SimpleNamespace(
        content=contenu,
        stop_reason=stop_reason,
        model="claude-haiku-5-5",
        usage=usage,
        stop_details=None,
    )


class FauxClient:
    def __init__(self, flux):
        self.flux = list(flux)
        self.parametres = []
        self.messages = types.SimpleNamespace(stream=self._stream)
        self.beta = types.SimpleNamespace(messages=types.SimpleNamespace(stream=self._stream_beta))
        self.beta_utilise = False

    def _stream(self, **parametres):
        self.parametres.append(parametres)
        flux = self.flux.pop(0)

        if isinstance(flux, Exception):
            raise flux

        return flux

    def _stream_beta(self, **parametres):
        self.beta_utilise = True
        return self._stream(**parametres)


def erreur_http(statut):
    import anthropic
    import httpx2

    requete = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    reponse = httpx2.Response(statut, request=requete)
    return anthropic.APIStatusError(f"erreur {statut}", response=reponse, body=None)


HISTORIQUE_AVEC_OUTIL = [
    {"role": "user", "content": "ajoute dentiste"},
    {"role": "assistant", "content": "", "appels": [
        {"id": "t1", "nom": "outil_ajouter", "arguments": {"titre": "dentiste"}},
        {"id": "t2", "nom": "outil_ajouter", "arguments": {"titre": "garage"}},
    ]},
    {"role": "outil", "id": "t1", "nom": "outil_ajouter", "contenu": "{}"},
    {"role": "outil", "id": "t2", "nom": "outil_ajouter", "contenu": "{}", "erreur": True},
    {"role": "assistant", "content": "C'est fait."},
]


class TestAnthropic(unittest.TestCase):
    def test_conversion_appels_et_resultats(self):
        messages = anthropic_api.convertir_historique(HISTORIQUE_AVEC_OUTIL)

        self.assertEqual([message["role"] for message in messages], ["user", "assistant", "user", "assistant"])
        self.assertEqual([b["type"] for b in messages[1]["content"]], ["tool_use", "tool_use"])
        self.assertEqual([b["tool_use_id"] for b in messages[2]["content"]], ["t1", "t2"])
        self.assertTrue(messages[2]["content"][1]["is_error"])

    def test_conversion_retire_les_orphelins(self):
        historique = [
            {"role": "assistant", "content": "Confirmation mémoire ?"},
            {"role": "user", "content": "salut"},
            {"role": "assistant", "content": "", "appels": [
                {"id": "sans_resultat", "nom": "x", "arguments": {}},
            ]},
            {"role": "assistant", "content": "Je n'ai pas réussi."},
            {"role": "outil", "id": "sans_appel", "nom": "x", "contenu": "{}"},
        ]

        messages = anthropic_api.convertir_historique(historique)

        self.assertEqual(messages[0]["role"], "user")
        types_blocs = [b["type"] for message in messages for b in message["content"]]
        self.assertNotIn("tool_use", types_blocs)
        self.assertNotIn("tool_result", types_blocs)

    def test_requete_cache_et_contexte_en_fin(self):
        fournisseur = anthropic_api.FournisseurAnthropic("claude-haiku-5-5", "low")
        etat = fournisseur.nouvelle_conversation(
            "SYSTÈME", HISTORIQUE_AVEC_OUTIL, "et demain ?", "Nous sommes...", []
        )

        self.assertEqual(etat["systeme"][0]["cache_control"], {"type": "ephemeral"})
        self.assertEqual(etat["messages"][-3]["content"][-1]["cache_control"], {"type": "ephemeral"})
        self.assertEqual(etat["messages"][-2]["content"][0]["text"], "et demain ?")
        self.assertEqual(etat["messages"][-1], {"role": "system", "content": "Nous sommes..."})

    def test_appel_texte_et_parametres(self):
        final = message_final([bloc(type="thinking"), bloc(type="text", text="Salut.")])
        client = FauxClient([FauxFlux([bloc(type="text", text="Salut.")], final)])
        fournisseur = anthropic_api.FournisseurAnthropic("claude-haiku-5-5", "low", client=client)
        etat = fournisseur.nouvelle_conversation("S", [], "bonjour", "C", [])
        textes = []

        tour = fournisseur.appeler(etat, textes.append)

        self.assertEqual(tour.texte, "Salut.")
        self.assertEqual(tour.arret, "fin")
        self.assertEqual(tour.usage, {"input_tokens": 10, "output_tokens": 5})
        self.assertEqual(textes, ["Salut."])

        parametres = client.parametres[0]
        self.assertEqual(parametres["thinking"], {"type": "adaptive"})
        self.assertEqual(parametres["output_config"], {"effort": "low"})
        self.assertEqual(parametres["cache_control"], {"type": "ephemeral"})
        self.assertFalse(client.beta_utilise)

    def test_appel_outil_puis_resultats(self):
        contenu = [bloc(type="thinking"), bloc(type="tool_use", id="t9", name="outil_ajouter", input={"titre": "x"})]
        client = FauxClient([FauxFlux([], message_final(contenu, "tool_use"))])
        fournisseur = anthropic_api.FournisseurAnthropic("claude-haiku-5-5", "low", client=client)
        etat = fournisseur.nouvelle_conversation("S", [], "bonjour", "C", [])

        tour = fournisseur.appeler(etat, lambda morceau: None)
        fournisseur.ajouter_resultats(etat, tour, [(tour.appels[0], "{}", False)])

        self.assertEqual(tour.arret, "outils")
        # La réflexion repart telle quelle avec les résultats.
        self.assertIs(etat["messages"][-2]["content"], contenu)
        self.assertEqual(etat["messages"][-1]["content"][0]["tool_use_id"], "t9")

    def test_json_illisible_relance(self):
        final = message_final([bloc(type="text", text="OK")])
        client = FauxClient([
            FauxFlux([], None, erreur=ValueError("json")),
            FauxFlux([], final),
        ])
        fournisseur = anthropic_api.FournisseurAnthropic("claude-haiku-5-5", "low", client=client)

        tour = fournisseur.appeler(fournisseur.nouvelle_conversation("S", [], "m", "C", []), lambda m: None)

        self.assertEqual(tour.texte, "OK")
        self.assertEqual(len(client.parametres), 2)

    def appeler(self, client, textes=None):
        fournisseur = anthropic_api.FournisseurAnthropic("claude-haiku-5-5", "low", client=client)
        etat = fournisseur.nouvelle_conversation("S", [], "m", "C", [])
        return fournisseur.appeler(etat, (textes if textes is not None else []).append)

    def test_erreurs_vers_secours_sans_nouvel_essai(self):
        import anthropic

        for erreur in (
                anthropic.APIConnectionError(request=mock.Mock()),
                anthropic.APITimeoutError(request=mock.Mock()),
                TypeError("Could not resolve authentication method"),
                erreur_http(401),
                erreur_http(400),
        ):
            client = FauxClient([erreur, FauxFlux([], message_final([bloc(type="text", text="OK")]))])

            with self.assertRaises(ErreurModeleIndisponible):
                self.appeler(client)

            # Réseau coupé : aucune nouvelle tentative, le secours répond vite.
            self.assertEqual(len(client.parametres), 1, erreur)

    def test_erreur_passagere_reessayee_une_fois(self):
        final = message_final([bloc(type="text", text="OK")])

        # Seul le time de ce module est remplacé (d'autres fils dorment aussi).
        with mock.patch.object(anthropic_api, "time") as faux_time:
            client = FauxClient([erreur_http(529), FauxFlux([], final)])
            self.assertEqual(self.appeler(client).texte, "OK")
            faux_time.sleep.assert_called_once_with(anthropic_api.DELAI_NOUVEL_ESSAI)

            client = FauxClient([erreur_http(529), erreur_http(500), FauxFlux([], final)])
            with self.assertRaises(ErreurModeleIndisponible):
                self.appeler(client)
            self.assertEqual(len(client.parametres), 2)

    def test_pas_de_nouvel_essai_apres_un_debut_de_texte(self):
        final = message_final([bloc(type="text", text="OK")])
        client = FauxClient([
            FauxFlux([bloc(type="text", text="Je ")], None, erreur=erreur_http(529)),
            FauxFlux([], final),
        ])

        with mock.patch.object(anthropic_api, "time"):
            with self.assertRaises(ErreurModeleIndisponible):
                self.appeler(client)

        self.assertEqual(len(client.parametres), 1)

    def test_reponse_coupee_comptee(self):
        import threading

        usage = mock.Mock()
        usage.model_dump.return_value = {"input_tokens": 100, "cache_read_input_tokens": 3000, "output_tokens": 1}
        debut = bloc(type="message_start", message=bloc(usage=usage))
        arret = threading.Event()

        class FluxCoupe(FauxFlux):
            def __iter__(self):
                yield debut
                yield bloc(type="text", text="x" * 35)
                arret.set()
                yield bloc(type="text", text="jamais lu")

        client = FauxClient([FluxCoupe([], None)])
        fournisseur = anthropic_api.FournisseurAnthropic("claude-haiku-5-5", "low", client=client)
        etat = fournisseur.nouvelle_conversation("S", [], "m", "C", [])

        tour = fournisseur.appeler(etat, lambda m: None, arret=arret)

        self.assertEqual(tour.arret, "annule")
        self.assertEqual(tour.texte, "x" * 35)
        self.assertEqual(tour.usage["input_tokens"], 100)
        self.assertEqual(tour.usage["cache_read_input_tokens"], 3000)
        self.assertEqual(tour.usage["output_tokens"], 10)

    def test_sonnet_avec_repli_serveur(self):
        client = FauxClient([FauxFlux([], message_final([bloc(type="text", text="OK")]))])
        fournisseur = anthropic_api.FournisseurAnthropic(
            "claude-sonnet-5-5", "medium", replis=True, client=client
        )

        fournisseur.appeler(fournisseur.nouvelle_conversation("S", [], "m", "C", []), lambda m: None)

        self.assertTrue(client.beta_utilise)
        self.assertEqual(client.parametres[0]["fallbacks"], "default")


# ---------------------------------------------------------------------------
# Fournisseur Ollama (client simulé)
# ---------------------------------------------------------------------------

def morceau_ollama(contenu="", appels=None):
    return types.SimpleNamespace(
        message=types.SimpleNamespace(content=contenu, tool_calls=appels)
    )


class TestOllama(unittest.TestCase):
    def test_taille_de_contexte_et_appels(self):
        appel = types.SimpleNamespace(
            function=types.SimpleNamespace(name="outil_ajouter", arguments={"titre": "x"})
        )
        client = mock.Mock()
        client.chat.side_effect = [
            iter([morceau_ollama("Je "), morceau_ollama("regarde.", [appel])]),
            iter([morceau_ollama("Fait.")]),
        ]
        fournisseur = ollama_local.FournisseurOllama(client=client)
        etat = fournisseur.nouvelle_conversation("S", HISTORIQUE_AVEC_OUTIL, "m", "C", [])
        textes = []

        tour = fournisseur.appeler(etat, textes.append)
        fournisseur.ajouter_resultats(etat, tour, [(tour.appels[0], "{}", False)])
        fournisseur.appeler(etat, textes.append)

        self.assertEqual(textes, ["Je ", "regarde.", "Fait."])
        self.assertEqual(tour.arret, "outils")
        self.assertTrue(tour.appels[0].id.startswith("secours_"))

        for appel_chat in client.chat.call_args_list:
            self.assertEqual(appel_chat.kwargs["options"]["num_ctx"], config.TAILLE_CONTEXTE_SECOURS)
            self.assertEqual(appel_chat.kwargs["model"], config.MODELE_SECOURS)

        # La liste est complétée au fil de la réponse : on lit son début.
        messages = client.chat.call_args_list[0].kwargs["messages"]
        self.assertEqual(messages[0], {"role": "system", "content": "S\n\nC"})
        self.assertEqual(
            [m["role"] for m in messages[1:7]],
            ["user", "assistant", "tool", "tool", "assistant", "user"]
        )
        self.assertEqual(messages[6]["content"], "m")

    def test_ollama_absent(self):
        client = mock.Mock()
        client.chat.side_effect = ConnectionError("refusé")
        fournisseur = ollama_local.FournisseurOllama(client=client)

        with self.assertRaises(ErreurModeleIndisponible):
            fournisseur.appeler(fournisseur.nouvelle_conversation("S", [], "m", "C", []), lambda m: None)


if __name__ == "__main__":
    unittest.main()

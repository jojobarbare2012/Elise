"""
Tests de la protection du serveur web : seule la page d'Élise est acceptée.

Depuis la racine du projet :
    python -m unittest tests.test_protection
"""

import asyncio
import unittest
from unittest import mock

import config
from interfaces.protection import Protection, motif_refus

HOTE = f"127.0.0.1:{config.PORT_WEB}"
ORIGINE = f"http://{HOTE}"


class TestMotifRefus(unittest.TestCase):
    def refus(self, methode="GET", chemin="/etat", **entetes):
        return motif_refus(methode, chemin, {
            "host": HOTE, **{nom.replace("_", "-"): valeur for nom, valeur in entetes.items()}
        })

    def test_la_page_d_elise(self):
        self.assertIsNone(self.refus(sec_fetch_site="same-origin"))
        self.assertIsNone(self.refus("POST", "/vocal/activer", origin=ORIGINE, sec_fetch_site="same-origin"))
        self.assertIsNone(self.refus(chemin="/", sec_fetch_site="none", sec_fetch_mode="navigate"))

    def test_le_lanceur_sans_navigateur(self):
        self.assertIsNone(self.refus(chemin="/health"))

    def test_ouverture_depuis_l_ecran_de_demarrage(self):
        self.assertIsNone(self.refus(chemin="/", sec_fetch_site="cross-site", sec_fetch_mode="navigate"))
        # Seulement la page : pas une donnée, ni une commande.
        self.assertIsNotNone(self.refus(chemin="/etat", sec_fetch_site="cross-site", sec_fetch_mode="navigate"))
        self.assertIsNotNone(self.refus("POST", "/", sec_fetch_site="cross-site", sec_fetch_mode="navigate"))

    def test_autre_site(self):
        self.assertIsNotNone(self.refus("POST", "/vocal/activer", origin="https://exemple.fr"))
        self.assertIsNotNone(self.refus(chemin="/ws", origin="https://exemple.fr"))
        self.assertIsNotNone(self.refus(chemin="/ws", origin="null"))
        self.assertIsNotNone(self.refus(sec_fetch_site="cross-site", sec_fetch_mode="no-cors"))
        # Un autre programme sur la même machine.
        self.assertIsNotNone(self.refus("POST", origin="http://127.0.0.1:5174"))

    def test_nom_de_domaine_piege(self):
        for hote in ("exemple.fr:8000", "exemple.fr", "127.0.0.1", ""):
            self.assertIsNotNone(motif_refus("GET", "/etat", {"host": hote}), hote)
        self.assertIsNotNone(motif_refus("GET", "/etat", {}))


class TestIntergiciel(unittest.TestCase):
    def demander(self, type_demande, entetes):
        recus, appels = [], []

        async def application(scope, receive, send):
            appels.append(scope["type"])
            await send({"type": "http.response.start", "status": 200, "headers": [(b"cache-control", b"public")]})
            await send({"type": "http.response.body", "body": b"ok"})

        async def envoyer(message):
            recus.append(message)

        scope = {"type": type_demande, "method": "GET", "path": "/etat", "headers": entetes}

        with mock.patch("builtins.print"):
            asyncio.run(Protection(application)(scope, None, envoyer))

        return recus, appels

    def test_entetes_ajoutes(self):
        recus, _ = self.demander("http", [(b"host", HOTE.encode())])
        entetes = recus[0]["headers"]
        politique = dict(entetes)[b"content-security-policy"]

        self.assertEqual(recus[0]["status"], 200)
        self.assertIn(b"script-src 'self'", politique)
        self.assertNotIn(b"unsafe", politique)
        self.assertEqual([v for n, v in entetes if n == b"cache-control"], [b"no-store"])

    def test_refus_sans_atteindre_l_application(self):
        recus, appels = self.demander("http", [(b"host", HOTE.encode()), (b"origin", b"https://exemple.fr")])
        self.assertEqual((recus[0]["status"], appels), (403, []))

        recus, appels = self.demander("websocket", [(b"host", HOTE.encode()), (b"origin", b"https://exemple.fr")])
        self.assertEqual((recus[0]["type"], appels), ("websocket.close", []))


if __name__ == "__main__":
    unittest.main()

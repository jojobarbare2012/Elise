"""
Rien de sensible dans le dépôt : ni donnée personnelle, ni secret. À lancer
avant de pousser, avec les autres tests.

Depuis la racine du projet :
    python -m unittest tests.test_depot
"""

import re
import subprocess
import unittest

import config

AUTORISES_DANS_DATA = {"data/applications.json", "data/temp/.gitkeep", "data/voices/voix_elise.wav"}

FICHIERS_INTERDITS = re.compile(
    r"(^|/)(\.env(\..*)?|config_local\.py|.*\.(db|sqlite3?|pem|key|log|safetensors)|.*jeton.*\.json)$"
)

SECRETS = {
    "clé Anthropic": rb"sk-ant-[A-Za-z0-9_-]{20,}",
    "jeton Hugging Face": rb"hf_[A-Za-z0-9]{30,}",
    "jeton GitHub": rb"gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}",
    "clé Google": rb"AIza[0-9A-Za-z_-]{35}",
    "clé privée": rb"-----BEGIN [A-Z ]*PRIVATE KEY",
    "adresse e-mail": rb"[A-Za-z0-9._%+-]+@(?:gmail|outlook|hotmail|yahoo|icloud|orange|free|sfr|laposte|proton)\.[a-z]{2,4}",
}


def fichiers_suivis():
    try:
        sortie = subprocess.run(
            ["git", "ls-files", "-z"], cwd=config.RACINE_PROJET, capture_output=True, check=True
        ).stdout
    except (OSError, subprocess.CalledProcessError):
        raise unittest.SkipTest("pas un dépôt Git")

    return [nom for nom in sortie.decode("utf-8").split("\0") if nom]


class TestDepot(unittest.TestCase):
    def test_aucune_donnee_personnelle_suivie(self):
        fichiers = fichiers_suivis()

        self.assertEqual({f for f in fichiers if f.startswith("data/")} - AUTORISES_DANS_DATA, set())
        self.assertEqual([f for f in fichiers if FICHIERS_INTERDITS.search(f)], [])

    def test_aucun_secret(self):
        trouves = []

        for nom in fichiers_suivis():
            chemin = config.RACINE_PROJET / nom

            if not chemin.is_file():
                continue

            contenu = chemin.read_bytes()
            # Jamais la valeur : ce message peut finir dans un journal.
            trouves += [f"{motif} dans {nom}" for motif, regle in SECRETS.items() if re.search(regle, contenu)]

        self.assertEqual(trouves, [])


if __name__ == "__main__":
    unittest.main()

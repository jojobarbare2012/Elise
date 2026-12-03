"""
Configuration centrale d'Élise.

Tout ce qui dépend de la machine ou d'un choix technique (chemins, ports,
modèles) est réuni ici. Les modules lisent ces valeurs au lieu de les écrire
en dur.

Jamais de secret dans ce fichier : les clés (API, comptes) viendront de
variables d'environnement ou du fichier .env, qui n'est pas suivi par Git.
"""

from pathlib import Path


# ------------------------------------------------------------
# Chemins (absolus, calculés depuis ce fichier)
# ------------------------------------------------------------

RACINE_PROJET = Path(__file__).resolve().parent

DOSSIER_DATA = RACINE_PROJET / "data"
DOSSIER_TEMP = DOSSIER_DATA / "temp"
DOSSIER_LOGS = RACINE_PROJET / "logs"
DOSSIER_STATIC = RACINE_PROJET / "interfaces" / "static"

# Données personnelles : jamais suivies par Git.
CHEMIN_MEMOIRE = DOSSIER_DATA / "memoire.db"
CHEMIN_CALENDRIER = DOSSIER_DATA / "calendrier.db"
CHEMIN_TACHES = DOSSIER_DATA / "liste_tache.json"
CHEMIN_SPOTIFY_CONFIG = DOSSIER_DATA / "spotify.json"
CHEMIN_SPOTIFY_JETON = DOSSIER_DATA / "spotify_jeton.json"
CHEMIN_SPOTIFY_MIROIR = DOSSIER_DATA / "spotify_miroir.json"

# Surnoms des applications (suivi par Git).
CHEMIN_SURNOMS_APPLICATIONS = DOSSIER_DATA / "applications.json"

# Fichier créé par Tauri pour demander l'arrêt du lanceur.
FICHIER_ARRET = DOSSIER_DATA / "shutdown.flag"

# Journal du serveur web, écrit par le lanceur.
FICHIER_LOG_WEB = DOSSIER_LOGS / "web.log"


# ------------------------------------------------------------
# Serveur web
# ------------------------------------------------------------

# Machine locale uniquement : le serveur n'a pas d'authentification
# (chapitre 09, audit de la V0). Ne pas remettre 0.0.0.0.
HOTE_WEB = "127.0.0.1"

# Si tu le changes, change aussi l'adresse dans interfaces/static/loading.html.
PORT_WEB = 8000

URL_WEB = f"http://{HOTE_WEB}:{PORT_WEB}"


# ------------------------------------------------------------
# Modèles
# ------------------------------------------------------------

# Ollama, local. La bibliothèque Python `ollama` utilisée par le cœur et la
# mémoire lit sa propre adresse (variable OLLAMA_HOST, 127.0.0.1:11434 par
# défaut) : garder les deux identiques.
URL_OLLAMA = "http://127.0.0.1:11434"

# Conversation : modèle de la V0, remplacé par l'API Claude à l'étape 1.1.
MODELE_CONVERSATION = "qwen3:14b"

# Mémoire (phase 2) : extraction et recherche restent en local, car elles
# voient des données sensibles (chapitre 09).
MODELE_MEMOIRE = "qwen3:4b"
MODELE_EMBEDDING = "bge-m3"

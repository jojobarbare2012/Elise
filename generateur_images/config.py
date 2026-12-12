"""
Configuration du générateur d'images.

Tout tourne sur le PC : le serveur n'écoute que sur 127.0.0.1, les modèles
sont lus depuis les dossiers ci-dessous, et le verrou réseau (voir
verrou_reseau.py) refuse toute connexion sortante pendant que l'appli tourne.
Le seul moment où quelque chose passe par Internet, c'est quand tu lances
toi-même telecharger.py pour récupérer un modèle.
"""

import os
from pathlib import Path


# ------------------------------------------------------------
# Hors ligne : à poser AVANT tout import de diffusers / transformers
# ------------------------------------------------------------

def imposer_hors_ligne():
    """Empêche les bibliothèques de Hugging Face d'aller sur Internet :
    ni téléchargement, ni vérification de version, ni télémétrie."""
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    os.environ["DIFFUSERS_OFFLINE"] = "1"
    os.environ["HF_DATASETS_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"] = "1"
    os.environ["DISABLE_TELEMETRY"] = "1"
    os.environ["DO_NOT_TRACK"] = "1"


# ------------------------------------------------------------
# Chemins
# ------------------------------------------------------------

RACINE = Path(__file__).resolve().parent

# Chaque dossier peut être déplacé (disque plus grand, par exemple) par une
# variable d'environnement.
DOSSIER_MODELES = Path(os.environ.get("IMAGES_MODELES", RACINE / "modeles"))
DOSSIER_LORAS = Path(os.environ.get("IMAGES_LORAS", RACINE / "loras"))
DOSSIER_VAE = Path(os.environ.get("IMAGES_VAE", RACINE / "vae"))
DOSSIER_SORTIES = Path(os.environ.get("IMAGES_SORTIES", RACINE / "sorties"))
DOSSIER_STATIC = RACINE / "static"

# Fichiers de configuration des architectures (JSON et vocabulaire des
# tokenizers, sans aucun poids : quelques Mo). Nécessaires pour charger un
# fichier .safetensors unique (format Civitai) sans Internet. Récupérés une
# fois par « python telecharger.py preparer ».
DOSSIER_CONFIGS = DOSSIER_MODELES / "_configs"


# ------------------------------------------------------------
# Serveur
# ------------------------------------------------------------

# Machine locale uniquement. Ne pas mettre 0.0.0.0 : il n'y a aucune
# authentification.
HOTE = "127.0.0.1"
PORT = int(os.environ.get("IMAGES_PORT", "7861"))

# Refuse toute connexion sortante (hors 127.0.0.1) pendant que l'appli tourne.
VERROU_RESEAU = os.environ.get("IMAGES_VERROU_RESEAU", "1") != "0"


# ------------------------------------------------------------
# Valeurs par défaut de l'interface
# ------------------------------------------------------------

LARGEUR_MAX = 2048
HAUTEUR_MAX = 2048
PAS_MAX = 150
LOT_MAX = 16

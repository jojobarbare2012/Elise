"""
Téléchargement des modèles : le SEUL moment où l'appli utilise Internet,
et seulement quand tu lances ce script toi-même. Le générateur, lui, tourne
ensuite hors ligne.

Commandes :

  python telecharger.py preparer
      Récupère une fois les fichiers de configuration de SD 1.5 et SDXL
      (JSON et vocabulaire des tokenizers, quelques Mo, aucun poids).
      Indispensable pour charger un .safetensors unique sans Internet.

  python telecharger.py hf <dépôt> [--nom NOM]
      Télécharge un modèle au format diffusers depuis Hugging Face dans
      modeles/NOM. Exemple :
        python telecharger.py hf black-forest-labs/FLUX.1-schnell
      Pour un dépôt soumis à conditions, accepte-les sur la page du modèle
      puis connecte-toi une fois : hf auth login

  python telecharger.py url <adresse> [--vers modeles|loras|vae] [--nom FICHIER]
      Télécharge un fichier .safetensors (lien direct, par exemple le
      bouton « Download » d'un modèle sur Civitai). Pour Civitai, un jeton
      peut être demandé : mets-le dans la variable CIVITAI_TOKEN.

  python telecharger.py suggestions
      Quelques modèles connus pour commencer.
"""

import argparse
import os
import sys
import urllib.parse
import urllib.request
from pathlib import Path

import config

# Dépôts dont on ne prend que la configuration (pas les poids).
DEPOTS_CONFIG = {
    "sd15": "stable-diffusion-v1-5/stable-diffusion-v1-5",
    "sdxl": "stabilityai/stable-diffusion-xl-base-1.0",
}

EXTENSIONS_CONFIG = (".json", ".txt", ".model")  # .model : tokenizer sentencepiece
EXTENSIONS_POIDS = (".safetensors", ".bin", ".ckpt", ".pt", ".pth", ".msgpack", ".onnx", ".onnx_data", ".h5", ".gguf")

SUGGESTIONS = """
Modèles au format diffusers (python telecharger.py hf <dépôt>) :

  black-forest-labs/FLUX.1-schnell        FLUX rapide (4 pas, CFG 0), licence Apache 2.0.
                                          ~34 Go sur disque ; avec 16 Go de VRAM :
                                          mémoire « Délestage CPU ».
  stabilityai/stable-diffusion-xl-base-1.0  SDXL de base, 1024 × 1024.

Modèles communautaires en fichier unique (.safetensors, à déposer dans modeles/) :
ce sont eux, entraînés par la communauté, qui ont le moins de restrictions.
Cherche-les sur civitai.com ou huggingface.co, puis :
  python telecharger.py url "<lien de téléchargement>"

  - Dérivés SDXL réalistes (par exemple Juggernaut XL, RealVisXL)
  - Pony Diffusion V6 XL (illustration ; clip skip 2, balises « score_9 ... »)
  - Illustrious XL / NoobAI XL (anime ; versions v-pred détectées toutes seules)
  - Dérivés SD 1.5 (légers, 512 × 512, rapides)

Réglages de départ conseillés :
  SDXL et dérivés : 1024 × 1024 (ou 832 × 1216), 25-30 pas, CFG 5-7, DPM++ 2M Karras
  SD 1.5          : 512 × 512 (ou 512 × 768), 25-30 pas, CFG 7, DPM++ 2M Karras
  FLUX schnell    : 1024 × 1024, 4 pas, CFG 0
"""


def preparer():
    from huggingface_hub import HfApi, hf_hub_download

    api = HfApi()
    for arch, depot in DEPOTS_CONFIG.items():
        destination = config.DOSSIER_CONFIGS / arch
        print(f"[{arch}] configuration de {depot} -> {destination}")
        fichiers = [f for f in api.list_repo_files(depot)
                    if f == "model_index.json" or ("/" in f and f.endswith(EXTENSIONS_CONFIG))]
        for f in fichiers:
            hf_hub_download(depot, f, local_dir=str(destination))
            print("   ", f)
    print("Configurations prêtes : les fichiers .safetensors SD 1.5 et SDXL sont chargeables hors ligne.")


def _fichiers_utiles(fichiers: list[str]) -> list[str]:
    """Évite de télécharger deux fois les mêmes poids : dans un dépôt
    diffusers, on ignore le gros fichier unique à la racine, les formats
    redondants (.bin quand il y a .safetensors) et les variantes (.fp16)
    quand la version normale existe."""
    diffusers = "model_index.json" in fichiers
    par_dossier: dict[str, list[str]] = {}
    for f in fichiers:
        par_dossier.setdefault(os.path.dirname(f), []).append(f)

    gardes = []
    for dossier, liste in par_dossier.items():
        poids_st = [f for f in liste if f.endswith(".safetensors")]
        for f in liste:
            nom = os.path.basename(f)
            est_poids = nom.endswith(EXTENSIONS_POIDS)
            if not est_poids:
                gardes.append(f)
                continue
            if diffusers and dossier == "":
                continue  # fichier unique à la racine : doublon des sous-dossiers
            if poids_st and not nom.endswith(".safetensors"):
                continue
            if ".fp16." in nom or ".bf16." in nom:
                normal = nom.replace(".fp16.", ".").replace(".bf16.", ".")
                if (f"{dossier}/{normal}" if dossier else normal) in liste:
                    continue
            gardes.append(f)
    return [f for f in gardes if not f.startswith(".") and not os.path.basename(f).startswith(".")]


def hf(depot: str, nom: str | None):
    from huggingface_hub import HfApi, hf_hub_download

    destination = config.DOSSIER_MODELES / (nom or depot.split("/")[-1])
    fichiers = HfApi().list_repo_files(depot)
    if "model_index.json" not in fichiers:
        poids = [f for f in fichiers if f.endswith(".safetensors")]
        print("Ce dépôt n'est pas au format diffusers. Fichiers .safetensors disponibles :")
        for f in poids:
            print("   ", f)
        print("Télécharge l'un d'eux avec la commande « url » (lien « resolve/main/... »).")
        return
    utiles = _fichiers_utiles(fichiers)
    print(f"{len(utiles)} fichier(s) vers {destination}")
    for f in utiles:
        print("   ", f)
        hf_hub_download(depot, f, local_dir=str(destination))
    print(f"Terminé : {destination}. Clique sur « Actualiser » dans l'appli.")


def url(adresse: str, vers: str, nom: str | None):
    dossier = {"modeles": config.DOSSIER_MODELES, "loras": config.DOSSIER_LORAS,
               "vae": config.DOSSIER_VAE}[vers]
    dossier.mkdir(parents=True, exist_ok=True)

    jeton = os.environ.get("CIVITAI_TOKEN")
    if jeton and "civitai.com" in adresse:
        separateur = "&" if "?" in adresse else "?"
        adresse = f"{adresse}{separateur}token={urllib.parse.quote(jeton)}"

    requete = urllib.request.Request(adresse, headers={"User-Agent": "generateur-images-local"})
    with urllib.request.urlopen(requete) as reponse:
        if not nom:
            dispo = reponse.headers.get("Content-Disposition", "")
            if "filename=" in dispo:
                nom = dispo.split("filename=")[-1].strip('"; ')
            else:
                nom = os.path.basename(urllib.parse.urlparse(reponse.url).path) or "modele.safetensors"
        nom = os.path.basename(urllib.parse.unquote(nom))
        if not nom.endswith(".safetensors"):
            print(f"Refusé : « {nom} » n'est pas un .safetensors (les .ckpt/.pt peuvent exécuter du code).")
            sys.exit(1)
        destination = dossier / nom
        temporaire = destination.with_suffix(".part")
        total = int(reponse.headers.get("Content-Length", 0))
        recu = 0
        with open(temporaire, "wb") as f:
            while bloc := reponse.read(1 << 20):
                f.write(bloc)
                recu += len(bloc)
                if total:
                    print(f"\r{nom} : {recu / 1e9:.2f} / {total / 1e9:.2f} Go", end="", flush=True)
                else:
                    print(f"\r{nom} : {recu / 1e9:.2f} Go", end="", flush=True)
        temporaire.replace(destination)
    print(f"\nTerminé : {destination}. Clique sur « Actualiser » dans l'appli.")


def main():
    parseur = argparse.ArgumentParser(description="Téléchargement des modèles (seul usage d'Internet).")
    sous = parseur.add_subparsers(dest="commande", required=True)
    sous.add_parser("preparer")
    sous.add_parser("suggestions")
    p_hf = sous.add_parser("hf")
    p_hf.add_argument("depot")
    p_hf.add_argument("--nom")
    p_url = sous.add_parser("url")
    p_url.add_argument("adresse")
    p_url.add_argument("--vers", choices=["modeles", "loras", "vae"], default="modeles")
    p_url.add_argument("--nom")
    a = parseur.parse_args()

    if a.commande == "preparer":
        preparer()
    elif a.commande == "suggestions":
        print(SUGGESTIONS)
    elif a.commande == "hf":
        hf(a.depot, a.nom)
    elif a.commande == "url":
        url(a.adresse, a.vers, a.nom)


if __name__ == "__main__":
    main()

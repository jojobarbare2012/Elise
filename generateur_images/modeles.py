"""
Inventaire des modèles présents sur le disque.

Deux formats sont reconnus dans le dossier modeles/ :

- un fichier .safetensors unique (format des sites communautaires comme
  Civitai) : Stable Diffusion 1.5, SDXL et ses dérivés (Pony, Illustrious,
  NoobAI…). L'architecture est devinée en lisant les noms des tenseurs, sans
  charger les poids ;
- un dossier au format diffusers (il contient model_index.json) : FLUX,
  Stable Diffusion 3.5, SDXL, etc. Tout ce que diffusers sait charger.

Les fichiers .ckpt / .pt sont ignorés : ce sont des fichiers « pickle »
qui peuvent exécuter du code à l'ouverture.
"""

import json
from dataclasses import dataclass, asdict
from pathlib import Path

from safetensors import safe_open

import config


EXTENSIONS_POIDS = (".safetensors",)

# Architectures chargeables depuis un fichier unique, avec le dossier de
# configuration (JSON + tokenizers) attendu dans modeles/_configs/.
ARCHITECTURES_FICHIER = {
    "sd15": "Stable Diffusion 1.5",
    "sdxl": "SDXL",
}

NOMS_ARCHITECTURES = {
    **ARCHITECTURES_FICHIER,
    "sd2": "Stable Diffusion 2.x",
    "flux": "FLUX",
    "sd3": "Stable Diffusion 3",
    "inconnu": "inconnue",
}


@dataclass
class Modele:
    id: str            # chemin relatif au dossier modeles/, sert d'identifiant
    nom: str           # nom affiché
    format: str        # "fichier" ou "diffusers"
    architecture: str  # sd15, sdxl, flux, sd3, ... ou la classe diffusers
    v_prediction: bool = False
    utilisable: bool = True
    remarque: str = ""
    taille_go: float = 0.0

    def en_dict(self):
        return asdict(self)


def _taille_go(chemin: Path) -> float:
    if chemin.is_file():
        octets = chemin.stat().st_size
    else:
        octets = sum(f.stat().st_size for f in chemin.rglob("*") if f.is_file())
    return round(octets / 1e9, 2)


def lire_cles(chemin: Path) -> list[str]:
    """Noms des tenseurs d'un .safetensors (lit seulement l'en-tête)."""
    with safe_open(str(chemin), framework="pt") as f:
        return list(f.keys())


def detecter_architecture(cles: list[str]) -> tuple[str, bool]:
    """Devine l'architecture à partir des noms de tenseurs.
    Renvoie (architecture, v_prediction)."""
    ensemble = set(cles)
    v_pred = "v_pred" in ensemble

    def contient(fragment):
        return any(fragment in c for c in cles)

    if contient("double_blocks.") and contient("single_blocks."):
        return "flux", v_pred
    if contient("joint_blocks."):
        return "sd3", v_pred
    if any(c.startswith("conditioner.embedders.1.") for c in cles):
        return "sdxl", v_pred
    if any(c.startswith("cond_stage_model.transformer.") for c in cles):
        return "sd15", v_pred
    if any(c.startswith("cond_stage_model.model.") for c in cles):
        return "sd2", v_pred
    return "inconnu", v_pred


def configs_pretes() -> dict[str, bool]:
    return {
        arch: (config.DOSSIER_CONFIGS / arch / "model_index.json").is_file()
        for arch in ARCHITECTURES_FICHIER
    }


def _modele_fichier(chemin: Path, racine: Path, pretes: dict) -> Modele:
    rel = chemin.relative_to(racine).as_posix()
    try:
        arch, v_pred = detecter_architecture(lire_cles(chemin))
    except Exception as e:
        return Modele(rel, chemin.stem, "fichier", "inconnu", utilisable=False,
                      remarque=f"Fichier illisible : {e}", taille_go=_taille_go(chemin))

    m = Modele(rel, chemin.stem, "fichier", arch, v_prediction=v_pred, taille_go=_taille_go(chemin))
    if arch not in ARCHITECTURES_FICHIER:
        m.utilisable = False
        if arch in ("flux", "sd3"):
            m.remarque = (f"{NOMS_ARCHITECTURES[arch]} en fichier unique : utilise plutôt la version "
                          "au format diffusers (python telecharger.py hf ...).")
        else:
            m.remarque = f"Architecture {NOMS_ARCHITECTURES.get(arch, arch)} non prise en charge en fichier unique."
    elif not pretes.get(arch):
        m.utilisable = False
        m.remarque = "Configuration manquante : lance une fois « python telecharger.py preparer »."
    return m


def _modele_diffusers(dossier: Path, racine: Path) -> Modele:
    rel = dossier.relative_to(racine).as_posix()
    try:
        index = json.loads((dossier / "model_index.json").read_text(encoding="utf-8"))
        classe = index.get("_class_name", "DiffusionPipeline")
    except Exception as e:
        return Modele(rel, dossier.name, "diffusers", "inconnu", utilisable=False,
                      remarque=f"model_index.json illisible : {e}")
    return Modele(rel, dossier.name, "diffusers", classe, taille_go=_taille_go(dossier))


def lister_modeles(racine: Path | None = None) -> list[Modele]:
    racine = racine or config.DOSSIER_MODELES
    if not racine.is_dir():
        return []
    pretes = configs_pretes()
    modeles = []
    dossiers_diffusers = []

    for index in sorted(racine.rglob("model_index.json")):
        dossier = index.parent
        if config.DOSSIER_CONFIGS in dossier.parents or dossier == config.DOSSIER_CONFIGS:
            continue
        dossiers_diffusers.append(dossier)
        modeles.append(_modele_diffusers(dossier, racine))

    for chemin in sorted(racine.rglob("*")):
        if not chemin.is_file() or chemin.suffix.lower() not in EXTENSIONS_POIDS:
            continue
        if config.DOSSIER_CONFIGS in chemin.parents:
            continue
        # Les poids internes d'un dossier diffusers ne sont pas des modèles.
        if any(d in chemin.parents for d in dossiers_diffusers):
            continue
        modeles.append(_modele_fichier(chemin, racine, pretes))

    return sorted(modeles, key=lambda m: m.nom.lower())


def _lister_simples(racine: Path) -> list[dict]:
    if not racine.is_dir():
        return []
    sortie = []
    for chemin in sorted(racine.rglob("*")):
        if chemin.is_file() and chemin.suffix.lower() in EXTENSIONS_POIDS:
            sortie.append({"id": chemin.relative_to(racine).as_posix(), "nom": chemin.stem})
        elif chemin.is_dir() and (chemin / "config.json").is_file() and any(chemin.glob("*.safetensors")):
            sortie.append({"id": chemin.relative_to(racine).as_posix(), "nom": chemin.name})
    # Un fichier à l'intérieur d'un dossier déjà listé n'est pas une entrée à part.
    dossiers = {e["id"] for e in sortie if (racine / e["id"]).is_dir()}
    return [e for e in sortie if not any(e["id"].startswith(d + "/") for d in dossiers)]


def lister_loras() -> list[dict]:
    return _lister_simples(config.DOSSIER_LORAS)


def lister_vaes() -> list[dict]:
    return _lister_simples(config.DOSSIER_VAE)


def chemin_sur(racine: Path, relatif: str) -> Path:
    """Chemin d'un fichier choisi dans l'interface, sans pouvoir sortir du
    dossier prévu (pas de « ../../ »)."""
    chemin = (racine / relatif).resolve()
    if racine.resolve() not in chemin.parents and chemin != racine.resolve():
        raise ValueError(f"Chemin refusé : {relatif}")
    if not chemin.exists():
        raise FileNotFoundError(f"Introuvable : {relatif}")
    return chemin

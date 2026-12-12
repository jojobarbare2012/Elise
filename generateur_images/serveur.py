"""
Serveur local du générateur d'images.

Lancement : python serveur.py   (ou lancer.bat sous Windows)
Puis ouvrir http://127.0.0.1:7861 (le navigateur s'ouvre tout seul).

Le serveur n'écoute que sur 127.0.0.1 : aucune autre machine ne peut s'y
connecter. Le verrou réseau refuse toute connexion sortante.
"""

import base64
import io
import sys
import threading
import webbrowser

import config

config.imposer_hors_ligne()

import verrou_reseau  # noqa: E402

if config.VERROU_RESEAU:
    verrou_reseau.activer()

from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.responses import FileResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
from PIL import Image  # noqa: E402
from pydantic import BaseModel, Field  # noqa: E402

import modeles as inventaire  # noqa: E402
from moteur import ErreurMoteur, Moteur, infos_gpu, lire_reglages  # noqa: E402


config.DOSSIER_SORTIES.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Générateur d'images local", docs_url=None, redoc_url=None, openapi_url=None)
moteur = Moteur()


class DemandeChargement(BaseModel):
    modele: str
    vae: str | None = None
    precision: str = "auto"
    memoire: str = "gpu"


class Lora(BaseModel):
    nom: str
    poids: float = 1.0


class DemandeGeneration(BaseModel):
    prompt: str = ""
    negatif: str = ""
    pas: int = Field(30, ge=1, le=config.PAS_MAX)
    cfg: float = Field(7.0, ge=0, le=30)
    largeur: int = Field(1024, ge=64, le=config.LARGEUR_MAX)
    hauteur: int = Field(1024, ge=64, le=config.HAUTEUR_MAX)
    graine: int = -1
    nombre: int = Field(1, ge=1, le=config.LOT_MAX)
    echantillonneur: str | None = None
    clip_skip: int = Field(0, ge=0, le=12)
    loras: list[Lora] = []
    tuilage_vae: bool = False
    vrai_cfg: float | None = None
    image_source: str | None = None   # image en data URL (base64), pour l'image→image
    force: float = Field(0.6, ge=0.01, le=1.0)


def _erreur(e: Exception):
    raise HTTPException(status_code=409, detail=str(e))


# ------------------------------------------------------------
# API
# ------------------------------------------------------------

@app.get("/api/modeles")
def api_modeles():
    return {
        "modeles": [m.en_dict() for m in inventaire.lister_modeles()],
        "loras": inventaire.lister_loras(),
        "vaes": inventaire.lister_vaes(),
        "configs_pretes": inventaire.configs_pretes(),
        "dossiers": {
            "modeles": str(config.DOSSIER_MODELES),
            "loras": str(config.DOSSIER_LORAS),
            "vae": str(config.DOSSIER_VAE),
            "sorties": str(config.DOSSIER_SORTIES),
        },
    }


@app.get("/api/etat")
def api_etat():
    e = moteur.resume()
    e["gpu"] = infos_gpu()
    e["verrou_reseau"] = verrou_reseau.est_actif()
    e["tentatives_bloquees"] = verrou_reseau.tentatives_bloquees[-20:]
    return e


@app.post("/api/charger")
def api_charger(d: DemandeChargement):
    try:
        moteur.lancer_chargement(d.modele, d.vae or None, d.precision, d.memoire)
    except ErreurMoteur as e:
        _erreur(e)
    return {"ok": True}


@app.post("/api/decharger")
def api_decharger():
    try:
        moteur.decharger()
    except ErreurMoteur as e:
        _erreur(e)
    return {"ok": True}


@app.post("/api/generer")
def api_generer(d: DemandeGeneration):
    p = d.model_dump()
    p["loras"] = [l.model_dump() for l in d.loras]
    if d.image_source:
        try:
            donnees = d.image_source.split(",", 1)[-1]
            p["image_source"] = Image.open(io.BytesIO(base64.b64decode(donnees)))
            p["image_source"].load()
        except Exception as e:
            raise HTTPException(status_code=400, detail=f"Image source illisible : {e}")
    else:
        p["image_source"] = None
    try:
        moteur.lancer_generation(p)
    except ErreurMoteur as e:
        _erreur(e)
    return {"ok": True}


@app.post("/api/annuler")
def api_annuler():
    moteur.annuler()
    return {"ok": True}


@app.get("/api/galerie")
def api_galerie(limite: int = 300):
    fichiers = sorted(config.DOSSIER_SORTIES.rglob("*.png"), key=lambda f: f.stat().st_mtime, reverse=True)
    return [
        {"chemin": f.relative_to(config.DOSSIER_SORTIES).as_posix()}
        for f in fichiers[:limite]
    ]


@app.get("/api/reglages/{chemin:path}")
def api_reglages(chemin: str):
    try:
        f = inventaire.chemin_sur(config.DOSSIER_SORTIES, chemin)
    except (ValueError, FileNotFoundError) as e:
        raise HTTPException(status_code=404, detail=str(e))
    return lire_reglages(f) or {}


@app.delete("/api/galerie/{chemin:path}")
def api_supprimer(chemin: str):
    try:
        f = inventaire.chemin_sur(config.DOSSIER_SORTIES, chemin)
    except (ValueError, FileNotFoundError) as e:
        raise HTTPException(status_code=404, detail=str(e))
    if f.suffix.lower() != ".png" or not f.is_file():
        raise HTTPException(status_code=400, detail="Seules les images PNG peuvent être supprimées.")
    f.unlink()
    return {"ok": True}


@app.get("/")
def accueil():
    return FileResponse(config.DOSSIER_STATIC / "index.html")


app.mount("/sorties", StaticFiles(directory=config.DOSSIER_SORTIES), name="sorties")
app.mount("/static", StaticFiles(directory=config.DOSSIER_STATIC), name="static")


def main():
    import uvicorn

    url = f"http://{config.HOTE}:{config.PORT}"
    print(f"Générateur d'images : {url}")
    print(f"Verrou réseau : {'actif' if verrou_reseau.est_actif() else 'désactivé'}")
    if "--sans-navigateur" not in sys.argv:
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host=config.HOTE, port=config.PORT, log_level="warning")


if __name__ == "__main__":
    main()

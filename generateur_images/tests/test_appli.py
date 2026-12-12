"""
Tests du générateur d'images, sur un minuscule modèle aux poids aléatoires
(les images sont du bruit : on vérifie la chaîne, pas la qualité).

Lancement, depuis generateur_images/ :  python -m pytest tests
"""

import socket
import time
import urllib.request

import pytest


def _attendre(client, delai=120):
    fin = time.time() + delai
    while time.time() < fin:
        e = client.get("/api/etat").json()
        if not e["tache"]:
            return e
        time.sleep(0.2)
    raise AssertionError("La tâche n'a pas fini à temps.")


@pytest.fixture(scope="module")
def client(racine):
    from fastapi.testclient import TestClient
    import serveur
    return TestClient(serveur.app)


# ------------------------------------------------------------
# Verrou réseau
# ------------------------------------------------------------

def test_verrou_bloque_internet(client):
    import verrou_reseau
    assert verrou_reseau.est_actif()
    # urllib emballe le refus dans une URLError (sous-classe d'OSError).
    with pytest.raises(OSError):
        urllib.request.urlopen("https://huggingface.co", timeout=2)
    with pytest.raises(ConnectionRefusedError):
        socket.create_connection(("1.1.1.1", 443), timeout=2)
    assert any("huggingface.co" in t for t in verrou_reseau.tentatives_bloquees)
    # Les proxys sont neutralisés : rien ne peut sortir par un proxy local.
    import os
    assert "HTTPS_PROXY" not in os.environ and os.environ["NO_PROXY"] == "*"


def test_httpx_bloque(client):
    # huggingface_hub passe par httpx.
    import httpx
    with pytest.raises(httpx.ConnectError):
        httpx.get("https://huggingface.co/api/models", timeout=2)


def test_verrou_laisse_passer_la_machine_locale(client):
    serveur = socket.socket()
    serveur.bind(("127.0.0.1", 0))
    serveur.listen(1)
    port = serveur.getsockname()[1]
    connexion = socket.create_connection(("127.0.0.1", port), timeout=2)
    connexion.close()
    connexion = socket.create_connection(("localhost", port), timeout=2)
    connexion.close()
    serveur.close()


# ------------------------------------------------------------
# Inventaire
# ------------------------------------------------------------

def test_detection_architecture():
    from modeles import detecter_architecture
    assert detecter_architecture(["conditioner.embedders.1.model.ln_final.weight", "model.x"]) == ("sdxl", False)
    assert detecter_architecture(["conditioner.embedders.1.model.x", "v_pred"]) == ("sdxl", True)
    assert detecter_architecture(["cond_stage_model.transformer.text_model.x"]) == ("sd15", False)
    assert detecter_architecture(["cond_stage_model.model.x"])[0] == "sd2"
    assert detecter_architecture(["double_blocks.0.x", "single_blocks.0.x"])[0] == "flux"
    assert detecter_architecture(["autre"])[0] == "inconnu"


def test_fichier_unique_sans_configuration(racine):
    import torch
    from safetensors.torch import save_file
    from modeles import lister_modeles
    chemin = racine / "modeles" / "faux_sdxl.safetensors"
    save_file({"conditioner.embedders.1.model.x": torch.zeros(1)}, str(chemin))
    try:
        m = next(m for m in lister_modeles() if m.id == "faux_sdxl.safetensors")
        assert m.architecture == "sdxl" and not m.utilisable
        assert "preparer" in m.remarque
    finally:
        chemin.unlink()


def test_inventaire(client):
    d = client.get("/api/modeles").json()
    ids = [m["id"] for m in d["modeles"]]
    assert ids == ["mini-sd"], ids  # les poids internes du dossier ne sont pas listés
    assert d["modeles"][0]["format"] == "diffusers"
    assert [l["id"] for l in d["loras"]] == ["mini_lora.safetensors"]


def test_chemin_hors_dossier_refuse(client):
    assert client.get("/api/reglages/../../etc/passwd").status_code == 404
    from modeles import chemin_sur
    import config
    with pytest.raises(ValueError):
        chemin_sur(config.DOSSIER_SORTIES, "../modeles/mini-sd/model_index.json")


# ------------------------------------------------------------
# Chargement et génération (hors ligne, verrou actif)
# ------------------------------------------------------------

def test_generer_sans_modele_refuse(client):
    r = client.post("/api/generer", json={"prompt": "x"})
    assert r.status_code == 409


def test_chargement(client):
    assert client.post("/api/charger", json={"modele": "mini-sd"}).status_code == 200
    e = _attendre(client)
    assert e["erreur"] is None, e["erreur"]
    assert e["modele_charge"]["classe"] == "StableDiffusionPipeline"
    assert "DPM++ 2M Karras" in e["echantillonneurs"]
    assert "clip_skip" in e["parametres"]


def test_generation_complete(client, racine):
    r = client.post("/api/generer", json={
        "prompt": "un chat", "negatif": "flou", "pas": 3, "cfg": 5, "largeur": 64, "hauteur": 72,
        "graine": 42, "nombre": 2, "echantillonneur": "DPM++ 2M Karras", "clip_skip": 1,
        "loras": [{"nom": "mini_lora.safetensors", "poids": 0.7}],
    })
    assert r.status_code == 200, r.text
    e = _attendre(client)
    assert e["erreur"] is None, e["erreur"]
    assert len(e["dernieres_images"]) == 2
    assert e["loras_chargees"] == {"mini_lora.safetensors": 0.7}

    galerie = client.get("/api/galerie").json()
    assert len(galerie) >= 2
    chemin = e["dernieres_images"][0]
    reglages = client.get(f"/api/reglages/{chemin}").json()
    assert reglages["graine"] == 42 and reglages["largeur"] == 64 and reglages["hauteur"] == 72
    assert reglages["echantillonneur"] == "DPM++ 2M Karras"
    assert client.get(f"/sorties/{chemin}").headers["content-type"] == "image/png"

    from PIL import Image
    import config
    with Image.open(config.DOSSIER_SORTIES / chemin) as img:
        assert img.size == (64, 72)
        assert "Seed: 42" in img.info["parameters"]


def test_meme_graine_meme_image(client):
    import config
    from PIL import Image, ImageChops
    images = []
    for _ in range(2):
        client.post("/api/generer", json={"prompt": "test", "pas": 2, "largeur": 64, "hauteur": 64,
                                          "graine": 7, "echantillonneur": "Euler a"})
        e = _attendre(client)
        assert e["erreur"] is None, e["erreur"]
        images.append(Image.open(config.DOSSIER_SORTIES / e["dernieres_images"][0]).convert("RGB"))
    assert ImageChops.difference(*images).getbbox() is None


def test_image_vers_image(client):
    import base64, io
    from PIL import Image
    tampon = io.BytesIO()
    Image.new("RGB", (80, 80), (200, 30, 30)).save(tampon, "PNG")
    source = "data:image/png;base64," + base64.b64encode(tampon.getvalue()).decode()
    r = client.post("/api/generer", json={"prompt": "rouge", "pas": 4, "largeur": 64, "hauteur": 64,
                                          "graine": 1, "image_source": source, "force": 0.5, "loras": []})
    assert r.status_code == 200, r.text
    e = _attendre(client)
    assert e["erreur"] is None, e["erreur"]
    reglages = client.get(f"/api/reglages/{e['dernieres_images'][0]}").json()
    assert reglages["image_vers_image"] is True and reglages["force"] == 0.5
    assert e["loras_chargees"] == {}


def test_annulation(client):
    client.post("/api/generer", json={"prompt": "long", "pas": 150, "largeur": 128, "hauteur": 128,
                                      "nombre": 16})
    time.sleep(0.5)
    client.post("/api/annuler")
    e = _attendre(client, delai=60)
    assert "Annulé" in e["message"], e["message"]
    assert len(e["dernieres_images"]) < 16


def test_suppression(client):
    chemin = client.get("/api/galerie").json()[0]["chemin"]
    assert client.delete(f"/api/galerie/{chemin}").status_code == 200
    assert chemin not in [i["chemin"] for i in client.get("/api/galerie").json()]


def test_dechargement(client):
    assert client.post("/api/decharger").status_code == 200
    e = client.get("/api/etat").json()
    assert e["modele_charge"] is None


def test_page_sans_ressource_externe(client):
    page = client.get("/").text
    assert "http://" not in page and "https://" not in page
    for f in ("app.js", "style.css"):
        contenu = client.get(f"/static/{f}").text
        assert "http://" not in contenu and "https://" not in contenu, f


def test_selection_fichiers_hf():
    from telecharger import _fichiers_utiles
    fichiers = [
        "model_index.json", "flux1-schnell.safetensors", "README.md",
        "unet/config.json", "unet/diffusion_pytorch_model.safetensors",
        "unet/diffusion_pytorch_model.fp16.safetensors", "unet/diffusion_pytorch_model.bin",
        "vae/diffusion_pytorch_model.fp16.safetensors", "vae/config.json",
        ".gitattributes",
    ]
    gardes = _fichiers_utiles(fichiers)
    assert "flux1-schnell.safetensors" not in gardes
    assert "unet/diffusion_pytorch_model.safetensors" in gardes
    assert "unet/diffusion_pytorch_model.fp16.safetensors" not in gardes
    assert "unet/diffusion_pytorch_model.bin" not in gardes
    assert "vae/diffusion_pytorch_model.fp16.safetensors" in gardes  # seule version présente
    assert ".gitattributes" not in gardes

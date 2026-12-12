"""
Moteur de génération : charge un modèle et produit les images.

Aucun filtre de contenu : le « safety checker » de Stable Diffusion 1.5 est
retiré au chargement, et rien n'est ajouté au texte demandé. Ce qui reste
de restrictions vient seulement de l'entraînement du modèle choisi.

Une seule tâche à la fois (chargement ou génération), dans un fil à part :
l'interface interroge l'état pour suivre la progression.
"""

import inspect
import json
import random
import re
import threading
import time
import traceback
from datetime import datetime
from pathlib import Path

import config

config.imposer_hors_ligne()

import torch  # noqa: E402
from PIL import Image  # noqa: E402
from PIL.PngImagePlugin import PngInfo  # noqa: E402

import modeles as inventaire  # noqa: E402


# ------------------------------------------------------------
# Échantillonneurs (samplers)
# ------------------------------------------------------------

# nom affiché -> (classe diffusers, réglages supplémentaires)
ECHANTILLONNEURS = {
    "Euler": ("EulerDiscreteScheduler", {}),
    "Euler a": ("EulerAncestralDiscreteScheduler", {}),
    "DPM++ 2M": ("DPMSolverMultistepScheduler", {}),
    "DPM++ 2M Karras": ("DPMSolverMultistepScheduler", {"use_karras_sigmas": True}),
    "DPM++ 2M SDE": ("DPMSolverMultistepScheduler", {"algorithm_type": "sde-dpmsolver++"}),
    "DPM++ 2M SDE Karras": ("DPMSolverMultistepScheduler",
                            {"algorithm_type": "sde-dpmsolver++", "use_karras_sigmas": True}),
    "DPM++ 3M SDE Karras": ("DPMSolverMultistepScheduler",
                            {"algorithm_type": "sde-dpmsolver++", "solver_order": 3, "use_karras_sigmas": True}),
    "UniPC": ("UniPCMultistepScheduler", {}),
    "Heun": ("HeunDiscreteScheduler", {}),
    "DDIM": ("DDIMScheduler", {}),
    "LCM": ("LCMScheduler", {}),
    "Euler (trailing)": ("EulerDiscreteScheduler", {"timestep_spacing": "trailing"}),
}
PAR_DEFAUT = "Par défaut"

PRECISIONS = {"fp16": torch.float16, "bf16": torch.bfloat16, "fp32": torch.float32}
MODES_MEMOIRE = ("gpu", "delestage", "sequentiel")


def cuda_dispo() -> bool:
    return torch.cuda.is_available()


def infos_gpu() -> dict | None:
    if not cuda_dispo():
        return None
    libre, total = torch.cuda.mem_get_info()
    return {
        "nom": torch.cuda.get_device_name(0),
        "vram_utilisee_go": round((total - libre) / 1e9, 1),
        "vram_totale_go": round(total / 1e9, 1),
    }


def nom_adaptateur(nom: str) -> str:
    return "lora_" + re.sub(r"\W", "_", nom)


def multiple(valeur: int, pas: int) -> int:
    return max(pas, int(valeur) // pas * pas)


class ErreurMoteur(Exception):
    pass


class Moteur:
    def __init__(self):
        self.verrou = threading.Lock()
        self.pipe = None
        self.pipe_img2img = None
        self.description = None      # ce qui est chargé (modèle, VAE, précision, mémoire)
        self.config_planif_origine = None
        self.loras_chargees: dict[str, float] = {}
        self.annulation = threading.Event()
        self.etat = {
            "tache": None,           # None, "chargement" ou "generation"
            "message": "Aucun modèle chargé.",
            "erreur": None,
            "pas": 0,
            "pas_total": 0,
            "image": 0,
            "images_total": 0,
            "dernieres_images": [],
            "debut": None,
        }

    # --------------------------------------------------------
    # Accès à l'état
    # --------------------------------------------------------

    def occupe(self) -> bool:
        return self.etat["tache"] is not None

    def echantillonneurs_dispo(self) -> list[str]:
        if self.pipe is None or not hasattr(self.pipe, "scheduler"):
            return [PAR_DEFAUT]
        nom = type(self.pipe.scheduler).__name__
        # Les modèles « flow matching » (FLUX, SD3) ont leur propre
        # planificateur : les échantillonneurs classiques ne s'y appliquent pas.
        if "FlowMatch" in nom:
            return [PAR_DEFAUT]
        return [PAR_DEFAUT, *ECHANTILLONNEURS]

    def parametres_acceptes(self) -> list[str]:
        if self.pipe is None:
            return []
        return list(inspect.signature(self.pipe.__call__).parameters)

    def resume(self) -> dict:
        e = dict(self.etat)
        e["modele_charge"] = self.description
        e["echantillonneurs"] = self.echantillonneurs_dispo()
        e["parametres"] = self.parametres_acceptes()
        e["loras_chargees"] = self.loras_chargees
        e["duree"] = round(time.time() - e["debut"], 1) if e["debut"] else None
        return e

    def _commencer(self, tache, message):
        with self.verrou:
            if self.occupe():
                raise ErreurMoteur("Une tâche est déjà en cours.")
            self.annulation.clear()
            self.etat.update(tache=tache, message=message, erreur=None,
                             pas=0, pas_total=0, image=0, images_total=0, debut=time.time())

    def _terminer(self, message, erreur=None):
        self.etat.update(tache=None, message=message, erreur=erreur, debut=None)

    def lancer(self, tache, message, fonction, *args):
        """Démarre une tâche dans un fil à part."""
        self._commencer(tache, message)

        def executer():
            try:
                fonction(*args)
            except Exception as e:
                traceback.print_exc()
                self._terminer("Échec.", erreur=f"{type(e).__name__} : {e}")

        threading.Thread(target=executer, daemon=True).start()

    # --------------------------------------------------------
    # Chargement
    # --------------------------------------------------------

    def decharger(self):
        if self.occupe():
            raise ErreurMoteur("Une tâche est en cours.")
        self._liberer()
        self._terminer("Modèle déchargé, mémoire libérée.")

    def _liberer(self):
        self.pipe = None
        self.pipe_img2img = None
        self.description = None
        self.config_planif_origine = None
        self.loras_chargees = {}
        import gc
        gc.collect()
        if cuda_dispo():
            torch.cuda.empty_cache()

    def charger(self, id_modele: str, id_vae: str | None = None, precision: str = "auto",
                memoire: str = "gpu"):
        """Charge un modèle (appelé dans le fil de travail)."""
        from diffusers import (AutoencoderKL, DiffusionPipeline, StableDiffusionPipeline,
                               StableDiffusionXLPipeline)

        modele = next((m for m in inventaire.lister_modeles() if m.id == id_modele), None)
        if modele is None:
            raise ErreurMoteur(f"Modèle introuvable : {id_modele}")
        if not modele.utilisable:
            raise ErreurMoteur(modele.remarque)
        chemin = inventaire.chemin_sur(config.DOSSIER_MODELES, modele.id)

        if memoire not in MODES_MEMOIRE:
            raise ErreurMoteur(f"Mode mémoire inconnu : {memoire}")
        if precision == "auto":
            if not cuda_dispo():
                precision = "fp32"
            elif modele.format == "diffusers" and modele.architecture not in (
                    "StableDiffusionPipeline", "StableDiffusionXLPipeline"):
                precision = "bf16"   # FLUX, SD3 : prévus pour bf16
            else:
                precision = "fp16"
        if precision not in PRECISIONS:
            raise ErreurMoteur(f"Précision inconnue : {precision}")
        dtype = PRECISIONS[precision]

        self._liberer()
        self.etat["message"] = f"Chargement de {modele.nom}…"

        options = {"torch_dtype": dtype, "local_files_only": True}

        # VAE choisi à part (corrige parfois des couleurs délavées ou des
        # images noires en fp16).
        if id_vae:
            chemin_vae = inventaire.chemin_sur(config.DOSSIER_VAE, id_vae)
            if chemin_vae.is_dir():
                vae = AutoencoderKL.from_pretrained(str(chemin_vae), torch_dtype=dtype, local_files_only=True)
            else:
                arch_vae = "sd15" if modele.architecture in ("sd15", "StableDiffusionPipeline") else "sdxl"
                dossier_cfg = config.DOSSIER_CONFIGS / arch_vae / "vae"
                vae = AutoencoderKL.from_single_file(
                    str(chemin_vae), config=str(dossier_cfg) if dossier_cfg.is_dir() else None,
                    torch_dtype=dtype, local_files_only=True)
            options["vae"] = vae

        if modele.format == "fichier":
            classe = {"sd15": StableDiffusionPipeline, "sdxl": StableDiffusionXLPipeline}[modele.architecture]
            if modele.architecture == "sd15":
                options.update(safety_checker=None, requires_safety_checker=False)
            pipe = classe.from_single_file(
                str(chemin), config=str(config.DOSSIER_CONFIGS / modele.architecture), **options)
        else:
            index = json.loads((chemin / "model_index.json").read_text(encoding="utf-8"))
            if "safety_checker" in index:
                options.update(safety_checker=None, requires_safety_checker=False)
            try:
                pipe = DiffusionPipeline.from_pretrained(str(chemin), **options)
            except (OSError, ValueError) as e:
                # Dossier qui ne contient que les poids « .fp16 ».
                if "variant" not in str(e) and "fp16" not in str(e):
                    raise
                pipe = DiffusionPipeline.from_pretrained(str(chemin), variant="fp16", **options)

        # Modèles « v-prediction » (certains dérivés SDXL comme NoobAI v-pred).
        if modele.v_prediction and hasattr(pipe, "scheduler"):
            from diffusers import EulerDiscreteScheduler
            pipe.scheduler = EulerDiscreteScheduler.from_config(
                pipe.scheduler.config, prediction_type="v_prediction", rescale_betas_zero_snr=True)

        self._placer(pipe, memoire)
        self.pipe = pipe
        if hasattr(pipe, "scheduler"):
            self.config_planif_origine = dict(pipe.scheduler.config)
        self.description = {
            "id": modele.id, "nom": modele.nom, "architecture": modele.architecture,
            "vae": id_vae, "precision": precision, "memoire": memoire if cuda_dispo() else "cpu",
            "classe": type(pipe).__name__,
        }
        self._terminer(f"{modele.nom} chargé ({precision}, {self.description['memoire']}).")

    def lancer_chargement(self, id_modele, id_vae=None, precision="auto", memoire="gpu"):
        self.lancer("chargement", "Chargement…", self.charger, id_modele, id_vae, precision, memoire)

    def lancer_generation(self, parametres: dict):
        if self.pipe is None:
            raise ErreurMoteur("Charge d'abord un modèle.")

        def tache():
            chemins = self.generer(parametres)
            duree = time.time() - self.etat["debut"]
            if self.annulation.is_set():
                self._terminer(f"Annulé ({len(chemins)} image(s) gardée(s)).")
            else:
                self._terminer(f"{len(chemins)} image(s) en {duree:.1f} s.")

        self.lancer("generation", "Préparation…", tache)

    def annuler(self):
        self.annulation.set()

    @staticmethod
    def _placer(pipe, memoire):
        if not cuda_dispo():
            pipe.to("cpu")
        elif memoire == "delestage":
            pipe.enable_model_cpu_offload()
        elif memoire == "sequentiel":
            pipe.enable_sequential_cpu_offload()
        else:
            pipe.to("cuda")

    # --------------------------------------------------------
    # Réglages avant génération
    # --------------------------------------------------------

    def _appliquer_echantillonneur(self, nom: str):
        if self.config_planif_origine is None:
            return
        import diffusers
        if not nom or nom == PAR_DEFAUT or nom not in self.echantillonneurs_dispo():
            classe = getattr(diffusers, self.config_planif_origine.get("_class_name", ""), None)
            if classe and type(self.pipe.scheduler) is not classe:
                self.pipe.scheduler = classe.from_config(self.config_planif_origine)
            return
        nom_classe, extra = ECHANTILLONNEURS[nom]
        classe = getattr(diffusers, nom_classe)
        self.pipe.scheduler = classe.from_config(self.config_planif_origine, **extra)

    def _appliquer_loras(self, loras: list[dict]):
        voulues = {}
        for l in loras or []:
            if l.get("nom"):
                voulues[l["nom"]] = float(l.get("poids", 1.0))

        if voulues and not hasattr(self.pipe, "load_lora_weights"):
            raise ErreurMoteur("Ce modèle n'accepte pas de LoRA.")

        if set(voulues) != set(self.loras_chargees):
            if self.loras_chargees:
                self.pipe.unload_lora_weights()
                self.loras_chargees = {}
            for nom in voulues:
                chemin = inventaire.chemin_sur(config.DOSSIER_LORAS, nom)
                self.etat["message"] = f"Chargement du LoRA {chemin.stem}…"
                if chemin.is_dir():
                    self.pipe.load_lora_weights(str(chemin), adapter_name=nom_adaptateur(nom))
                else:
                    self.pipe.load_lora_weights(str(chemin.parent), weight_name=chemin.name,
                                                adapter_name=nom_adaptateur(nom))
        if voulues:
            self.pipe.set_adapters([nom_adaptateur(n) for n in voulues], list(voulues.values()))
        self.loras_chargees = voulues

    def _pipe_pour(self, image_source):
        if image_source is None:
            return self.pipe
        if self.pipe_img2img is None:
            from diffusers import AutoPipelineForImage2Image
            try:
                self.pipe_img2img = AutoPipelineForImage2Image.from_pipe(self.pipe)
            except Exception as e:
                raise ErreurMoteur(f"Image vers image impossible avec ce modèle : {e}")
            # Mêmes modules, mêmes réglages de mémoire.
            if self.description["memoire"] in ("delestage", "sequentiel"):
                self._placer(self.pipe_img2img, self.description["memoire"])
        self.pipe_img2img.scheduler = self.pipe.scheduler
        return self.pipe_img2img

    # --------------------------------------------------------
    # Génération
    # --------------------------------------------------------

    def generer(self, p: dict) -> list[str]:
        """Génère les images demandées (appelé dans le fil de travail).
        Renvoie les chemins des images, relatifs au dossier sorties/."""
        if self.pipe is None:
            raise ErreurMoteur("Charge d'abord un modèle.")

        image_source = p.get("image_source")  # PIL.Image ou None
        self._appliquer_echantillonneur(p.get("echantillonneur"))
        self._appliquer_loras(p.get("loras"))
        pipe = self._pipe_pour(image_source)

        # Dimensions : multiples de 8 (UNet) ou 16 (FLUX, SD3).
        pas_dim = 8 if hasattr(pipe, "unet") else 16
        largeur = multiple(min(int(p.get("largeur", 1024)), config.LARGEUR_MAX), pas_dim)
        hauteur = multiple(min(int(p.get("hauteur", 1024)), config.HAUTEUR_MAX), pas_dim)
        pas = max(1, min(int(p.get("pas", 30)), config.PAS_MAX))
        cfg = float(p.get("cfg", 7.0))
        nombre = max(1, min(int(p.get("nombre", 1)), config.LOT_MAX))
        graine = int(p.get("graine", -1))
        if graine < 0:
            graine = random.randint(0, 2**32 - 1)

        if hasattr(pipe, "vae") and hasattr(pipe.vae, "enable_tiling"):
            if p.get("tuilage_vae"):
                pipe.vae.enable_tiling()
            else:
                pipe.vae.disable_tiling()

        acceptes = set(inspect.signature(pipe.__call__).parameters)
        base = {
            "prompt": p.get("prompt", ""),
            "num_inference_steps": pas,
            "guidance_scale": cfg,
        }
        if p.get("negatif") and "negative_prompt" in acceptes:
            base["negative_prompt"] = p["negatif"]
            # FLUX : le texte négatif ne compte que si le « vrai CFG » est actif.
            if "true_cfg_scale" in acceptes and p.get("vrai_cfg"):
                base["true_cfg_scale"] = float(p["vrai_cfg"])
        if p.get("clip_skip") and int(p["clip_skip"]) > 0 and "clip_skip" in acceptes:
            base["clip_skip"] = int(p["clip_skip"])

        if image_source is not None:
            base["image"] = image_source.convert("RGB").resize((largeur, hauteur), Image.LANCZOS)
            base["strength"] = float(p.get("force", 0.6))
            # Certains pipelines image→image acceptent aussi la taille.
            if "width" in acceptes:
                base.update(width=largeur, height=hauteur)
        else:
            base.update(width=largeur, height=hauteur)

        self.etat.update(images_total=nombre, image=0)
        chemins = []

        for i in range(nombre):
            if self.annulation.is_set():
                break
            graine_i = (graine + i) % 2**32
            self.etat.update(image=i + 1, pas=0, message=f"Image {i + 1}/{nombre}…")
            moteur = self

            def rappel(pipeline, etape, _t, kwargs):
                moteur.etat["pas"] = etape + 1
                if moteur.annulation.is_set():
                    pipeline._interrupt = True
                return kwargs

            appel = dict(base)
            appel["generator"] = torch.Generator("cpu").manual_seed(graine_i)
            if "callback_on_step_end" in acceptes:
                appel["callback_on_step_end"] = rappel
            # Nombre réel d'étapes (en image→image, il dépend de la force).
            self.etat["pas_total"] = int(pas * base["strength"]) if "strength" in base else pas

            debut = time.time()
            sortie = pipe(**appel)
            if self.annulation.is_set():
                break
            image = sortie.images[0]
            reglages = {
                "prompt": base["prompt"], "negatif": p.get("negatif", ""), "pas": pas, "cfg": cfg,
                "largeur": largeur, "hauteur": hauteur, "graine": graine_i,
                "echantillonneur": p.get("echantillonneur") or PAR_DEFAUT,
                "clip_skip": p.get("clip_skip", 0), "loras": p.get("loras") or [],
                "modele": self.description["id"], "vae": self.description["vae"],
                "image_vers_image": image_source is not None,
                "force": base.get("strength"), "duree_s": round(time.time() - debut, 1),
            }
            chemins.append(self._enregistrer(image, reglages))
            self.etat["dernieres_images"] = list(chemins)

        return chemins

    @staticmethod
    def _enregistrer(image, reglages: dict) -> str:
        maintenant = datetime.now()
        dossier = config.DOSSIER_SORTIES / maintenant.strftime("%Y-%m-%d")
        dossier.mkdir(parents=True, exist_ok=True)
        chemin = dossier / f"{maintenant.strftime('%H%M%S_%f')[:-3]}_{reglages['graine']}.png"

        # Texte « parameters » au format d'AUTOMATIC1111 : lisible par la
        # plupart des outils d'images IA.
        a1111 = reglages["prompt"]
        if reglages["negatif"]:
            a1111 += f"\nNegative prompt: {reglages['negatif']}"
        a1111 += (f"\nSteps: {reglages['pas']}, Sampler: {reglages['echantillonneur']}, "
                  f"CFG scale: {reglages['cfg']}, Seed: {reglages['graine']}, "
                  f"Size: {reglages['largeur']}x{reglages['hauteur']}, Model: {Path(reglages['modele']).stem}")
        infos = PngInfo()
        infos.add_text("parameters", a1111)
        infos.add_text("reglages", json.dumps(reglages, ensure_ascii=False))
        image.save(chemin, pnginfo=infos)
        return chemin.relative_to(config.DOSSIER_SORTIES).as_posix()


def lire_reglages(chemin: Path) -> dict | None:
    try:
        with Image.open(chemin) as img:
            texte = img.info.get("reglages")
        return json.loads(texte) if texte else None
    except Exception:
        return None

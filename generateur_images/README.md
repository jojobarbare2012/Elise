# Générateur d'images local

Une appli de génération d'images par IA qui tourne **entièrement sur le PC**.
Aucune image, aucun prompt, aucun réglage ne quitte la machine.

- Interface dans le navigateur, servie par un petit serveur qui n'écoute que
  sur `127.0.0.1` : aucune autre machine ne peut s'y connecter.
- **Verrou réseau** : pendant que l'appli tourne, toute connexion vers une
  autre machine est refusée (et la résolution DNS aussi). Les proxys
  déclarés sont neutralisés, pour que rien ne sorte par eux. La pastille en
  haut à droite le montre, avec le nombre de tentatives bloquées s'il y en a.
- Bibliothèques Hugging Face en mode hors ligne, télémétrie coupée.
- Page sans aucune ressource extérieure (ni police, ni script, ni CDN).
- **Aucun filtre de contenu** : le « safety checker » de SD 1.5 est retiré et
  rien n'est ajouté au prompt. Les seules limites qui restent viennent de
  l'entraînement du modèle choisi : prends un modèle communautaire si le
  modèle de base te paraît bridé.

Le seul moment où Internet sert, c'est quand **tu** lances `telecharger.py`
pour récupérer un modèle. L'appli elle-même n'en a jamais besoin.

## Installation (Windows 11)

Prérequis : Python 3.12 (lanceur `py`) et un pilote NVIDIA à jour.

Depuis le dossier `generateur_images` :

```powershell
powershell -ExecutionPolicy Bypass -File installer.ps1
```

Le script crée un environnement Python à part (`.venv` dans ce dossier, celui
d'Élise n'est pas touché), installe PyTorch pour CUDA 12.8 et les
dépendances, puis récupère une fois les fichiers de configuration de SD 1.5
et de SDXL (quelques Mo de JSON et de vocabulaire, aucun poids). Sans ces
fichiers, un `.safetensors` unique ne se charge pas hors ligne.

## Ajouter des modèles

| Dossier | Contenu |
|---|---|
| `modeles/` | Modèles : fichiers `.safetensors` uniques (SD 1.5, SDXL, Pony, Illustrious, NoobAI…) ou dossiers au format diffusers (FLUX, SD 3.5, SDXL…) |
| `loras/` | LoRA en `.safetensors` |
| `vae/` | VAE à part (facultatif) |
| `sorties/` | Images générées, rangées par jour |

Tu peux télécharger un fichier toi-même et le déposer dans le bon dossier, ou
passer par le script :

```powershell
.venv\Scripts\python telecharger.py suggestions
.venv\Scripts\python telecharger.py url "<lien de téléchargement>"
.venv\Scripts\python telecharger.py url "<lien>" --vers loras
.venv\Scripts\python telecharger.py hf black-forest-labs/FLUX.1-schnell
```

Le script n'accepte que les `.safetensors`. Les `.ckpt` et `.pt` sont des
fichiers « pickle » qui peuvent exécuter du code à l'ouverture : l'appli les
ignore aussi.

Pour un dépôt Hugging Face soumis à conditions (FLUX.1-dev par exemple),
accepte-les sur la page du modèle, puis connecte-toi une fois avec
`.venv\Scripts\hf auth login`. Pour Civitai, un jeton peut être demandé : mets-le
dans la variable `CIVITAI_TOKEN`.

L'architecture d'un fichier unique est devinée toute seule, versions
« v-prediction » comprises. FLUX et SD 3 en fichier unique ne sont pas pris
en charge : prends leur version au format diffusers.

## Utilisation

Double-clic sur `lancer.bat` : le navigateur s'ouvre sur
http://127.0.0.1:7861.

1. **Modèle** : choisis-le, puis clique sur **Charger**.
   - *Précision* : `Auto` choisit fp16 pour SD et SDXL, bf16 pour FLUX et SD3.
   - *Mémoire* : `Tout sur le GPU` est le plus rapide. `Délestage CPU` garde
     sur le GPU seulement la partie qui travaille : c'est le mode à prendre
     pour FLUX avec 16 Go de VRAM. `Séquentiel` consomme le moins de VRAM, mais
     il est très lent.
   - *VAE* : à changer si les couleurs sont délavées ou si les images sortent
     noires.
2. **Prompt** et **prompt négatif**.
3. **Réglages** : taille, pas, CFG, échantillonneur, graine (-1 = au hasard),
   nombre d'images, clip skip (souvent 2 pour Pony et les modèles anime),
   tuilage du VAE pour les grandes images.
4. **LoRA** : ajoutes-en autant que tu veux, chacun avec son poids.
5. **Image vers image** : pars d'une image à toi ou d'une image de la
   galerie. La force règle à quel point elle est refaite.
6. **Générer** (ou Ctrl+Entrée). Tu peux annuler en cours de route.

Chaque image est un PNG qui garde ses réglages. Dans la galerie, clique sur
une image puis sur **Réutiliser ces réglages** pour la refaire ou la
varier. Le texte `parameters` suit le format d'AUTOMATIC1111 : d'autres outils
savent le lire.

### Réglages de départ (RTX 5070 Ti, 16 Go)

| Modèle | Taille | Pas | CFG | Échantillonneur | Mémoire |
|---|---|---|---|---|---|
| SDXL et dérivés | 1024 × 1024, 832 × 1216 | 25-30 | 5-7 | DPM++ 2M Karras | GPU |
| Pony / Illustrious | 1024 × 1024, 832 × 1216 | 25-30 | 5-7 | Euler a | GPU, clip skip 2 |
| SD 1.5 | 512 × 512, 512 × 768 | 25-30 | 7 | DPM++ 2M Karras | GPU |
| FLUX.1-schnell | 1024 × 1024 | 4 | 0 | Par défaut | Délestage CPU |
| FLUX.1-dev | 1024 × 1024 | 20-30 | 3,5 | Par défaut | Délestage CPU |

FLUX ignore le prompt négatif, sauf si tu actives le « vrai CFG » (au-dessus
de 1). Ça double alors le temps de calcul.

## Réglages avancés

Variables d'environnement, facultatives :

| Variable | Rôle |
|---|---|
| `IMAGES_MODELES`, `IMAGES_LORAS`, `IMAGES_VAE`, `IMAGES_SORTIES` | Déplacer un dossier (sur un autre disque, par exemple) |
| `IMAGES_PORT` | Port du serveur (7861 par défaut) |
| `IMAGES_VERROU_RESEAU=0` | Désactiver le verrou réseau (déconseillé) |

## Tests

```powershell
.venv\Scripts\python -m pytest tests
```

Les tests fabriquent un minuscule modèle aux poids aléatoires, sans rien
télécharger. Ils vérifient le verrou réseau, le chargement, la génération
(échantillonneur, LoRA, clip skip, graine reproductible), l'image vers image,
l'annulation, la galerie et la page sans ressource extérieure.

## Versions

`transformers` est figé à 5.5.4 : à partir de 5.6, la structure de CLIP
change et diffusers 0.43 plante sur le clip skip de SD 1.5. Ne mets pas
diffusers ou transformers à jour sans relancer les tests.

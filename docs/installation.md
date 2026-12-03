# Installation d'Élise (Windows 11)

Phase 1, étapes 1.0 à 1.2. Tout tourne sur le PC, sauf le modèle de conversation (API Claude). Plus besoin de WSL ni de Fish Speech.

## 1. Prérequis

À installer une fois, dans cet ordre :

| Outil | Pourquoi | Vérification |
|---|---|---|
| **Python 3.12** (python.org, avec le lanceur `py`) | Serveur, voix, mémoire | `py -3.12 --version` |
| **Node.js** (version LTS) | Interface Tauri (`npx tauri dev`) | `npm --version` |
| **Rust** (rustup) et les outils de compilation C++ de Visual Studio | Compilation de la coque Tauri | `cargo --version` |
| **Ollama** | Mémoire (extraction, recherche) et modèle de secours | `ollama --version` |
| Pilote NVIDIA à jour | Whisper sur la carte graphique (jusqu'à l'étape 1.3) | `nvidia-smi` |

## 2. Installation

Ollama doit être lancé. Depuis la racine du projet :

```powershell
powershell -ExecutionPolicy Bypass -File installer.ps1
```

Le script :

1. vérifie les prérequis ;
2. crée l'environnement Python unique `.venv` (s'il n'existe pas) ;
3. installe PyTorch pour CUDA 12.8 (nécessaire pour la RTX 5070 Ti), puis `requirements.txt`, avec les versions exactes de `constraints.txt` (relevées sur le PC une fois l'étape 1.2 validée) ;
4. lance `npm install` ;
5. télécharge les modèles Ollama : `ministral-3:8b` (secours), `qwen3:4b` (mémoire), `bge-m3` (recherche dans la mémoire) ;
6. vérifie que les modules d'Élise s'importent.

`qwen3:14b` ne sert plus depuis l'étape 1.1 : `ollama rm qwen3:14b` libère environ 9 Go de disque.

## 2 bis. Clé de l'API Claude

À la racine du projet, crée le fichier `.env` (il n'est jamais envoyé sur GitHub) avec ta clé, la même que celle de l'atelier :

```text
ANTHROPIC_API_KEY=sk-ant-...
```

Sans clé, ou sans Internet, Élise le dit et répond avec le modèle local de secours, plus limité.

Il peut être relancé sans risque et ne touche jamais au dossier `data/`.

## 2 ter. Voix (Pocket TTS)

La voix d'Élise est celle de la V0, clonée par Pocket TTS sur le processeur. Le clonage demande un compte Hugging Face ayant accepté les conditions du modèle `kyutai/pocket-tts`. Si tu l'as fait en phase 0, rien à refaire : la connexion vaut pour tout le PC. Sinon (l'installeur le signale) :

1. sur huggingface.co, accepte les conditions de `kyutai/pocket-tts` ;
2. crée un jeton de type **Read** (paramètres du compte, « Access Tokens ») ;
3. connecte le PC ; colle le jeton dans le terminal quand il le demande, jamais dans un chat :

```powershell
.venv\Scripts\hf auth login
```

Au premier lancement, la voix clonée est calculée puis gardée dans `data/voices/` (fichiers non suivis par Git). Elle est recalculée si `data/voices/voix_elise.wav` change.

Essai de la voix seule, au casque (premier son et coupure mesurés) :

```powershell
.venv\Scripts\python.exe -m services.voix --essai
```

## 3. Lancement

```powershell
npx tauri dev
```

Serveur web seul, sans la coque Tauri :

```powershell
.venv\Scripts\python.exe -m uvicorn interfaces.web:app --host 127.0.0.1 --port 8000
```

Le serveur n'écoute que sur la machine locale (`127.0.0.1`) : il n'est pas joignable depuis le réseau.

## 4. Configuration

Tout est dans `config.py` ; aucun secret n'y est écrit :

- chemins, hôte et port du serveur ;
- modèles : Haiku pour la conversation, Sonnet quand ta phrase contient « réfléchis bien », « prends le temps » ou « utilise Sonnet » (`DECLENCHEURS_COMPLEXE`), `ministral-3:8b` en secours ;
- budget : plafond de 20 € par mois, alerte à 80 %, prix des modèles. La dépense estimée est dans `data/depenses.json` et s'affiche dans l'interface ; la facture réelle reste sur la console Anthropic ;
- historique : au-delà de 20 messages, les plus anciens sont retirés pour n'en garder que 12 (la mémoire à long terme n'est pas concernée) ;
- journaux : `JOURNAUX_DETAILLES = False` cache le contenu des échanges. Le passer à `True` seulement pour diagnostiquer un bug.

## 5. Services optionnels

- **Spotify** : créer `data/spotify.json` (`client_id`, `redirect_uri`), puis lancer la connexion. Il faut Internet et un compte Premium.

  ```powershell
  .venv\Scripts\python.exe -m modules.spotify connexion
  ```

## 6. Ce qui change depuis la V0

- **Un seul environnement Python** (`.venv`). L'ancien `.venv_tts` ne sert plus et peut être supprimé.
- **WSL et Fish Speech ne sont plus utilisés.** Le service `fish-elise` peut rester installé dans WSL : Élise ne le démarre plus.
- **Conversation par l'API Claude** (étape 1.1) au lieu de Qwen 3 14B : la carte graphique est libérée. Le modèle de secours n'est chargé que s'il sert.
- **Voix Pocket TTS** (étape 1.2) au lieu de Fish Speech : sur le processeur, en flux, coupable à tout moment (bouton « Couper la voix » ou touche Échap). L'interface s'ouvre une fois la voix prête. Comme dans la V0, Élise parle en mode vocal ; les messages écrits reçoivent une réponse écrite.

## 7. En cas de problème

- **Élise ne parle pas.** Le journal `logs/web.log` indique `[VOIX] Pocket TTS indisponible : ...`. Le plus souvent : pas de connexion Hugging Face (section 2 ter), ou conditions du modèle non acceptées.

- **`cublas64_12.dll` ou `cudnn` introuvable au chargement de Whisper.** Whisper (faster-whisper) a besoin des bibliothèques CUDA 12 et cuDNN 9. Elles sont normalement fournies par PyTorch ; sinon, les installer dans `.venv` :

  ```powershell
  .venv\Scripts\python.exe -m pip install nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*"
  ```

- **« Je n'arrive pas à joindre mon modèle principal ».** Vérifier le fichier `.env` et la connexion Internet. Le journal `logs/web.log` indique la cause (ligne `[MODELE] ... indisponible : ...`).

- **Port 8000 déjà utilisé.** Un ancien serveur tourne encore. Le lanceur l'arrête à la fermeture ; sinon, changer `PORT_WEB` dans `config.py`, et l'adresse dans `interfaces/static/loading.html`.

## 8. Vérifier une installation neuve (validation des étapes 1.0 à 1.2)

1. Cloner le dépôt dans un nouveau dossier.
2. Lancer `installer.ps1`.
3. Lancer `npx tauri dev`.
4. L'écran de démarrage passe Ollama et le serveur à READY, puis l'interface s'ouvre et répond à un message écrit. Le budget du mois s'affiche dans le panneau « Services ».
5. Pour l'étape 1.1, rejouer les scénarios de la phase 0 à travers la nouvelle couche (quelques centimes) :

   ```powershell
   .venv\Scripts\python.exe -m phase0.test_modeles --passage 6
   ```

   Le rapport est écrit dans `phase0/resultats/`.

Les données personnelles (`data/memoire.db`, `data/calendrier.db`…) ne sont pas dans le dépôt : un clone neuf démarre avec une mémoire vide.

# Installation d'Élise (Windows 11)

Phase 1, étape 1.0. Tout tourne sur le PC : plus besoin de WSL ni de Fish Speech.

## 1. Prérequis

À installer une fois, dans cet ordre :

| Outil | Pourquoi | Vérification |
|---|---|---|
| **Python 3.12** (python.org, avec le lanceur `py`) | Serveur, voix, mémoire | `py -3.12 --version` |
| **Node.js** (version LTS) | Interface Tauri (`npx tauri dev`) | `npm --version` |
| **Rust** (rustup) et les outils de compilation C++ de Visual Studio | Compilation de la coque Tauri | `cargo --version` |
| **Ollama** | Modèle de conversation de la V0 (jusqu'à l'étape 1.1) et mémoire | `ollama --version` |
| Pilote NVIDIA à jour | Whisper sur la carte graphique (jusqu'à l'étape 1.3) | `nvidia-smi` |

## 2. Installation

Ollama doit être lancé. Depuis la racine du projet :

```powershell
powershell -ExecutionPolicy Bypass -File installer.ps1
```

Le script :

1. vérifie les prérequis ;
2. crée l'environnement Python unique `.venv` (s'il n'existe pas) ;
3. installe PyTorch pour CUDA 12.8 (nécessaire pour la RTX 5070 Ti), puis `requirements.txt` ;
4. lance `npm install` ;
5. télécharge les modèles Ollama : `qwen3:14b` (conversation), `qwen3:4b` (mémoire), `bge-m3` (recherche dans la mémoire) ;
6. vérifie que les modules d'Élise s'importent.

Il peut être relancé sans risque et ne touche jamais au dossier `data/`.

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

Les chemins, le port et les noms des modèles sont dans `config.py`. Aucun secret n'y est écrit. Les clés (API Claude à l'étape 1.1) iront dans le fichier `.env`, qui n'est pas suivi par Git.

## 5. Services optionnels

- **Spotify** : créer `data/spotify.json` (`client_id`, `redirect_uri`), puis lancer la connexion. Il faut Internet et un compte Premium.

  ```powershell
  .venv\Scripts\python.exe -m modules.spotify connexion
  ```

## 6. Ce qui change depuis la V0

- **Un seul environnement Python** (`.venv`). L'ancien `.venv_tts` ne sert plus et peut être supprimé.
- **WSL et Fish Speech ne sont plus utilisés.** Le service `fish-elise` peut rester installé dans WSL : Élise ne le démarre plus.
- **Pas de voix jusqu'à l'étape 1.2.** Élise écoute toujours (bouton micro) mais répond à l'écran seulement. Pocket TTS arrive à l'étape 1.2 et demandera un compte Hugging Face ayant accepté les conditions du modèle (voir `phase0/voix/GUIDE.md`).

## 7. En cas de problème

- **`cublas64_12.dll` ou `cudnn` introuvable au chargement de Whisper.** Whisper (faster-whisper) a besoin des bibliothèques CUDA 12 et cuDNN 9. Elles sont normalement fournies par PyTorch ; sinon, les installer dans `.venv` :

  ```powershell
  .venv\Scripts\python.exe -m pip install nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*"
  ```

- **Port 8000 déjà utilisé.** Un ancien serveur tourne encore. Le lanceur l'arrête à la fermeture ; sinon, changer `PORT_WEB` dans `config.py`, et l'adresse dans `interfaces/static/loading.html`.

## 8. Vérifier une installation neuve (validation de l'étape 1.0)

1. Cloner le dépôt dans un nouveau dossier.
2. Lancer `installer.ps1`.
3. Lancer `npx tauri dev`.
4. L'écran de démarrage passe Ollama, Qwen et le serveur à READY, puis l'interface s'ouvre et répond à un message écrit.

Les données personnelles (`data/memoire.db`, `data/calendrier.db`…) ne sont pas dans le dépôt : un clone neuf démarre avec une mémoire vide.

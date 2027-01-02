# Installation d'Élise (Windows 11)

Phase 1, étapes 1.0 à 1.4. Tout tourne sur le PC, sauf le modèle de conversation (API Claude). Plus besoin de WSL ni de Fish Speech.

## 1. Prérequis

À installer une fois, dans cet ordre :

| Outil | Pourquoi | Vérification |
|---|---|---|
| **Python 3.12** (python.org, avec le lanceur `py`) | Serveur, voix, mémoire | `py -3.12 --version` |
| **Node.js** (version LTS) | Interface Tauri (`npx tauri dev`) | `npm --version` |
| **Rust** (rustup) et les outils de compilation C++ de Visual Studio | Compilation de la coque Tauri | `cargo --version` |
| **Ollama** | Mémoire (extraction, recherche) et modèle de secours | `ollama --version` |
| Pilote NVIDIA à jour | Modèles locaux d'Ollama (mémoire, secours) | `nvidia-smi` |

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

## 2 quater. Écoute (Parakeet)

La reconnaissance vocale est Parakeet TDT 0.6B v3, sur le processeur (aucune VRAM). Le modèle (environ 600 Mo) est téléchargé au premier lancement s'il n'est pas déjà sur le PC depuis la phase 0. L'audio du micro reste en mémoire : rien n'est écrit sur le disque.

Essai sur tes enregistrements de la phase 0 (taux d'erreur et délai) :

```powershell
.venv\Scripts\python.exe -m services.essai_ecoute --dossier D:\EliseV0\phase0\stt\enregistrements
```

Essai en direct au micro (Ctrl+C pour arrêter) :

```powershell
.venv\Scripts\python.exe -m services.essai_ecoute --micro
```

Les erreurs de vocabulaire connues se corrigent dans `config.py` (`CORRECTIONS_VOCABULAIRE`).

Sur une phrase courte, Parakeet entend parfois de l'anglais à la place de « Élise » (« It is. »). Un second modèle, **Canary 1B v2** (environ 1 Go, processeur, mémoire vive), réécoute alors la phrase en français imposé. Il ne sert qu'à ça : conversation fermée, phrase de moins de 2,5 s, sans « Élise » trouvé. Réglage : `SECOND_AVIS_REVEIL` dans `config.py`. Les deux modèles sont téléchargés par l'installeur.

## 2 quinquies. Conversation (au casque)

- L'écoute démarre avec Élise. Le bouton « Mettre l'écoute en pause » ferme le micro.
- Hors conversation, commence ta phrase par « Élise » (ou « Dis Élise »). Les autres phrases sont ignorées et jetées tout de suite.
- Après sa réponse, la conversation reste ouverte : plus besoin de dire « Élise ». Elle se ferme après 30 s de silence ou quand tu dis « merci, c'est bon ». L'état affiche « En conversation ».
- Parle pendant qu'elle parle ou réfléchit : elle se tait et répond à ta nouvelle phrase.
- **Suppression d'écho** : sa propre voix, captée par le micro, est retirée avant l'écoute (WebRTC, par la bibliothèque `livekit`, en local). Le journal affiche `[ECHO] Suppression d'écho active.` au démarrage. Le casque reste conseillé : les haut-parleurs n'ont pas encore été essayés.
- Pour la vérifier, au casque, volume habituel, Élise fermée :

  ```powershell
  .venv\Scripts\python.exe -m services.essai_ecoute --echo
  ```

  Élise parle deux fois une dizaine de secondes : d'abord tu te tais, puis tu parles par-dessus elle. L'essai ne la coupe pas pour de vrai : il compte ce que l'écoute aurait fait. Il cherche aussi le décalage entre la voix jouée et le micro (long avec un casque Bluetooth) et, si besoin, conseille une ligne `RETARD_REFERENCE_ECHO_MS = …` à mettre dans `config_local.py`. Attendu avec la bonne valeur : au premier passage, aucune coupure ni phrase ; au second, au moins une coupure et ta phrase reconnue.

Réglages (dans `config_local.py`) : `ECOUTE_AU_DEMARRAGE`, `FENETRE_CONVERSATION_S`, `SEUIL_INTERRUPTION_S`, `MOTS_REVEIL`, `SUPPRESSION_ECHO`.

**Étape 1.5 :**

- **Phrase d'attente** : seulement quand tu lui demandes de réfléchir (Sonnet : « réfléchis bien »…) ; si sa réponse tarde plus de 2 s, elle dit « Je regarde. », « Deux secondes. »…
- **Mode muet** : « Élise, mute » (ou « silence », « tais-toi ») ; elle se tait mais écoute et répond à l'écran. « Élise, reviens » (ou « tu peux parler ») pour la voix. Même chose avec le bouton « Mode muet ».
- **Nuit** (22 h – 7 h) : voix plus basse, débit normal, réponses brèves. **Désactivée pour l'instant** : `VOIX_NUIT_ACTIVE = True` dans `config_local.py` pour l'essayer.
- **Démarrage** : le cache du prompt et la mémoire sont préparés en arrière-plan pour que la première réponse soit plus rapide.

## 3. Lancement

```powershell
npx tauri dev
```

Serveur web seul, sans la coque Tauri :

```powershell
.venv\Scripts\python.exe -m uvicorn interfaces.web:app --host 127.0.0.1 --port 8000
```

Le serveur n'écoute que sur la machine locale (`127.0.0.1`) : il n'est pas joignable depuis le réseau. Il ne répond qu'à la page d'Élise : un autre site ouvert dans le navigateur est refusé (ligne `[SECURITE]` du journal).

## 4. Configuration

**Pour changer un réglage, ne modifie pas `config.py`** : copie `config_local.exemple.py` en `config_local.py` et mets-y tes valeurs. Ce fichier n'est jamais envoyé sur GitHub et ne bloque pas `git pull`.

```powershell
Copy-Item config_local.exemple.py config_local.py
```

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
- **Écoute Parakeet** (étape 1.3) au lieu de Whisper : plus précise, sur le processeur, fin de phrase en 0,5 s au lieu de 1,3 s, texte provisoire affiché pendant que tu parles. Whisper et son bouton dans l'interface ont disparu.
- **Voix Pocket TTS** (étape 1.2) au lieu de Fish Speech : sur le processeur, en flux, coupable à tout moment (bouton « Couper la voix » ou touche Échap). L'interface s'ouvre une fois la voix prête. Comme dans la V0, Élise parle en mode vocal ; les messages écrits reçoivent une réponse écrite.

## 7. En cas de problème

- **Élise ne parle pas.** Le journal `logs/web.log` indique `[VOIX] Pocket TTS indisponible : ...`. Le plus souvent : pas de connexion Hugging Face (section 2 ter), ou conditions du modèle non acceptées.

- **« Je n'arrive pas à joindre mon modèle principal ».** Vérifier le fichier `.env` et la connexion Internet. Le journal `logs/web.log` indique la cause (ligne `[MODELE] ... indisponible : ...`).

- **Élise se coupe toute seule, ou répond à ce qu'elle vient de dire.** Le micro capte sa voix. Vérifier que le journal affiche `[ECHO] Suppression d'écho active.` (sinon : `livekit` non installé, relancer `installer.ps1`), puis lancer l'essai `--echo` (section 2 quinquies) et baisser un peu le volume du casque.

- **Port 8000 déjà utilisé.** Un ancien serveur tourne encore. Le lanceur l'arrête à la fermeture ; sinon, changer `PORT_WEB` dans `config.py`, et l'adresse dans `interfaces/static/loading.js`.

## 7 bis. Mesurer la rapidité (étape 1.6)

Après une séance, **avant de relancer Élise** (le journal est remplacé à chaque lancement) :

```powershell
.venv\Scripts\python.exe -m services.rapport_perf
```

Il résume les lignes `[PERF] Réponse entendue …` (de la fin de ta phrase au son entendu, par étape) et les interruptions. Réglages à comparer, dans `config_local.py` : `FIN_DE_PHRASE_S`, `MEMOIRE_ANTICIPEE`, `PREMIER_MORCEAU_A_LA_VIRGULE`, `AUDIO_WASAPI`, `REFLEXION_CONVERSATION`. Pour la réflexion de Haiku, un essai à part compare les deux réglages (moins d'un centime) :

```powershell
.venv\Scripts\python.exe -m services.modele.essai_latence
```

## 8. Vérifier une installation neuve (validation des étapes 1.0 à 1.4)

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

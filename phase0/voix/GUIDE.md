# Test d'écoute des voix — guide d'installation (Windows, PowerShell)

Objectif : écouter les mêmes phrases d'Élise dites par plusieurs voix locales, et
mesurer leur vitesse et leur consommation de mémoire graphique (D65, D91, D128).

Chaque moteur s'installe dans **son propre environnement Python**, pour que leurs
dépendances ne se gênent pas entre elles ni avec la V0. Toutes les commandes se
lancent depuis `D:\EliseV0`.

## Les moteurs testés

| Moteur | Ce qu'on teste | Matériel | Pourquoi |
|---|---|---|---|
| **Pocket TTS** (Kyutai, labo français, licence MIT) | Voix française « estelle » et clonage de la voix de la V0 | Processeur (carte graphique en option) | Très léger, sortie en flux : candidat pour la vitesse et le mode léger (D129). |
| **Qwen3-TTS 1.7B** (Alibaba, Apache 2.0) | Clonage de la voix de la V0, et deux voix guidées par une consigne de style, **chuchotement compris** | Carte graphique | Le plus prometteur en naturel et en expressivité ; accepte des consignes (« chuchote »). |
| **Kokoro 82M** (Apache 2.0) | Voix française intégrée | Processeur ou carte graphique | Très léger ; sert de point de comparaison. Facultatif. |
| **Fish Speech** (la V0) | La voix actuelle | Carte graphique, dans WSL | La référence à battre. Facultatif. |

Écartés pour ce premier tour : Chatterbox (projet arrêté en août 2026), Kyutai TTS 1.6B (installation sous Windows incertaine), CosyVoice (prise en charge du français à confirmer). On y reviendra si aucun candidat ne convient.

## 0. Avant de commencer

- Environ **15 Go d'espace disque** (modèles et environnements).
- **Python 3.12** : vérifie avec la commande ci-dessous. Si elle échoue, installe Python 3.12 depuis python.org (coche « Add to PATH »).

```powershell
py -3.12 --version
```

- Récupère la dernière version du dépôt. Si Git refuse à cause d'un rapport déjà présent chez toi (comme les fois précédentes), renomme d'abord ta copie locale :

```powershell
Rename-Item phase0\resultats\rapport_modeles_p3_2026-12-01_1612.md rapport_p3_copie_locale.md
```

```powershell
git pull
```

- **Facultatif, mais améliore le clonage de Qwen3-TTS** : écris dans `phase0\voix\reference.txt` la phrase exacte prononcée dans les 15 premières secondes de `data\voices\voix_elise.wav`.

## 1. Pocket TTS (le plus simple, environ 5 minutes)

```powershell
py -3.12 -m venv .venv_pocket
```

```powershell
.venv_pocket\Scripts\activate
```

```powershell
python -m pip install pocket-tts soundfile
```

```powershell
python -m phase0.test_voix --moteur pocket
```

```powershell
deactivate
```

### 1 bis. Débloquer le clonage de voix de Pocket TTS

Le clonage de Pocket TTS est réservé aux personnes qui ont accepté ses conditions d'utilisation sur Hugging Face. Sans cela, seule la voix « estelle » fonctionne.

1. Crée un compte gratuit sur huggingface.co (ou connecte-toi).
2. Va sur la page du modèle `kyutai/pocket-tts` et accepte les conditions.
3. Dans les paramètres de ton compte, section « Access Tokens », crée un jeton de type **Read** et copie-le.
4. Connecte ton PC, puis relance le test (la commande de connexion te demande le jeton : colle-le dans le terminal, jamais dans le chat) :

```powershell
.venv_pocket\Scripts\activate
```

```powershell
hf auth login
```

```powershell
python -m phase0.test_voix --moteur pocket
```

```powershell
deactivate
```

Si la commande `hf` est introuvable, installe-la d'abord avec `python -m pip install -U huggingface_hub`.

## 2. Qwen3-TTS (carte graphique, téléchargement de plusieurs Go)

Ta RTX 5070 Ti a besoin d'une version de PyTorch compilée pour CUDA 12.8 : on l'installe en premier.

```powershell
py -3.12 -m venv .venv_qwen
```

```powershell
.venv_qwen\Scripts\activate
```

```powershell
python -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128
```

```powershell
python -m pip install -U qwen-tts soundfile
```

Vérifie que la carte graphique est bien vue. La commande doit afficher `True` suivi du nom de ta carte :

```powershell
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
```

Si elle affiche `False`, l'installation de `qwen-tts` a remplacé PyTorch par une version sans carte graphique. Réinstalle-le :

```powershell
python -m pip install --force-reinstall torch torchaudio --index-url https://download.pytorch.org/whl/cu128
```

Puis lance le test (le premier lancement télécharge les deux modèles) :

```powershell
python -m phase0.test_voix --moteur qwen
```

```powershell
deactivate
```

### 2 bis. Qwen3-TTS 0.6B (plus petit, pour mesurer le gain de vitesse)

Dans le même environnement que Qwen3-TTS :

```powershell
.venv_qwen\Scripts\activate
```

```powershell
python -m phase0.test_voix --moteur qwen_06
```

Puis la même chose sans la simulation d'entrée en flux, qui pourrait ralentir le modèle :

```powershell
python -m phase0.test_voix --moteur qwen_06_direct
```

```powershell
deactivate
```

## 3. Kokoro (facultatif)

Kokoro a besoin du programme **espeak-ng** pour le français : installe le fichier `.msi` de la dernière version depuis la page « Releases » du projet espeak-ng sur GitHub.

```powershell
py -3.12 -m venv .venv_kokoro
```

```powershell
.venv_kokoro\Scripts\activate
```

```powershell
python -m pip install "kokoro>=0.9.4" soundfile
```

```powershell
python -m phase0.test_voix --moteur kokoro
```

```powershell
deactivate
```

Si le test échoue sur le nom de voix `ff_siwis`, c'est que la voix française porte un autre nom : dis-le-moi.

## 4. Fish Speech, la voix de la V0 (facultatif)

Démarre le service Fish de la V0, puis lance le test depuis n'importe lequel des environnements ci-dessus :

```powershell
wsl -d Ubuntu-24.04 -u root systemctl start fish-elise.service
```

```powershell
.venv_pocket\Scripts\activate
```

```powershell
python -m phase0.test_voix --moteur fish
```

## 5. Rapport et écoute

```powershell
python -m phase0.test_voix --rapport
```

Le rapport est créé dans `phase0\resultats\rapport_voix_….md`, avec les mesures et une grille d'écoute. Les fichiers audio sont dans `phase0\voix\sorties\<moteur>\<voix>\` (ils ne sont pas envoyés sur Git).

Écoute chaque voix sur les huit phrases, remplis la grille si tu en as l'énergie, puis envoie-moi le rapport. Le plus important : **quelle voix te donne envie de lui parler**, et laquelle chuchote de façon crédible.

En cas d'erreur, envoie-moi simplement les dernières lignes affichées par le terminal.

## 6. Dernier tour sur la voix : expressivité et chuchotement

Choix provisoire après le premier tour : Pocket TTS avec clonage (D131). Ce tour teste deux améliorations, en une dizaine de minutes.

- **Variante `24l`** : le modèle français plus gros de Pocket TTS, peut-être plus expressif (et un peu plus lent).
- **Chuchotement par traitement du son** : la phrase 08 est retravaillée sans modèle (on garde la forme de la voix et on remplace la vibration des cordes vocales par un souffle). Le résultat est écrit dans `08_chuchote_dsp.wav`, à côté de la version normale.

```powershell
git pull
```

```powershell
.venv_pocket\Scripts\activate
```

Le modèle actuel, avec le chuchotement :

```powershell
python -m phase0.test_voix --moteur pocket --normaliser --chuchoter
```

Le modèle plus gros, avec le chuchotement :

```powershell
python -m phase0.test_voix --moteur pocket --variante 24l --normaliser --chuchoter
```

```powershell
deactivate
```

Les fichiers sont dans `phase0\voix\sorties\pocket_norm\clone_elise\` et `phase0\voix\sorties\pocket_24l_norm\clone_elise\`. À écouter :

1. La phrase **02_humour** et la phrase **05_alerte** des deux modèles : laquelle est la moins plate ?
2. Les deux fichiers **08_chuchote_dsp.wav** : est-ce un chuchotement crédible, ou un souffle bizarre ?

Puis pousse les mesures sur Git (au lieu de me les envoyer) :

```powershell
git add phase0\voix\sorties\pocket_norm\mesures.json phase0\voix\sorties\pocket_24l_norm\mesures.json -f
```

```powershell
git commit -m "test(phase0): mesures du dernier tour sur la voix"
```

```powershell
git push
```

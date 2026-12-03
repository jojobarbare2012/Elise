# Test de la reconnaissance vocale — guide (Windows, PowerShell)

Objectif : choisir le moteur qui transcrit le mieux **ta** voix, avec **ton** micro, assez vite pour une conversation (D27, D29). Tu enregistres dix phrases une seule fois (environ 5 minutes), puis chaque moteur transcrit les mêmes fichiers.

| Moteur | Pourquoi on le teste |
|---|---|
| **Whisper medium** (`whisper_medium`) | Celui de la V0, avec ses réglages : la référence à battre. |
| **Whisper large-v3-turbo** (`whisper_turbo`) | Plus précis que medium et bien plus rapide que large-v3. |
| **Kyutai STT 1B** (`kyutai`) | Labo français, français et anglais, conçu pour transcrire **pendant** qu'on parle (0,5 s de retard). |
| **NVIDIA Parakeet TDT 0.6B v3** (`parakeet`) | 25 langues européennes, très rapide, tourne sur le processeur (laisse la carte graphique libre). |

Voxtral Realtime (Mistral) est écarté : il demande au moins 16 Go de mémoire graphique, soit toute ta carte.

Les enregistrements de ta voix **restent sur ton PC** (le dossier est ignoré par Git) et tu peux les supprimer après le test.

## 1. Installation (une fois)

```powershell
git pull
```

```powershell
py -3.12 -m venv .venv_stt
```

```powershell
.venv_stt\Scripts\activate
```

```powershell
python -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128
```

```powershell
python -m pip install faster-whisper transformers accelerate "onnx-asr[cpu,hub]" sounddevice soundfile
```

Vérifie que la carte graphique est bien vue (la commande doit afficher `True`) :

```powershell
python -c "import torch; print(torch.cuda.is_available())"
```

Si elle affiche `False`, réinstalle PyTorch :

```powershell
python -m pip install --force-reinstall torch torchaudio --index-url https://download.pytorch.org/whl/cu128
```

## 2. Enregistrer les dix phrases

Utilise ton micro habituel, à ta distance et à ton débit habituels, dans ton environnement habituel. Le but est de tester les vraies conditions, pas un studio.

```powershell
python -m phase0.test_stt --enregistrer
```

Pour chaque phrase : Entrée, tu parles, Entrée. La phrase 4 se dit **avec des hésitations** (c'est voulu). Si une phrase est ratée, refais-la seule, par exemple la 4 :

```powershell
python -m phase0.test_stt --enregistrer --phrase 4
```

## 3. Lancer les quatre moteurs

Le premier lancement de chaque moteur télécharge son modèle (plusieurs Go en tout).

```powershell
python -m phase0.test_stt --moteur whisper_medium
```

```powershell
python -m phase0.test_stt --moteur whisper_turbo
```

```powershell
python -m phase0.test_stt --moteur kyutai
```

```powershell
python -m phase0.test_stt --moteur parakeet
```

Si un moteur plante, passe au suivant et garde les dernières lignes affichées.

## 4. Rapport

```powershell
python -m phase0.test_stt --rapport
```

Puis pousse les résultats sur Git (les transcriptions et mesures, pas les enregistrements) :

```powershell
git add phase0\stt\sorties phase0\resultats
```

```powershell
git commit -m "test(phase0): résultats de la reconnaissance vocale"
```

```powershell
git push
```

```powershell
deactivate
```

Après le test, tu peux supprimer tes enregistrements :

```powershell
Remove-Item -Recurse phase0\stt\enregistrements
```

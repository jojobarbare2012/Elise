# Phase 0 — audit et tests préalables

Aucune ligne de code de la nouvelle architecture avant la fin de cette phase (chapitre 10 du cahier des charges).

| Test | Statut | Comment le lancer |
|---|---|---|
| Audit de la V0 | **Fait** | Chapitre 10, section 2 du cahier des charges |
| Modèles de conversation (Haiku, Sonnet) | **Fait** : Haiku avec réflexion pour la conversation, Sonnet pour le complexe (D130) | `phase0/test_modeles.py`, résultats dans `resultats/` |
| Voix (synthèse vocale) | **Fait** : Pocket TTS, modèle standard, avec clonage (D131, D132) ; voix basse la nuit, vrai chuchotement reporté (D133) | `voix/GUIDE.md` |
| Reconnaissance vocale | **Fait** : Parakeet v3 sur le processeur (D134) | `stt/GUIDE.md`, analyse dans `resultats/` |
| Modèle local de secours | **Fait** : ministral-3:8b, rôle restreint (D136) | Section ci-dessous |
| Prompt de la phase 1 sur Haiku | **Fait** : 30/32, validé (D135) | `python -m phase0.test_modeles --passage 5` |
| Atelier (Haiku contre Sonnet sur un vrai chapitre) | **Fait** : Haiku pour les QCM, Sonnet pour les cartes (D137) | Test dans l'interface de l'atelier |
| Mémoire graphique | **Fait** : voix et reconnaissance vocale sur le processeur (0 Mo), modèle principal en ligne ; seuls la mémoire (qwen3:4b, bge-m3) et le secours (ministral-3:8b, environ 6 Go) utilisent la carte, à la demande | Mesures des tests ci-dessus |

## Modèle local de secours (passage 4 du test des modèles)

Le modèle de secours prend le relais quand le budget du mois est épuisé ou qu'internet est coupé (D95). Il doit parler bien français, savoir utiliser des outils, et tenir dans la mémoire graphique à côté de la reconnaissance vocale (D128). Candidats :

| Modèle | Taille | Pourquoi |
|---|---|---|
| `qwen3:4b` | ~3 Go | Déjà utilisé par la mémoire de la V0. |
| `qwen3.5:4b` | ~3-4 Go | Successeur, le plus cité parmi les petits modèles. |
| `ministral-3:8b` | ~6 Go | Mistral, français d'origine, outils pris en charge par Ollama. |

Ollama doit être lancé (comme pour la V0). Dans n'importe quel environnement Python du projet :

```powershell
python -m pip install ollama
```

```powershell
ollama pull qwen3.5:4b
```

```powershell
ollama pull ministral-3:8b
```

```powershell
python -m phase0.test_modeles --passage 4
```

Le test est gratuit (tout est local) et rejoue les 16 scénarios des passages précédents, plus un calcul technique qui vérifie que le modèle prévient qu'il est en mode secours. Si `ollama pull qwen3.5:4b` échoue, le nom n'existe peut-être pas : le test continuera avec les deux autres.

Pendant le test, `ollama ps` dans un autre terminal indique la mémoire occupée par le modèle.

Puis pousse le rapport :

```powershell
git add phase0\resultats
```

```powershell
git commit -m "test(phase0): modèles locaux de secours"
```

```powershell
git push
```

# Phase 1 — Conversation vocale rapide et fluide : plan technique

> **Statut : brouillon, à valider par Jonathan.** Rédigé pendant la phase 0, avant la fin des tests. Les choix marqués *(selon phase 0)* attendent un résultat de test. Aucun code de la phase 1 n'est écrit avant la fin de la phase 0.

## 1. Objectif

Une conversation vocale **nettement plus rapide et plus fluide que la V0**, qu'on peut **interrompre à tout moment** (D26, D27, D28, D110). C'est la seule priorité de la phase 1 : la mémoire (phase 2) et les actions (phase 3) restent celles de la V0, sans régression.

**Critères de validation** (chapitre 08, section 7) :

| Mesure | Objectif |
|---|---|
| Fin de ma phrase → début de la réponse vocale, demande simple | Moins d'une seconde |
| Je parle pendant qu'elle parle → elle se tait | Quelques centaines de millisecondes |
| Demande qui demande de réfléchir | Elle le signale en moins d'une seconde |
| Transcription | Fiable malgré hésitations, bégaiement, micro d'entrée de gamme |
| Coût | Suivi en direct, alerte à 80 %, bascule sur le secours au plafond |

## 2. Périmètre

**Dans la phase 1 :**
- écoute permanente, réveil par « Élise », fenêtre de conversation (D14, D111) ;
- reconnaissance vocale en flux et détection rapide de la fin de phrase ;
- couche d'abstraction du modèle : Haiku par défaut, Sonnet pour le complexe, Ollama en secours, cache du prompt, budget (D93 à D98, D130) ;
- nouveau prompt d'Élise (`docs/phase1/prompt_elise.md`) ;
- voix Pocket TTS en flux, avec normalisation du texte (D131) ;
- interruption, mode muet, voix de nuit, phrase d'attente, états pour l'interface (D14, D39, D61, D126) ;
- socle technique : `requirements.txt`, configuration centrale, serveur limité à la machine locale (audit, section 2).

**Hors phase 1 :** refonte de la mémoire (phase 2), Google Agenda et garde-fous A/B/C (phase 3), identification de la voix (D101 : seul Jonathan parle pour l'instant), HUD, domotique, portabilité.

## 3. La chaîne vocale cible

```
Micro (toujours ouvert, 16 kHz)
  → Détection de parole (Silero, gardée de la V0)
      ├─ pendant qu'Élise parle : déclenche l'INTERRUPTION
      └─ sinon : envoie l'audio à la reconnaissance
  → Reconnaissance vocale en flux (moteur choisi en phase 0)
      → texte partiel (interface) → fin de phrase détectée
  → Réveil : la phrase commence par « Élise » ? ou conversation déjà ouverte ?
  → Cœur : prompt + historique + mémoire (V0) → modèle en flux (Haiku/Sonnet/secours)
      → boucle d'outils (outils de la V0)
  → Découpage en phrases + normalisation (nombres, sigles, unités, dates)
  → Pocket TTS en flux (annulable)
  → Haut-parleur / écouteurs (lecture par petits morceaux, coupable)
```

Chaque étape travaille en parallèle des autres et communique par des files d'attente : la voix commence à parler pendant que le modèle écrit encore, et la reconnaissance continue d'écouter pendant que la voix parle.

## 4. Composants

Les noms renvoient aux modules du chapitre 07.

1. **Capture audio** (Voix). Flux micro ouvert en permanence, par blocs de 32 ms. Aucun fichier écrit sur le disque (D100 ; la V0 écrivait `micro_capture.wav`).
2. **Détection de parole** (Voix). Silero, gardé de la V0. Deux usages : découper ce qu'il faut transcrire, et repérer que Jonathan prend la parole pendant qu'Élise parle.
3. **Reconnaissance vocale** (Voix). **Parakeet TDT 0.6B v3 sur le processeur** (D134), Whisper turbo en alternative. Puis **couche de correction** : commandes courtes par ressemblance, vocabulaire de Jonathan par une liste. Texte partiel envoyé à l'interface. **Fin de phrase** : passer des 1,3 s de silence de la V0 à environ 0,5 s, avec une marge si la phrase semble inachevée (« et… », « parce que… »).
4. **Réveil et fenêtre de conversation** (Dialogue, D111). Hors conversation, seules les phrases qui commencent par « Élise » sont traitées. Pendant une conversation, toutes les phrases le sont, jusqu'à un silence prolongé (environ 30 s, à régler) ou « merci, c'est bon ». La détection du nom se fait sur la transcription : pas de modèle dédié en phase 1. Un petit modèle de mot de réveil sur le processeur viendra avec le mode léger (D129).
5. **Couche d'abstraction du modèle** (Raisonnement). Un seul point d'entrée, plusieurs fournisseurs : API Claude (Haiku 5.5 effort bas avec réflexion adaptative ; Sonnet 5.5 avec réflexion) et Ollama (secours : ministral-3:8b, rôle restreint, D136). Réponse en flux, boucle d'outils, cache du prompt, historique en fenêtre glissante (la V0 ne le tronquait jamais), compteur de dépenses persistant, alerte à 80 %, bascule au plafond. Plus aucun appel direct à un fournisseur dans le cœur (audit, section 2).
6. **Prompt** (Dialogue et personnalité). Fichier à part, versionné (`docs/phase1/prompt_elise.md`). Le contexte qui change à chaque appel (heure, mémoire) est placé **après** la partie mise en cache, sinon le cache ne sert jamais.
7. **Préparation du texte pour la voix** (Voix). Réutilise `extraire_segments_tts`, `FiltreTTSCODE` et `nettoyer_texte` de la V0, plus la normalisation des nombres de la phase 0, étendue aux unités et aux dates.
8. **Synthèse vocale** (Voix). Pocket TTS sur le processeur, en flux (`generate_audio_stream`), avec un signal d'arrêt pour l'interruption. Voix clonée de la V0, chargée une fois au démarrage.
9. **Lecture** (Voix). Lecture par petits morceaux dès le premier reçu, vidable instantanément.
10. **Interruption** (Voix et Dialogue). Si Jonathan parle plus d'environ 300 ms pendant qu'Élise parle : arrêt de la lecture, de la synthèse et du modèle, puis l'historique note que la réponse a été coupée. La phrase de Jonathan est traitée normalement.
11. **Phrase d'attente** (Discrétion, D61, D130). Si aucun texte n'arrive au bout d'environ une seconde (outil en cours, réflexion longue), Élise dit une phrase courte et naturelle, générée localement (« Je regarde. »), et l'animation du logo passe en « réfléchit ».
11 bis. **Alertes de danger prédéfinies** (Discrétion, D121, D136). Des mots-clés (javel, chlore, court-circuit…) déclenchent un message d'alerte écrit à l'avance, quel que soit le modèle qui répond : la sécurité ne dépend pas du modèle de secours.
12. **Mode muet et nuit** (Discrétion, D14, D9, D39). « Élise, mode muet » : elle se tait mais continue d'écouter. La nuit, **voix basse** : volume réduit, débit plus lent, réponses plus brèves (D133). Le vrai chuchotement est reporté après la phase 1.
13. **États** (Interfaces). REPOS, ÉCOUTE, RÉFLEXION, PAROLE, MUET, diffusés à l'interface pour l'animation du logo (D126). L'état de la V0 était modifié par plusieurs fils d'exécution sans protection : à corriger.

## 5. Budget de latence (demande simple)

| Étape | Cible |
|---|---|
| Détection de la fin de phrase | 300 à 500 ms |
| Fin de la transcription | 100 à 200 ms (moteur en flux) |
| Premier mot du modèle | environ 500 ms (Haiku, mesuré en phase 0) |
| Premier son de la voix | environ 100 ms (Pocket, mesuré en phase 0) |
| Début de la lecture | environ 50 ms |
| **Total** | **environ 1 à 1,3 s** |

L'objectif d'une seconde est donc atteignable de justesse : chaque étape sera chronométrée dans les journaux (`[PERF]`, comme dans la V0), et c'est la détection de fin de phrase qui offre le plus de marge.

## 6. Étapes de travail

Chaque étape se termine par une démonstration et une mesure.

| Étape | Contenu | Validation |
|---|---|---|
| **1.0 Socle** | `requirements.txt`, configuration centrale (modèles, ports, chemins), environnement Windows documenté, serveur limité à la machine locale, Fish et WSL retirés de la chaîne vocale | La V0 démarre depuis un environnement neuf, en une commande |
| **1.1 Modèle** | Couche d'abstraction, prompt dans un fichier, cache, compteur de dépenses, secours Ollama, tests sans réseau | Les scénarios de la phase 0 passent par la nouvelle couche ; coût affiché |
| **1.2 Voix** | Pocket TTS en flux, normalisation, lecture coupable | Premier son mesuré ; coupure instantanée |
| **1.3 Écoute** | Reconnaissance en flux, fin de phrase rapide | Erreurs sur les mots et délai mesurés sur les enregistrements de la phase 0 |
| **1.4 Conversation** | Écoute permanente, réveil « Élise », fenêtre de conversation, interruption | Conversation de cinq minutes sans bouton ; interruption mesurée |
| **1.5 Finitions** | Mode muet, voix de nuit, phrase d'attente, états pour l'interface | Scénarios de la journée type (chapitre 01) |
| **1.6 Validation** | Mesures finales, comparaison avec la V0 | Critères de la section 1 |

## 7. Risques identifiés

1. **Écho.** Avec des haut-parleurs, le micro entend Élise et croit que Jonathan l'interrompt. Avec un casque ou des écouteurs (D79), pas de problème. Pour les haut-parleurs, il faudra une suppression d'écho (par exemple celle de WebRTC) : à prévoir comme sous-tâche de 1.4. **En attendant, la phase 1 se teste au casque.**
2. **Délai réseau vers l'API** : il s'ajoute au premier mot du modèle et ne se maîtrise pas. Le mesurer depuis le PC de Jonathan dès l'étape 1.1.
3. **Cache du prompt** : il expire après 5 minutes sans échange. Après une pause, le premier message est plus lent et un peu plus cher. Option : un cache d'une heure (écriture plus chère), à mesurer.
4. **Clonage Pocket TTS** : il demande un compte Hugging Face et l'acceptation des conditions. À documenter dans l'installation.
5. **Windows** : périphériques audio, chemins, bibliothèques CUDA. Tout tester sur le PC réel, pas seulement en simulation.
6. **Mémoire graphique** : reconnaissance vocale et modèle de secours ensemble, plus les usages de Jonathan (D128). La voix sur le processeur aide ; le secours n'est chargé qu'à la demande.

## 8. Ce qui est réutilisé de la V0

Mémoire (`core/memoire.py`) et ses outils, personnalité (intégrée au nouveau prompt), outils (applications, Spotify, calendrier, tâches), découpage et nettoyage du texte pour la voix, Silero VAD, coque Tauri et protocole `[SETUP]` du lanceur (audit, section 2.2).

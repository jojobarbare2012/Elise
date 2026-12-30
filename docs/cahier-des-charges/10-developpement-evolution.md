# 10 — Développement et évolution

> **Statut : v1 validée le 2026-12-01.** Décision D110 et phase 0 validée par l'utilisateur. Audit de la V0 réalisé (section 2).
> Les passages marqués *(validé, D127)* sont des propositions de Claude validées par l'utilisateur.

## 1. Principe

On ne développe pas à tâtons : chaque phase a un objectif, un périmètre et des critères de validation. Une phase n'est terminée que lorsque ses critères sont vérifiés en usage réel.

## 2. Audit de la V0

> Réalisé le 2026-12-01 sur la branche `main` (dernier commit du 2026-11-20), supposée identique à `D:/EliseV0`. Lecture seule : aucun fichier de la V0 n'a été modifié. La V0 n'a pas évolué depuis cette date (confirmé). La branche de l'atelier (`claude/dreamy-lamport-gmfx1e`) n'est pas auditée en détail : seul son README a été lu.

### 2.1 Constat général

La V0 est **plus avancée que ne le dit le document de passation**. La réponse du modèle est déjà diffusée phrase par phrase vers la synthèse vocale, avec une file de génération et une file de lecture en parallèle. La lenteur ne vient donc pas d'une « génération complète avant synthèse », mais de quatre causes précises :

1. **Fin de parole lente.** Élise attend **1,3 s de silence** avant de considérer que j'ai fini, puis transcrit toute la phrase d'un bloc (Whisper medium, recherche en faisceau de 5, via un fichier WAV écrit sur le disque). Ce délai fixe s'ajoute avant même que le modèle commence à réfléchir. *(services/stt.py)*
2. **Synthèse par phrase entière.** Fish Speech, qui tourne dans WSL, renvoie un fichier audio complet par phrase : le premier son attend la synthèse complète de la première phrase. *(services/tts.py)*
3. **Aucune interruption possible.** Le micro attend que la voix ait fini de parler avant de réécouter, et la lecture ne peut pas être stoppée. Le fonctionnement est strictement « chacun son tour ». *(interfaces/web.py, worker_vocal)*
4. **Carte graphique saturée.** Qwen 3 14B, Whisper, Fish Speech, qwen3:4b (mémoire) et bge-m3 se partagent les 16 Go de VRAM.

Autres limites structurelles : une seule réponse à la fois (verrou unique, incompatible avec le travail en parallèle, D62), l'écoute s'active par un bouton (pas d'écoute permanente, D14), et le modèle `qwen3:14b` est appelé directement depuis le cœur, à plusieurs endroits.

### 2.2 Décisions par composant

| Composant | Décision | Raison |
|---|---|---|
| **Mémoire** (`core/memoire.py`) | **Garder** | Déjà très proche du chapitre 04 : détection des doublons et contradictions, souvenirs remplacés désactivés et non effacés (= historique, D59), confirmation pour les souvenirs importants (D58), socle injecté à chaque message, recherche par similarité (bge-m3) et par mots (FTS5). 50 tests réussis. L'extraction tourne en **local** (qwen3:4b), ce qui respecte D48. |
| Mémoire : journal brut des échanges | **Refactoriser** | Il garde tout, indéfiniment. Il faut appliquer la conservation temporaire puis la compaction (D103) et ajouter la demande de confirmation en cas d'ambiguïté (D60). |
| **Outils mémoire** (`modules/memoire.py`) | **Garder** | Retenir, oublier en deux temps, chercher : correspond à D56. |
| **Personnalité** (`core/personnalite.py`) | **Garder et enrichir** | Déjà proche du chapitre 02 (ton direct, humour situationnel, contradiction, pas d'emoji, adaptation au contexte, exemples). À compléter : pédagogie (D22, D23), sources et doutes (D4), désaccord argumenté (D36, D37), IA assumée (D31). |
| Règles de base (`PROMPT_BASE`) | **Garder** | « Ne pas inventer une action non confirmée », « l'outil est la source de vérité », dates résolues par le code. |
| **Découpage pour la voix** (`extraire_segments_tts`, `FiltreTTSCODE`, `nettoyer_texte`) | **Garder** | Indépendant du moteur vocal : retire le code, coupe aux bonnes respirations, épelle les sigles. |
| **File de synthèse** (`GestionnaireTTS`) | **Refactoriser** | Bon principe (génération et lecture en parallèle), mais il faut pouvoir vider les files et couper la lecture instantanément, et lire l'audio en flux continu. |
| **Détection de parole** (Silero VAD) | **Garder** | Léger, local, adapté. |
| **Reconnaissance vocale** (`services/stt.py`) | **Refactoriser ou remplacer** | Passer au flux continu ou raccourcir fortement la fin de parole ; ne plus écrire l'audio sur le disque (D100) ; garder les mots-clés. Moteur à choisir en phase 0. |
| **Fish Speech** (`services/fish.py`, WSL) | **Remplacer** | Voix jugée robotique, dépendance à WSL. Remplacée par la voix choisie au test d'écoute (D91). |
| **Qwen 3 14B** via Ollama | **Remplacer** | Par Haiku 5.5 / Sonnet 5.5 derrière une couche d'abstraction (D93, D94). Libère l'essentiel de la VRAM. |
| **Cœur conversationnel** (`core/elise.py`) | **Refactoriser** | Remplacer les appels directs à Ollama par la couche d'abstraction ; tronquer l'historique ; permettre les tâches de fond ; supprimer l'affichage intégral des messages dans les journaux (la mémoire et la santé y apparaissent en clair). |
| **Boucle vocale** (`worker_vocal`) | **Refactoriser** | Écoute permanente, interruption à tout moment, mode muet. C'est le cœur de la phase 1. |
| **Calendrier** (`modules/calendrier.py`) | **Refactoriser** | Garder la résolution des dates relatives par le code et la couche d'outils ; ajouter la synchronisation avec un agenda standard (D87) ; corriger les événements sur plusieurs jours. |
| **Tâches** (`modules/taches.py`) | **Refactoriser** | Fichier JSON simple ; à rapprocher de l'agenda standard (D86, D87). |
| **Applications** (`modules/applications.py`) | **Garder** | Recherche dans le menu Démarrer, le Bureau et le registre ; une ressemblance de nom ne lance rien sans confirmation (cohérent avec D67). Spécifique à Windows, ce qui convient à la phase 1. |
| **Spotify** (`modules/spotify.py`) | **Garder** | Fonctionnel, chaque commande est vérifiée. Dépendance au cloud déjà signalée. |
| **Coque Tauri et lanceur** | **Garder et refactoriser** | Le protocole `[SETUP]` est utile. Retirer WSL une fois Fish remplacé ; configuration centrale ; `requirements.txt`. |
| **Interface web** (`interfaces/static/`) | **Remplacer plus tard** | Par l'icône discrète et le HUD (D51 à D53), en style comics depuis le 2026-12-30 (D140). L'atelier, en « HUD holographique », sera à accorder lors de son intégration. |
| **Sécurité réseau** | **Corriger** | Le serveur écoute sur toutes les interfaces (`0.0.0.0`) sans authentification, et la politique de sécurité (CSP) de Tauri est désactivée. En phase 1, n'écouter qu'en local. |
| `services/gestionnaire.py`, `services/vocal.py` | **Supprimer** | Fichiers vides. |
| `tests/test_llm.py`, `tests/test_stream.py` | **Supprimer** | Obsolètes (imports `module.tache` qui n'existent plus). |
| `tests/test_memoire.py`, `tests/test_confirmation_vocale.py` | **Garder** | Tests utiles ; le second dépend du paquet de reconnaissance vocale. |
| `claude.md` | **Mettre à jour** | Il décrit l'ancienne vision (Qwen, serveur Linux) : à réécrire à partir de ce cahier des charges une fois validé. |

### 2.3 Ce qui n'existe pas encore

- Interruption pendant que la voix parle, et arrêt immédiat de la lecture.
- Écoute permanente et mode muet.
- Détection du destinataire : savoir quand je parle **à Élise** et non à quelqu'un d'autre (point à trancher).
- Identification de la voix.
- Chuchotement.
- Couche d'abstraction du modèle, suivi du budget, modèle de secours.
- Niveaux A, B et C formalisés, journal d'annulation, tri local des données sensibles.

### 2.4 Conséquence pour la phase 1

La phase 1 n'est **pas une réécriture complète**. Elle porte sur la chaîne vocale (reconnaissance, synthèse, boucle d'écoute, interruption) et sur le branchement du nouveau modèle. La mémoire, la personnalité, les outils et le découpage pour la voix sont réutilisés. *(validé, D127)*

## 3. Phases de développement

### Phase 0 — Audit et tests préalables

Aucune ligne de code de la nouvelle architecture avant la fin de cette phase.

- Audit de la V0 (section 2). *(D10)*
- **Test d'écoute** des voix locales en français : **fait** le 2026-12-01 (Pocket TTS, Qwen3-TTS). Choix provisoire : Pocket TTS avec clonage (D131). Restent l'expressivité et le chuchotement. Script : `phase0/test_voix.py` ; guide : `phase0/voix/GUIDE.md`.
- ~~**Test de Haiku 5.5** sur mes vrais usages~~ : **fait** le 2026-12-01, trois passages, configuration validée (D130). Script : `phase0/test_modeles.py` ; résultats : `phase0/resultats/`.
- ~~**Test de l'atelier**~~ : **fait** le 2026-12-03, Haiku pour les QCM, Sonnet pour les cartes (D137).
- **Mesure de la VRAM** : reconnaissance vocale, synthèse vocale, identification et modèle de secours ensemble, avec un **plafond qui laisse de la marge** pour mes propres usages. *(D74, D128)*
- ~~Choix du moteur de reconnaissance vocale~~ : **fait** le 2026-12-03, Parakeet v3 sur le processeur (D134). Script : `phase0/test_stt.py`.
- ~~Choix du modèle local de secours~~ : **fait** le 2026-12-03, ministral-3:8b avec rôle restreint (D136). Prompt de la phase 1 validé (D135).

**Validation :** une voix choisie à l'écoute, un modèle de conversation validé, une répartition de la VRAM mesurée, l'audit rédigé.

### Phase 1 — Conversation vocale rapide et fluide *(D110)*

Plan technique détaillé : `docs/phase1/plan.md` ; prompt : `docs/phase1/prompt_elise.md` (brouillons à valider).

- Écoute permanente avec détection de parole locale.
- Transcription en flux continu, robuste à ma façon de parler.
- Réponse vocale en flux continu, coupable à tout moment.
- Modèle de conversation par défaut et montée de gamme vers Sonnet, selon la configuration validée (D130).
- Prompt : personnalité de la V0, compléments du cahier des charges, exemples validés en phase 0, plus trois corrections : répondre directement à une question directe, ne pas lire ses étapes internes, ne pas prétendre avoir attendu entre deux conversations. *(D130)*
- Personnalité (chapitre 02) et mode muet.
- Alerte budgétaire et modèle de secours.

**Validation :** les objectifs de performance du chapitre 08 (section 7) sont atteints, et la conversation est **nettement meilleure que la V0** en rapidité et en fluidité. *(D27, D28)*

### Phase 2 — Mémoire *(D110)*

- Faits durables (projets, préférences, apprentissages, habitudes).
- Transcription temporaire, compaction locale et résumés de session.
- Actualisation, historique, cas ambigus, oubli sur demande.

**Validation :** Élise se souvient de moi d'un jour à l'autre, corrige une information contredite, oublie sur demande. *(validé, D127)*

### Phase 3 — Actions de base *(D110)*

- Lancer des applications.
- Gérer un agenda standard synchronisé : lire, créer, modifier des rendez-vous et des tâches.
- Garde-fous (niveaux A, B, C) et journal d'annulation.

**Validation :** le brief du matin fonctionne ; un rendez-vous ajouté à la voix apparaît dans l'agenda du téléphone. *(validé, D127)*

### Phases suivantes *(ordre validé, D127)*

- Mode léger automatique : libérer la VRAM quand une application gourmande est lancée. *(D129)*
- Vrai chuchotement de nuit (piste : clonage d'un extrait chuchoté). *(D133)*
- Domotique : lumière et hi-fi. *(D88)*
- Contrôle étendu du PC : navigateur, VS Code, terminal. *(D81)*
- Initiatives et discrétion : signaler les erreurs, modes de travail. *(D72, D73)*
- HUD complet et direction artistique. *(D51, D53)* **Commencé le 2026-12-30, avant les phases 2 et 3, au choix de Jonathan** (D142), dans un style comics (D140) : logo animé, habillage de la fenêtre, icône discrète, puis contenu du HUD.
- Intégration de l'atelier à l'application d'Élise (D114) : choix du modèle par tâche (D137) et **schémas à trous** (D138) — schéma du cours avec positions des étiquettes données par une reconnaissance de texte locale et choix des trous par Claude ; schéma généré à partir de la structure d'un processus (voies métaboliques) ; correction des trous à la main ; chaque trou devient une carte de révision. Et **questions de calcul nutritionnel** (D139) pour réviser les valeurs moyennes des aliments et les RNP des nutriments, sur le modèle des contrôles de cours.
- Portabilité : serveur, chat à distance. *(D99)*
- Lunettes connectées. *(D77)*
- Machine à domicile, puis modèle local principal. *(D18, D47)*

## 4. Critères de validation transverses

- **Journée type** du chapitre 01 : critère final de réussite. *(validé, D127)*
- **Liste de mes rendez-vous importants types**, comme cas de test pour la détection d'urgence. *(chapitre 05)*
- **Coût mensuel réel** mesuré : quelques euros, plafond 20 €. *(D96)*

## 5. Tests

*(validé, D127)* Chaque phase arrive avec ses tests automatiques, et les comportements de personnalité sont vérifiés sur un jeu d'exemples (désaccord, pédagogie, humour dosé) rejoué après chaque modification importante.

## 6. Points ouverts

| Point | Chapitre |
|---|---|
| Détection du destinataire en écoute permanente | 03 |
| Audit de la branche de l'atelier, si utile | 10 |
| Ordre des phases au-delà de la phase 3 | 10 |

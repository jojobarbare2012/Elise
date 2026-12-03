# 08 — Architecture technique

> **Statut : v1 validée le 2026-12-01.** Décisions D91 à D99, D120, D128 à D137 issues de la discussion de cadrage, plus les contraintes des chapitres précédents.
> Les passages marqués *(validé, D127)* sont des propositions de Claude validées par l'utilisateur. Aucune technologie n'est choisie définitivement : les choix se font après l'audit de la V0 et des tests d'écoute et de qualité.

## 1. Principes

1. **Local d'abord pour la voix.** Reconnaissance vocale, synthèse vocale, détection de parole et identification de la voix tournent sur mon PC. *(D91)*
2. **Un seul service externe : le modèle de langage**, derrière une couche d'abstraction qui permet de changer de fournisseur sans reconstruire. *(D18, D63, D91)*
3. **Les données sensibles ne quittent jamais ma machine.** *(D48)*
4. **Interfaces séparables du cœur**, pour pouvoir ajouter un écran dédié et, plus tard, des appareils distants. *(D53, D99)*
5. **Budget de quelques euros par mois**, avec un plafond strict à 20 €, en plus de l'abonnement Claude Pro. *(D64, D96)*

## 2. Phases d'infrastructure

| Phase | Ce qui tourne | Ce que ça permet |
|---|---|---|
| **1 — À la maison** | Tout sur le PC ; seul le modèle de langage est distant | Élise complète chez moi. PC éteint : seul l'agenda standard fonctionne *(D99)* |
| **2 — Portabilité** | Ajout d'un petit serveur loué (quelques euros par mois) | Chat écrit, mémoire et contexte accessibles hors de chez moi *(D92, D99)* |
| **3 — Machine à domicile** | Une machine allumée en permanence chez moi | Voix partout, puis remplacement progressif du modèle distant par un modèle local *(D18, D47)* |

## 3. Modèles de langage

- **Conversation par défaut :** Claude **Haiku 5.5**, effort bas, **réflexion adaptative**, **cache du prompt** et **exemples** de comportement dans le prompt. *Validé par les tests de phase 0 (31/32, environ 0,0003 $ par échange ; voir `phase0/resultats/analyse_2026-12-01.md`).* *(D93, D130)*
- **Ne pas couper la réflexion** pour gagner en vitesse : sans réflexion, Haiku comme Sonnet appliquent mal les règles (refus de répondre à une question directe, étapes internes lues à voix haute, fausses certitudes). *(D130)*
- **Latence :** en conversation simple, le premier mot de Haiku arrive vers 0,5 s. Les commandes (l'action s'exécute avant la confirmation) et les questions de fond dépassent la seconde : à traiter côté voix et interface (animation du logo, phrase d'attente), et Élise prévient quand elle réfléchit (D61). *(D130)*
- **Tâches complexes :** Claude **Sonnet 5.5 avec réflexion** (24/24 aux tests de phase 0). Opus n'est pas utilisé par défaut. *(D94, D130)*
- **Montée de gamme :** Élise passe à Sonnet quand elle l'estime utile ou systématiquement pour certaines catégories (calculs, code, sécurité), et je peux le forcer. *(D97)*
- **Budget :** alerte avant le plafond (vers 80 %). Une fois le plafond atteint, bascule sur un **modèle local de secours**, et Élise me prévient. *(D95, D98)*
- **Abonnement Claude Pro :** il sert à la conception et au développement, pas au fonctionnement d'Élise. Anthropic demande d'utiliser une clé API pour les applications ; l'API est facturée à part. *(constat issu de la documentation officielle)*
- **Offres gratuites d'autres fournisseurs** (Gemini, Groq, Mistral) : utilisables en complément ou en repli grâce à la couche d'abstraction, pas comme fondation (limites changeantes, conditions sur les données). *(validé, D127)*
- **Données sensibles :** jamais envoyées au modèle distant ; traitées par le modèle local. *(D48)*
- **Modèle de secours : ministral-3:8b** (Mistral, via Ollama), testé en phase 0 contre qwen3:4b et qwen3.5:4b. Rapide et naturel, mais nettement moins fiable : **rôle restreint** en mode secours (conversation courte, commandes simples) ; pour une question factuelle, technique ou de sécurité, Élise dit qu'elle ne peut pas répondre de façon fiable. Les **alertes de danger** ne dépendent pas de lui : messages prédéfinis déclenchés par des mots-clés. qwen3:4b reste utilisé pour l'extraction de la mémoire (sortie structurée), pas pour la conversation. *(D136)*
- **Prompt de la phase 1 validé** : `docs/phase1/prompt_elise.md` (30/32 sur Haiku en phase 0). *(D135)*
- **Atelier :** même enveloppe budgétaire que le reste d'Élise, alerte commune. Sonnet par défaut, Haiku là où il suffit, Opus seulement à la demande. *(D120)* **Répartition validée par le test de la phase 0 : Haiku pour les QCM** (suffisant, générés souvent) ; **Sonnet pour les cartes** (générées une seule fois) et leur relecture, ainsi que pour la transcription de cours. L'atelier devra permettre de choisir le modèle par tâche (un seul réglage aujourd'hui). *(D137, qui remplace la répartition proposée sous D120)*

Coûts mesurés en phase 0 : environ 0,0003 $ par échange avec Haiku (cache compris) et 0,011 $ par tâche avec Sonnet. Pour 200 échanges et une dizaine de tâches complexes par jour : environ 5 $ par mois. *(mesure phase 0, à confirmer en usage réel)*

## 4. Voix

- **Choix après le test de la phase 0 : Parakeet TDT 0.6B v3** (NVIDIA, via onnx-asr) **sur le processeur** : 13 % d'erreur sur les mots avec mon micro (contre 24 % pour le Whisper de la V0), 0,3 s après la fin de la phrase, aucune VRAM. Alternative : Whisper large-v3-turbo sur la carte graphique (18 %, 0,19 s, 2,3 Go). Kyutai STT non concluant sous Windows. *(D134)*
- **Couche de correction après la transcription** : commandes courtes reconnues par ressemblance (« mode muet » était raté par tous les moteurs), vocabulaire de Jonathan corrigé par une liste (« VS Code », « ohms », « lance-toile »). *(D134)*
- **Reconnaissance vocale :** locale, en continu, robuste à ma façon de parler. Les modèles de type Whisper ne sont pas conçus pour le flux continu : il faut ajouter un découpage, ou choisir un moteur adapté. *(D29, D91)*
- **Écoute permanente :** un détecteur de parole local ne déclenche la transcription que quand quelqu'un parle. L'écoute permanente en cloud est exclue pour des raisons de coût. *(D14, D91)*
- **Synthèse vocale :** locale. Candidats à écouter en français : CosyVoice 2 (flux continu natif), F5-TTS (clonage, poids non commerciaux, acceptable pour un projet personnel) et d'autres à identifier. Les voix cloud (ElevenLabs, Cartesia) servent de référence de comparaison. *(D91)*
- **Exigences sur la voix :** féminine, posée, chaleureuse ; capable de **chuchoter** la nuit ; pouvant être coupée à tout moment. *(D38, D39)*
- **Choix final par test d'écoute**, pas sur fiche technique. La voix est la dernière chose qu'on sacrifie. *(D65)*
- **Choix provisoire après le test d'écoute de la phase 0 : Pocket TTS** (Kyutai, licence MIT), avec **clonage de la voix de la V0**, sur le **processeur**, et les **nombres écrits en toutes lettres** avant la synthèse. Premier son en 0,08 s, 4,8 fois plus rapide que la parole, aucune VRAM, qualité satisfaisante. À améliorer : expressivité un peu plate, chuchotement non résolu. *(D131)*
- **Qwen3-TTS** (clonage) est la référence de qualité, mais il produit l'audio à 0,57 fois le temps réel sous Windows (modèles 0.6B et 1.7B) : inutilisable en conversation sans optimisation (piste : WSL et optimisations Linux). *(D131)*
- **Écartés en phase 0** : la variante `french_24l` de Pocket TTS (plus lente, sans gain audible) et le chuchotement par traitement du son (résultat jugé désagréable). *(D132)*
- **Voix de nuit** : voix basse en phase 1 (moins fort, plus lentement, plus brièvement) ; vrai chuchotement reporté, piste : cloner un extrait de la voix d'Élise en train de chuchoter. *(D133)*
- **Normalisation du texte avant la voix** : nombres en toutes lettres (fait en phase 0), puis sigles, unités et dates, en reprenant le nettoyage de la V0. *(D131)*

## 5. Ressources du PC

RTX 5070 Ti (16 Go de VRAM), 32 Go de RAM, Windows 11. *(D74)*

**Ne pas saturer la VRAM en permanence :** il doit me rester de la marge pour utiliser mon PC (jeux, 3D, etc.). *(D128)* Pistes : charger les composants lourds seulement quand ils servent et les décharger après inactivité (la V0 le fait déjà pour certains modèles), et fixer un plafond de VRAM pour Élise, mesuré en phase 0.

**Mode léger automatique :** quand je lance une application gourmande (jeu, Blender), Élise libère la VRAM. Elle garde seulement la détection de son nom, très légère, puis recharge la voix et la transcription quand je l'appelle. Un petit délai au premier échange est accepté. *(D129)*

Répartition de la mémoire graphique à **mesurer** en phase de développement : reconnaissance vocale, synthèse vocale, identification de la voix et modèle local de secours doivent tenir ensemble, sans dégrader la latence. *(validé, D127)*

## 6. Stockage

- **Mémoire, contexte et journal des actions :** stockés sur le PC. *(D45, D48, D59)*
- **Historique des souvenirs :** l'information actuelle et l'information passée sont distinguées. *(D59)*
- **Agenda :** Google Agenda, synchronisé avec la mémoire d'Élise. Les rendez-vous sensibles y ont un titre neutre, le détail reste en local. *(D87, D118, D119)*

## 7. Objectifs de performance

*(validé, D127)*

| Mesure | Objectif proposé |
|---|---|
| Fin de ma phrase → début de la réponse vocale, demande simple | Moins d'une seconde |
| Je commence à parler pendant qu'elle parle → elle se tait | Quasi immédiat (de l'ordre de quelques centaines de millisecondes) |
| Demande qui demande de réfléchir | Elle me prévient en moins d'une seconde, puis continue en arrière-plan *(D61, D62)* |
| Transcription | Fiable malgré hésitations, bégaiement et micro d'entrée de gamme *(D29)* |

La V0 servira de point de comparaison : elle était trop lente et pas assez fluide. *(D28)*

## 8. Technologies

Aucune n'est choisie à ce stade. Le dépôt de la V0 semble combiner Python et une interface Tauri (à confirmer lors de l'audit). L'audit du chapitre 10 déterminera ce qui est conservé, refactorisé ou remplacé. *(D10)*

## 9. Extensibilité

- Changement de fournisseur de modèle sans reconstruction. *(D18)*
- Ajout de connecteurs (domotique, nouvelles applications) sans toucher au cœur. *(validé, D127)*
- Ajout d'un serveur (phase 2) et d'une machine à domicile (phase 3) sans refonte. *(D99)*
- Interfaces séparables : écran dédié, lunettes, téléphone. *(D53)*

## 10. Points ouverts

| Point | Chapitre |
|---|---|
| Voix : améliorer l'expressivité de Pocket TTS | 10 |
| Vrai chuchotement de nuit (reporté, D133) | Après la phase 1 |
| Mesure de la VRAM : tout tient-il ensemble sur le PC ? | 10 |
| Charge du processeur : reconnaissance vocale et voix ensemble | Phase 1 |
| Mode léger : liste d'applications ou détection de l'usage de la carte graphique ? | 10 |
| Protocole et matériel de domotique (lumière, hi-fi) | 06 |
| Validation des objectifs de performance | 10 |

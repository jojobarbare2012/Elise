# Étape 1.6 — Validation : mesures finales

> **Statut : plan validé par Jonathan le 2026-12-11, mesures et leviers écrits, séance de mesure à faire.** Choix de Jonathan : l'état « Réflexion », affiché tout de suite à l'écran, vaut signal pour une demande qui demande de réfléchir ; pas de comparaison avec la V0 (« on a un objectif avec ce reboot ») ; les leviers de rapidité sont essayés dans 1.6.

## 1. Critères (plan, section 1)

| Mesure | Objectif | Comment on mesure |
|---|---|---|
| Fin de ma phrase → début de la réponse vocale, demande simple | Moins d'une seconde | `[PERF] Réponse entendue`, résumé par `python -m services.rapport_perf` |
| Je parle pendant qu'elle parle → elle se tait | Quelques centaines de millisecondes | `[PERF] Interruption` et `[PERF] Coupure` |
| Demande qui demande de réfléchir | Elle le signale en moins d'une seconde | État « Réflexion » à l'écran dès l'envoi au modèle (choix de Jonathan) ; phrase d'attente à 2 s avec Sonnet |
| Transcription | Fiable malgré hésitations, bégaiement, micro d'entrée de gamme | 15,1 % d'erreur sur les enregistrements de la phase 0 (étape 1.3) ; ressenti de la séance |
| Coût | Suivi en direct, alerte à 80 %, bascule sur le secours au plafond | Essai avec un plafond abaissé dans `config_local.py` |

## 2. Point de départ (journée type de 1.5)

Estimation par addition, demande simple : environ **1,9 s**.

| Étape | Mesuré |
|---|---|
| Fin de phrase et transcription (dont 0,5 s de silence attendu) | 0,62 s |
| Recherche dans la mémoire (deux appels à Ollama l'un après l'autre) | 0,2 s |
| Modèle, jusqu'à la première phrase envoyée à la voix | 0,8 à 0,9 s |
| Premier son, plus la latence de la carte son (MME) | 0,07 + 0,1 s |

## 3. Ce qui est écrit

**Mesure de bout en bout** : une ligne par réponse,
`[PERF] Réponse entendue X s après la fin de ta parole (écoute a, mémoire b, modèle c, voix d)`.
Départ : dernier bloc de voix, latence du micro retirée. Arrivée : premier son, latence de la sortie ajoutée. Le son d'une phrase d'attente n'est pas compté. `python -m services.rapport_perf` donne médiane, 9 sur 10 et pire cas, et le nombre de réponses sous 1 s.

**Leviers**, chacun réglable dans `config_local.py` :

| Levier | Réglage | Gain attendu | Risque |
|---|---|---|---|
| Les deux recherches de la mémoire en un seul appel à Ollama | (toujours) | ~0,1 s | Aucun (même similarité) ; à vérifier avec les tests de la mémoire sous Ollama |
| Mémoire cherchée sur le texte provisoire, pendant que Jonathan parle | `MEMOIRE_ANTICIPEE` | jusqu'à ~0,2 s | Souvenirs cherchés sur une phrase un peu différente (85 % de mots communs au moins) |
| Premier morceau envoyé à la voix dès une virgule | `PREMIER_MORCEAU_A_LA_VIRGULE` | 0,1 à 0,3 s sur une longue première phrase | Petite pause après la virgule |
| Son et micro en WASAPI | `AUDIO_WASAPI` | ~0,1 s (sortie) et la latence du micro | Périphérique qui refuse : repli automatique |
| Fin de phrase à 0,35 s au lieu de 0,5 s | `FIN_DE_PHRASE_S = 0.35` | 0,15 s | Élise peut te couper au milieu d'une phrase |
| Haiku sans réflexion | `REFLEXION_CONVERSATION = False` | à mesurer | Qualité ; appel d'outil écrit dans le texte au lieu d'être fait (défaut connu sans réflexion) |

La réflexion de Haiku ne change pas sans mesure : `python -m services.modele.essai_latence` compare les deux réglages sur dix questions fixes (temps jusqu'au premier texte et réponses complètes), pour moins d'un centime.

## 4. Séance de mesure (au casque, environ 15 min)

1. Essai de la réflexion de Haiku (`essai_latence`), puis choix du réglage.
2. Élise lancée avec les réglages par défaut :
   - 20 demandes simples (heure, calcul, question courte, ajout de tâche) ;
   - 5 interruptions au milieu d'une réponse ;
   - 3 « réfléchis bien » ;
   - une conversation de 5 minutes sans toucher l'interface.
3. Résumé : `python -m services.rapport_perf`, **avant** de relancer Élise (le journal est remplacé à chaque lancement).
4. Si l'objectif n'est pas atteint : même séance avec `FIN_DE_PHRASE_S = 0.35`, puis résumé.
5. Budget : plafond abaissé le temps d'un essai, alerte à 80 % puis passage au secours.

## 5. Rapport

`docs/phase1/validation.md` : critère, objectif, mesure, verdict, et ce qui reste pour la suite.

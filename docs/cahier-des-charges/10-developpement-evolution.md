# 10 — Développement et évolution

> **Statut : brouillon v1, à valider.** Décision D110 et phase 0 validée par l'utilisateur. La section 2 (audit de la V0) reste à remplir.
> Les passages marqués *[proposition]* sont des ajouts de Claude, à confirmer ou supprimer.

## 1. Principe

On ne développe pas à tâtons : chaque phase a un objectif, un périmètre et des critères de validation. Une phase n'est terminée que lorsque ses critères sont vérifiés en usage réel.

## 2. Audit de la V0

*À réaliser en phase 0, sur le dossier `D:/EliseV0` du PC.* Pour chaque composant : **garder, refactoriser, remplacer ou supprimer**, avec la raison.

Éléments déjà signalés comme à conserver : l'oubli d'un souvenir sur demande. *(D56)*

| Composant | Décision | Raison |
|---|---|---|
| *(à remplir après l'audit)* | | |

## 3. Phases de développement

### Phase 0 — Audit et tests préalables

Aucune ligne de code de la nouvelle architecture avant la fin de cette phase.

- Audit de la V0 (section 2). *(D10)*
- **Test d'écoute** des voix locales en français, chuchotement compris. *(D65, D91)*
- **Test de Haiku 5.5** sur mes vrais usages : journée type, calcul du lance-toile, désaccord argumenté, séance d'exercices. *(D93)*
- **Mesure de la VRAM** : reconnaissance vocale, synthèse vocale, identification et modèle de secours ensemble. *(D74)*
- Choix du moteur de reconnaissance vocale en flux continu et du modèle local de secours.

**Validation :** une voix choisie à l'écoute, un modèle de conversation validé, une répartition de la VRAM mesurée, l'audit rédigé.

### Phase 1 — Conversation vocale rapide et fluide *(D110)*

- Écoute permanente avec détection de parole locale.
- Transcription en flux continu, robuste à ma façon de parler.
- Réponse vocale en flux continu, coupable à tout moment.
- Modèle de conversation par défaut et montée de gamme vers Sonnet.
- Personnalité (chapitre 02) et mode muet.
- Alerte budgétaire et modèle de secours.

**Validation :** les objectifs de performance du chapitre 08 (section 7) sont atteints, et la conversation est **nettement meilleure que la V0** en rapidité et en fluidité. *(D27, D28)*

### Phase 2 — Mémoire *(D110)*

- Faits durables (projets, préférences, apprentissages, habitudes).
- Transcription temporaire, compaction locale et résumés de session.
- Actualisation, historique, cas ambigus, oubli sur demande.

**Validation :** Élise se souvient de moi d'un jour à l'autre, corrige une information contredite, oublie sur demande. *[proposition]*

### Phase 3 — Actions de base *(D110)*

- Lancer des applications.
- Gérer un agenda standard synchronisé : lire, créer, modifier des rendez-vous et des tâches.
- Garde-fous (niveaux A, B, C) et journal d'annulation.

**Validation :** le brief du matin fonctionne ; un rendez-vous ajouté à la voix apparaît dans l'agenda du téléphone. *[proposition]*

### Phases suivantes *[proposition, ordre à discuter]*

- Domotique : lumière et hi-fi. *(D88)*
- Contrôle étendu du PC : navigateur, VS Code, terminal. *(D81)*
- Initiatives et discrétion : signaler les erreurs, modes de travail. *(D72, D73)*
- HUD complet et direction artistique. *(D51, D53)*
- Portabilité : serveur, chat à distance. *(D99)*
- Lunettes connectées. *(D77)*
- Machine à domicile, puis modèle local principal. *(D18, D47)*

## 4. Critères de validation transverses

- **Journée type** du chapitre 01 : critère final de réussite. *[proposition]*
- **Liste de mes rendez-vous importants types**, comme cas de test pour la détection d'urgence. *(chapitre 05)*
- **Coût mensuel réel** mesuré : quelques euros, plafond 20 €. *(D96)*

## 5. Tests

*[proposition]* Chaque phase arrive avec ses tests automatiques, et les comportements de personnalité sont vérifiés sur un jeu d'exemples (désaccord, pédagogie, humour dosé) rejoué après chaque modification importante.

## 6. Points ouverts

| Point | Chapitre |
|---|---|
| Résultat de l'audit de la V0 | 10 |
| Ordre des phases au-delà de la phase 3 | 10 |
| Points en suspens des chapitres 05 (urgence en cours, erreur dangereuse) et 04 (source fiable) | Fin du cahier des charges |

# 03 — Expérience utilisateur

> **Statut : brouillon v1, à valider.** Décisions D40 à D53, D92, D111 à D113 issues de la discussion de cadrage.
> Les passages marqués *[proposition]* sont des ajouts de Claude, à confirmer ou supprimer.

## 1. Principe général

Sur tous les appareils : **peu d'éléments visuels, la voix en premier.** Élise est une présence, pas une application qu'on regarde. *(D40, D42)*

## 2. Interaction vocale

La voix est l'interaction principale. **Destinataire :** je dis « Élise » au début pour ouvrir l'échange ; la conversation reste ensuite ouverte tant que le contexte s'enchaîne, sans répéter son nom, puis se referme d'elle-même. *(D111)*

Les exigences sur sa rapidité, sa fluidité, sa robustesse et sa tonalité sont décrites au chapitre 02. Elle est complétée par un mode muet et des règles de silence (chapitre 01, D9 et D14).

## 3. Interaction visuelle

- **Lunettes connectées :** affichage **minimaliste**, limité aux **mesures** et aux **alertes**. Rien de surchargé. L'affichage de **plans 3D** est une option à évaluer, pas une exigence ferme. *(D40, D41)*
- **PC :** une **présence visuelle discrète**, la voix faisant l'essentiel. Un **tableau de bord** est disponible à la demande comme outil d'appoint ; son contenu (projets, tâches, rappels, mesures) reste à définir. *(D42, D43)*
- **PC, au quotidien :** une **icône discrète dans un coin de l'écran**. Un **HUD complet** doit pouvoir s'ouvrir ; son contenu reste à définir, mais il doit être conçu pour pouvoir, plus tard, occuper un **écran dédié**. *(D52, D53)*
- **Téléphone :** **voix** et **chat écrit**. L'écrit sert quand je ne peux pas parler. *(D49)*

## 3 bis. Direction artistique

Style **JARVIS** : l'**anneau central animé**, qui réagit à la voix, et l'**ambiance** (couleurs, lumière) de l'interface de référence. Ce langage visuel est commun à **tous les appareils**. *(D51)*

**Logo :** le logo existant d'Élise (deux hexagones imbriqués encadrés de traits courbes) est conservé comme élément d'identité, éventuellement retravaillé. *(D113)* Proposition : le placer au cœur de l'anneau central. *[proposition]*

**Atelier :** l'atelier (outil de travail et de révision) devient une partie d'Élise ; sa direction artistique « HUD holographique » sert de base. *(D112)*

*L'interface de référence est dense ; je ne retiens que l'anneau et l'ambiance, pas la densité des panneaux, conformément à D40.* *[proposition]*

## 4. Continuité entre appareils

- Le **contexte** (projet en cours, calculs, tâches) me suit d'un appareil à l'autre, avec le moins de perte possible. *(D45)*
- Quand je change d'appareil, Élise **se souvient du sujet** mais **n'initie pas la reprise** : c'est moi qui relance. *(D44)*
- **Mode réduit :** quand mon PC est éteint ou hors de portée, Élise fonctionne en mode réduit (chat écrit, rappels, agenda). La voix complète reste liée au PC, car la reconnaissance et la synthèse vocales tournent en local pour des raisons de budget et de qualité. *(D92, qui remplace D46)*
- **Phase 1 :** Élise vit chez moi, sur le PC. PC éteint, seul l'agenda standard fonctionne. La portabilité (chat à distance, usage au lycée) est une phase ultérieure que l'architecture doit permettre. *(D99)*
- **Hébergement :** à terme, une machine chez moi allumée en permanence, qui redonne la voix partout ; en attendant, le PC porte la voix et du cloud léger est acceptable. Les données **sensibles ou privées restent sur ma machine**. *(D47, D48)*

## 5. Expérience quotidienne

- **En cours :** Élise se tait, sauf si je le lui demande explicitement. *(D50)*
- **Le reste de la journée :** les règles d'initiative et de silence du chapitre 01 s'appliquent (urgence, activité, heure).
- **Cas de référence :** la journée type du chapitre 01 reste le critère de validation. *[proposition]*

## 6. Points ouverts

| Point | Chapitre |
|---|---|
| Une urgence peut-elle l'autoriser à parler ou écrire pendant un cours ? Alerte écrite discrète ? | 05 |
| Contenu et organisation du HUD complet ; place de l'atelier (module piloté, HUD, ou les deux) | 03 (à reprendre) |
| Tâches et calendrier en double entre l'atelier et l'agenda standard | 06 |
| Budget : l'atelier utilise Opus 5.5 | 08 |
| Interface séparable de l'application pour un écran dédié (contrainte d'architecture) | 07, 08 |
| Affichage des plans 3D : exigence ou option, selon les lunettes | 06 |
| Que fait Élise si une donnée sensible lui est nécessaire alors que ma machine est injoignable ? | 08, 09 |
| Liste de ce qui est « sensible » | 09 |
| Point central qui garde le contexte entre appareils | 08 |

# 03 — Expérience utilisateur

> **Statut : v1 validée le 2026-12-01.** Décisions D40 à D53, D92, D111 à D115, D126 issues de la discussion de cadrage.
> Les passages marqués *(validé, D127)* sont des propositions de Claude validées par l'utilisateur.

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

- **Ambiance :** style **comics imprimé** : aplats vifs, trames de points, encre épaisse, couleurs décalées, cases en biais, réponses en bulles. Dosage moyen, animation fluide. Commune à **tous les appareils**. *(D140, qui remplace le HUD holographique de D51)*
- **Élément central :** le **logo d'Élise** : un hexagone encadré de deux paires de chevrons droits aux branches verticales, en bleu glacier, avec une lumière qui circule sur les traits. **Sans fond** dans la fenêtre, sur un **médaillon noir** à pans coupés pour l'icône. Pas d'anneau façon réacteur. *(D113, D115, D141)*
- **L'animation reflète l'état d'Élise** : respiration lente au repos, réaction à ma voix quand elle écoute, pulsation plus rapide quand elle réfléchit, synchronisation avec sa voix quand elle parle, atténuation en mode muet. Chaque état a sa **couleur** : indigo au repos, bleu à l'écoute, magenta en réflexion, jaune en parole, gris en muet. Un coup d'œil sur l'icône suffit à savoir où elle en est. *(D126)*
- **Application unique :** Élise a une seule application visuelle, l'endroit où elle m'affiche des choses. **L'atelier en est une partie**, pilotée par Élise comme un de ses modules ; son **architecture modulaire** sert de base. *(D112, D114)*
- **Atelier, idée retenue : schémas à trous** pour réviser (étiquettes d'un schéma à compléter), à concevoir lors de l'intégration de l'atelier. *(D138)*
- **Atelier, exigence : questions de calcul nutritionnel**, en plus des schémas à trous, pour réviser les valeurs moyennes des aliments (micronutriments notamment) et les RNP des nutriments. Sur le modèle de mes contrôles : quantité de sel apportée par un plat, pourcentage des besoins couverts (fibres, vitamine C) pour un âge donné, composition nutritionnelle moyenne d'un groupe d'aliments avec les unités. *(D139)*
- **Peu de panneaux** : la densité de l'ancienne interface de référence n'est pas retenue, conformément à D40. *(validé, D127)*

## 4. Continuité entre appareils

- Le **contexte** (projet en cours, calculs, tâches) me suit d'un appareil à l'autre, avec le moins de perte possible. *(D45)*
- Quand je change d'appareil, Élise **se souvient du sujet** mais **n'initie pas la reprise** : c'est moi qui relance. *(D44)*
- **Mode réduit :** quand mon PC est éteint ou hors de portée, Élise fonctionne en mode réduit (chat écrit, rappels, agenda). La voix complète reste liée au PC, car la reconnaissance et la synthèse vocales tournent en local pour des raisons de budget et de qualité. *(D92, qui remplace D46)*
- **Phase 1 :** Élise vit chez moi, sur le PC. PC éteint, seul l'agenda standard fonctionne. La portabilité (chat à distance, usage au lycée) est une phase ultérieure que l'architecture doit permettre. *(D99)*
- **Hébergement :** à terme, une machine chez moi allumée en permanence, qui redonne la voix partout ; en attendant, le PC porte la voix et du cloud léger est acceptable. Les données **sensibles ou privées restent sur ma machine**. *(D47, D48)*

## 5. Expérience quotidienne

- **En cours :** Élise se tait, sauf si je le lui demande explicitement ou en cas d'urgence, où elle me parle dans les écouteurs ou les lunettes. *(D50, D123)*
- **Le reste de la journée :** les règles d'initiative et de silence du chapitre 01 s'appliquent (urgence, activité, heure).
- **Cas de référence :** la journée type du chapitre 01 reste le critère de validation. *(validé, D127)*

## 6. Points ouverts

| Point | Chapitre |
|---|---|
| Contenu et organisation du HUD complet | 03 (à reprendre) |
| Interface séparable de l'application pour un écran dédié (contrainte d'architecture) | 07, 08 |
| Affichage des plans 3D : exigence ou option, selon les lunettes | 06 |
| Que fait Élise si une donnée sensible lui est nécessaire alors que ma machine est injoignable ? | 08, 09 |
| Liste de ce qui est « sensible » | 09 |
| Point central qui garde le contexte entre appareils | 08 |

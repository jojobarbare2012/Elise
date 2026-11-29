# 07 — Architecture fonctionnelle

> **Statut : brouillon v1 proposé par Claude, entièrement à valider.** Tout ce chapitre est une *[proposition]* construite à partir des décisions D1 à D90. Aucun choix technique n'y figure : on décrit les responsabilités, pas les technologies (chapitre 08).

## 1. Principe

Élise est **un seul cerveau** avec plusieurs interfaces (D5). Les modules sont séparés par responsabilité, pour que chacun puisse être remplacé sans reconstruire le reste (D18, D63). Les interfaces (voix, HUD, chat, lunettes) sont **séparables** du cœur, en particulier pour permettre un écran dédié (D53).

## 2. Les modules

### Entrées et sorties

| # | Module | Responsabilité | Décisions liées |
|---|---|---|---|
| 1 | **Voix** | Écouter en permanence, transcrire en continu, parler en continu, gérer les interruptions et le mode muet, chuchoter la nuit | D14, D26–D29, D38, D39 |
| 2 | **Identification** | Reconnaître qui parle ; distinguer moi, les personnes de confiance et les inconnus | D15, D71 |
| 3 | **Interfaces visuelles** | Icône discrète, HUD complet, chat écrit, affichage des lunettes ; direction artistique commune | D40–D43, D49, D51–D53 |

### Cœur

| # | Module | Responsabilité | Décisions liées |
|---|---|---|---|
| 4 | **Dialogue et personnalité** | Conduire la conversation : ton, longueur, humour, désaccord, pédagogie ; adapter le comportement à mon état | D22–D25, D30–D37, D61 |
| 5 | **Raisonnement** | Choisir le modèle selon la tâche (rapide ou puissant, local ou distant) et l'interroger ; isoler les fournisseurs | D18, D61, D63 |
| 6 | **Mémoire** | Faits durables, souvenir des conversations, historique des changements, oubli, actualisation | D54–D60 |
| 7 | **Contexte** | Garder l'état de ce que je fais et le faire suivre d'un appareil à l'autre | D44, D45 |
| 8 | **Sources et vérification** | Citer les sources, évaluer la fiabilité, exprimer la certitude et le doute | D4, D24 |

### Action

| # | Module | Responsabilité | Décisions liées |
|---|---|---|---|
| 9 | **Orchestrateur** | Décomposer un objectif en tâches, les lancer en parallèle, suivre leur avancement, rendre compte | D62, D66, D72 |
| 10 | **Garde-fous** | Appliquer les niveaux A, B et C ; verrouiller le sensible ; tenir le **journal** et permettre l'**annulation** ; interdire l'auto-modification sans accord | D20, D21, D67, D68, D82 |
| 11 | **Discrétion** | Décider si, quand et comment parler de sa propre initiative : urgence, activité, heure, mode muet, mode de travail | D8, D9, D14, D50, D69, D70, D73 |
| 12 | **Connecteurs** | Agir sur le monde : PC, navigateur (profil séparé), terminal, Spotify, VS Code, agenda, domotique | D80–D90 |

### Fondations

| # | Module | Responsabilité | Décisions liées |
|---|---|---|---|
| 13 | **Données et confidentialité** | Décider ce qui reste chez moi, ce qui peut aller au distant, et ce qui est conservé ; chiffrement | D47, D48 |

## 3. Flux de données

### Flux A — Une demande simple (« allume la lumière »)

Voix → Identification → Dialogue → Garde-fous (niveau A) → Connecteurs → Voix (réponse courte).

### Flux B — Une demande qui demande de réfléchir (« calcule les dimensions de la pièce »)

Voix → Identification → Dialogue → Orchestrateur → Raisonnement (modèle puissant) + Sources → Garde-fous → résultat. Pendant ce temps, la conversation reste libre (D62) et Dialogue prévient que ça prend du temps (D61).

### Flux C — Une initiative (« je viens de voir une erreur dans ton code »)

Contexte (ce que je fais) → Discrétion (mode de travail, urgence, heure) → Dialogue → Voix ou HUD. Rien n'est appliqué sans Garde-fous (D72).

### Flux D — Une demande d'une personne de confiance

Voix → Identification (liste de confiance) → Garde-fous (niveau A uniquement) → Connecteurs.

## 4. Règles de communication entre modules

1. **Garde-fous est obligatoire** : aucune action ne passe des Connecteurs au monde sans lui. *[proposition]*
2. **Raisonnement ne voit jamais les données sensibles** si le modèle est distant ; Données et confidentialité filtre avant l'appel. *(D48)*
3. **Les interfaces ne contiennent pas de logique** : Voix et Interfaces visuelles transmettent et affichent, le reste vit dans le cœur. *[proposition]*
4. **Le contexte est unique** : tous les appareils lisent et écrivent le même Contexte. *(D45)*

## 5. Points ouverts

| Point | Chapitre |
|---|---|
| Découpage à valider : manque-t-il un module, y en a-t-il un en trop ? | 07 |
| « Discrétion » et « Dialogue » doivent-ils rester deux modules ? | 07 |
| Où s'exécute chaque module : PC, serveur loué, machine à domicile ? | 08 |
| Protocole de communication entre modules et vers les interfaces | 08 |
| Planification et outils : liste détaillée des connecteurs et de leur niveau | 06, 09 |

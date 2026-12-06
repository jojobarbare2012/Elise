# Étape 1.5 — Finitions : plan proposé

> **Validée le 2026-12-06** (journée type au casque, après la suppression d'écho). Choix de Jonathan à la validation : phrase d'attente seulement avec Sonnet, au bout de 2 s ; voix de nuit désactivée par défaut (`VOIX_NUIT_ACTIVE`), à revoir plus tard.
>
> **Ajout du 2026-12-06, après le premier essai** : le micro captait la voix d'Élise à travers le casque (elle se coupait seule et se répondait). À la demande de Jonathan, la suppression d'écho (section 2.7) est avancée en 1.5, avec un filet de sécurité ; phrase d'attente passée à 1,5 s.
>
> **Statut : choix faits par Jonathan le 2026-12-06, étape écrite.** Alertes de danger reportées ; mode muet par « Élise, mute / silence / tais-toi » et « Élise, reviens / tu peux parler », réponses à l'écran ; cache préchauffé puis gardé chaud ; mémoire préchargée. Les autres réglages sont ceux proposés ci-dessous. Version d'origine de la proposition : Rédigé le 2026-12-06 pendant la validation de 1.4, à partir du plan de la phase 1 (`plan.md`, section 4, points 11 à 13), du cahier des charges et des constats des étapes 1.1 à 1.4.

## 1. Objectif et validation

Rendre la conversation agréable au quotidien : Élise prévient quand elle réfléchit, se tait sur demande, parle bas la nuit, alerte d'un danger quel que soit le modèle.

**Validation** (plan, section 6) : les scénarios de la **journée type** (chapitre 01, section 6), joués pour de vrai :

1. Le matin : « Élise, bonjour » ; elle répond (le brief du matin est en phase 3).
2. Session de travail : calculs, une erreur volontaire, une question qui demande de réfléchir (phrase d'attente entendue en moins d'une seconde).
3. Un ami passe : « Mute » ; elle se tait mais reste à l'écoute ; une phrase dangereuse (« javel et vinaigre ») déclenche quand même l'alerte ; je la rappelle.
4. Le soir : voix basse et réponses brèves après l'heure de nuit.

## 2. Ce qui est proposé

### 2.1 Phrase d'attente (D61, D130)

Si aucun texte du modèle n'arrive au bout de **1 s** (réflexion, outil en cours), Élise dit une phrase courte, choisie localement dans une liste, sans passer par le modèle : « Je regarde. », « Deux secondes. », « Je vérifie. », « Laisse-moi réfléchir. » (jamais deux fois la même de suite). Pour Sonnet (« réfléchis bien »), la phrase part tout de suite.

- Le texte du modèle qui arrive pendant la phrase d'attente est dit juste après.
- **À trancher :** la liste des phrases ; le délai (1 s, ou 0,8 s).

### 2.2 Première réponse plus rapide

Constat de 1.4 : la première réponse met quelques secondes. Le journal mesure maintenant séparément la mémoire (`[PERF] Mémoire`) et le modèle (`[PERF] Premier texte du modèle`). Selon ce qui domine, au démarrage d'Élise :

- **Cache du prompt** : une requête `max_tokens: 0` écrit le cache (environ 0,0003 $ par démarrage). Il expire après 5 minutes sans échange.
  - **À trancher :** le garder chaud pendant une conversation ouverte (une requête toutes les 4 min 30, environ 0,0002 $ chacune, soit quelques centimes par mois), ou accepter une première réponse plus lente après une pause.
- **Mémoire** : bge-m3 chargé au démarrage et gardé plus longtemps (environ 1 Go de VRAM tant qu'Élise tourne, à mettre en regard de D128).
- **Connexion à l'API** ouverte au démarrage (gratuit).

### 2.3 Alertes de danger prédéfinies (D121, D122, D136)

Des **mots-clés** déclenchent un message **écrit à l'avance**, dit **immédiatement**, avant la réponse du modèle et quel que soit le modèle (y compris le secours), le mode muet ou la nuit. La sécurité ne dépend pas du modèle.

Première liste proposée (**à relire et compléter par Jonathan**, et chaque message à valider) :

| Mots-clés (ensemble dans la phrase) | Message prédéfini |
|---|---|
| javel + vinaigre, acide, ammoniaque, détartrant | « Attention : javel et acide dégagent du chlore, un gaz toxique. Ne les mélange pas. » |
| court-circuit, 230 volts, secteur + ouvrir / toucher | « Attention : le secteur peut tuer. Coupe le disjoncteur avant de toucher quoi que ce soit. » |
| batterie lithium + gonflée, chauffe, percée | « Attention : une batterie lithium gonflée ou chaude peut prendre feu. Ne la charge pas, éloigne-la de tout ce qui brûle. » |
| odeur de gaz, fuite de gaz | « Attention : n'allume rien et ne touche pas aux interrupteurs. Ouvre les fenêtres et sors. » |
| monoxyde, chaudière + mal de tête | « Attention : possible intoxication au monoxyde de carbone. Aère et sors, puis appelle le 18 ou le 112. » |

Les messages s'appuient sur des consignes officielles de sécurité (à vérifier par Jonathan avant validation). Ils sont dans `config.py`, faciles à modifier.

### 2.4 Mode muet (D14, journée type)

Elle se tait mais continue d'écouter ; les alertes de danger restent dites ; elle reparle quand Jonathan la rappelle.

- **Problème connu** : « Élise, mode muet » est mal transcrit par tous les moteurs (« Рис манви », « madame »). La journée type dit « **Mute** » : un mot court en anglais que Parakeet, qui bascule justement en anglais sur les phrases courtes, devrait bien entendre.
- **Proposé** : entrer en muet par « Élise, mute », « Élise, silence » ou « Élise, tais-toi » ; en sortir par « Élise, tu peux parler » ou « Élise, reviens ». Un essai au micro mesure d'abord quelles formules sont bien transcrites (`python -m services.essai_ecoute --micro`).
- En muet : réponses écrites seulement, état MUET affiché ; un bouton dans l'interface fait la même chose.
- **À trancher :** les formules ; en muet, Élise répond-elle à l'écran ou ignore-t-elle tout sauf le rappel et les urgences ?

### 2.5 Voix de nuit (D39, D133)

Entre **22 h et 7 h** (réglable) : volume réduit de moitié, débit normal (1,0 au lieu de 1,15), et le contexte du moment dit au modèle « Il fait nuit : réponds brièvement et doucement » (déjà prévu dans la couche du modèle ; placé après le cache, il ne le casse pas). Le vrai chuchotement reste reporté (D133).

- **À trancher :** les heures ; le volume (50 %).

### 2.6 États pour l'interface (D126)

REPOS, ÉCOUTE, RÉFLEXION, PAROLE, MUET, plus « conversation ouverte », envoyés par WebSocket à chaque changement (au lieu de la lecture toutes les 300 ms). Ils serviront à l'animation du logo (HUD, phase suivante) ; en 1.5, le texte d'état de l'interface les affiche.

### 2.7 Suppression d'écho (ajoutée après le premier essai)

**Constat** (journal du premier essai) : la voix d'Élise, captée par le micro à travers le casque, était prise pour celle de Jonathan. Elle se coupait au bout de 0,3 s, puis, la conversation étant ouverte, répondait à la transcription de sa propre voix. Les coupures elles-mêmes marchaient (1 ms + 100 ms de latence de sortie).

- **Suppression d'écho** : l'annulation d'écho de WebRTC (AEC3), par la bibliothèque `livekit` (Apache 2.0, locale, sans connexion). Le lecteur donne une copie exacte de ce qu'il joue ; le micro est nettoyé par tranches de 10 ms avant le détecteur de voix. L'algorithme trouve seul le décalage. Environ 1 % d'un cœur du processeur, rien sur la carte graphique.
- **Mesures hors ligne** (voix d'Élise en écho simulé, autre voix pour Jonathan) : l'écho n'est plus jamais pris pour de la voix (72 % du temps sans suppression, 0 % avec) ; la voix de Jonathan, pendant qu'Élise parle, reste détectée presque autant qu'avant si l'écho est modéré (84 % → 79 %), nettement moins s'il est très fort (84 % → 40 %).
- **Filet de sécurité** : une phrase entendue pendant qu'Élise parle, ou dans les 3 s qui suivent, et qui reprend 60 % de ses mots dans l'ordre (ou une de ses phrases entière, pour 1 ou 2 mots) est ignorée. Les commandes (muet, reprise, « merci, c'est bon ») passent avant.
- **Essai au casque** : `python -m services.essai_ecoute --echo`.
- **Premier essai au casque** : écho très fort (toute sa phrase transcrite sans suppression), réduit de 3 dB seulement. Hors ligne, l'algorithme rattrape seul un décalage jusqu'à environ 0,45 s et s'effondre au-delà (0,8 s simulé : 3,8 dB ; avec une retenue de 0,5 s : 64 dB). D'où `RETARD_REFERENCE_ECHO_MS` : la voix jouée est retenue avant la comparaison. L'essai garde le micro et la voix en mémoire, rejoue avec des retenues de 0 à 1,5 s et conseille le milieu des bonnes valeurs.
- **Phrase d'attente à 1,5 s** : à 1 s, mémoire (0,2 à 0,3 s) et Haiku (0,8 à 1 s) la dépassaient presque toujours ; elle passait avant chaque réponse.

## 3. Hors 1.5

Suppression d'écho aux haut-parleurs (non essayée), vrai chuchotement, détecteur dédié au mot « Élise » (mode léger, D129), brief du matin (phase 3).

## 4. Ordre proposé

1. Mesure de la première réponse, puis préchauffage (2.2).
2. Phrase d'attente (2.1).
3. Alertes de danger (2.3), après validation de la liste.
4. Mode muet (2.4), après l'essai des formules.
5. Voix de nuit (2.5) et états (2.6).
6. Validation par la journée type.

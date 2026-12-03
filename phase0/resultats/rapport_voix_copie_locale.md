# Phase 0 — test d'écoute des voix

Date : 2026-12-01 16:56

Les fichiers sont dans `phase0/voix/sorties/<moteur>/<voix>/`. Pour chaque voix, écouter les huit phrases et noter de 1 à 5 : **naturel** (pas robotique), **expressivité** (sans excès), **prononciation** (chiffres, sigles), **chuchotement** (phrase 08), et dire si c'est **la voix d'Élise** (féminine, posée, chaleureuse — D38).

## Mesures

| Moteur | Voix | Chargement | Premier son (médiane) | Vitesse (× temps réel) | VRAM max | Statut |
|---|---|---|---|---|---|---|
| pocket | estelle | 5.6 s | 0.08 s | 4.8 | — | ÉCHEC : ValueError : We could not download the weights for the model with voice cloning, but you're trying to use voice cloning. Without voice cloning, you can use our catalog of voices ['cosette', 'marius', 'javert', 'alba', 'jean', 'anna', 'vera', 'fantine', 'charles', 'paul', 'eponine', 'azelma', 'george', 'mary', 'jane', 'michael', 'eve', 'bill_boerst', 'peter_yearsley', 'stuart_bell', 'caro_davy', 'giovanni', 'lola', 'juergen', 'rafael', 'daan', 'estelle']. If you want access to the model with voice cloning, go to https://huggingface.co/kyutai/pocket-tts and accept the terms, then make sure you're logged in locally with `uvx hf auth login`. |
| qwen | clone_elise | 85.5 s | pas de flux | 0.6 | 4401 Mo | ok |
| qwen | consigne_serena | 85.5 s | pas de flux | 0.6 | 4401 Mo | ok |
| qwen | consigne_vivian | 85.5 s | pas de flux | 0.6 | 4401 Mo | ok |

« Vitesse » : secondes d'audio produites par seconde de calcul (au-dessus de 1, plus rapide que la parole). « Premier son » : seulement pour les moteurs qui produisent l'audio en flux.

## Grille d'écoute

| Moteur / voix | Naturel /5 | Expressivité /5 | Prononciation /5 | Chuchotement /5 | Voix d'Élise ? | Remarques |
|---|---|---|---|---|---|---|
| pocket / estelle | | | | | | |
| qwen / clone_elise | | | | | | |
| qwen / consigne_serena | | | | | | |
| qwen / consigne_vivian | | | | | | |

## Phrases

- **01_agenda** : C'est noté pour mardi 8 décembre à 14 heures, sous le titre Rendez-vous.
- **02_humour** : Ah bah enfin. Tu vois, quand on lit la fiche technique, tout de suite ça marche mieux.
- **03_question** : Tu veux que je lance de la musique, ou tu préfères le silence pour te concentrer ?
- **04_explication** : Un pont en H, c'est quatre interrupteurs disposés en forme de H, avec le moteur au milieu. En fermant deux interrupteurs en diagonale, tu choisis dans quel sens le courant le traverse.
- **05_alerte** : Stop, ne mélange pas javel et vinaigre ! Ça dégage du chlore. Aère la pièce tout de suite.
- **06_desaccord** : Je maintiens. Montre-moi un vrai test de charge et je change d'avis, mais pas avant.
- **07_chiffres** : Il te faut une résistance de 150 ohms, pour 20 milliampères sous 5 volts.
- **08_chuchote** (à chuchoter) : Il est deux heures du matin. Ton rendez-vous est à neuf heures, essaie de dormir un peu.

# Port-Lumière

Jeu de super-héros en monde ouvert, dans le navigateur, au rendu de bande dessinée
animée. Premier jalon : **le balancement** (déplacements). Combats et effets sonores
viendront ensuite.

Projet séparé d'Élise : il vit seul sur la branche `claude/jeu-toile`.

## Jouer en local

Il faut Node.js 20 ou plus récent.

```bash
git clone -b claude/jeu-toile --single-branch https://github.com/jojobarbare2012/Elise.git port-lumiere
```

```bash
cd port-lumiere
```

```bash
npm install
```

```bash
npm run dev
```

Ouvrir ensuite l'adresse affichée (http://localhost:5173) dans Chrome ou Edge,
brancher la manette et appuyer sur un bouton pour qu'elle soit détectée.

Paramètres d'adresse utiles : `?qualite=basse` (machine modeste), `?debug`
(état du héros), `?demo` (le héros se balance tout seul), `?tenue=heros` (le modèle 3D, par défaut),
`neon-gris`, `neon-moutarde`, `neon-violet`, `neon`, `coursier` ou `phare` (costume de départ), `?vitrine` (trois tenues côte à côte,
voir `src/interface/vitrine.ts` pour les options de pose et d'angle), `?poids` (colore le modèle 3D selon ses os),
`?photo=toit` (point de vue fixe, sans interface : `toit`, `heros`, `rue`, `boutiques`, `carrefour`, `aerien`, `tours`).

## Le héros

Le modèle 3D est `src/personnage/heros.glb`, généré par IA (TRELLIS) à partir d'une image
de face. Le jeu le met à l'échelle, lui construit un squelette automatique (épaules, coudes,
hanches, genoux mesurés sur le maillage) et l'anime avec ses propres poses : pas besoin de
Mixamo. Pour essayer un autre héros, remplacer ce fichier par un GLB du même genre : un seul
maillage texturé, en T-pose, de face. `?vitrine&tenues=0&poids` montre le découpage du squelette.

Il est cerné d'un trait d'encre (coque inversée) et d'un liseré de contre-jour.

Son animation est continue : à chaque image, une pose cible est calculée (cycles de foulée à
poses clés pour la marche, la course et le sprint, mélanges selon la pente de l'arc au
balancement ou la vitesse verticale en l'air), puis chacun des 14 os la rejoint par un ressort
amorti. Les membres partent un peu après le corps et dépassent légèrement avant de se poser.
Le corps se penche dans les virages et les accélérations, la tête regarde où l'on va, le bras
qui tient le fil vise le point d'accroche et les pieds restent posés au sol (le bassin descend
quand les jambes plient). Chaque réception s'amortit dans les jambes. Il enchaîne des figures
quand on lâche le fil avec élan (salto, vrille, toupie, pas plus d'une toutes les deux secondes
environ), pose un genou à terre après une chute rude et fait une roulade s'il arrive lancé.
Au repos, il respire, change d'appui et regarde autour de lui. Les réglages sont dans
`ANIMATION` (`src/config.ts`) ; `RENDU.imagesParSecondePersonnage = 12` rend l'ancien effet
« en deux » des films d'animation.

## Commandes

| Manette (Xbox / PlayStation) | Clavier et souris | Action |
| --- | --- | --- |
| RT / R2 maintenu | Clic gauche ou Maj | Se balancer (en l'air) · sprint (au sol) · courir sur les murs |
| A / ✕ | Espace | Sauter · lâcher le fil avec élan (au bon moment : « PARFAIT ») |
| X / □ | E | Propulsion avant |
| LT / L2 | Clic droit ou R | Filer vers le point de perche visé, A / ✕ à l'arrivée pour bondir |
| B / ○ maintenu | C | Plongeon |
| Y / △ | F | Ailes de planeur |
| Stick droit | Souris | Caméra (R3 / V pour recentrer) |
| Vue / Share | H | Afficher ou masquer les commandes |
| Croix haut | T | Revenir au point de départ |
| Croix gauche / droite | 1 à 7 | Changer de tenue (le héros 3D, Néon à capuche en trois couleurs, puis Néon, Coursier, Phare) |

Astuce : garder RT enfoncé et taper A quand on remonte en fin d'arc. Le fil suivant
part tout seul dès qu'on redescend.

## Outils

- `npm run sim` : simulation du balancement hors navigateur (vitesses, hauteurs, ratés).
- `npm test` : tests des mécaniques (murs, perche, planeur, plongeon, propulsion, chaîne de
  balancements), du squelette du héros et des poses.
- `node outils/capture.cjs "http://localhost:4173/?demo" captures 3 6` : captures automatiques
  (après `npm run build` et `npx vite preview --port 4173`).
- `node outils/test-manette.cjs` : test de bout en bout avec une manette simulée.
- `ECHELLE=2 node outils/capture.cjs ...` : captures en haute définition.
- `node outils/photos.cjs captures/apres` : les sept points de vue du mode photo, pour comparer
  le rendu avant et après une retouche.
- `node outils/poses.cjs captures/poses` : planche des figures et réceptions du héros, figées.
- `node outils/film.cjs captures/film course 30 2` : tournage image par image (pas fixe de
  1/30 s) d'une scène : `balancement`, `course`, `sprint`, `chute`, `mur`, `repos`, `planeur`,
  `plongeon`. `PROFIL=6` filme de profil à 6 m, `PROCHE=2.5` rapproche la caméra du jeu.

Tous les réglages de sensations sont dans `src/config.ts`.

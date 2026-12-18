# Port-Lumière : notes pour les sessions de développement

Jeu de super-héros en monde ouvert dans le navigateur (Vite + Three.js + TypeScript).
Projet de Jonathan, séparé d'Élise : branche orpheline `claude/jeu-toile`.

## Règles

- Code, commentaires et noms en **français** (l'API de Three.js reste en anglais).
- **Création originale** : on reprend les mécaniques du genre (balancement, combats
  acrobatiques, monde ouvert), jamais une œuvre existante. Aucun nom, personnage,
  costume, logo, lieu ou musique d'une licence (Marvel, Spider-Man, etc.), ni dans le
  code ni dans les textes ou les ressources.
- Style visuel : bande dessinée animée (traits d'encre, trames, décalage d'impression).
  Pas de rendu réaliste. Le personnage est animé en continu (ressorts) : les poses tenues
  à 12 i/s faisaient robotique ; l'option reste dans `RENDU.imagesParSecondePersonnage`.
- Contrôle principal : la manette. Le clavier et la souris restent jouables.
- Toute modification des sensations passe par `src/config.ts`, puis `npm run sim` et `npm test`.

## Architecture

- `src/config.ts` : tous les réglages (physique, caméra).
- `src/monde/ville.ts` : génération de la ville (données pures, testables dans Node).
- `src/monde/collision.ts` : grille spatiale, collisions sphère/boîte, lancer de rayons.
- `src/monde/maillages-ville.ts` : maillages fusionnés par quartier.
- `src/monde/details-ville.ts` : acrotères, bandeaux, pilastres, escaliers de secours, auvents,
  enseignes au néon, toits encombrés. Décor seul (pas de collision), calé sur les travées du shader.
- `src/joueur/joueur.ts` : machine à états et physique (sol, air, balancement, mur, zip, perche, planeur).
- `src/joueur/ancrages.ts` : choix des points d'accroche et des perches.
- `src/joueur/poses.ts` : les poses cibles (cycles de foulée à 8 clés en Catmull-Rom, clés le
  long de l'arc du balancement, clés selon la vitesse verticale en l'air, figures, réceptions).
  Conventions d'angles en tête du fichier. Fonctions pures, testées dans `npm test`.
- `src/joueur/ressorts.ts` : ressorts amortis (rotation par os, orientation du corps, valeurs 1D).
- `src/joueur/avatar.ts` : squelette de 14 os (dont poitrine et chevilles) ; chaque os suit sa
  pose cible par un ressort ; regard, visée du bras du fil, inclinaison dans les virages,
  pieds posés au sol (point le plus bas), écrasement et étirement. Il
  porte le modèle 3D ou une tenue en formes simples ; écharpe simulée (Verlet), ailes de planeur.
- `src/joueur/heros-modele.ts` + `rig-heros.ts` : le héros définitif, `src/personnage/heros.glb`
  (généré par TRELLIS : combinaison Néon sous un sweat violet à capuche relevée). Squelette et
  poids de peau calculés au chargement à partir de la T-pose ; Mixamo reste une option.
- `src/joueur/tenues.ts` : les costumes. Le premier (`heros`) est le modèle 3D ; les tenues
  dessinées (Néon à capuche en trois couleurs, Néon, Coursier, Phare) restent jouables et
  servent de repli pendant le chargement.
- `src/interface/vitrine.ts` : mode `?vitrine`, les tenues côte à côte pour les captures.
- `src/rendu/` : matériaux cel-shading, ciel, post-traitement BD, panneaux publicitaires.
  Les façades sont entièrement dessinées dans `materiaux.ts` (briques, fenêtres, vitrines garnies,
  enseignes, mur-rideau) ; styles 0 à 4 façades, 5 aplat, 6 néon, 7 auvent, 8 trottoir, 9 garde-corps.
  Le post-traitement (`pipeline-bd.ts`) fait l'encre, le halo lumineux et l'étalonnage ; la trame
  des ombres est posée par les matériaux (`trameOmbres`).
- `src/interface/photo.ts` + `outils/photos.cjs` : mode `?photo=` et captures avant/après.
- `outils/film.cjs` (mode `?film` de `main.ts` : pas fixe, pilote et caméra injectables) :
  tourner une scène image par image pour juger l'animation, de profil avec `PROFIL=6`.
- `src/camera/`, `src/interface/`, `src/noyau/` : caméra, HUD, entrées.

## Astuces de conception retenues

- Le pivot physique du fil est ramené dans l'axe de la course (`recentrage`) : le fil
  est dessiné jusqu'à la façade, mais on ne se fait pas tirer contre les murs.
- Régulateur : les poussées s'éteignent vers la vitesse de croisière, et un frein doux
  s'applique au-delà ; sinon la vitesse s'emballe.
- Lâcher automatique en fin d'arc, avec une inclinaison d'élan limitée : on repart vers
  l'avant au lieu de s'envoler au-dessus des toits.
- Animation : jamais de bascule binaire entre deux poses (`monte ? a : b`) ; on mélange par
  une valeur continue (pente, vitesse) et les ressorts lissent le reste. Après un changement
  d'état, les ressorts s'assouplissent un instant (`ANIMATION.transition`), sauf figures et
  réceptions qui doivent claquer.
- Au balancement, le corps pend dans l'axe du fil mais se redresse vers la verticale
  (`redressementFil`) : sinon il vole à plat quand le fil part loin devant.

## Pièges de rendu déjà rencontrés

- Les attributs par face (style, graine, éclairage) passent en `flat varying` : interpolés, ils
  varient de quelques ulp d'un pixel à l'autre et le hachage les change en bruit.
- Aucune courbe de contraste en `x²(3−2x)` sur des valeurs supérieures à 1 : elle devient
  négative (des fenêtres allumées viraient au cyan). On borne avant.
- Deux faces au même endroit se disputent la profondeur : les corniches sont des anneaux autour
  du volume, pas des dalles pleines qui recouvraient le toit.
- Pas d'accents dans les identifiants GLSL (les commentaires peuvent en avoir).

## Pièges d'animation déjà rencontrés

- Euler XYZ (Three.js) : l'axe y agit après x, autour de l'os lui-même. Bras à l'horizontale
  avec l'avant-bras levé (« en W ») : x = -π/2 puis z = ±π/2, et le coude plie vers le haut.
- Pendant une rotation de tout le corps (roulade), décaler `corps.position` se fait dans le
  repère tourné : le corps montait en l'air. On recolle le point le plus bas au sol dans le monde.
- Les ressorts ne lissent pas une pose fausse : regarder les films de profil (`PROFIL=6`),
  la caméra de dos cache les jambes.

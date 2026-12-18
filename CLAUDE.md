# Port-Lumière : notes pour les sessions de développement

Jeu de super-héros en monde ouvert dans le navigateur (Vite + Three.js + TypeScript).
Projet de Jonathan, séparé d'Élise : branche orpheline `claude/jeu-toile`.

## Règles

- Code, commentaires et noms en **français** (l'API de Three.js reste en anglais).
- **Création originale** : on reprend les mécaniques du genre (balancement, combats
  acrobatiques, monde ouvert), jamais une œuvre existante. Aucun nom, personnage,
  costume, logo, lieu ou musique d'une licence (Marvel, Spider-Man, etc.), ni dans le
  code ni dans les textes ou les ressources.
- Style visuel : bande dessinée animée (traits d'encre, trames, décalage d'impression,
  personnage animé à 12 images/s). Pas de rendu réaliste.
- Contrôle principal : la manette. Le clavier et la souris restent jouables.
- Toute modification des sensations passe par `src/config.ts`, puis `npm run sim` et `npm test`.

## Architecture

- `src/config.ts` : tous les réglages (physique, caméra).
- `src/monde/ville.ts` : génération de la ville (données pures, testables dans Node).
- `src/monde/collision.ts` : grille spatiale, collisions sphère/boîte, lancer de rayons.
- `src/monde/maillages-ville.ts` : maillages fusionnés par quartier.
- `src/joueur/joueur.ts` : machine à états et physique (sol, air, balancement, mur, zip, perche, planeur).
- `src/joueur/ancrages.ts` : choix des points d'accroche et des perches.
- `src/joueur/avatar.ts` : personnage **provisoire** (à remplacer par le modèle choisi),
  avec écharpe simulée (Verlet) et ailes de planeur.
- `src/joueur/tenues.ts` : les costumes. Choix retenu : la combinaison Néon avec un sweat à
  capuche relevée (couleur du sweat à confirmer : gris chiné, moutarde ou violet). Les trois
  propositions de départ (Néon, Coursier, Phare) restent jouables.
  Le héros sera généré par IA (image de face, puis TRELLIS en local ou Tripo), rigué avec Mixamo.
- `src/interface/vitrine.ts` : mode `?vitrine`, les tenues côte à côte pour les captures.
- `src/rendu/` : matériaux cel-shading, ciel, post-traitement BD, panneaux publicitaires.
- `src/camera/`, `src/interface/`, `src/noyau/` : caméra, HUD, entrées.

## Astuces de conception retenues

- Le pivot physique du fil est ramené dans l'axe de la course (`recentrage`) : le fil
  est dessiné jusqu'à la façade, mais on ne se fait pas tirer contre les murs.
- Régulateur : les poussées s'éteignent vers la vitesse de croisière, et un frein doux
  s'applique au-delà ; sinon la vitesse s'emballe.
- Lâcher automatique en fin d'arc, avec une inclinaison d'élan limitée : on repart vers
  l'avant au lieu de s'envoler au-dessus des toits.

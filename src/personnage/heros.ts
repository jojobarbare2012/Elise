// Le modèle 3D du héros (GLB généré par TRELLIS), intégré au code sous forme de texte
// base64 : la version publiée ne peut pas servir de fichiers .glb. Ce module est chargé
// à part (import dynamique), après le démarrage du jeu.
// Pour changer de héros : remplacer heros.glb (un seul maillage texturé, en T-pose, de face).

import donnees from './heros.glb?inline';

export default donnees;

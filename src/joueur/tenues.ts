// Les costumes du héros. Le premier est le modèle 3D définitif (généré par IA, voir
// heros-modele.ts) ; les autres sont les propositions de départ, dessinées avec des
// formes simples : chaque tenue définit les couleurs du corps de base, puis ajoute ses
// accessoires (silhouette) sur le squelette de l'avatar.
// Créations originales : aucun motif ni emblème repris d'un héros existant.

import * as THREE from 'three';
import { materiauToon } from '../rendu/materiaux';

export type Articulation =
  | 'bassin'
  | 'torse'
  | 'poitrine'
  | 'tete'
  | 'epauleG'
  | 'coudeG'
  | 'epauleD'
  | 'coudeD'
  | 'hancheG'
  | 'genouG'
  | 'chevilleG'
  | 'hancheD'
  | 'genouD'
  | 'chevilleD';

/** Un côté du corps : 1 = gauche (+x local), -1 = droite. */
export interface Cote {
  cote: number;
  epaule: THREE.Bone;
  coude: THREE.Bone;
  hanche: THREE.Bone;
  genou: THREE.Bone;
  cheville: THREE.Bone;
}

export interface Habilleur {
  os: Record<Articulation, THREE.Bone>;
  cotes: Cote[];
  /** Matériau en aplats ; `lumineux` = émissif (visières, coutures) ; `deuxFaces` pour les tissus ouverts. */
  mat(couleur: number, lumineux?: number, deuxFaces?: boolean): THREE.Material;
  /** Ajoute un maillage à une articulation : position, rotation (x, y, z), échelle. */
  poser(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    parent: THREE.Object3D,
    pos: [number, number, number],
    rot?: [number, number, number],
    echelle?: [number, number, number],
  ): THREE.Mesh;
}

export interface CouleursCorps {
  torse: number;
  bassin: number;
  bras: number;
  avantBras: number;
  cuisses: number;
  tibias: number;
  gants: number;
  pieds: number;
  tete: number;
}

/** Un modèle 3D (GLB) : une clé pour le cache, et ses octets, chargés à la demande. */
export interface ModeleHeros {
  cle: string;
  /** Le fichier GLB en adresse data: (base64). */
  donnees(): Promise<string>;
}

export interface Tenue {
  id: string;
  nom: string;
  devise: string;
  corps: CouleursCorps;
  /** Couleur des ailes de planeur (membranes entre le bras et la hanche). */
  membrane: number;
  /** Écharpe qui flotte derrière le héros (couleur), ou rien. */
  echarpe?: number;
  /**
   * Modèle 3D qui remplace le corps de base et les accessoires ; ceux-ci servent de
   * repli pendant le chargement ou s'il échoue.
   */
  modele?: ModeleHeros;
  decorer(h: Habilleur): void;
}

const HORIZONTAL: [number, number, number] = [Math.PI / 2, 0, 0];

/** Une couture lumineuse le long d'un membre, sur la face extérieure. */
function couture(h: Habilleur, mat: THREE.Material, parent: THREE.Object3D, x: number, y: number, longueur: number) {
  h.poser(new THREE.BoxGeometry(0.014, longueur, 0.016), mat, parent, [x, y, 0]);
}

// ---------------------------------------------------------------- 1. Néon
// Combinaison nuit, coutures cyan lumineuses, visière d'une seule bande.
// Silhouette fine et nette : l'acrobate pur, taillé pour la vitesse.
const NEON: Tenue = {
  id: 'neon',
  nom: 'Néon',
  devise: 'Combinaison nuit, coutures lumineuses',
  corps: {
    torse: 0x2b4a9e,
    bassin: 0x17224a,
    bras: 0x2b4a9e,
    avantBras: 0x2b4a9e,
    cuisses: 0x2b4a9e,
    tibias: 0x17224a,
    gants: 0x17224a,
    pieds: 0x17224a,
    tete: 0x2b4a9e,
  },
  membrane: 0x2fe0d2,
  decorer(h) {
    const cyan = h.mat(0x2fe0d2, 0x18b8ad);
    const visiere = h.mat(0x9ffff6, 0x45e6da);
    const { os } = h;
    // Visière en bandeau et couture sur le crâne.
    h.poser(new THREE.BoxGeometry(0.215, 0.05, 0.07), visiere, os.tete, [0, 0.12, 0.093]);
    h.poser(new THREE.TorusGeometry(0.128, 0.008, 6, 24, Math.PI), cyan, os.tete, [0, 0.1, 0], [0, Math.PI / 2, 0], [1, 1.08, 1]);
    // Anneau lumineux sur la poitrine, coutures en V vers la taille.
    h.poser(new THREE.TorusGeometry(0.05, 0.012, 6, 20), cyan, os.torse, [0, 0.38, 0.128]);
    h.poser(new THREE.SphereGeometry(0.018, 8, 6), visiere, os.torse, [0, 0.38, 0.13]);
    for (const c of [1, -1]) {
      h.poser(new THREE.BoxGeometry(0.014, 0.3, 0.02), cyan, os.torse, [0.075 * c, 0.2, 0.118], [0, 0, 0.42 * c]);
    }
    for (const { cote, epaule, coude, hanche, genou } of h.cotes) {
      couture(h, cyan, epaule, 0.056 * cote, -0.15, 0.24);
      couture(h, cyan, coude, 0.05 * cote, -0.12, 0.2);
      couture(h, cyan, hanche, 0.078 * cote, -0.21, 0.32);
      couture(h, cyan, genou, 0.066 * cote, -0.2, 0.3);
      // Cartouches de fil aux poignets.
      h.poser(new THREE.CylinderGeometry(0.058, 0.058, 0.05, 12), cyan, coude, [0, -0.22, 0]);
      // Semelle lumineuse.
      h.poser(new THREE.BoxGeometry(0.115, 0.02, 0.26), cyan, genou, [0, -0.475, 0.06]);
    }
  },
};

// ---------------------------------------------------------------- 2. Coursier
// Héros de rue : blouson moutarde, pantalon cargo, lunettes de course, écharpe
// orange qui claque au vent, sacoche en bandoulière. Silhouette en couches.
const COURSIER: Tenue = {
  id: 'coursier',
  nom: 'Coursier',
  devise: 'Blouson, lunettes de course et écharpe au vent',
  corps: {
    torse: 0x2b2a33,
    bassin: 0x2b2a33,
    bras: 0xf2b134,
    avantBras: 0x2b2a33,
    cuisses: 0x3a3946,
    tibias: 0x3a3946,
    gants: 0x2b2a33,
    pieds: 0xf3ead8,
    tete: 0x2b2a33,
  },
  membrane: 0xff7a2e,
  echarpe: 0xff7a2e,
  decorer(h) {
    const moutarde = h.mat(0xf2b134);
    const moutardeFonce = h.mat(0xc98a1e);
    const charbon = h.mat(0x2b2a33);
    const orange = h.mat(0xff7a2e, 0x5a2208);
    const verres = h.mat(0xffa04a, 0xd2600f);
    const metal = h.mat(0x9a9aa8);
    const { os } = h;
    // Blouson : volume par-dessus la combinaison, fermeture, col et bas côtelé.
    h.poser(new THREE.CapsuleGeometry(0.182, 0.22, 4, 12), moutarde, os.torse, [0, 0.32, 0], undefined, [1.14, 1, 0.82]);
    h.poser(new THREE.BoxGeometry(0.02, 0.3, 0.02), charbon, os.torse, [0, 0.31, 0.15]);
    h.poser(new THREE.TorusGeometry(0.155, 0.03, 6, 20), moutardeFonce, os.torse, [0, 0.14, 0], HORIZONTAL, [1.12, 0.82, 1]);
    h.poser(new THREE.TorusGeometry(0.09, 0.035, 6, 18), moutardeFonce, os.torse, [0, 0.54, -0.01], HORIZONTAL);
    // Écusson sur la poitrine.
    h.poser(new THREE.BoxGeometry(0.07, 0.05, 0.02), orange, os.torse, [0.08, 0.42, 0.14]);
    // Lunettes de course et sangle.
    for (const c of [1, -1]) {
      h.poser(new THREE.CylinderGeometry(0.036, 0.036, 0.035, 14), verres, os.tete, [0.047 * c, 0.125, 0.112], HORIZONTAL);
      h.poser(new THREE.TorusGeometry(0.038, 0.009, 6, 16), metal, os.tete, [0.047 * c, 0.125, 0.128]);
    }
    h.poser(new THREE.TorusGeometry(0.126, 0.012, 6, 24), metal, os.tete, [0, 0.125, -0.005], HORIZONTAL, [0.97, 1.03, 1]);
    // Casquette portée à l'envers.
    h.poser(new THREE.SphereGeometry(0.132, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), orange, os.tete, [0, 0.14, -0.005], undefined, [1, 0.75, 1.03]);
    h.poser(new THREE.BoxGeometry(0.15, 0.014, 0.1), orange, os.tete, [0, 0.15, -0.16], [-0.12, 0, 0]);
    // Sacoche en bandoulière.
    h.poser(new THREE.BoxGeometry(0.2, 0.15, 0.07), charbon, os.torse, [0.05, 0.22, -0.16], [0, 0, 0.18]);
    h.poser(new THREE.BoxGeometry(0.035, 0.52, 0.02), orange, os.torse, [0.0, 0.33, 0.142], [0, 0, -0.62]);
    h.poser(new THREE.BoxGeometry(0.035, 0.45, 0.02), orange, os.torse, [0.0, 0.36, -0.14], [0, 0, 0.62]);
    // Écharpe nouée autour du cou (la traîne est animée par l'avatar).
    h.poser(new THREE.TorusGeometry(0.08, 0.034, 6, 18), orange, os.torse, [0, 0.555, 0.0], HORIZONTAL);
    for (const { cote, epaule, coude, hanche, genou } of h.cotes) {
      // Manches retroussées au coude.
      h.poser(new THREE.CapsuleGeometry(0.068, 0.2, 4, 10), moutarde, epaule, [0, -0.14, 0]);
      h.poser(new THREE.TorusGeometry(0.062, 0.022, 6, 14), moutardeFonce, coude, [0, -0.01, 0], HORIZONTAL);
      // Pantalon cargo : poche sur la cuisse, revers à la cheville.
      h.poser(new THREE.CapsuleGeometry(0.087, 0.28, 4, 10), h.mat(0x3a3946), hanche, [0, -0.21, 0]);
      h.poser(new THREE.BoxGeometry(0.035, 0.1, 0.09), charbon, hanche, [0.088 * cote, -0.25, 0]);
      h.poser(new THREE.TorusGeometry(0.07, 0.02, 6, 14), moutardeFonce, genou, [0, -0.34, 0], HORIZONTAL);
      // Baskets épaisses à semelle orange.
      h.poser(new THREE.BoxGeometry(0.125, 0.035, 0.28), orange, genou, [0, -0.475, 0.065]);
      h.poser(new THREE.BoxGeometry(0.07, 0.03, 0.08), moutarde, genou, [0, -0.39, 0.13]);
    }
  },
};

// ---------------------------------------------------------------- 3. Phare
// Inspiré des phares du port et du quartier Art déco : sarcelle profonde, rayures
// crème, chevrons dorés, casque à crête et visière-lanterne ambrée.
const PHARE: Tenue = {
  id: 'phare',
  nom: 'Phare',
  devise: 'Casque-lanterne, rayures et chevrons Art déco',
  corps: {
    torse: 0x13575c,
    bassin: 0x0b3a3f,
    bras: 0x13575c,
    avantBras: 0x13575c,
    cuisses: 0x13575c,
    tibias: 0x0b3a3f,
    gants: 0xf1e3c4,
    pieds: 0xf1e3c4,
    tete: 0x13575c,
  },
  membrane: 0xf1e3c4,
  decorer(h) {
    const creme = h.mat(0xf1e3c4);
    const or = h.mat(0xd9a441, 0x3a2608);
    const ambre = h.mat(0xffc35a, 0xff9a1a);
    const { os } = h;
    // Casque : crête dorée, visière en vitres de lanterne, feux latéraux.
    h.poser(new THREE.BoxGeometry(0.02, 0.06, 0.22), or, os.tete, [0, 0.235, -0.01], [0.12, 0, 0]);
    h.poser(new THREE.BoxGeometry(0.17, 0.1, 0.05), or, os.tete, [0, 0.12, 0.1]);
    for (const x of [-0.052, 0, 0.052]) {
      h.poser(new THREE.BoxGeometry(0.038, 0.078, 0.03), ambre, os.tete, [x, 0.12, 0.118]);
    }
    for (const c of [1, -1]) {
      h.poser(new THREE.CylinderGeometry(0.032, 0.032, 0.035, 12), or, os.tete, [0.117 * c, 0.11, 0], [0, 0, Math.PI / 2]);
    }
    // Lanterne sur la poitrine et chevrons Art déco.
    h.poser(new THREE.CylinderGeometry(0.03, 0.03, 0.025, 14), ambre, os.torse, [0, 0.45, 0.125], HORIZONTAL);
    for (const [y, l] of [
      [0.37, 0.13],
      [0.3, 0.16],
    ] as const) {
      for (const c of [1, -1]) {
        h.poser(new THREE.BoxGeometry(l, 0.024, 0.02), or, os.torse, [0.045 * c, y, 0.13], [0, 0, -0.55 * c]);
      }
    }
    // Ceinture dorée.
    h.poser(new THREE.TorusGeometry(0.15, 0.024, 6, 20), or, os.bassin, [0, 0.07, 0], HORIZONTAL, [1.06, 0.84, 1]);
    for (const { epaule, coude, genou } of h.cotes) {
      // Épaulières en demi-sphère.
      h.poser(new THREE.SphereGeometry(0.082, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), or, epaule, [0, -0.01, 0], undefined, [1.05, 0.8, 1.1]);
      // Rayures crème façon phare.
      h.poser(new THREE.TorusGeometry(0.053, 0.015, 6, 14), creme, coude, [0, -0.07, 0], HORIZONTAL);
      h.poser(new THREE.TorusGeometry(0.052, 0.015, 6, 14), creme, coude, [0, -0.17, 0], HORIZONTAL);
      h.poser(new THREE.TorusGeometry(0.069, 0.016, 6, 14), creme, genou, [0, -0.1, 0], HORIZONTAL);
      h.poser(new THREE.TorusGeometry(0.068, 0.016, 6, 14), creme, genou, [0, -0.22, 0], HORIZONTAL);
      h.poser(new THREE.TorusGeometry(0.067, 0.018, 6, 14), or, genou, [0, -0.36, 0], HORIZONTAL);
    }
  },
};

// ---------------------------------------------------------------- Néon à capuche (choix retenu)
// La combinaison Néon sous un sweat à capuche, capuche relevée : la visière brille dans
// l'ombre de la capuche, les coutures restent visibles sur les jambes. Trois couleurs de sweat.

function sweatACapuche(h: Habilleur, couleur: number, fonce: number) {
  const sweat = h.mat(couleur);
  const bord = h.mat(fonce);
  const capuche = h.mat(couleur, undefined, true);
  const cyan = h.mat(0x2fe0d2, 0x18b8ad);
  const { os } = h;
  // Corps du sweat, bas côtelé, poche ventrale.
  h.poser(new THREE.CapsuleGeometry(0.186, 0.24, 4, 12), sweat, os.torse, [0, 0.3, 0], undefined, [1.15, 1, 0.86]);
  h.poser(new THREE.TorusGeometry(0.165, 0.03, 6, 20), bord, os.torse, [0, 0.03, 0], HORIZONTAL, [1.12, 0.84, 1]);
  h.poser(new THREE.BoxGeometry(0.2, 0.085, 0.03), bord, os.torse, [0, 0.13, 0.152]);
  // Anneau Néon brodé sur la poitrine, cordons cyan.
  h.poser(new THREE.TorusGeometry(0.036, 0.01, 6, 18), cyan, os.torse, [0, 0.36, 0.163]);
  for (const c of [1, -1]) {
    h.poser(new THREE.BoxGeometry(0.012, 0.12, 0.012), cyan, os.torse, [0.035 * c, 0.46, 0.15], [0.15, 0, 0.06 * c]);
  }
  // Capuche relevée : une coque ouverte sur le devant, qui laisse passer la visière.
  const ouverture = 0.95;
  h.poser(
    new THREE.SphereGeometry(0.152, 20, 12, Math.PI / 2 + ouverture, Math.PI * 2 - 2 * ouverture, 0, Math.PI * 0.72),
    capuche,
    os.tete,
    [0, 0.115, -0.012],
    undefined,
    [1.02, 1.08, 1.06],
  );
  // Manches longues jusqu'aux poignets (les cartouches de fil restent visibles).
  for (const { epaule, coude } of h.cotes) {
    h.poser(new THREE.CapsuleGeometry(0.07, 0.2, 4, 10), sweat, epaule, [0, -0.14, 0]);
    h.poser(new THREE.CapsuleGeometry(0.064, 0.1, 4, 10), sweat, coude, [0, -0.08, 0]);
    h.poser(new THREE.TorusGeometry(0.052, 0.02, 6, 14), bord, coude, [0, -0.185, 0], HORIZONTAL);
  }
}

function neonCapuche(id: string, nomCouleur: string, couleur: number, fonce: number): Tenue {
  return {
    ...NEON,
    id,
    nom: `Sweat ${nomCouleur}`,
    devise: 'Combinaison Néon, capuche relevée',
    decorer(h) {
      NEON.decorer(h);
      sweatACapuche(h, couleur, fonce);
    },
  };
}

/** Le héros définitif : modèle généré par IA (TRELLIS), animé par le squelette automatique. */
const HEROS: Tenue = {
  ...neonCapuche('heros', 'violet', 0x6c4bd6, 0x4b33a3),
  id: 'heros',
  nom: 'Le héros',
  devise: 'Modèle 3D généré par IA',
  modele: { cle: 'heros', donnees: () => import('../personnage/heros').then((m) => m.default) },
};

export const TENUES: Tenue[] = [
  HEROS,
  neonCapuche('neon-gris', 'gris chiné', 0x8d93a6, 0x676c80),
  neonCapuche('neon-moutarde', 'moutarde', 0xf2b134, 0xc98a1e),
  neonCapuche('neon-violet', 'violet', 0x6c4bd6, 0x4b33a3),
  NEON,
  COURSIER,
  PHARE,
];

export function tenueParId(id: string | null | undefined): number {
  const i = TENUES.findIndex((t) => t.id === id);
  return i < 0 ? 0 : i;
}

/** Fabrique de matériaux partagée (un matériau par couleur). */
export function fabriqueMateriaux() {
  const cache = new Map<string, THREE.Material>();
  return (couleur: number, lumineux?: number, deuxFaces = false): THREE.Material => {
    const cle = `${couleur}/${lumineux ?? -1}/${deuxFaces}`;
    let m = cache.get(cle);
    if (!m) {
      // Sans émissif explicite, une ombre propre légère garde les aplats lisibles de nuit.
      const emissif = lumineux ?? new THREE.Color(couleur).multiplyScalar(0.18).getHex();
      m = materiauToon(couleur, { emissive: emissif, side: deuxFaces ? THREE.DoubleSide : THREE.FrontSide });
      cache.set(cle, m);
    }
    return m;
  };
}

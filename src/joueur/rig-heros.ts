// Squelette automatique pour un héros généré par IA (un seul maillage en T-pose,
// tourné vers +Z, y vers le haut). On mesure le corps (bras, aisselles, entrejambe…),
// on place les 14 articulations de l'avatar, puis on répartit les poids de peau par
// zones, avec des fondus aux articulations. Pas de Mixamo : les poses procédurales du
// jeu animent directement le modèle. Fonctions pures (aucun DOM) : testables dans Node.

import * as THREE from 'three';
import type { Articulation } from './tenues';

/** Ordre des os dans le squelette (indices de skinIndex). */
export const ORDRE_OS: Articulation[] = [
  'bassin',
  'torse',
  'poitrine',
  'tete',
  'epauleG',
  'coudeG',
  'epauleD',
  'coudeD',
  'hancheG',
  'genouG',
  'chevilleG',
  'hancheD',
  'genouD',
  'chevilleD',
];
const OS = Object.fromEntries(ORDRE_OS.map((a, i) => [a, i])) as Record<Articulation, number>;

/** Mesures du corps, en mètres, dans le repère du joueur (centre physique à 0). */
export interface Reperes {
  hauteur: number;
  piedY: number;
  /** Axe du bras, dessous (aisselle) et dessus, mesurés à l'aplomb de l'épaule. */
  brasY: number;
  aisselleY: number;
  dessusBrasY: number;
  /** Pente des bras en T-pose (radians, positive si les mains sont plus hautes). */
  penteBras: number;
  demiTorse: number;
  epauleX: number;
  coudeX: number;
  mainX: number;
  entrejambeY: number;
  bassinY: number;
  hancheX: number;
  genouY: number;
  /** Axe des jambes au genou et à la cheville (|x|, z). */
  genouX: number;
  genouZ: number;
  chevilleY: number;
  chevilleX: number;
  chevilleZ: number;
  tailleY: number;
  /** Bas de la cage thoracique : la colonne plie aussi là. */
  poitrineY: number;
  couY: number;
}

export interface RigHeros {
  reperes: Reperes;
  /** Position de chaque articulation dans le repère de son parent (bras le long du corps). */
  positions: Record<Articulation, THREE.Vector3>;
  /** Point de la main (départ du fil), dans le repère du coude. */
  main: THREE.Vector3;
  /** Rotation z des épaules dans la pose de liaison (la T-pose du modèle). */
  liaisonEpaule: { G: number; D: number };
  indicesOs: Uint16Array;
  poidsOs: Float32Array;
}

/** Fondu lissé : 0 en a, 1 en b (que a soit plus petit ou plus grand que b). */
function fondu(a: number, b: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function centile(valeurs: number[], p: number): number {
  if (!valeurs.length) return 0;
  const t = [...valeurs].sort((a, b) => a - b);
  return t[Math.min(t.length - 1, Math.max(0, Math.round((t.length - 1) * p)))];
}

/**
 * Met le maillage à l'échelle du jeu, en place : hauteur en mètres, pieds à `piedY`
 * (le centre physique du joueur est à 0), centré en x et sur le torse en z.
 */
export function normaliser(positions: Float32Array, hauteur = 1.8, piedY = -0.55) {
  let yMin = Infinity,
    yMax = -Infinity,
    xMin = Infinity,
    xMax = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    xMin = Math.min(xMin, positions[i]);
    xMax = Math.max(xMax, positions[i]);
    yMin = Math.min(yMin, positions[i + 1]);
    yMax = Math.max(yMax, positions[i + 1]);
  }
  const s = hauteur / (yMax - yMin);
  const cx = (xMin + xMax) / 2;
  // Profondeur : milieu du torse (bande à mi-hauteur, près de l'axe).
  const zTorse: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    const y = (positions[i + 1] - yMin) / (yMax - yMin);
    if (y > 0.55 && y < 0.75 && Math.abs(positions[i] - cx) * s < 0.12) zTorse.push(positions[i + 2]);
  }
  const cz = zTorse.length ? (centile(zTorse, 0.05) + centile(zTorse, 0.95)) / 2 : 0;
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i] - cx) * s;
    positions[i + 1] = (positions[i + 1] - yMin) * s + piedY;
    positions[i + 2] = (positions[i + 2] - cz) * s;
  }
}

/**
 * Mesure le corps (maillage déjà normalisé) et calcule le squelette et les poids.
 * `index` (les triangles) sert à trouver l'entrejambe ; sans lui, on l'estime.
 */
export function riguer(positions: Float32Array, index?: ArrayLike<number>): RigHeros {
  const n = positions.length / 3;
  const px = (i: number) => positions[i * 3];
  const py = (i: number) => positions[i * 3 + 1];
  let yMin = Infinity,
    yMax = -Infinity,
    xMax = 0;
  for (let i = 0; i < n; i++) {
    yMin = Math.min(yMin, py(i));
    yMax = Math.max(yMax, py(i));
    xMax = Math.max(xMax, Math.abs(px(i)));
  }
  const H = yMax - yMin;

  // 1. Pente des bras : régression y = a·|x| + b sur les bras tendus.
  let sx = 0,
    sy = 0,
    sxx = 0,
    sxy = 0,
    k = 0;
  for (let i = 0; i < n; i++) {
    const x = Math.abs(px(i));
    if (x < 0.5 * xMax || x > 0.9 * xMax) continue;
    sx += x;
    sy += py(i);
    sxx += x * x;
    sxy += x * py(i);
    k++;
  }
  const pente = k > 2 ? (k * sxy - sx * sy) / Math.max(1e-9, k * sxx - sx * sx) : 0;
  const penteBras = Math.atan(pente);

  // 2. Épaisseur du bras (hors main), en hauteurs ramenées à une abscisse de référence.
  const xRef = 0.635 * xMax;
  const yBras: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = Math.abs(px(i));
    if (x > 0.55 * xMax && x < 0.72 * xMax) yBras.push(py(i) - pente * (x - xRef));
  }
  const axeRef = centile(yBras, 0.5);
  const dessousRef = centile(yBras, 0.05);
  const dessusRef = centile(yBras, 0.95);

  // 3. Largeur du torse juste sous l'aisselle ; l'épaule est un peu à l'intérieur.
  const aisselleTorse = dessousRef + pente * (0.25 * xMax - xRef);
  const xTorse: number[] = [];
  for (let i = 0; i < n; i++) {
    const y = py(i);
    const x = Math.abs(px(i));
    if (x < 0.45 * xMax && y < aisselleTorse - 0.03 && y > aisselleTorse - 0.12) xTorse.push(x);
  }
  const demiTorse = centile(xTorse, 0.95);
  const rayonBras = Math.max(0.02, (dessusRef - dessousRef) / 2);
  const epauleX = Math.max(demiTorse * 0.7, demiTorse - rayonBras * 0.6);
  const aEpaule = (yRef: number) => yRef + pente * (epauleX - xRef);
  const brasY = aEpaule(axeRef);
  const aisselleY = aEpaule(dessousRef);
  const dessusBrasY = aEpaule(dessusRef);
  const mainX = xMax - 0.07;
  const coudeX = epauleX + (xMax - epauleX) * 0.43;

  // 4. Entrejambe : le plus bas triangle qui traverse le plan x = 0 sous la taille
  // (des jambes écartées n'en ont aucun).
  let entrejambeY = yMin + 0.47 * H;
  if (index) {
    let bas = Infinity;
    for (let t = 0; t < index.length; t += 3) {
      const a = index[t],
        b = index[t + 1],
        c = index[t + 2];
      if (Math.min(px(a), px(b), px(c)) > 0 || Math.max(px(a), px(b), px(c)) < 0) continue;
      const y = (py(a) + py(b) + py(c)) / 3;
      if (y > yMin + 0.25 * H && y < yMin + 0.62 * H) bas = Math.min(bas, y);
    }
    if (bas < Infinity) entrejambeY = bas;
  }
  const bassinY = entrejambeY + 0.035 * H;
  const xCuisse: number[] = [];
  for (let i = 0; i < n; i++) {
    const y = py(i);
    if (y < entrejambeY - 0.03 * H && y > entrejambeY - 0.1 * H) xCuisse.push(Math.abs(px(i)));
  }
  const hancheX = xCuisse.length ? (centile(xCuisse, 0.08) + centile(xCuisse, 0.92)) / 2 : 0.09;
  const hancheY = bassinY - 0.02 * H;
  const genouY = yMin + (hancheY - yMin) * 0.5;
  const tailleY = bassinY + 0.06 * H;
  const couY = dessusBrasY + 0.012 * H;
  const poitrineY = tailleY + 0.45 * (aisselleY - tailleY);
  // Cheville : à 6 % de la hauteur. L'axe de la jambe (x, z) se mesure un peu plus haut,
  // sur le bas du tibia, pour ne pas compter l'avant du pied.
  const chevilleY = yMin + 0.06 * H;
  const axeJambe = (y0: number, y1: number, defautX: number) => {
    const xs: number[] = [];
    const zs: number[] = [];
    for (let i = 0; i < n; i++) {
      const y = py(i);
      if (y < y0 || y > y1) continue;
      xs.push(Math.abs(px(i)));
      zs.push(positions[i * 3 + 2]);
    }
    if (xs.length < 8) return { x: defautX, z: 0 };
    return { x: (centile(xs, 0.08) + centile(xs, 0.92)) / 2, z: (centile(zs, 0.05) + centile(zs, 0.95)) / 2 };
  };
  const axeCheville = axeJambe(chevilleY + 0.03, chevilleY + 0.07, hancheX);
  const axeGenou = axeJambe(genouY - 0.02, genouY + 0.02, (hancheX + axeCheville.x) / 2);
  const chevilleX = axeCheville.x;
  const chevilleZ = axeCheville.z;
  const genouX = axeGenou.x;
  const genouZ = axeGenou.z;

  const reperes: Reperes = {
    hauteur: H,
    piedY: yMin,
    brasY,
    aisselleY,
    dessusBrasY,
    penteBras,
    demiTorse,
    epauleX,
    coudeX,
    mainX,
    entrejambeY,
    bassinY,
    hancheX,
    genouY,
    genouX,
    genouZ,
    chevilleY,
    chevilleX,
    chevilleZ,
    tailleY,
    poitrineY,
    couY,
  };

  // Articulations (repère du parent ; bras « au repos » le long du corps, axe -y).
  const cos = Math.cos(penteBras);
  const positionsOs: Record<Articulation, THREE.Vector3> = {
    bassin: new THREE.Vector3(0, bassinY, 0),
    torse: new THREE.Vector3(0, tailleY - bassinY, 0),
    poitrine: new THREE.Vector3(0, poitrineY - tailleY, 0),
    tete: new THREE.Vector3(0, couY - poitrineY, 0),
    epauleG: new THREE.Vector3(epauleX, brasY - poitrineY, 0),
    epauleD: new THREE.Vector3(-epauleX, brasY - poitrineY, 0),
    coudeG: new THREE.Vector3(0, -(coudeX - epauleX) / cos, 0),
    coudeD: new THREE.Vector3(0, -(coudeX - epauleX) / cos, 0),
    hancheG: new THREE.Vector3(hancheX, hancheY - bassinY, 0),
    hancheD: new THREE.Vector3(-hancheX, hancheY - bassinY, 0),
    genouG: new THREE.Vector3(genouX - hancheX, genouY - hancheY, genouZ),
    genouD: new THREE.Vector3(-(genouX - hancheX), genouY - hancheY, genouZ),
    chevilleG: new THREE.Vector3(chevilleX - genouX, chevilleY - genouY, chevilleZ - genouZ),
    chevilleD: new THREE.Vector3(-(chevilleX - genouX), chevilleY - genouY, chevilleZ - genouZ),
  };
  const main = new THREE.Vector3(0, -(mainX - coudeX) / cos, 0);

  // Poids de peau par zones, avec des fondus aux articulations.
  const indicesOs = new Uint16Array(n * 4);
  const poidsOs = new Float32Array(n * 4);
  const w = new Float32Array(ORDRE_OS.length);
  const ordre = ORDRE_OS.map((_, i) => i);
  for (let i = 0; i < n; i++) {
    w.fill(0);
    const x = px(i);
    const y = py(i);
    const absx = Math.abs(x);
    const gauche = x >= 0;

    // Bras : au-delà de l'épaule, et au-dessus de l'aisselle tant qu'on longe le torse.
    const yRel = y - pente * Math.max(0, absx - epauleX);
    // (Hors du torse, seulement à hauteur de bras : pas les pieds écartés.)
    const horsTorse = fondu(demiTorse + 0.01, demiTorse + 0.06, absx) * fondu(aisselleY - 0.35, aisselleY - 0.25, yRel);
    const bras = fondu(epauleX - 0.03, epauleX + 0.07, absx) * Math.max(fondu(aisselleY - 0.1, aisselleY - 0.01, yRel), horsTorse);
    const avantBras = fondu(coudeX - 0.035, coudeX + 0.035, absx);
    w[gauche ? OS.epauleG : OS.epauleD] += bras * (1 - avantBras);
    w[gauche ? OS.coudeG : OS.coudeD] += bras * avantBras;

    // Jambes : sous le bassin, partagées de part et d'autre de l'axe.
    const reste = 1 - bras;
    const jambe = fondu(bassinY + 0.01, bassinY - 0.09, y);
    const tibia = fondu(genouY + 0.045, genouY - 0.045, y);
    const pied = fondu(chevilleY + 0.025, chevilleY - 0.02, y);
    const partG = fondu(-0.02, 0.02, x);
    w[OS.hancheG] += reste * jambe * (1 - tibia) * partG;
    w[OS.genouG] += reste * jambe * tibia * (1 - pied) * partG;
    w[OS.chevilleG] += reste * jambe * tibia * pied * partG;
    w[OS.hancheD] += reste * jambe * (1 - tibia) * (1 - partG);
    w[OS.genouD] += reste * jambe * tibia * (1 - pied) * (1 - partG);
    w[OS.chevilleD] += reste * jambe * tibia * pied * (1 - partG);

    // Tronc : bassin, torse (taille), poitrine, tête.
    const tronc = reste * (1 - jambe);
    const tete = fondu(couY - 0.015, couY + 0.07, y);
    const haut = fondu(tailleY - 0.06, tailleY + 0.08, y);
    const cage = fondu(poitrineY - 0.07, poitrineY + 0.07, y);
    w[OS.tete] += tronc * tete;
    w[OS.poitrine] += tronc * (1 - tete) * cage;
    w[OS.torse] += tronc * (1 - tete) * (1 - cage) * haut;
    w[OS.bassin] += tronc * (1 - tete) * (1 - cage) * (1 - haut);

    // Les quatre os les plus forts, normalisés.
    ordre.sort((p, q) => w[q] - w[p]);
    let somme = 0;
    for (let j = 0; j < 4; j++) somme += w[ordre[j]];
    for (let j = 0; j < 4; j++) {
      indicesOs[i * 4 + j] = somme > 0 ? ordre[j] : OS.torse;
      poidsOs[i * 4 + j] = somme > 0 ? w[ordre[j]] / somme : j === 0 ? 1 : 0;
    }
  }

  return {
    reperes,
    positions: positionsOs,
    main,
    liaisonEpaule: { G: Math.PI / 2 + penteBras, D: -(Math.PI / 2 + penteBras) },
    indicesOs,
    poidsOs,
  };
}

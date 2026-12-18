// Génération procédurale de Port-Lumière : une ville côtière en damier,
// avec un centre d'affaires au sud, un quartier Art déco au nord, un grand parc
// et des quartiers de briques et d'entrepôts vers les quais.
// Ce module ne produit que des données : il tourne aussi bien dans le navigateur
// que dans Node (simulations de sensations).

import { Aleatoire, bruit2 } from '../noyau/aleatoire';

export interface Boite {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export const STYLES = ['brique', 'deco', 'verre', 'beton', 'entrepot'] as const;
export type Style = (typeof STYLES)[number];

/** Hauteur de l'acrotère qui borde chaque toit (décor ; les perches se posent dessus). */
export function hauteurParapet(style: Style): number {
  return style === 'verre' ? 0.35 : 0.62;
}

export type Accessoire =
  | { type: 'chateauEau'; x: number; y: number; z: number; rayon: number; hauteur: number }
  | { type: 'boite'; boite: Boite; couleur: number }
  | { type: 'antenne'; x: number; y: number; z: number; hauteur: number }
  | { type: 'fleche'; x: number; y: number; z: number; rayon: number; hauteur: number }
  | {
      type: 'panneau';
      x: number;
      y: number;
      z: number;
      largeur: number;
      hauteur: number;
      normaleX: number;
      normaleZ: number;
      teinte: number;
    };

export interface Batiment {
  id: number;
  style: Style;
  couleur: number; // couleur de façade (hexadécimal)
  graine: number;
  hauteurEtage: number;
  largeurTravee: number;
  eclairage: number; // part des fenêtres allumées
  vitrine: boolean; // rez-de-chaussée commerçant
  etages: Boite[]; // volumes empilés (retraits successifs)
  corniches: Boite[];
  accessoires: Accessoire[];
}

export type TypeIlot = 'bati' | 'parc' | 'place';

export interface Ilot {
  ix: number;
  iz: number;
  type: TypeIlot;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface Arbre {
  x: number;
  z: number;
  taille: number;
}

export interface Lampadaire {
  x: number;
  z: number;
  angle: number; // orientation du bras (vers la chaussée)
}

export interface Voiture {
  x: number;
  z: number;
  angle: number;
  couleur: number;
}

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export interface Ville {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  largeurIlot: number;
  profondeurIlot: number;
  largeurAvenue: number;
  largeurRue: number;
  trottoir: number;
  avenues: number[]; // centres X des avenues (orientées nord-sud)
  rues: number[]; // centres Z des rues (orientées est-ouest)
  ilots: Ilot[];
  batiments: Batiment[];
  arbres: Arbre[];
  lampadaires: Lampadaire[];
  voitures: Voiture[];
  /** Volumes solides pour la physique (étages, réservoirs, édicules). */
  solides: Boite[];
  /** Points où l'on peut se percher (coins de toits, réservoirs). */
  perches: Point3[];
  depart: { x: number; y: number; z: number; dirX: number; dirZ: number };
}

const NB_X = 10; // îlots d'est en ouest
const NB_Z = 16; // îlots du nord au sud
const LARGEUR_ILOT = 110;
const PROFONDEUR_ILOT = 70;
const LARGEUR_AVENUE = 26;
const LARGEUR_RUE = 20;
const TROTTOIR = 4.5;

const PALETTES: Record<Style, number[]> = {
  brique: [0xb4553f, 0xa14a3b, 0xc26b4a, 0x8e3f35, 0xc98a5e, 0x9c5a44],
  deco: [0xe0c79b, 0xd9b98a, 0xcfc3a6, 0xe6d3b0, 0xc9a77c, 0xd8cdb8],
  verre: [0x3f8fa8, 0x2f7d99, 0x4aa3b5, 0x356f9a, 0x5c9fc0, 0x2c6c84],
  beton: [0xcfd2cf, 0xb9bdbc, 0xe0ddd2, 0xa9adb3, 0xd6cfc4],
  entrepot: [0xb0703f, 0x9b6a49, 0xc28451, 0x8a5b3c, 0x7f7a6e],
};

function boite(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): Boite {
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

function gauss(dx: number, dz: number, rayon: number): number {
  return Math.exp(-(dx * dx + dz * dz) / (rayon * rayon));
}

export function genererVille(graine = 1977): Ville {
  const alea = new Aleatoire(graine);
  const largeurTotale = NB_X * (LARGEUR_ILOT + LARGEUR_AVENUE) + LARGEUR_AVENUE;
  const profondeurTotale = NB_Z * (PROFONDEUR_ILOT + LARGEUR_RUE) + LARGEUR_RUE;
  const x0 = -largeurTotale / 2;
  const z0 = -profondeurTotale / 2;

  const avenues: number[] = [];
  for (let i = 0; i <= NB_X; i++) avenues.push(x0 + i * (LARGEUR_ILOT + LARGEUR_AVENUE) + LARGEUR_AVENUE / 2);
  const rues: number[] = [];
  for (let j = 0; j <= NB_Z; j++) rues.push(z0 + j * (PROFONDEUR_ILOT + LARGEUR_RUE) + LARGEUR_RUE / 2);

  const ville: Ville = {
    minX: x0,
    maxX: x0 + largeurTotale,
    minZ: z0,
    maxZ: z0 + profondeurTotale,
    largeurIlot: LARGEUR_ILOT,
    profondeurIlot: PROFONDEUR_ILOT,
    largeurAvenue: LARGEUR_AVENUE,
    largeurRue: LARGEUR_RUE,
    trottoir: TROTTOIR,
    avenues,
    rues,
    ilots: [],
    batiments: [],
    arbres: [],
    lampadaires: [],
    voitures: [],
    solides: [],
    perches: [],
    depart: { x: 0, y: 100, z: 0, dirX: 0, dirZ: -1 },
  };

  // Quartiers : centre d'affaires (sud) et quartier Art déco (nord).
  const centreAffaires = { x: 0.06 * largeurTotale, z: 0.3 * profondeurTotale };
  const quartierDeco = { x: -0.04 * largeurTotale, z: -0.26 * profondeurTotale };

  const estParc = (ix: number, iz: number) => ix >= 4 && ix <= 5 && iz >= 6 && iz <= 8;
  const estPlace = (ix: number, iz: number) => ix === 5 && iz === 12;

  let idBatiment = 0;

  for (let ix = 0; ix < NB_X; ix++) {
    for (let iz = 0; iz < NB_Z; iz++) {
      const minX = x0 + LARGEUR_AVENUE + ix * (LARGEUR_ILOT + LARGEUR_AVENUE);
      const minZ = z0 + LARGEUR_RUE + iz * (PROFONDEUR_ILOT + LARGEUR_RUE);
      const maxX = minX + LARGEUR_ILOT;
      const maxZ = minZ + PROFONDEUR_ILOT;
      const type: TypeIlot = estParc(ix, iz) ? 'parc' : estPlace(ix, iz) ? 'place' : 'bati';
      ville.ilots.push({ ix, iz, type, minX, minZ, maxX, maxZ });

      const cx = (minX + maxX) / 2;
      const cz = (minZ + maxZ) / 2;

      if (type === 'parc') {
        // Arbres en bosquets, en évitant les allées en croix.
        for (let k = 0; k < 55; k++) {
          const x = alea.entre(minX + 3, maxX - 3);
          const z = alea.entre(minZ + 3, maxZ - 3);
          if (Math.abs(x - cx) < 5 || Math.abs(z - cz) < 5) continue;
          ville.arbres.push({ x, z, taille: alea.entre(0.8, 1.35) });
        }
        continue;
      }
      if (type === 'place') {
        for (const [dx, dz] of [[-30, -20], [30, -20], [-30, 20], [30, 20]]) {
          ville.arbres.push({ x: cx + dx, z: cz + dz, taille: 1.1 });
        }
        continue;
      }

      const tours = Math.min(
        1,
        Math.max(
          gauss(cx - centreAffaires.x, cz - centreAffaires.z, 380) * 1.05,
          gauss(cx - quartierDeco.x, cz - quartierDeco.z, 360) * 0.85,
        ) + (bruit2(cx * 0.006, cz * 0.006) - 0.5) * 0.3,
      );
      const auBord = ix === 0 || ix === NB_X - 1 || iz === 0 || iz === NB_Z - 1;
      const versLeNord = cz < quartierDeco.z + 200;

      // Découpage de l'îlot en parcelles.
      const intMinX = minX + TROTTOIR;
      const intMaxX = maxX - TROTTOIR;
      const intMinZ = minZ + TROTTOIR;
      const intMaxZ = maxZ - TROTTOIR;

      const parcelles: [number, number, number, number][] = [];
      if (tours > 0.72 && alea.chance(0.45)) {
        parcelles.push([intMinX, intMinZ, intMaxX, intMaxZ]);
      } else {
        const nbX = tours > 0.5 ? alea.entier(2, 3) : alea.entier(2, 4);
        const deuxRangs = tours < 0.6 && alea.chance(0.6);
        const coupesX = [intMinX];
        let reste = intMaxX - intMinX;
        for (let k = 1; k < nbX; k++) {
          const part = (reste / (nbX - k + 1)) * alea.entre(0.75, 1.25);
          coupesX.push(coupesX[coupesX.length - 1] + part);
          reste -= part;
        }
        coupesX.push(intMaxX);
        const coupesZ = deuxRangs ? [intMinZ, (intMinZ + intMaxZ) / 2 + alea.entre(-4, 4), intMaxZ] : [intMinZ, intMaxZ];
        for (let a = 0; a < coupesX.length - 1; a++) {
          for (let b = 0; b < coupesZ.length - 1; b++) {
            parcelles.push([coupesX[a], coupesZ[b], coupesX[a + 1], coupesZ[b + 1]]);
          }
        }
      }

      for (const [px0, pz0, px1, pz1] of parcelles) {
        const style = choisirStyle(alea, tours, auBord, versLeNord);
        const hauteur = choisirHauteur(alea, style, tours);
        // Petits retraits variés par rapport à l'alignement de la rue.
        const r = style === 'verre' || style === 'beton' ? alea.entre(0, 3) : alea.entre(0, 0.8);
        const bat = construireBatiment(
          idBatiment++,
          alea,
          style,
          [px0 + r, pz0 + r, px1 - r, pz1 - r],
          hauteur,
        );
        ville.batiments.push(bat);
      }
    }
  }

  // Lampadaires et arbres d'alignement le long des avenues et des rues.
  for (const ilot of ville.ilots) {
    const { minX, maxX, minZ, maxZ } = ilot;
    const recul = 1.2;
    for (let x = minX + 12; x < maxX - 6; x += 24) {
      ville.lampadaires.push({ x, z: minZ + recul, angle: Math.PI });
      ville.lampadaires.push({ x, z: maxZ - recul, angle: 0 });
    }
    for (let z = minZ + 12; z < maxZ - 6; z += 24) {
      ville.lampadaires.push({ x: minX + recul, z, angle: -Math.PI / 2 });
      ville.lampadaires.push({ x: maxX - recul, z, angle: Math.PI / 2 });
    }
    if (ilot.type === 'bati' && alea.chance(0.35)) {
      for (let x = minX + 6; x < maxX - 4; x += 12) {
        if (alea.chance(0.75)) ville.arbres.push({ x, z: maxZ - 2.2, taille: alea.entre(0.55, 0.75) });
      }
    }
  }

  // Voitures stationnées et à l'arrêt sur les voies.
  const couleursVoitures = [0xe63946, 0xf1c40f, 0x2a9d8f, 0xf4f1de, 0x264653, 0xe76f51, 0x3a86ff, 0x1d1d2b, 0xff7eb6];
  for (const xa of avenues) {
    for (let z = ville.minZ + 30; z < ville.maxZ - 30; z += alea.entre(14, 40)) {
      if (rues.some((zr) => Math.abs(zr - z) < LARGEUR_RUE)) continue;
      const voie = alea.choix([-7.5, -3, 3, 7.5]);
      ville.voitures.push({
        x: xa + voie,
        z,
        angle: voie < 0 ? 0 : Math.PI,
        couleur: alea.choix(couleursVoitures),
      });
    }
  }
  for (const zr of rues) {
    for (let x = ville.minX + 30; x < ville.maxX - 30; x += alea.entre(18, 50)) {
      if (avenues.some((xa) => Math.abs(xa - x) < LARGEUR_AVENUE)) continue;
      const voie = alea.choix([-3, 3]);
      ville.voitures.push({
        x,
        z: zr + voie,
        angle: voie < 0 ? Math.PI / 2 : -Math.PI / 2,
        couleur: alea.choix(couleursVoitures),
      });
    }
  }

  // Volumes physiques et points de perche.
  for (const b of ville.batiments) {
    for (const e of b.etages) {
      ville.solides.push(e);
      if (e.maxY > 14) {
        const y = e.maxY + hauteurParapet(b.style);
        ville.perches.push({ x: e.minX, y, z: e.minZ });
        ville.perches.push({ x: e.maxX, y, z: e.minZ });
        ville.perches.push({ x: e.minX, y, z: e.maxZ });
        ville.perches.push({ x: e.maxX, y, z: e.maxZ });
      }
    }
    for (const a of b.accessoires) {
      if (a.type === 'chateauEau') {
        ville.solides.push(boite(a.x - a.rayon, a.y + 3, a.z - a.rayon, a.x + a.rayon, a.y + 3 + a.hauteur, a.z + a.rayon));
        ville.perches.push({ x: a.x, y: a.y + 3 + a.hauteur + 1.2, z: a.z });
      } else if (a.type === 'boite' && a.boite.maxY - a.boite.minY > 2.5) {
        ville.solides.push(a.boite);
      }
    }
  }

  // Départ : un toit de hauteur moyenne au bord d'une avenue, entouré de tours
  // plus hautes (de quoi s'accrocher dès le premier saut), loin du parc.
  let meilleur: Batiment | null = null;
  let meilleurScore = -Infinity;
  for (const bat of ville.batiments) {
    const haut = bat.etages[bat.etages.length - 1];
    const h = haut.maxY;
    if (h < 40 || h > 85) continue;
    const bordAvenue = avenues.some((xa) => Math.abs(haut.maxX - (xa - LARGEUR_AVENUE / 2 - TROTTOIR)) < 4);
    if (!bordAvenue) continue;
    const cx = (haut.minX + haut.maxX) / 2;
    const cz = (haut.minZ + haut.maxZ) / 2;
    if (cz < 150) continue; // au sud du parc : une longue avenue droit devant
    let densite = 0;
    for (const e of ville.solides) {
      if (e.maxY < h + 18) continue;
      const ex = Math.max(e.minX, Math.min(cx, e.maxX)) - cx;
      const ez = Math.max(e.minZ, Math.min(cz, e.maxZ)) - cz;
      if (ex * ex + ez * ez < 160 * 160) densite++;
    }
    const score = densite - Math.abs(cz - 320) * 0.01;
    if (score > meilleurScore) {
      meilleurScore = score;
      meilleur = bat;
    }
  }
  if (meilleur) {
    const haut = meilleur.etages[meilleur.etages.length - 1];
    ville.depart = {
      x: haut.maxX - 3,
      y: haut.maxY + 1.5,
      z: haut.maxZ - 4,
      dirX: 0,
      dirZ: -1,
    };
  }

  return ville;
}

function choisirStyle(alea: Aleatoire, tours: number, auBord: boolean, versLeNord: boolean): Style {
  if (auBord && tours < 0.45 && alea.chance(0.6)) return 'entrepot';
  if (tours > 0.6) {
    if (versLeNord) return alea.choix(['deco', 'deco', 'deco', 'verre', 'beton', 'brique'] as const);
    return alea.choix(['verre', 'verre', 'verre', 'beton', 'deco'] as const);
  }
  if (tours > 0.3) return alea.choix(['deco', 'brique', 'brique', 'beton', 'verre'] as const);
  return alea.choix(['brique', 'brique', 'brique', 'beton', 'deco'] as const);
}

function choisirHauteur(alea: Aleatoire, style: Style, tours: number): number {
  const t = Math.max(0, tours);
  let h = 22 + Math.pow(t, 1.35) * 230 * alea.entre(0.55, 1.2);
  switch (style) {
    case 'entrepot':
      return alea.entre(12, 24);
    case 'brique':
      h = Math.min(h, alea.entre(38, 78));
      break;
    case 'beton':
      h = Math.min(h, 190);
      break;
    case 'deco':
      h = Math.min(h, 270);
      break;
    case 'verre':
      h = Math.max(h, 70);
      break;
  }
  return Math.max(26, h + alea.entre(-6, 6));
}

function construireBatiment(
  id: number,
  alea: Aleatoire,
  style: Style,
  [x0, z0, x1, z1]: [number, number, number, number],
  hauteur: number,
): Batiment {
  const hauteurEtage = style === 'entrepot' ? 5.2 : style === 'verre' ? 4.2 : style === 'deco' ? 3.6 : 3.4;
  const largeurTravee = style === 'verre' ? 3.4 : style === 'entrepot' ? 5 : style === 'deco' ? 2.8 : 3.0;
  const bat: Batiment = {
    id,
    style,
    couleur: alea.choix(PALETTES[style]),
    graine: alea.suivant() * 1000,
    hauteurEtage,
    largeurTravee,
    eclairage: alea.entre(0.15, 0.45),
    vitrine: style !== 'entrepot' && style !== 'verre' ? alea.chance(0.7) : alea.chance(0.3),
    etages: [],
    corniches: [],
    accessoires: [],
  };

  // Volumes empilés : retraits successifs pour l'Art déco et certaines tours.
  let minX = x0,
    minZ = z0,
    maxX = x1,
    maxZ = z1;
  let y = 0;
  let nbNiveaux = 1;
  if (style === 'deco' && hauteur > 70) nbNiveaux = alea.entier(2, 4);
  else if ((style === 'verre' || style === 'beton') && hauteur > 110 && alea.chance(0.55)) nbNiveaux = 2;
  const fractions =
    nbNiveaux === 1 ? [1] : nbNiveaux === 2 ? [0.62, 0.38] : nbNiveaux === 3 ? [0.5, 0.3, 0.2] : [0.42, 0.26, 0.18, 0.14];

  for (let n = 0; n < nbNiveaux; n++) {
    const h = n === nbNiveaux - 1 ? hauteur - y : Math.round((hauteur * fractions[n]) / hauteurEtage) * hauteurEtage;
    const etage = boite(minX, y, minZ, maxX, y + h, maxZ);
    bat.etages.push(etage);
    // Corniche au sommet de chaque volume (sauf verre : arêtes nettes).
    if (style !== 'verre') {
      const d = style === 'deco' ? 0.6 : 0.45;
      bat.corniches.push(boite(minX - d, y + h - 0.7, minZ - d, maxX + d, y + h, maxZ + d));
    }
    y += h;
    // Retrait pour le volume suivant.
    const w = maxX - minX;
    const p = maxZ - minZ;
    const retrait = Math.min(w, p) * alea.entre(0.1, 0.18);
    if (Math.min(w, p) - 2 * retrait < 12) break;
    minX += retrait;
    maxX -= retrait;
    minZ += retrait;
    maxZ -= retrait;
  }

  // Bandeau au-dessus du rez-de-chaussée.
  if (bat.vitrine && style !== 'verre') {
    const b0 = bat.etages[0];
    bat.corniches.push(boite(b0.minX - 0.35, 4.6, b0.minZ - 0.35, b0.maxX + 0.35, 5.1, b0.maxZ + 0.35));
  }

  // Toiture.
  const toit = bat.etages[bat.etages.length - 1];
  const tx = (toit.minX + toit.maxX) / 2;
  const tz = (toit.minZ + toit.maxZ) / 2;
  const tw = toit.maxX - toit.minX;
  const tp = toit.maxZ - toit.minZ;
  const ty = toit.maxY;

  if (style === 'deco' && hauteur > 140 && alea.chance(0.7)) {
    // Couronne et flèche.
    const c = Math.min(tw, tp) * 0.3;
    bat.accessoires.push({ type: 'boite', boite: boite(tx - c, ty, tz - c, tx + c, ty + 8, tz + c), couleur: bat.couleur });
    bat.accessoires.push({ type: 'fleche', x: tx, y: ty + 8, z: tz, rayon: c * 0.55, hauteur: alea.entre(18, 36) });
  } else if (style === 'verre' && hauteur > 150 && alea.chance(0.6)) {
    bat.accessoires.push({ type: 'antenne', x: tx, y: ty, z: tz, hauteur: alea.entre(15, 35) });
    const c = Math.min(tw, tp) * 0.25;
    bat.accessoires.push({ type: 'boite', boite: boite(tx - c, ty, tz - c, tx + c, ty + 4.5, tz + c), couleur: 0x6c7a89 });
  } else {
    // Réservoir d'eau sur pilotis (immeubles de briques et Art déco modestes).
    if ((style === 'brique' || (style === 'deco' && hauteur < 140)) && alea.chance(0.65) && tw > 12 && tp > 12) {
      const rx = tx + alea.entre(-tw * 0.25, tw * 0.25);
      const rz = tz + alea.entre(-tp * 0.25, tp * 0.25);
      bat.accessoires.push({ type: 'chateauEau', x: rx, y: ty, z: rz, rayon: alea.entre(2.2, 3), hauteur: alea.entre(3.5, 5) });
    }
    // Édicule d'escalier.
    if (tw > 10 && tp > 10) {
      const ex = toit.minX + alea.entre(3, tw - 6);
      const ez = toit.minZ + alea.entre(3, tp - 6);
      bat.accessoires.push({ type: 'boite', boite: boite(ex, ty, ez, ex + 3.5, ty + 3, ez + 4), couleur: 0x9a8f86 });
    }
    // Climatiseurs.
    const nbClim = alea.entier(1, 4);
    for (let k = 0; k < nbClim; k++) {
      const cx = toit.minX + alea.entre(2, Math.max(2.5, tw - 4));
      const cz = toit.minZ + alea.entre(2, Math.max(2.5, tp - 4));
      bat.accessoires.push({ type: 'boite', boite: boite(cx, ty, cz, cx + 2, ty + 1.4, cz + 1.6), couleur: 0xb7bcc4 });
    }
    if (alea.chance(0.3)) bat.accessoires.push({ type: 'antenne', x: toit.minX + 2, y: ty, z: toit.minZ + 2, hauteur: alea.entre(5, 12) });
    // Panneau publicitaire sur certains toits de hauteur moyenne.
    if (hauteur < 90 && alea.chance(0.22)) {
      const versX = alea.chance(0.5);
      bat.accessoires.push({
        type: 'panneau',
        x: versX ? toit.maxX - 1 : tx,
        y: ty + 1.5,
        z: versX ? tz : toit.maxZ - 1,
        largeur: Math.min(versX ? tp : tw, 16) * 0.8,
        hauteur: 5,
        normaleX: versX ? 1 : 0,
        normaleZ: versX ? 0 : 1,
        teinte: alea.suivant(),
      });
    }
  }

  return bat;
}

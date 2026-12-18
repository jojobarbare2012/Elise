// Détails d'architecture ajoutés aux volumes des bâtiments : acrotères, bandeaux,
// pilastres Art déco, escaliers de secours, auvents, enseignes au néon, bric-à-brac
// des toits. Tout est décoratif (aucune collision) et se cale sur le dessin des
// façades du shader (travées et boutiques ont la même origine).

import * as THREE from 'three';
import type { Batiment, Boite, Ilot, Ville } from './ville';
import { hauteurParapet } from './ville';
import { Aleatoire } from '../noyau/aleatoire';

/** Ce qu'il faut savoir d'un lot de géométrie pour y ajouter des pièces. */
export interface Attributs {
  couleur: THREE.Color;
  style: number;
  graine: number;
  hauteurEtage: number;
  travee: number;
  eclairage: number;
  vitrine: number;
}

export interface Constructeur {
  boite(b: Boite, a: Attributs, dessous?: boolean): void;
  quad(o: THREE.Vector3, du: THREE.Vector3, dv: THREE.Vector3, n: THREE.Vector3, a: Attributs): void;
  cylindre(cx: number, y0: number, cz: number, r: number, h: number, seg: number, a: Attributs, couvercle?: boolean): void;
  cone(cx: number, y0: number, cz: number, r: number, h: number, seg: number, a: Attributs): void;
}

export const STYLE_UNI = 5;
export const STYLE_NEON = 6;
export const STYLE_AUVENT = 7;
export const STYLE_TROTTOIR = 8;
export const STYLE_GARDE_CORPS = 9;

/** Largeur d'une boutique dans le shader des façades. */
const LARGEUR_BOUTIQUE = 6;

function attributs(hex: number | THREE.Color, style = STYLE_UNI, z = 3, w = 3): Attributs {
  const couleur = hex instanceof THREE.Color ? hex : new THREE.Color(hex);
  return { couleur, style, graine: 0, hauteurEtage: z, travee: w, eclairage: 0, vitrine: 0 };
}

export const uni = (hex: number | THREE.Color) => attributs(hex);

/**
 * Une façade : un mur plan de normale (nx, nz), à la coordonnée `plan`, qui s'étend
 * de t0 à t1 le long de l'autre axe. d mesure la distance au mur, vers l'extérieur.
 */
interface Face {
  nx: number;
  nz: number;
  plan: number;
  t0: number;
  t1: number;
  rue: boolean;
}

function faces(e: Boite, ilot: Ilot | undefined, trottoir: number): Face[] {
  const pres = (a: number, b: number) => ilot !== undefined && Math.abs(a - b) < trottoir + 3.5;
  return [
    { nx: 0, nz: -1, plan: e.minZ, t0: e.minX, t1: e.maxX, rue: pres(e.minZ, ilot?.minZ ?? NaN) },
    { nx: 0, nz: 1, plan: e.maxZ, t0: e.minX, t1: e.maxX, rue: pres(e.maxZ, ilot?.maxZ ?? NaN) },
    { nx: -1, nz: 0, plan: e.minX, t0: e.minZ, t1: e.maxZ, rue: pres(e.minX, ilot?.minX ?? NaN) },
    { nx: 1, nz: 0, plan: e.maxX, t0: e.minZ, t1: e.maxZ, rue: pres(e.maxX, ilot?.maxX ?? NaN) },
  ];
}

function boiteFace(f: Face, t0: number, t1: number, d0: number, d1: number, y0: number, y1: number): Boite {
  if (f.nx !== 0) {
    const a = f.plan + f.nx * d0;
    const b = f.plan + f.nx * d1;
    return { minX: Math.min(a, b), maxX: Math.max(a, b), minZ: t0, maxZ: t1, minY: y0, maxY: y1 };
  }
  const a = f.plan + f.nz * d0;
  const b = f.plan + f.nz * d1;
  return { minX: t0, maxX: t1, minZ: Math.min(a, b), maxZ: Math.max(a, b), minY: y0, maxY: y1 };
}

function point(f: Face, t: number, d: number, y: number): THREE.Vector3 {
  return f.nx !== 0 ? new THREE.Vector3(f.plan + f.nx * d, y, t) : new THREE.Vector3(t, y, f.plan + f.nz * d);
}

/** Vecteur le long de la façade (t), vers l'extérieur (d) et vers le haut (y). */
function vecteur(f: Face, dt: number, dd: number, dy: number): THREE.Vector3 {
  return f.nx !== 0 ? new THREE.Vector3(f.nx * dd, dy, dt) : new THREE.Vector3(dt, dy, f.nz * dd);
}

/** Quadrilatère visible des deux côtés. */
function double(l: Constructeur, o: THREE.Vector3, du: THREE.Vector3, dv: THREE.Vector3, a: Attributs) {
  const n = new THREE.Vector3().crossVectors(du, dv).normalize();
  l.quad(o, du, dv, n, a);
  l.quad(o, du, dv, n.clone().negate(), a);
}

/** Début de la travée k (même origine que le shader : u = t + graine * 3.7). */
const debutCellule = (k: number, largeur: number, graine: number) => k * largeur - graine * 3.7;

function cellulesDans(t0: number, t1: number, largeur: number, graine: number, marge: number): number[] {
  const ks: number[] = [];
  const k0 = Math.ceil((t0 + marge + graine * 3.7) / largeur);
  for (let k = k0; debutCellule(k + 1, largeur, graine) <= t1 - marge; k++) ks.push(k);
  return ks;
}

const COULEURS_AUVENT = [0xc8343f, 0x1f6b5c, 0x23305e, 0xe2a62b, 0x7d2d55, 0x2f7f9a, 0x3b3b44];
const COULEURS_NEON = [0xff3d8b, 0x3de8ff, 0xffd23d, 0xb05cff, 0x56ff9a, 0xff7a3d];
const FER = 0x2c2838;

export interface LotsDetails {
  /** Pièces pleines (ombres portées). */
  plein: Constructeur;
  /** Ferronnerie ajourée : pas d'ombre portée (le motif ne passe pas dans la carte d'ombres). */
  fer: Constructeur;
}

export function ajouterDetails(lots: LotsDetails, b: Batiment, ville: Ville, couleurCorniche: number) {
  const alea = new Aleatoire(b.id * 7919 + 13);
  const e0 = b.etages[0];
  const cx = (e0.minX + e0.maxX) / 2;
  const cz = (e0.minZ + e0.maxZ) / 2;
  const ilot = ville.ilots.find((il) => cx > il.minX && cx < il.maxX && cz > il.minZ && cz < il.maxZ);
  const H = b.hauteurEtage;
  const W = b.largeurTravee;
  const pierre = uni(couleurCorniche);
  const facade = new THREE.Color(b.couleur);
  const { plein, fer } = lots;

  // ---- Acrotères au sommet de chaque volume (la toiture n'est plus une dalle nue).
  for (const e of b.etages) {
    const hp = hauteurParapet(b.style);
    const ep = b.style === 'verre' ? 0.22 : 0.3;
    const y = e.maxY;
    const mur = b.style === 'verre' ? uni(0x3b4252) : uni(facade.clone().multiplyScalar(0.92));
    const parois: Boite[] = [
      { minX: e.minX, maxX: e.maxX, minZ: e.minZ, maxZ: e.minZ + ep, minY: y, maxY: y + hp },
      { minX: e.minX, maxX: e.maxX, minZ: e.maxZ - ep, maxZ: e.maxZ, minY: y, maxY: y + hp },
      { minX: e.minX, maxX: e.minX + ep, minZ: e.minZ + ep, maxZ: e.maxZ - ep, minY: y, maxY: y + hp },
      { minX: e.maxX - ep, maxX: e.maxX, minZ: e.minZ + ep, maxZ: e.maxZ - ep, minY: y, maxY: y + hp },
    ];
    for (const p of parois) {
      if (b.style === 'verre') {
        plein.boite(p, mur);
        continue;
      }
      // Mur, puis couvertine en pierre qui déborde un peu.
      plein.boite({ ...p, maxY: y + hp - 0.08 }, mur);
      plein.boite(
        { minX: p.minX - 0.05, maxX: p.maxX + 0.05, minZ: p.minZ - 0.05, maxZ: p.maxZ + 0.05, minY: y + hp - 0.08, maxY: y + hp },
        pierre,
        true,
      );
    }
  }

  // ---- Bandeaux d'étage (briques et Art déco) : au-dessus du deuxième étage et sous le dernier.
  if ((b.style === 'brique' || b.style === 'deco') && e0.maxY > 5 * H) {
    const hauts = [2 * H, Math.floor(e0.maxY / H - 1) * H];
    for (const y of hauts) {
      if (y < 5.5 || y > e0.maxY - 2) continue;
      plein.boite({ minX: e0.minX - 0.12, maxX: e0.maxX + 0.12, minZ: e0.minZ - 0.12, maxZ: e0.maxZ + 0.12, minY: y - 0.1, maxY: y + 0.18 }, pierre, true);
    }
  }

  // ---- Pilastres Art déco, une travée sur deux, sur toute la hauteur de chaque volume.
  if (b.style === 'deco') {
    const clair = uni(facade.clone().offsetHSL(0, -0.04, 0.07));
    for (const e of b.etages) {
      const bas = e === e0 && b.vitrine ? 5.1 : e.minY;
      for (const f of faces(e, ilot, ville.trottoir)) {
        for (const k of cellulesDans(f.t0, f.t1, W, b.graine, 0.6)) {
          if (k % 2 !== 0) continue;
          const t = debutCellule(k, W, b.graine);
          plein.boite(boiteFace(f, t - 0.32, t + 0.32, -0.02, 0.2, bas, e.maxY - 0.7), clair);
        }
      }
    }
  }

  const facesRue = faces(e0, ilot, ville.trottoir).filter((f) => f.rue && f.t1 - f.t0 > 8);
  const occupe = new Map<Face, [number, number][]>();
  const libre = (f: Face, t0: number, t1: number) => !(occupe.get(f) ?? []).some(([a, c]) => t1 > a - 0.5 && t0 < c + 0.5);
  const reserver = (f: Face, t0: number, t1: number) => occupe.set(f, [...(occupe.get(f) ?? []), [t0, t1]]);

  // ---- Escaliers de secours en fer sur les façades de briques côté rue.
  if ((b.style === 'brique' || b.style === 'entrepot') && e0.maxY > 4 * H) {
    for (const f of facesRue) {
      if (!alea.chance(b.style === 'brique' ? 0.8 : 0.45)) continue;
      const ks = cellulesDans(f.t0, f.t1, W, b.graine, 1.2).filter((k) => debutCellule(k + 2, W, b.graine) <= f.t1 - 1.2);
      if (ks.length === 0) continue;
      const k = ks[Math.floor(alea.suivant() * ks.length)];
      const ta = debutCellule(k, W, b.graine);
      const tb = debutCellule(k + 2, W, b.graine);
      escalierDeSecours(fer, f, ta, tb, H, b.vitrine ? 2 : 1, e0.maxY);
      reserver(f, ta, tb);
    }
  }

  // ---- Auvents rayés au-dessus des vitrines.
  if (b.vitrine) {
    for (const f of facesRue) {
      for (const k of cellulesDans(f.t0, f.t1, LARGEUR_BOUTIQUE, b.graine, 0.3)) {
        if (!alea.chance(0.5)) continue;
        const t = debutCellule(k, LARGEUR_BOUTIQUE, b.graine);
        auvent(plein, f, t + 0.25, t + LARGEUR_BOUTIQUE - 0.25, alea.choix(COULEURS_AUVENT));
      }
    }
  }

  // ---- Enseignes en drapeau, au néon (rues commerçantes, immeubles bas et moyens).
  if (b.vitrine && b.style !== 'verre' && e0.maxY > 14 && facesRue.length > 0 && alea.chance(0.65)) {
    const f = alea.choix(facesRue);
    const longueur = Math.min(alea.entre(3.2, 6.5), e0.maxY - 7.5);
    for (let essai = 0; essai < 6; essai++) {
      const t = alea.entre(f.t0 + 2, f.t1 - 2);
      if (!libre(f, t - 0.3, t + 0.3)) continue;
      enseigneNeon(plein, f, t, 5.7, 5.7 + longueur, alea.choix(COULEURS_NEON), alea.choix(COULEURS_NEON), alea);
      reserver(f, t - 0.3, t + 0.3);
      break;
    }
  }

  // ---- Toits : bouches d'aération, lanterneaux, gaines.
  if (b.style !== 'verre') {
    const toit = b.etages[b.etages.length - 1];
    const tw = toit.maxX - toit.minX;
    const tp = toit.maxZ - toit.minZ;
    const y = toit.maxY;
    const metal = uni(0x8f939e);
    const sombre = uni(0x55515e);
    const nb = alea.entier(2, 6);
    for (let i = 0; i < nb; i++) {
      const x = toit.minX + alea.entre(1.5, Math.max(1.6, tw - 1.5));
      const z = toit.minZ + alea.entre(1.5, Math.max(1.6, tp - 1.5));
      const r = alea.entre(0.22, 0.42);
      const h = alea.entre(0.7, 1.6);
      plein.cylindre(x, y, z, r, h, 8, metal);
      plein.cone(x, y + h, z, r * 1.5, r * 0.8, 8, sombre);
    }
    if (tw > 14 && tp > 14) {
      const nbL = alea.entier(0, 3);
      for (let i = 0; i < nbL; i++) {
        const x = toit.minX + alea.entre(3, tw - 6);
        const z = toit.minZ + alea.entre(3, tp - 6);
        const lx = alea.entre(1.6, 3);
        const lz = alea.entre(2, 4);
        plein.boite({ minX: x, maxX: x + lx, minZ: z, maxZ: z + lz, minY: y, maxY: y + 0.45 }, uni(0xa59d94));
        plein.boite({ minX: x + 0.15, maxX: x + lx - 0.15, minZ: z + 0.15, maxZ: z + lz - 0.15, minY: y + 0.45, maxY: y + 0.6 }, uni(0x4d6a8a));
      }
      // Une gaine qui court sur le toit.
      if (alea.chance(0.5)) {
        const z = toit.minZ + alea.entre(3, tp - 3);
        const x0 = toit.minX + alea.entre(2, tw * 0.4);
        const x1 = toit.maxX - alea.entre(2, tw * 0.4);
        plein.boite({ minX: x0, maxX: x1, minZ: z, maxZ: z + 0.7, minY: y + 0.3, maxY: y + 0.9 }, uni(0xb5b8bf));
        for (const x of [x0 + 0.5, (x0 + x1) / 2, x1 - 0.5]) {
          plein.boite({ minX: x - 0.08, maxX: x + 0.08, minZ: z + 0.1, maxZ: z + 0.6, minY: y, maxY: y + 0.3 }, sombre);
        }
      }
    }
  }
}

/** Paliers, garde-corps et volées d'escalier, d'un étage à l'autre. */
function escalierDeSecours(l: Constructeur, f: Face, ta: number, tb: number, H: number, premierEtage: number, hautMur: number) {
  const fonce = uni(FER);
  const profondeur = 1.25;
  const largeurVolee = 0.62;
  let sens = 1;
  const etages: number[] = [];
  for (let n = premierEtage; n * H + 1.1 < hautMur - 0.9; n++) etages.push(n * H);
  for (let i = 0; i < etages.length; i++) {
    const y = etages[i];
    // Palier (caillebotis sombre).
    l.boite(boiteFace(f, ta, tb, 0.02, profondeur, y - 0.1, y), fonce, true);
    // Garde-corps : un quadrilatère ajouré par le shader (barreaux et lisses).
    const gc = attributs(FER, STYLE_GARDE_CORPS, y, 1.0);
    double(l, point(f, ta, profondeur, y), vecteur(f, tb - ta, 0, 0), vecteur(f, 0, 0, 1.0), gc);
    double(l, point(f, ta, 0.02, y), vecteur(f, 0, profondeur - 0.02, 0), vecteur(f, 0, 0, 1.0), gc);
    double(l, point(f, tb, 0.02, y), vecteur(f, 0, profondeur - 0.02, 0), vecteur(f, 0, 0, 1.0), gc);
    // Volée vers le palier du dessous, en alternant le sens.
    if (i > 0) {
      const course = Math.min(tb - ta - 0.6, H * 1.15);
      const depart = sens > 0 ? ta + 0.3 : tb - 0.3;
      const o = point(f, depart, profondeur - largeurVolee - 0.05, y);
      const descente = vecteur(f, sens * course, 0, -(y - etages[i - 1]));
      double(l, o, descente, vecteur(f, 0, largeurVolee, 0), fonce);
      // Main courante côté rue.
      double(l, point(f, depart, profondeur - 0.05, y + 0.85), descente, vecteur(f, 0, 0, 0.06), fonce);
      sens = -sens;
    }
  }
  // Échelle escamotable sous le premier palier.
  if (etages.length > 0) {
    const y = etages[0];
    const t = ta + (tb - ta) * 0.3;
    for (const dt of [0, 0.45]) l.boite(boiteFace(f, t + dt, t + dt + 0.05, 0.9, 0.95, y - 2.6, y), fonce);
    for (let yy = y - 2.4; yy < y; yy += 0.35) l.boite(boiteFace(f, t, t + 0.5, 0.9, 0.95, yy, yy + 0.04), fonce);
  }
}

/** Auvent de boutique : toile rayée en pente, lambrequin devant. */
function auvent(l: Constructeur, f: Face, ta: number, tb: number, couleur: number) {
  const axe = f.nx !== 0 ? 1 : 0; // rayures perpendiculaires à la façade
  const toile = attributs(couleur, STYLE_AUVENT, axe, 3);
  const avancee = 1.45;
  const haut = 3.45;
  const bas = 2.95;
  const pente = vecteur(f, 0, avancee, bas - haut);
  const long = vecteur(f, tb - ta, 0, 0);
  double(l, point(f, ta, 0.0, haut), long, pente, toile);
  double(l, point(f, ta, avancee, bas), long, vecteur(f, 0, 0, -0.32), toile);
  // Joues latérales (triangles approchés par un quadrilatère fin).
  for (const t of [ta, tb]) {
    double(l, point(f, t, 0, haut), vecteur(f, 0, avancee, bas - haut), vecteur(f, 0, 0, -0.3), toile);
  }
}

/** Enseigne verticale en drapeau : caisson sombre, cadre et lettres au néon. */
function enseigneNeon(l: Constructeur, f: Face, t: number, y0: number, y1: number, cadre: number, lettres: number, alea: Aleatoire) {
  const ep = 0.26;
  const d0 = 0.25;
  const d1 = 1.55;
  l.boite(boiteFace(f, t - ep / 2, t + ep / 2, d0, d1, y0, y1), uni(0x211c31), true);
  // Potences.
  for (const y of [y0 + 0.3, y1 - 0.3]) l.boite(boiteFace(f, t - 0.04, t + 0.04, 0, d0, y - 0.05, y + 0.05), uni(FER));
  const neonCadre = attributs(cadre, STYLE_NEON);
  const neonLettres = attributs(lettres, STYLE_NEON);
  const tube = 0.07;
  for (const s of [-1, 1]) {
    const tt = t + s * (ep / 2 + 0.012);
    const n = f.nx !== 0 ? new THREE.Vector3(0, 0, s) : new THREE.Vector3(s, 0, 0);
    const pq = (da: number, db: number, ya: number, yb: number, a: Attributs) =>
      l.quad(point(f, tt, da, ya), vecteur(f, 0, db - da, 0), vecteur(f, 0, 0, yb - ya), n, a);
    const ia = d0 + 0.12;
    const ib = d1 - 0.12;
    pq(ia, ib, y0 + 0.12, y0 + 0.12 + tube, neonCadre);
    pq(ia, ib, y1 - 0.12 - tube, y1 - 0.12, neonCadre);
    pq(ia, ia + tube, y0 + 0.12, y1 - 0.12, neonCadre);
    pq(ib - tube, ib, y0 + 0.12, y1 - 0.12, neonCadre);
    // Lettres empilées : chacune un petit motif de traits.
    const nb = Math.floor((y1 - y0 - 0.6) / 0.8);
    const marge = (y1 - y0 - nb * 0.8) / 2;
    for (let i = 0; i < nb; i++) {
      const ya = y0 + marge + i * 0.8 + 0.12;
      const yb = ya + 0.56;
      const la = d0 + 0.42;
      const lb = d1 - 0.42;
      const forme = Math.floor(alea.suivant() * 4);
      pq(la, la + tube, ya, yb, neonLettres);
      if (forme !== 1) pq(la, lb, yb - tube, yb, neonLettres);
      if (forme !== 2) pq(la, lb, ya, ya + tube, neonLettres);
      if (forme === 0 || forme === 3) pq(lb - tube, lb, ya, yb, neonLettres);
      if (forme === 1 || forme === 3) pq(la, lb, (ya + yb) / 2 - tube / 2, (ya + yb) / 2 + tube / 2, neonLettres);
    }
  }
}

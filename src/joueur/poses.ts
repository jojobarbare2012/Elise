// Les poses du héros, écrites comme un animateur : des poses clés (contact, amorti,
// poussée, passage…) reliées par des courbes de Catmull-Rom, et des mélanges continus
// d'une pose à l'autre selon la vitesse, la pente de l'arc ou la vitesse verticale.
// Aucune bascule brutale : les ressorts de l'avatar lissent ce qui reste.
//
// Angles d'Euler (ordre XYZ) par os, en radians, dans le repère du parent. +x local est
// le côté gauche du corps. Un membre qui pend avance pour x < 0 (cuisse levée, bras
// devant) ; le genou plie pour x > 0, le coude pour x < 0 ; la cheville pointe le pied
// pour x > 0. Pour le torse, x > 0 penche en avant.

import * as THREE from 'three';
import type { EtatJoueur } from './joueur';
import { ORDRE_OS } from './rig-heros';
import type { Articulation } from './tenues';

export type Angles = [number, number, number];
export type Pose = Record<Articulation, Angles>;
export type Figure = 'salto' | 'vrille' | 'toupie';
export type Reception = 'genou' | 'roulade';

export const ARTICULATIONS = ORDRE_OS;

/** Ce que les poses ont besoin de savoir du joueur, préparé par l'avatar. */
export interface ContextePose {
  temps: number;
  etat: EtatJoueur;
  plonge: boolean;
  vitesse: number;
  vitesseH: number;
  vitesseY: number;
  /** Pente de la trajectoire (vy / |v|) : -1 en piqué, 1 en montée. */
  pente: number;
  /** Phase du cycle de foulée (0 à 1) : pied gauche au contact en 0. */
  phase: number;
  /** Côté de la main qui tient le fil : 1 = gauche, -1 = droite. */
  tenant: number;
  /** Vitesse de lacet (rad/s), positive quand on tourne vers la gauche. */
  lacet: number;
  /** Amorti des jambes après une réception (0 à ~0,7). */
  flexion: number;
  /** 1 juste après un saut depuis le sol, puis retombe à 0. */
  envol: number;
  /** Jambe qui mène les sauts (1 = gauche). */
  meneuse: number;
  figure: Figure | null;
  /** Avancement de la figure, de 0 à 1. */
  avanceeFigure: number;
  reception: Reception | null;
  avanceeReception: number;
  /** Vitesse le long du mur pendant la course au mur. */
  vitesseMur: number;
}

export function poseNeutre(): Pose {
  const p = {} as Pose;
  for (const a of ARTICULATIONS) p[a] = [0, 0, 0];
  return p;
}

const lerp = THREE.MathUtils.lerp;
const borne = THREE.MathUtils.clamp;

/** Fondu lissé : 0 en a, 1 en b (a peut être plus grand que b). */
export function lisse(a: number, b: number, x: number): number {
  const t = borne((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3);
}

/** Valeur d'un cycle de clés régulièrement espacées (périodique), phase de 0 à 1. */
export function cycle(cles: readonly number[], phase: number): number {
  const n = cles.length;
  const u = (((phase % 1) + 1) % 1) * n;
  const i = Math.floor(u);
  return catmullRom(cles[(i + n - 1) % n], cles[i % n], cles[(i + 1) % n], cles[(i + 2) % n], u - i);
}

/** Courbe passant par des clés régulièrement espacées sur [0, 1] (non périodique). */
export function courbe(cles: readonly number[], u: number): number {
  const n = cles.length - 1;
  const x = borne(u, 0, 1) * n;
  const i = Math.min(n - 1, Math.floor(x));
  return catmullRom(cles[Math.max(0, i - 1)], cles[i], cles[i + 1], cles[Math.min(n, i + 2)], x - i);
}

// ------------------------------------------------------------------ Outils d'écriture

type Membre = 'epaule' | 'coude' | 'hanche' | 'genou' | 'cheville';
const NOMS: Record<Membre, [Articulation, Articulation]> = {
  epaule: ['epauleG', 'epauleD'],
  coude: ['coudeG', 'coudeD'],
  hanche: ['hancheG', 'hancheD'],
  genou: ['genouG', 'genouD'],
  cheville: ['chevilleG', 'chevilleD'],
};
const COTES = [1, -1] as const;

export function nomCote(m: Membre, cote: number): Articulation {
  return NOMS[m][cote === 1 ? 0 : 1];
}

function fixer(p: Pose, a: Articulation, x: number, y = 0, z = 0) {
  const v = p[a];
  v[0] = x;
  v[1] = y;
  v[2] = z;
}

/** Un membre d'un côté (1 = gauche) : y et z s'écrivent pour la gauche, en miroir à droite. */
function membre(p: Pose, m: Membre, cote: number, x: number, y = 0, z = 0) {
  fixer(p, nomCote(m, cote), x, y * cote, z * cote);
}

/** Pied à plat : la cheville compense la bascule du bassin, de la hanche et du genou. */
function piedAPlat(p: Pose, cote: number, pointe = 0) {
  const somme = p.bassin[0] + p[nomCote('hanche', cote)][0] + p[nomCote('genou', cote)][0];
  p[nomCote('cheville', cote)][0] = -somme + pointe;
}

function remettreAZero(p: Pose) {
  for (const a of ARTICULATIONS) fixer(p, a, 0);
}

/** p = a + (b - a)·t, articulation par articulation. */
function melanger(p: Pose, a: Pose, b: Pose, t: number) {
  for (const n of ARTICULATIONS) {
    const x = a[n];
    const y = b[n];
    fixer(p, n, x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
  }
}

/** Bruit doux, différent pour chaque `graine` (pas deux membres en phase). */
function bruit(t: number, graine: number): number {
  return Math.sin(t * 1.7 + graine * 2.3) * 0.55 + Math.sin(t * 2.9 + graine * 5.1) * 0.3 + Math.sin(t * 4.3 + graine * 1.1) * 0.15;
}

/** L'air qui fouette les membres à grande vitesse : petits frémissements irréguliers. */
function frissons(p: Pose, temps: number, ampli: number) {
  if (ampli <= 0) return;
  const t = temps * 9;
  for (const cote of COTES) {
    const g = cote === 1 ? 0 : 7;
    p[nomCote('epaule', cote)][2] += bruit(t, g + 1) * ampli * cote;
    p[nomCote('epaule', cote)][0] += bruit(t, g + 2) * ampli * 0.6;
    p[nomCote('coude', cote)][0] += bruit(t, g + 3) * ampli * 0.8;
    p[nomCote('hanche', cote)][0] += bruit(t, g + 4) * ampli * 0.5;
    p[nomCote('genou', cote)][0] += Math.abs(bruit(t, g + 5)) * ampli * 0.7;
    p[nomCote('cheville', cote)][0] += bruit(t, g + 6) * ampli;
  }
}

const brouillons = [poseNeutre(), poseNeutre(), poseNeutre()];

// ------------------------------------------------------------------ Au sol

/** Fréquence de la foulée (cycles par seconde) selon la vitesse. */
export function frequenceFoulee(v: number): number {
  return v < 0.05 ? 0 : 0.8 + 0.085 * v;
}

// Foulée : 8 clés régulières pour une jambe, pied au contact en 0 ; puis amorti, poussée,
// décollage, talon remonté, passage, genou haut, attaque. L'autre jambe a un demi-cycle d'écart.
const MARCHE = {
  hanche: [-0.36, -0.22, -0.04, 0.14, 0.3, 0.14, -0.2, -0.38],
  genou: [0.06, 0.22, 0.1, 0.08, 0.4, 0.95, 0.6, 0.14],
  cheville: [0.0, -0.05, -0.06, -0.22, -0.2, 0.3, 0.0, -0.08],
};
const COURSE = {
  hanche: [-0.5, -0.2, 0.18, 0.45, 0.3, -0.25, -0.75, -0.7],
  genou: [0.28, 0.6, 0.4, 0.85, 1.7, 1.6, 0.95, 0.42],
  cheville: [0.1, -0.35, -0.38, 0.3, 0.35, 0.2, -0.05, 0.05],
};
const SPRINT = {
  hanche: [-0.62, -0.28, 0.22, 0.62, 0.4, -0.45, -1.15, -1.0],
  genou: [0.32, 0.62, 0.42, 1.15, 2.3, 2.15, 1.25, 0.55],
  cheville: [0.4, -0.29, -0.29, 0.45, 0.4, 0.25, 0.1, 0.4],
};

function poidsAllures(v: number) {
  return { course: lisse(2, 4.5, v), sprint: lisse(9, 15, v) };
}

function foulee(cle: 'hanche' | 'genou' | 'cheville', phase: number, course: number, sprint: number): number {
  return lerp(lerp(cycle(MARCHE[cle], phase), cycle(COURSE[cle], phase), course), cycle(SPRINT[cle], phase), sprint);
}

/** Descente du corps pendant la foulée : bas à l'amorti, haut pendant la suspension. */
export function hauteurFoulee(phase: number, v: number): number {
  const { course, sprint } = poidsAllures(v);
  const ampli = lerp(0.022, 0.05, course) + 0.025 * sprint;
  const decalage = lerp(0, 0.125, course);
  return -ampli * (0.5 + 0.5 * Math.cos(4 * Math.PI * (phase - decalage)));
}

function poseRepos(p: Pose, c: ContextePose) {
  const t = c.temps;
  const souffle = Math.sin(t * 2.1);
  // Le poids passe lentement d'une jambe à l'autre (déhanché), jamais au même rythme.
  const poids = Math.sin(t * 0.47) * 0.75 + Math.sin(t * 0.83 + 1.3) * 0.25;
  const surGauche = lisse(-0.6, 0.6, poids);
  const roulis = (surGauche - 0.5) * 0.12;
  fixer(p, 'bassin', 0.03, poids * 0.05, roulis);
  fixer(p, 'torse', 0.02 + souffle * 0.008, -poids * 0.035, -roulis * 0.6);
  fixer(p, 'poitrine', -0.03 - souffle * 0.025, -poids * 0.025, -roulis * 0.4);
  fixer(p, 'tete', 0.05 + souffle * 0.01, 0, roulis * 0.5);
  for (const cote of COTES) {
    const lache = cote === 1 ? 1 - surGauche : surGauche; // jambe au repos
    membre(p, 'hanche', cote, -0.03 - lache * 0.12, lache * 0.12, 0.035);
    p[nomCote('hanche', cote)][2] -= roulis; // les jambes restent sous le corps
    membre(p, 'genou', cote, 0.05 + lache * 0.3);
    piedAPlat(p, cote, lache * 0.08);
    membre(p, 'epaule', cote, 0.03 + souffle * 0.012 + bruit(t * 0.3, cote) * 0.03, 0.05, 0.13 + souffle * 0.012);
    membre(p, 'coude', cote, -0.22 - lache * 0.1);
  }
}

function poseFoulee(p: Pose, c: ContextePose, v: number) {
  const { course, sprint } = poidsAllures(v);
  const bascule = lerp(0.03, 0.1, course) + 0.1 * sprint;
  for (const cote of COTES) {
    const ph = c.phase + (cote === 1 ? 0 : 0.5);
    // La bascule du bassin pivote aussi les jambes : on la retire des cuisses.
    membre(p, 'hanche', cote, foulee('hanche', ph, course, sprint) - bascule, 0, lerp(0.03, 0.06, course));
    membre(p, 'genou', cote, foulee('genou', ph, course, sprint));
    membre(p, 'cheville', cote, foulee('cheville', ph, course, sprint));
  }
  // Le bassin tourne avec la jambe qui avance et descend du côté de la jambe libre.
  const hG = p.hancheG[0];
  const hD = p.hancheD[0];
  const torsion = lerp(0.22, 0.3, course);
  const roulis = 0.05 * Math.sin(2 * Math.PI * c.phase + 0.6) * lerp(1, 0.6, course);
  fixer(p, 'bassin', bascule, (hG - hD) * 0.5 * torsion, roulis);
  p.hancheG[2] -= roulis;
  p.hancheD[2] -= roulis;
  // Les épaules tournent en sens contraire ; la tête reste dans l'axe.
  const souffle = Math.sin(c.temps * lerp(2.1, 5.5, course)) * 0.02 * course;
  fixer(p, 'torse', lerp(0.02, 0.1, course) + 0.1 * sprint, -p.bassin[1] * 0.55, -roulis * 0.5);
  fixer(p, 'poitrine', lerp(0, 0.06, course) + 0.08 * sprint - souffle, -p.bassin[1] * 0.75, -roulis * 0.4);
  fixer(p, 'tete', -(p.bassin[0] + p.torse[0] + p.poitrine[0]) * 0.7, -(p.bassin[1] + p.torse[1] + p.poitrine[1]) * 0.85, 0);
  // Bras opposés aux jambes, un peu en retard ; coude plié en course, plus fort devant.
  const ampli = lerp(0.5, 0.85, course) + 0.25 * sprint;
  for (const cote of COTES) {
    const opposee = foulee('hanche', c.phase + (cote === 1 ? 0.5 : 0) - 0.04, course, sprint);
    const devant = borne(-opposee / 0.7, -1, 1);
    const avant = Math.max(0, devant);
    membre(p, 'epaule', cote, lerp(0.02, 0.06, course) + ampli * opposee, -0.3 * avant * course, lerp(0.1, 0.17, course) - 0.07 * avant * course);
    membre(p, 'coude', cote, lerp(-0.18 - 0.22 * avant, -1.25 - 0.35 * devant, course) - 0.15 * sprint);
  }
}

/** Amorti d'une réception : on plie hanches, genoux et chevilles, pieds à plat. */
function ajouterFlexion(p: Pose, f: number) {
  if (f <= 0.001) return;
  p.bassin[0] += 0.25 * f;
  p.torse[0] += 0.2 * f;
  p.poitrine[0] += 0.15 * f;
  p.tete[0] -= 0.4 * f;
  for (const cote of COTES) {
    p[nomCote('hanche', cote)][0] -= 1.35 * f;
    p[nomCote('genou', cote)][0] += 2.0 * f;
    p[nomCote('cheville', cote)][0] -= 0.9 * f;
    p[nomCote('epaule', cote)][0] -= 0.5 * f;
    p[nomCote('epaule', cote)][2] += 0.35 * f * cote;
    p[nomCote('coude', cote)][0] -= 0.4 * f;
  }
}

function poseSol(p: Pose, c: ContextePose) {
  if (c.reception === 'genou') return poseGenou(p, c);
  if (c.reception === 'roulade') return poseGroupee(p);
  const mouvement = lisse(0.25, 1.2, c.vitesseH);
  if (mouvement <= 0) poseRepos(p, c);
  else if (mouvement >= 1) poseFoulee(p, c, c.vitesseH);
  else {
    const [a, b] = brouillons;
    poseRepos(a, c);
    poseFoulee(b, c, c.vitesseH);
    melanger(p, a, b, mouvement);
  }
  ajouterFlexion(p, c.flexion);
}

/** Réception en force : genou droit au sol, main à plat, l'autre bras en arrière. */
function poseGenou(p: Pose, c: ContextePose) {
  const t = c.avanceeReception;
  const souffle = Math.sin(c.temps * 3) * 0.02;
  fixer(p, 'bassin', 0.15, 0.25, 0);
  fixer(p, 'torse', 0.4 + souffle, 0.12, 0);
  fixer(p, 'poitrine', 0.22 + souffle, 0.05, 0);
  fixer(p, 'tete', -0.55, -0.2, 0);
  fixer(p, 'hancheG', -1.55, 0, 0.3);
  fixer(p, 'genouG', 1.85);
  piedAPlat(p, 1);
  fixer(p, 'hancheD', 0.35, 0, -0.12);
  fixer(p, 'genouD', 1.1);
  fixer(p, 'chevilleD', -0.15);
  fixer(p, 'epauleD', -0.7, 0, -0.3);
  fixer(p, 'coudeD', -0.1);
  fixer(p, 'epauleG', 0.95, 0, 1.0 + t * 0.15);
  fixer(p, 'coudeG', -0.35);
}

/** Groupé : genoux contre la poitrine, mains sur les tibias (salto, roulade). */
function poseGroupee(p: Pose) {
  fixer(p, 'bassin', 0.1);
  fixer(p, 'torse', 0.4);
  fixer(p, 'poitrine', 0.35);
  fixer(p, 'tete', 0.3);
  for (const cote of COTES) {
    membre(p, 'hanche', cote, -2.2, 0, 0.15);
    membre(p, 'genou', cote, 2.45);
    membre(p, 'cheville', cote, 0.5);
    membre(p, 'epaule', cote, -1.0, 0, 0.25);
    membre(p, 'coude', cote, -1.45);
  }
}

/** Accroupi sur l'arête, le poids qui bascule doucement, une main posée sur le rebord. */
function posePerche(p: Pose, c: ContextePose) {
  const t = c.temps;
  const souffle = Math.sin(t * 1.9);
  const bascule = Math.sin(t * 0.37) * 0.6 + Math.sin(t * 0.71 + 2) * 0.4;
  fixer(p, 'bassin', 0.35, bascule * 0.05, bascule * 0.04);
  fixer(p, 'torse', 0.32 + souffle * 0.015, 0, -bascule * 0.03);
  fixer(p, 'poitrine', 0.22 + souffle * 0.03, 0, 0);
  fixer(p, 'tete', -0.6);
  for (const cote of COTES) {
    membre(p, 'hanche', cote, -2.1 - bascule * cote * 0.06, 0.12, 0.38);
    p[nomCote('hanche', cote)][2] -= p.bassin[2];
    membre(p, 'genou', cote, 2.25 + bascule * cote * 0.08);
    piedAPlat(p, cote);
  }
  membre(p, 'epaule', 1, -0.8, 0, 0.1);
  membre(p, 'coude', 1, -0.3);
  membre(p, 'epaule', -1, -0.45, 0.2, 0.25);
  membre(p, 'coude', -1, -1.5);
}

/** Course au mur : agrippé à l'arrêt, foulée basse et rapide en mouvement. */
function poseMur(p: Pose, c: ContextePose) {
  const v = c.vitesseMur;
  const enCourse = lisse(0.6, 3, v);
  const [a, b] = brouillons;
  if (enCourse < 1) {
    const t = c.temps;
    const souffle = Math.sin(t * 2.3) * 0.03;
    remettreAZero(a);
    fixer(a, 'bassin', 0.3);
    fixer(a, 'torse', 0.25 + souffle);
    fixer(a, 'poitrine', 0.2 + souffle);
    fixer(a, 'tete', -0.55);
    for (const cote of COTES) {
      membre(a, 'hanche', cote, -1.75, 0, 0.55);
      membre(a, 'genou', cote, 2.1);
      membre(a, 'cheville', cote, -0.3);
    }
    const haut = c.tenant;
    membre(a, 'epaule', haut, -2.5 + bruit(t * 0.4, 3) * 0.08, 0, 0.55);
    membre(a, 'coude', haut, -0.5);
    membre(a, 'epaule', -haut, -1.4 + bruit(t * 0.4, 4) * 0.08, 0, 0.75);
    membre(a, 'coude', -haut, -1.0);
  }
  if (enCourse > 0) {
    poseFoulee(b, c, Math.max(9, v));
    b.bassin[0] += 0.2;
    b.torse[0] += 0.12;
    b.poitrine[0] += 0.1;
    for (const cote of COTES) {
      b[nomCote('hanche', cote)][0] -= 0.3;
      b[nomCote('genou', cote)][0] += 0.45;
      b[nomCote('epaule', cote)][0] -= 0.3;
    }
  }
  if (enCourse <= 0) melanger(p, a, a, 0);
  else if (enCourse >= 1) melanger(p, b, b, 0);
  else melanger(p, a, b, enCourse);
}

// ------------------------------------------------------------------ Balancement

// Cinq clés le long de l'arc : piqué (pente -0,6), descente (-0,3), bas de l'arc (0),
// remontée (+0,22) et fin d'arc (+0,45). Jambe A : côté de la main qui tient le fil.
// En descente le corps se cambre, jambes tendues pointées ; au bas de l'arc les jambes
// fouettent vers l'avant et le bassin tourne ; en remontée on se groupe et le bras libre
// part déjà vers le prochain point d'accroche.
const ARC = {
  bassin: [-0.3, -0.15, 0.15, 0.45, 0.3],
  torsion: [-0.1, 0, 0.2, 0.3, 0.15],
  torse: [-0.15, -0.08, 0.05, 0.2, 0.12],
  poitrine: [-0.25, -0.15, 0.0, 0.2, 0.08],
  hancheA: [0.45, 0.1, -0.85, -1.6, -1.2],
  hancheB: [0.35, 0.3, -0.5, -1.3, -0.7],
  genouA: [0.2, 0.45, 1.1, 2.1, 1.5],
  genouB: [0.35, 0.8, 1.3, 1.8, 0.9],
  chevilleA: [0.75, 0.55, 0.3, 0.45, 0.6],
  chevilleB: [0.7, 0.5, 0.35, 0.55, 0.65],
  epauleLibre: [0.8, 0.45, -0.4, -1.6, -2.4],
  ecartLibre: [1.15, 0.9, 0.55, 0.45, 0.35],
  coudeLibre: [-0.3, -0.55, -1.0, -0.6, -0.25],
};

function poseBalancement(p: Pose, c: ContextePose) {
  const u = c.pente < 0 ? 0.5 + 0.5 * borne(c.pente / 0.6, -1, 0) : 0.5 + 0.5 * borne(c.pente / 0.45, 0, 1);
  const A = c.tenant;
  const B = -A;
  const k = (cle: keyof typeof ARC) => courbe(ARC[cle], u);
  // Petits battements de jambes, plus amples au bas de l'arc, jamais réguliers.
  const ciseaux = bruit(c.temps * 2.2, 9) * 0.16 * (1 - Math.abs(c.pente));
  fixer(p, 'bassin', k('bassin'), A * k('torsion'), A * 0.14);
  fixer(p, 'torse', k('torse'), A * 0.04 - p.bassin[1] * 0.4, 0);
  fixer(p, 'poitrine', k('poitrine'), -A * 0.16 - p.bassin[1] * 0.3, A * 0.06);
  fixer(p, 'tete', 0);
  membre(p, 'hanche', A, k('hancheA') + ciseaux, 0, 0.1);
  membre(p, 'hanche', B, k('hancheB') - ciseaux, 0, 0.1);
  p[nomCote('hanche', A)][2] -= p.bassin[2] * 0.5;
  p[nomCote('hanche', B)][2] -= p.bassin[2] * 0.5;
  membre(p, 'genou', A, k('genouA'));
  membre(p, 'genou', B, k('genouB') + Math.max(0, ciseaux));
  membre(p, 'cheville', A, k('chevilleA'));
  membre(p, 'cheville', B, k('chevilleB'));
  // Bras du fil : levé au-dessus de la tête (l'avatar le vise ensuite vers le point d'accroche).
  membre(p, 'epaule', A, 2.95, 0, 0.18);
  membre(p, 'coude', A, -0.12);
  membre(p, 'epaule', B, k('epauleLibre'), 0, k('ecartLibre'));
  membre(p, 'coude', B, k('coudeLibre'));
  frissons(p, c.temps, Math.min(0.05, c.vitesse * 0.0012));
}

// ------------------------------------------------------------------ En l'air

// Quatre clés selon la vitesse verticale : chute rapide (-30 m/s), chute (-17), sommet
// (-4) et montée (+9). Jambe A : la jambe meneuse (genou haut) ; le bras opposé avance.
// En chute, les bras s'ouvrent « en W » (bras à l'horizontale, avant-bras levés) : la
// bascule de -1,5 rad tourne le bras pour que le coude plie vers le haut.
const AIR = {
  bassin: [-0.12, -0.06, 0.02, 0.1],
  torse: [-0.1, -0.04, 0.05, 0.18],
  poitrine: [-0.25, -0.12, 0.04, 0.1],
  hancheA: [-0.45, -0.6, -0.9, -1.45],
  hancheB: [0.2, 0.1, 0.0, -0.35],
  genouA: [1.1, 1.25, 1.5, 2.05],
  genouB: [0.6, 0.7, 0.8, 1.1],
  chevilleA: [0.55, 0.45, 0.35, 0.3],
  chevilleB: [0.6, 0.5, 0.45, 0.4],
  epauleA: [-1.5, -1.0, 0.2, 0.45],
  ecartA: [1.45, 1.3, 1.0, 0.55],
  coudeA: [-1.25, -0.9, -0.6, -0.5],
  epauleB: [-1.5, -1.1, -0.5, -1.0],
  ecartB: [1.4, 1.2, 0.85, 0.5],
  coudeB: [-1.15, -0.9, -0.9, -1.1],
};

/** Élan après un lâcher rapide : une jambe groupée, l'autre tendue, bras en balancier. */
function poseElan(p: Pose, A: number) {
  const B = -A;
  fixer(p, 'bassin', -0.05);
  fixer(p, 'torse', 0.05);
  fixer(p, 'poitrine', -0.1);
  fixer(p, 'tete', 0);
  membre(p, 'hanche', A, -1.25, 0, 0.12);
  membre(p, 'genou', A, 2.05);
  membre(p, 'cheville', A, 0.4);
  membre(p, 'hanche', B, 0.35, 0, 0.1);
  membre(p, 'genou', B, 0.35);
  membre(p, 'cheville', B, 0.75);
  membre(p, 'epaule', A, 0.55, 0, 0.75);
  membre(p, 'coude', A, -0.25);
  membre(p, 'epaule', B, -1.1, 0, 0.45);
  membre(p, 'coude', B, -0.35);
}

/** Impulsion d'un saut : genou meneur haut, jambe d'appel tendue derrière, bras croisés. */
function poseEnvol(p: Pose, A: number) {
  const B = -A;
  fixer(p, 'bassin', 0.05);
  fixer(p, 'torse', 0.12);
  fixer(p, 'poitrine', 0.08);
  fixer(p, 'tete', -0.1);
  membre(p, 'hanche', A, -1.65, 0, 0.08);
  membre(p, 'genou', A, 2.15);
  membre(p, 'cheville', A, 0.3);
  membre(p, 'hanche', B, 0.35, 0, 0.05);
  membre(p, 'genou', B, 0.45);
  membre(p, 'cheville', B, 0.85);
  membre(p, 'epaule', A, 0.6, 0, 0.25);
  membre(p, 'coude', A, -0.6);
  membre(p, 'epaule', B, -1.7, 0, 0.3);
  membre(p, 'coude', B, -0.7);
}

function poseAir(p: Pose, c: ContextePose) {
  if (c.figure) return poseFigure(p, c);
  if (c.plonge) return posePlongeon(p, c);
  const u = (borne(c.vitesseY, -30, 9) + 30) / 39;
  const A = c.meneuse;
  const B = -A;
  const k = (cle: keyof typeof AIR) => courbe(AIR[cle], u);
  fixer(p, 'bassin', k('bassin'));
  fixer(p, 'torse', k('torse'));
  fixer(p, 'poitrine', k('poitrine'));
  fixer(p, 'tete', 0);
  membre(p, 'hanche', A, k('hancheA'), 0, 0.12);
  membre(p, 'hanche', B, k('hancheB'), 0, 0.1);
  membre(p, 'genou', A, k('genouA'));
  membre(p, 'genou', B, k('genouB'));
  membre(p, 'cheville', A, k('chevilleA'));
  membre(p, 'cheville', B, k('chevilleB'));
  membre(p, 'epaule', A, k('epauleA'), 0, k('ecartA'));
  membre(p, 'coude', A, k('coudeA'));
  membre(p, 'epaule', B, k('epauleB'), 0, k('ecartB'));
  membre(p, 'coude', B, k('coudeB'));

  const elan = lisse(14, 28, c.vitesseH) * (1 - lisse(-8, -22, c.vitesseY));
  const [a, b] = brouillons;
  if (elan > 0) {
    melanger(a, p, p, 0);
    poseElan(b, c.tenant);
    melanger(p, a, b, elan);
  }
  if (c.envol > 0) {
    melanger(a, p, p, 0);
    poseEnvol(b, A);
    melanger(p, a, b, c.envol);
  }
  frissons(p, c.temps, Math.min(0.07, c.vitesse * 0.0016));
}

/** Plongeon : tête la première, bras plaqués en arrière, jambes serrées, pieds pointés. */
function posePlongeon(p: Pose, c: ContextePose) {
  fixer(p, 'bassin', 0);
  fixer(p, 'torse', -0.05);
  fixer(p, 'poitrine', -0.12);
  fixer(p, 'tete', -0.2);
  for (const cote of COTES) {
    membre(p, 'epaule', cote, 0.32, 0, 0.2);
    membre(p, 'coude', cote, -0.12);
    membre(p, 'hanche', cote, 0.06, 0, 0.04);
    membre(p, 'genou', cote, cote === 1 ? 0.12 : 0.22);
    membre(p, 'cheville', cote, 0.85);
  }
  frissons(p, c.temps, Math.min(0.09, c.vitesse * 0.0018));
}

function posePlaneur(p: Pose, c: ContextePose) {
  fixer(p, 'bassin', 0);
  fixer(p, 'torse', -0.06);
  fixer(p, 'poitrine', -0.22);
  fixer(p, 'tete', 0);
  // En virage, l'aile intérieure s'abaisse et recule un peu.
  const virage = borne(c.lacet, -1.5, 1.5);
  for (const cote of COTES) {
    membre(p, 'epaule', cote, -0.12 + virage * cote * 0.12, 0, 1.5 - virage * cote * 0.22);
    membre(p, 'coude', cote, -0.1);
    membre(p, 'hanche', cote, 0.08, 0, 0.17);
    membre(p, 'genou', cote, cote === 1 ? 0.06 : 0.16);
    membre(p, 'cheville', cote, 0.9);
  }
  frissons(p, c.temps, Math.min(0.05, c.vitesse * 0.0015));
}

function poseZip(p: Pose, c: ContextePose) {
  fixer(p, 'bassin', 0);
  fixer(p, 'torse', -0.05);
  fixer(p, 'poitrine', -0.15);
  fixer(p, 'tete', 0);
  const A = c.tenant;
  for (const cote of COTES) {
    membre(p, 'epaule', cote, -2.75, 0, 0.16);
    membre(p, 'coude', cote, -0.22);
    membre(p, 'cheville', cote, 0.6);
  }
  membre(p, 'hanche', A, 0.2, 0, 0.08);
  membre(p, 'genou', A, 0.5);
  membre(p, 'hanche', -A, 0.5, 0, 0.08);
  membre(p, 'genou', -A, 1.2);
  frissons(p, c.temps, Math.min(0.05, c.vitesse * 0.0015));
}

// ------------------------------------------------------------------ Figures

/** Ouverture en fin de figure : bras et jambes écartés, comme une signature. */
function poseOuverture(p: Pose, A: number) {
  const B = -A;
  fixer(p, 'bassin', -0.05);
  fixer(p, 'torse', -0.05);
  fixer(p, 'poitrine', -0.15);
  fixer(p, 'tete', -0.1);
  membre(p, 'epaule', A, -0.3, 0, 1.9);
  membre(p, 'coude', A, -0.3);
  membre(p, 'epaule', B, 0.3, 0, 1.6);
  membre(p, 'coude', B, -0.6);
  membre(p, 'hanche', A, -1.1, 0, 0.3);
  membre(p, 'genou', A, 1.5);
  membre(p, 'cheville', A, 0.6);
  membre(p, 'hanche', B, 0.35, 0, 0.2);
  membre(p, 'genou', B, 0.6);
  membre(p, 'cheville', B, 0.6);
}

/** Vrille : gainé comme un crayon, bras croisés sur la poitrine. */
function poseCrayon(p: Pose) {
  fixer(p, 'bassin', 0);
  fixer(p, 'torse', 0);
  fixer(p, 'poitrine', -0.05);
  fixer(p, 'tete', -0.1);
  for (const cote of COTES) {
    membre(p, 'epaule', cote, -0.55, 0, -0.55);
    membre(p, 'coude', cote, -2.1);
    membre(p, 'hanche', cote, 0.04, 0, -0.03);
    membre(p, 'genou', cote, 0.06);
    membre(p, 'cheville', cote, 0.85);
  }
}

/** Toupie : bras en croix, une jambe groupée, comme un patineur. */
function posePatineur(p: Pose, A: number) {
  fixer(p, 'bassin', 0);
  fixer(p, 'torse', 0);
  fixer(p, 'poitrine', -0.08);
  fixer(p, 'tete', 0);
  for (const cote of COTES) {
    membre(p, 'epaule', cote, -0.15, 0, 1.45);
    membre(p, 'coude', cote, -0.25);
  }
  membre(p, 'hanche', A, -1.5, 0, 0.2);
  membre(p, 'genou', A, 2.2);
  membre(p, 'cheville', A, 0.5);
  membre(p, 'hanche', -A, -0.15, 0, -0.05);
  membre(p, 'genou', -A, 0.25);
  membre(p, 'cheville', -A, 0.8);
}

function poseFigure(p: Pose, c: ContextePose) {
  const t = c.avanceeFigure;
  const A = c.meneuse;
  // On se groupe très vite, on reste fermé pendant la rotation, on s'ouvre avant la fin.
  const ferme = lisse(0.0, 0.14, t) * (1 - lisse(0.7, 0.9, t));
  const [a, b] = brouillons;
  poseOuverture(a, A);
  if (c.figure === 'salto') poseGroupee(b);
  else if (c.figure === 'vrille') poseCrayon(b);
  else posePatineur(b, A);
  melanger(p, a, b, ferme);
}

// ------------------------------------------------------------------ Entrée

/** Écrit dans `p` la pose cible pour l'instant présent. */
export function poseCible(p: Pose, c: ContextePose): void {
  remettreAZero(p);
  switch (c.etat) {
    case 'sol':
      poseSol(p, c);
      break;
    case 'perche':
      posePerche(p, c);
      ajouterFlexion(p, c.flexion * 0.5);
      break;
    case 'balancement':
      poseBalancement(p, c);
      break;
    case 'mur':
      poseMur(p, c);
      break;
    case 'planeur':
      posePlaneur(p, c);
      break;
    case 'zip':
      poseZip(p, c);
      break;
    case 'air':
    default:
      poseAir(p, c);
      break;
  }
}

/** Pour les tests : une pose ne doit jamais contenir de valeur non finie. */
export function poseFinie(p: Pose): boolean {
  return ARTICULATIONS.every((a) => p[a].every(Number.isFinite));
}


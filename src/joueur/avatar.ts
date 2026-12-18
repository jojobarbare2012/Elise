// Personnage provisoire : silhouette procédurale articulée, en attendant le modèle
// 3D définitif (qu'on choisira ensemble). Les poses sont mises à jour « en deux »
// (12 images par seconde) comme dans les films d'animation, la position reste fluide.

import * as THREE from 'three';
import { PHYSIQUE, RENDU } from '../config';
import { materiauToon } from '../rendu/materiaux';
import type { Joueur } from './joueur';

type Angles = [number, number, number];
type Articulation =
  | 'bassin'
  | 'torse'
  | 'tete'
  | 'epauleG'
  | 'coudeG'
  | 'epauleD'
  | 'coudeD'
  | 'hancheG'
  | 'genouG'
  | 'hancheD'
  | 'genouD';
type Pose = Record<Articulation, Angles>;

const ARTICULATIONS: Articulation[] = [
  'bassin',
  'torse',
  'tete',
  'epauleG',
  'coudeG',
  'epauleD',
  'coudeD',
  'hancheG',
  'genouG',
  'hancheD',
  'genouD',
];

function poseNeutre(): Pose {
  const p = {} as Pose;
  for (const a of ARTICULATIONS) p[a] = [0, 0, 0];
  return p;
}

const HAUT = new THREE.Vector3(0, 1, 0);

export class Avatar {
  readonly racine = new THREE.Group();
  private readonly corps = new THREE.Group();
  private readonly os = {} as Record<Articulation, THREE.Group>;
  private readonly mainG = new THREE.Object3D();
  private readonly mainD = new THREE.Object3D();
  private pose = poseNeutre();
  private cumul = 0;
  private phaseCourse = 0;
  private etire = 0; // étirement (squash & stretch)
  private readonly orientationCible = new THREE.Quaternion();
  private readonly m = new THREE.Matrix4();

  constructor() {
    // Couleurs provisoires, volontairement neutres : le vrai costume viendra avec le modèle.
    const costume = materiauToon(0x2b4a9e, { emissive: 0x0c1436 });
    const sombre = materiauToon(0x17224a, { emissive: 0x070b1e });
    const accent = materiauToon(0x2fe0d2, { emissive: 0x0b5f5a });
    const visiere = materiauToon(0x7ffff2, { emissive: 0x39d8cc });

    const capsule = (r: number, l: number, mat: THREE.Material, y: number) => {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 4, 10), mat);
      m.position.y = y;
      m.castShadow = true;
      return m;
    };
    const groupe = (nom: Articulation, parent: THREE.Object3D, x: number, y: number, z: number) => {
      const g = new THREE.Group();
      g.name = nom;
      g.position.set(x, y, z);
      parent.add(g);
      this.os[nom] = g;
      return g;
    };

    // Le centre physique est à 0 ; les pieds touchent le sol à -rayon.
    this.racine.add(this.corps);
    const bassin = groupe('bassin', this.corps, 0, 0.4, 0);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), sombre);
    b.scale.set(1.05, 0.8, 0.8);
    b.castShadow = true;
    bassin.add(b);

    const torse = groupe('torse', bassin, 0, 0.06, 0);
    const poitrine = capsule(0.165, 0.26, costume, 0.3);
    poitrine.scale.set(1.12, 1, 0.78);
    torse.add(poitrine);
    // Emblème : un losange lumineux sur la poitrine.
    const embleme = new THREE.Mesh(new THREE.OctahedronGeometry(0.07, 0), accent);
    embleme.scale.set(1, 1.4, 0.35);
    embleme.position.set(0, 0.36, 0.13);
    torse.add(embleme);

    const tete = groupe('tete', torse, 0, 0.56, 0);
    const crane = new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 12), costume);
    crane.scale.set(0.95, 1.08, 1);
    crane.position.y = 0.1;
    crane.castShadow = true;
    tete.add(crane);
    const bandeau = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.045, 0.06), visiere);
    bandeau.position.set(0, 0.12, 0.1);
    tete.add(bandeau);

    for (const cote of [1, -1]) {
      const g = cote === 1;
      const epaule = groupe(g ? 'epauleG' : 'epauleD', torse, 0.21 * cote, 0.44, 0);
      epaule.add(capsule(0.056, 0.22, costume, -0.15));
      const coude = groupe(g ? 'coudeG' : 'coudeD', epaule, 0, -0.3, 0);
      coude.add(capsule(0.05, 0.2, costume, -0.13));
      const gant = new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), accent);
      gant.position.y = -0.3;
      gant.castShadow = true;
      coude.add(gant);
      const main = g ? this.mainG : this.mainD;
      main.position.y = -0.32;
      coude.add(main);

      const hanche = groupe(g ? 'hancheG' : 'hancheD', bassin, 0.1 * cote, -0.06, 0);
      hanche.add(capsule(0.078, 0.3, costume, -0.21));
      const genou = groupe(g ? 'genouG' : 'genouD', hanche, 0, -0.42, 0);
      genou.add(capsule(0.066, 0.3, sombre, -0.2));
      const pied = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.25), accent);
      pied.position.set(0, -0.43, 0.06);
      pied.castShadow = true;
      genou.add(pied);
    }
  }

  /** Position monde de la main qui tire le fil (1 = droite, -1 = gauche). */
  positionMain(cote: number, sortie: THREE.Vector3): THREE.Vector3 {
    return (cote === 1 ? this.mainD : this.mainG).getWorldPosition(sortie);
  }

  etirer() {
    this.etire = 1;
  }

  mettreAJour(dt: number, position: THREE.Vector3, j: Joueur, temps: number) {
    this.racine.position.copy(position);
    this.etire = Math.max(0, this.etire - dt * 5);
    const s = 1 + this.etire * 0.16;
    this.corps.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));

    const vitesseH = Math.hypot(j.vitesse.x, j.vitesse.z);
    this.phaseCourse += dt * (j.etat === 'sol' ? 2.2 + vitesseH * 0.55 : j.etat === 'mur' ? 9 : 0);

    // Animation « en deux » : on ne recalcule la pose (et l'orientation) qu'à 12 i/s.
    const pas = RENDU.imagesParSecondePersonnage > 0 ? 1 / RENDU.imagesParSecondePersonnage : 0;
    this.cumul += dt;
    if (pas > 0 && this.cumul < pas) return;
    const ecoule = pas > 0 ? this.cumul : dt;
    this.cumul = 0;

    const cible = this.poseCible(j, temps);
    const k = Math.min(1, ecoule * 16);
    for (const a of ARTICULATIONS) {
      const p = this.pose[a];
      const c = cible[a];
      p[0] += (c[0] - p[0]) * k;
      p[1] += (c[1] - p[1]) * k;
      p[2] += (c[2] - p[2]) * k;
      this.os[a].rotation.set(p[0], p[1], p[2]);
    }

    this.calculerOrientation(j);
    this.racine.quaternion.slerp(this.orientationCible, Math.min(1, ecoule * 14));
  }

  private calculerOrientation(j: Joueur) {
    const U = new THREE.Vector3(0, 1, 0);
    const F = j.orientation.clone();
    const v = j.vitesse.clone();
    const vn = v.length() > 0.5 ? v.clone().normalize() : F.clone();
    switch (j.etat) {
      case 'balancement':
        if (j.ancrage) U.copy(j.ancrage).sub(j.position).normalize();
        F.copy(vn);
        break;
      case 'mur':
        U.copy(j.normaleMur);
        F.copy(v.lengthSq() > 1 ? vn : HAUT);
        break;
      case 'planeur':
        U.copy(vn);
        F.set(0, -1, 0);
        break;
      case 'zip':
        U.copy(vn);
        F.set(0, -1, 0);
        break;
      case 'air':
        if (j.plonge) {
          U.copy(vn);
          F.set(0, -1, 0);
        } else {
          // Légère inclinaison dans le sens de la chute.
          U.set(0, 1, 0).addScaledVector(vn, -0.25 * Math.max(0, -vn.y)).normalize();
          F.copy(vn).setY(0);
          if (F.lengthSq() < 1e-4) F.copy(j.orientation);
        }
        break;
      default:
        break;
    }
    // Base orthonormée (X = U × F).
    F.addScaledVector(U, -F.dot(U));
    if (F.lengthSq() < 1e-5) F.copy(j.orientation).addScaledVector(U, -j.orientation.dot(U));
    if (F.lengthSq() < 1e-5) F.set(0, 0, 1).addScaledVector(U, -U.z);
    F.normalize();
    const X = new THREE.Vector3().crossVectors(U, F);
    this.m.makeBasis(X, U, F);
    this.orientationCible.setFromRotationMatrix(this.m);
  }

  private poseCible(j: Joueur, temps: number): Pose {
    const p = poseNeutre();
    const vh = Math.hypot(j.vitesse.x, j.vitesse.z);
    switch (j.etat) {
      case 'sol': {
        if (vh < 0.6) {
          // Respiration au repos.
          const r = Math.sin(temps * 2) * 0.03;
          p.torse = [0.05 + r, 0, 0];
          p.epauleG = [0.05, 0, 0.12];
          p.epauleD = [0.05, 0, -0.12];
          p.coudeG = [-0.25, 0, 0];
          p.coudeD = [-0.25, 0, 0];
          p.genouG = [0.08, 0, 0];
          p.genouD = [0.08, 0, 0];
          break;
        }
        const sprint = vh > PHYSIQUE.vitesseMarche + 2;
        const amp = sprint ? 1.15 : 0.75;
        const s = Math.sin(this.phaseCourse);
        const c = Math.cos(this.phaseCourse);
        p.torse = [sprint ? 0.45 : 0.15, s * 0.12, 0];
        p.hancheG = [-s * amp, 0, 0];
        p.hancheD = [s * amp, 0, 0];
        p.genouG = [0.3 + Math.max(0, c) * 1.5 * amp, 0, 0];
        p.genouD = [0.3 + Math.max(0, -c) * 1.5 * amp, 0, 0];
        if (sprint) {
          // Bras en arrière, façon parkour.
          p.epauleG = [1.0 + s * 0.2, 0, 0.35];
          p.epauleD = [1.0 - s * 0.2, 0, -0.35];
          p.coudeG = [-0.4, 0, 0];
          p.coudeD = [-0.4, 0, 0];
        } else {
          p.epauleG = [s * 0.8, 0, 0.1];
          p.epauleD = [-s * 0.8, 0, -0.1];
          p.coudeG = [-1.1, 0, 0];
          p.coudeD = [-1.1, 0, 0];
        }
        break;
      }
      case 'perche':
        p.bassin = [0.2, 0, 0];
        p.torse = [0.75, 0, 0];
        p.tete = [-0.5, 0, 0];
        p.hancheG = [-2.1, 0, 0.35];
        p.hancheD = [-2.1, 0, -0.35];
        p.genouG = [2.5, 0, 0];
        p.genouD = [2.5, 0, 0];
        p.epauleG = [-0.9, 0, 0.15];
        p.epauleD = [-0.9, 0, -0.15];
        p.coudeG = [-0.5, 0, 0];
        p.coudeD = [-0.5, 0, 0];
        break;
      case 'balancement': {
        // Bras tendu vers le fil, l'autre en contrepoids ; jambes repliées en remontée.
        const monte = j.vitesse.y / Math.max(1, j.vitesse.length());
        const repli = THREE.MathUtils.smoothstep(monte, -0.3, 0.4);
        const brasFil: Angles = [Math.PI * 0.98, 0, 0];
        const brasLibre: Angles = [0.6, 0, 1.3];
        if (j.main === -1) {
          // j.main a déjà basculé : la main qui tient est la droite.
          p.epauleD = brasFil;
          p.epauleG = brasLibre;
          p.coudeG = [-0.6, 0, 0];
        } else {
          p.epauleG = brasFil;
          p.epauleD = [0.6, 0, -1.3];
          p.coudeD = [-0.6, 0, 0];
        }
        p.torse = [-0.15 + repli * 0.4, 0, 0];
        p.hancheG = [THREE.MathUtils.lerp(0.35, -1.5, repli), 0, 0.12];
        p.hancheD = [THREE.MathUtils.lerp(0.15, -1.2, repli), 0, -0.12];
        p.genouG = [THREE.MathUtils.lerp(0.5, 2.0, repli), 0, 0];
        p.genouD = [THREE.MathUtils.lerp(0.9, 1.7, repli), 0, 0];
        break;
      }
      case 'mur': {
        const s = Math.sin(this.phaseCourse);
        p.torse = [0.2, 0, 0];
        p.tete = [-0.6, 0, 0];
        p.epauleG = [-2.3 + s * 0.4, 0, 0.55];
        p.epauleD = [-2.3 - s * 0.4, 0, -0.55];
        p.coudeG = [-0.7, 0, 0];
        p.coudeD = [-0.7, 0, 0];
        p.hancheG = [-1.0 - s * 0.5, 0, 0.45];
        p.hancheD = [-1.0 + s * 0.5, 0, -0.45];
        p.genouG = [1.8, 0, 0];
        p.genouD = [1.8, 0, 0];
        break;
      }
      case 'planeur':
        p.epauleG = [0.1, 0, 1.55];
        p.epauleD = [0.1, 0, -1.55];
        p.coudeG = [-0.1, 0, 0];
        p.coudeD = [-0.1, 0, 0];
        p.hancheG = [0.1, 0, 0.3];
        p.hancheD = [0.1, 0, -0.3];
        p.genouG = [0.25, 0, 0];
        p.genouD = [0.25, 0, 0];
        p.tete = [-0.9, 0, 0];
        break;
      case 'zip':
        p.epauleG = [-2.7, 0, 0.15];
        p.epauleD = [-2.7, 0, -0.15];
        p.coudeG = [-0.15, 0, 0];
        p.coudeD = [-0.15, 0, 0];
        p.hancheG = [0.2, 0, 0.1];
        p.hancheD = [0.35, 0, -0.1];
        p.genouG = [0.5, 0, 0];
        p.genouD = [1.0, 0, 0];
        p.tete = [-0.9, 0, 0];
        break;
      case 'air':
      default: {
        if (j.plonge) {
          p.epauleG = [0.15, 0, 0.25];
          p.epauleD = [0.15, 0, -0.25];
          p.hancheG = [0.05, 0, 0.05];
          p.hancheD = [0.05, 0, -0.05];
          p.tete = [-0.6, 0, 0];
          break;
        }
        const monte = j.vitesse.y > 0;
        p.torse = [monte ? 0.25 : -0.1, 0, 0];
        p.epauleG = [monte ? -0.4 : 0.3, 0, monte ? 1.0 : 1.9];
        p.epauleD = [monte ? 0.6 : 0.3, 0, monte ? -0.7 : -1.9];
        p.coudeG = [-0.8, 0, 0];
        p.coudeD = [-0.5, 0, 0];
        p.hancheG = [monte ? -1.6 : -0.7, 0, 0.1];
        p.hancheD = [monte ? -0.5 : 0.2, 0, -0.1];
        p.genouG = [monte ? 2.0 : 1.2, 0, 0];
        p.genouD = [monte ? 1.0 : 0.4, 0, 0];
        break;
      }
    }
    return p;
  }
}

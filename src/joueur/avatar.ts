// Le personnage : un squelette de 11 os animé par des poses procédurales, mises à jour
// « en deux » (12 images par seconde) comme dans les films d'animation ; la position
// reste fluide. Il porte soit le modèle 3D du héros (peau sur le squelette, voir
// heros-modele.ts), soit une tenue dessinée avec des formes simples (tenues.ts).

import * as THREE from 'three';
import { PHYSIQUE, RENDU } from '../config';
import { materiauToon } from '../rendu/materiaux';
import { chargerHeros, herosCharge, type HerosModele } from './heros-modele';
import type { Joueur } from './joueur';
import { ORDRE_OS } from './rig-heros';
import { TENUES, fabriqueMateriaux, type Articulation, type Cote, type Habilleur, type Tenue } from './tenues';

type Angles = [number, number, number];
type Pose = Record<Articulation, Angles>;

const ARTICULATIONS = ORDRE_OS;

function poseNeutre(): Pose {
  const p = {} as Pose;
  for (const a of ARTICULATIONS) p[a] = [0, 0, 0];
  return p;
}

const HAUT = new THREE.Vector3(0, 1, 0);

type Figure = 'salto' | 'vrille' | 'toupie';

/** Groupé : genoux contre la poitrine, mains sur les tibias (salto, roulade). */
function poseGroupee(): Partial<Pose> {
  return {
    torse: [0.5, 0, 0],
    tete: [0.3, 0, 0],
    hancheG: [-2.1, 0, 0.18],
    hancheD: [-2.1, 0, -0.18],
    genouG: [2.4, 0, 0],
    genouD: [2.4, 0, 0],
    epauleG: [-1.0, 0, 0.3],
    epauleD: [-1.0, 0, -0.3],
    coudeG: [-1.3, 0, 0],
    coudeD: [-1.3, 0, 0],
  };
}
const FIGURES: Figure[] = ['salto', 'vrille', 'toupie'];
const DUREE_FIGURE: Record<Figure, number> = { salto: 0.62, vrille: 0.55, toupie: 0.5 };
const DUREE_RECEPTION = { genou: 0.7, roulade: 0.42 };
const AXE_X = new THREE.Vector3(1, 0, 0);
const AXE_Y = new THREE.Vector3(0, 1, 0);
const AXE_Z = new THREE.Vector3(0, 0, 1);

/** Accélère puis freine (rotation des figures). */
const lisse = (t: number) => (t >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * t));

// Écharpe : chaîne de points simulée dans le monde (Verlet), freinée par l'air.
const SEGMENTS_ECHARPE = 6;
const LONGUEUR_SEGMENT = 0.14;
const VENT = new THREE.Vector3(1.2, 0, 0.7);

export class Avatar {
  readonly racine = new THREE.Group();
  private readonly corps = new THREE.Group();
  private readonly os = {} as Record<Articulation, THREE.Bone>;
  /** Place des os pour les tenues dessinées (le modèle 3D a les siennes). */
  private readonly placesDefaut = {} as Record<Articulation, THREE.Vector3>;
  private readonly cotes: Cote[] = [];
  private readonly mainG = new THREE.Object3D();
  private readonly mainD = new THREE.Object3D();
  private pose = poseNeutre();
  private cumul = 0;
  private phaseCourse = 0;
  private etire = 0; // étirement (squash & stretch)
  private readonly orientationCible = new THREE.Quaternion();
  private readonly m = new THREE.Matrix4();

  // Figures en l'air (au lâcher du fil) et réceptions (genou à terre, roulade).
  private figure: Figure | null = null;
  private figureT = 0;
  private sensFigure = 1;
  private nbFigures = 0;
  private horloge = 0;
  private derniereFigure = -10;
  private reception: 'genou' | 'roulade' | null = null;
  private receptionT = 0;
  private readonly rotationFigure = new THREE.Quaternion();

  // Habillage
  private readonly materiau = fabriqueMateriaux();
  private readonly habits: THREE.Mesh[] = [];
  private peau: THREE.SkinnedMesh | null = null;
  private contour: THREE.SkinnedMesh | null = null;
  private indexTenue = 0;

  // Écharpe
  private readonly echarpe = new THREE.Group();
  private readonly attacheEcharpe = new THREE.Object3D();
  private readonly pointsEcharpe: THREE.Vector3[] = [];
  private readonly anciensEcharpe: THREE.Vector3[] = [];
  private readonly segmentsEcharpe: THREE.Mesh[] = [];
  private echarpePrete = false;
  /** Vitesse de l'air (m/s, monde) : nulle en jeu, imposée dans la vitrine où le héros est immobile. */
  readonly vent = new THREE.Vector3();

  // Ailes de planeur : une membrane entre l'épaule, le poignet et la hanche.
  private readonly ailes: THREE.Mesh[] = [];
  private readonly materiauAiles = materiauToon(0xffffff, { side: THREE.DoubleSide });

  constructor(indexTenue = 0) {
    const groupe = (nom: Articulation, parent: THREE.Object3D, x: number, y: number, z: number) => {
      const g = new THREE.Bone();
      g.name = nom;
      g.position.set(x, y, z);
      parent.add(g);
      this.os[nom] = g;
      this.placesDefaut[nom] = g.position.clone();
      return g;
    };

    // Le centre physique est à 0 ; les pieds touchent le sol à -rayon.
    this.racine.add(this.corps);
    const bassin = groupe('bassin', this.corps, 0, 0.4, 0);
    const torse = groupe('torse', bassin, 0, 0.06, 0);
    groupe('tete', torse, 0, 0.56, 0);
    for (const cote of [1, -1]) {
      const g = cote === 1;
      const epaule = groupe(g ? 'epauleG' : 'epauleD', torse, 0.21 * cote, 0.44, 0);
      const coude = groupe(g ? 'coudeG' : 'coudeD', epaule, 0, -0.3, 0);
      const main = g ? this.mainG : this.mainD;
      main.position.y = -0.32;
      coude.add(main);
      const hanche = groupe(g ? 'hancheG' : 'hancheD', bassin, 0.1 * cote, -0.06, 0);
      const genou = groupe(g ? 'genouG' : 'genouD', hanche, 0, -0.42, 0);
      this.cotes.push({ cote, epaule, coude, hanche, genou });
    }

    this.attacheEcharpe.position.set(0, 0.53, -0.09);
    torse.add(this.attacheEcharpe);
    this.racine.add(this.echarpe);

    for (let i = 0; i < 2; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
      const aile = new THREE.Mesh(geo, this.materiauAiles);
      aile.visible = false;
      aile.frustumCulled = false;
      aile.castShadow = true;
      this.corps.add(aile);
      this.ailes.push(aile);
    }

    this.habiller(indexTenue);
  }

  get tenue(): Tenue {
    return TENUES[this.indexTenue];
  }

  get numeroTenue(): number {
    return this.indexTenue;
  }

  /** Vrai tant que le modèle 3D de la tenue portée se charge (la tenue de repli est affichée). */
  get enChargement(): boolean {
    const m = this.tenue.modele;
    return !!m && !herosCharge(m.cle) && !this.echecModele;
  }
  private echecModele = false;

  /** Change de costume : reconstruit le corps (modèle 3D ou formes simples). */
  habiller(index: number) {
    this.indexTenue = ((index % TENUES.length) + TENUES.length) % TENUES.length;
    const tenue = TENUES[this.indexTenue];
    for (const h of this.habits) {
      h.removeFromParent();
      h.geometry.dispose();
    }
    this.habits.length = 0;
    if (this.peau) {
      // La géométrie et le matériau du modèle sont partagés : on ne les libère pas.
      this.peau.removeFromParent();
      this.peau.skeleton.dispose();
      this.peau = null;
    }
    if (this.contour) {
      this.contour.removeFromParent();
      this.contour = null;
    }

    const modele = tenue.modele ? herosCharge(tenue.modele.cle) : undefined;
    if (tenue.modele && !modele) {
      chargerHeros(tenue.modele).then(
        () => {
          if (this.tenue === tenue) this.habiller(this.indexTenue);
        },
        (erreur) => {
          this.echecModele = true;
          console.warn(`Modèle du héros illisible (${tenue.modele?.cle}) : tenue de repli.`, erreur);
        },
      );
    }
    this.placerOs(modele);
    if (modele) this.poserPeau(modele);
    else this.construireCorps(tenue);

    // Écharpe (seulement pour les tenues qui en ont une).
    for (const s of this.segmentsEcharpe) {
      s.removeFromParent();
      s.geometry.dispose();
    }
    this.segmentsEcharpe.length = 0;
    if (tenue.echarpe !== undefined) {
      const m = this.materiau(tenue.echarpe, new THREE.Color(tenue.echarpe).multiplyScalar(0.25).getHex());
      for (let i = 0; i < SEGMENTS_ECHARPE; i++) {
        const largeur = 0.12 - i * 0.01;
        const s = new THREE.Mesh(new THREE.BoxGeometry(largeur, 0.018, LONGUEUR_SEGMENT * 1.15), m);
        s.castShadow = true;
        this.echarpe.add(s);
        this.segmentsEcharpe.push(s);
      }
    }
    this.echarpePrete = false;

    this.materiauAiles.color.setHex(tenue.membrane);
    this.materiauAiles.emissive.setHex(new THREE.Color(tenue.membrane).multiplyScalar(0.2).getHex());
  }

  /** Les os aux proportions du modèle 3D, ou à celles des tenues dessinées. */
  private placerOs(modele: HerosModele | undefined) {
    for (const a of ARTICULATIONS) this.os[a].position.copy(modele ? modele.rig.positions[a] : this.placesDefaut[a]);
    for (const main of [this.mainG, this.mainD]) {
      if (modele) main.position.copy(modele.rig.main);
      else main.position.set(0, -0.32, 0);
    }
  }

  /** Habille le squelette du modèle 3D : liaison dans sa T-pose, puis retour à la pose courante. */
  private poserPeau(modele: HerosModele) {
    const peau = new THREE.SkinnedMesh(modele.geometrie, modele.materiau);
    peau.castShadow = true;
    peau.frustumCulled = false;
    this.corps.add(peau);
    for (const a of ARTICULATIONS) this.os[a].rotation.set(0, 0, 0);
    this.os.epauleG.rotation.z = modele.rig.liaisonEpaule.G;
    this.os.epauleD.rotation.z = modele.rig.liaisonEpaule.D;
    this.racine.updateMatrixWorld(true);
    peau.bind(new THREE.Skeleton(ARTICULATIONS.map((a) => this.os[a])));
    for (const a of ARTICULATIONS) {
      const p = this.pose[a];
      this.os[a].rotation.set(p[0], p[1], p[2]);
    }
    this.racine.updateMatrixWorld(true);
    this.peau = peau;
    if (modele.contour) {
      // Même squelette, même liaison : la coque suit la peau sans calcul en plus.
      const contour = new THREE.SkinnedMesh(modele.geometrie, modele.contour);
      contour.frustumCulled = false;
      this.corps.add(contour);
      contour.bind(peau.skeleton, peau.bindMatrix);
      this.contour = contour;
    }
  }

  /** Corps de base (la « sous-combinaison ») et accessoires d'une tenue dessinée. */
  private construireCorps(tenue: Tenue) {
    const habilleur: Habilleur = {
      os: this.os,
      cotes: this.cotes,
      mat: this.materiau,
      poser: (geo, mat, parent, pos, rot, echelle) => {
        const maillage = new THREE.Mesh(geo, mat);
        maillage.position.set(pos[0], pos[1], pos[2]);
        if (rot) maillage.rotation.set(rot[0], rot[1], rot[2]);
        if (echelle) maillage.scale.set(echelle[0], echelle[1], echelle[2]);
        maillage.castShadow = true;
        parent.add(maillage);
        this.habits.push(maillage);
        return maillage;
      },
    };

    // Corps de base (la « sous-combinaison »), puis les accessoires de la tenue.
    const c = tenue.corps;
    const mat = this.materiau;
    const os = this.os;
    const poser = habilleur.poser;
    poser(new THREE.SphereGeometry(0.16, 12, 8), mat(c.bassin), os.bassin, [0, 0, 0], undefined, [1.05, 0.8, 0.8]);
    poser(new THREE.CapsuleGeometry(0.165, 0.26, 4, 10), mat(c.torse), os.torse, [0, 0.3, 0], undefined, [1.12, 1, 0.78]);
    poser(new THREE.SphereGeometry(0.125, 16, 12), mat(c.tete), os.tete, [0, 0.1, 0], undefined, [0.95, 1.08, 1]);
    for (const { epaule, coude, hanche, genou } of this.cotes) {
      poser(new THREE.CapsuleGeometry(0.056, 0.22, 4, 10), mat(c.bras), epaule, [0, -0.15, 0]);
      poser(new THREE.CapsuleGeometry(0.05, 0.2, 4, 10), mat(c.avantBras), coude, [0, -0.13, 0]);
      poser(new THREE.SphereGeometry(0.062, 10, 8), mat(c.gants), coude, [0, -0.3, 0]);
      poser(new THREE.CapsuleGeometry(0.078, 0.3, 4, 10), mat(c.cuisses), hanche, [0, -0.21, 0]);
      poser(new THREE.CapsuleGeometry(0.066, 0.3, 4, 10), mat(c.tibias), genou, [0, -0.2, 0]);
      poser(new THREE.BoxGeometry(0.11, 0.08, 0.25), mat(c.pieds), genou, [0, -0.43, 0.06]);
    }
    tenue.decorer(habilleur);
  }

  /** Position monde de la main qui tire le fil (1 = droite, -1 = gauche). */
  positionMain(cote: number, sortie: THREE.Vector3): THREE.Vector3 {
    return (cote === 1 ? this.mainD : this.mainG).getWorldPosition(sortie);
  }

  etirer() {
    this.etire = 1;
  }

  /** Lâcher du fil : une figure si l'élan s'y prête (lâcher parfait, ou grande vitesse). */
  lacher(j: Joueur, parfait: boolean) {
    const v = j.vitesse.length();
    // Pas une figure à chaque lâcher : elles restent un moment fort.
    if (v < 14 || (!parfait && v < 24) || this.horloge - this.derniereFigure < 1.8) return;
    this.derniereFigure = this.horloge;
    this.figure = FIGURES[this.nbFigures % FIGURES.length];
    this.sensFigure = this.nbFigures % 2 === 0 ? 1 : -1;
    this.figureT = 0;
    this.nbFigures++;
  }

  /** Réception : genou à terre après une chute rude, roulade si l'on arrive lancé. */
  atterrir(j: Joueur, vitesse: number) {
    const vh = Math.hypot(j.vitesse.x, j.vitesse.z);
    if (vitesse > 22) this.reception = vh > 10 ? 'roulade' : 'genou';
    else if (vitesse > 14 && vh > 12) this.reception = 'roulade';
    else return;
    this.receptionT = 0;
    this.figure = null;
  }

  mettreAJour(dt: number, position: THREE.Vector3, j: Joueur, temps: number) {
    this.racine.position.copy(position);
    this.etire = Math.max(0, this.etire - dt * 5);
    const s = 1 + this.etire * 0.16;
    this.corps.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));

    this.horloge += dt;
    const vitesseH = Math.hypot(j.vitesse.x, j.vitesse.z);
    this.phaseCourse += dt * (j.etat === 'sol' ? 2.2 + vitesseH * 0.55 : j.etat === 'mur' ? 9 : 0);
    if (this.figure) {
      this.figureT += dt;
      if (j.etat !== 'air' || j.plonge || this.figureT > DUREE_FIGURE[this.figure]) this.figure = null;
    }
    if (this.reception) {
      this.receptionT += dt;
      const fin = DUREE_RECEPTION[this.reception] * (this.reception === 'genou' && vitesseH > 4 ? 0.5 : 1);
      if (j.etat !== 'sol' || this.receptionT > fin) this.reception = null;
    }

    // Animation « en deux » : on ne recalcule la pose (et l'orientation) qu'à 12 i/s.
    const pas = RENDU.imagesParSecondePersonnage > 0 ? 1 / RENDU.imagesParSecondePersonnage : 0;
    this.cumul += dt;
    if (pas > 0 && this.cumul < pas) return;
    const ecoule = pas > 0 ? this.cumul : dt;
    this.cumul = 0;

    const cible = this.poseCible(j, temps);
    this.corps.position.y = -this.abaissement(j);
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

    this.racine.updateMatrixWorld(true);
    this.majAiles(j.etat === 'planeur');
    this.majEcharpe(ecoule, temps);
  }

  private majAiles(visibles: boolean) {
    const a = new THREE.Vector3();
    for (let i = 0; i < 2; i++) {
      const aile = this.ailes[i];
      aile.visible = visibles;
      if (!visibles) continue;
      const { epaule, hanche } = this.cotes[i];
      const main = i === 0 ? this.mainG : this.mainD;
      const pos = aile.geometry.getAttribute('position') as THREE.BufferAttribute;
      const points = [epaule, main, hanche];
      for (let k = 0; k < 3; k++) {
        this.corps.worldToLocal(points[k].getWorldPosition(a));
        pos.setXYZ(k, a.x, a.y, a.z);
      }
      pos.needsUpdate = true;
      aile.geometry.computeVertexNormals();
      aile.geometry.computeBoundingSphere();
    }
  }

  private majEcharpe(ecoule: number, temps: number) {
    const n = this.segmentsEcharpe.length;
    if (!n) return;
    const P = this.pointsEcharpe;
    const A = this.anciensEcharpe;
    while (P.length < n + 1) {
      P.push(new THREE.Vector3());
      A.push(new THREE.Vector3());
    }
    const ancre = this.attacheEcharpe.getWorldPosition(new THREE.Vector3());
    if (!this.echarpePrete || P[0].distanceTo(ancre) > 8) {
      for (let i = 0; i <= n; i++) {
        P[i].copy(ancre).y -= i * LONGUEUR_SEGMENT;
        A[i].copy(P[i]);
      }
      this.echarpePrete = true;
    }
    P[0].copy(ancre);
    A[0].copy(ancre);

    // Verlet : l'air freine fort (le tissu traîne derrière), un peu de gravité et de vent.
    const amorti = Math.exp(-ecoule * 9);
    const dt2 = ecoule * ecoule;
    const v = new THREE.Vector3();
    const air = this.vent.clone().multiplyScalar(ecoule);
    for (let i = 1; i <= n; i++) {
      // La vitesse du tissu tend vers celle de l'air.
      v.subVectors(P[i], A[i]).sub(air).multiplyScalar(amorti).add(air);
      A[i].copy(P[i]);
      P[i].add(v).addScaledVector(VENT, dt2);
      P[i].y -= 6 * dt2;
      // Claquement : petite ondulation de plus en plus forte vers le bout.
      const vitesse = v.length() / Math.max(1e-3, ecoule);
      const ampli = Math.min(0.05, 0.004 + vitesse * 0.0012) * (i / n);
      P[i].y += Math.sin(temps * 23 + i * 1.7) * ampli;
    }
    const d = new THREE.Vector3();
    for (let iter = 0; iter < 6; iter++) {
      for (let i = 1; i <= n; i++) {
        d.subVectors(P[i], P[i - 1]);
        const l = d.length();
        if (l > 1e-6) P[i].copy(P[i - 1]).addScaledVector(d, LONGUEUR_SEGMENT / l);
      }
    }

    // Segments placés dans le repère de l'avatar (ils suivent sa position entre deux poses).
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const largeur = new THREE.Vector3();
    const normale = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      this.racine.worldToLocal(a.copy(P[i]));
      this.racine.worldToLocal(b.copy(P[i + 1]));
      const s = this.segmentsEcharpe[i];
      s.position.addVectors(a, b).multiplyScalar(0.5);
      // Ruban à plat : largeur à l'horizontale, face vers le haut (vue de la caméra de poursuite).
      d.subVectors(b, a);
      if (d.lengthSq() < 1e-8) continue;
      d.normalize();
      largeur.crossVectors(HAUT, d);
      if (largeur.lengthSq() < 1e-4) largeur.set(1, 0, 0);
      largeur.normalize();
      normale.crossVectors(d, largeur);
      s.quaternion.setFromRotationMatrix(this.m.makeBasis(largeur, normale, d));
    }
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
    // Figures : un tour complet autour d'un axe du corps, en images tenues (12 i/s).
    if (this.figure && j.etat === 'air') {
      const e = lisse(this.figureT / DUREE_FIGURE[this.figure]);
      const axe = this.figure === 'salto' ? AXE_X : this.figure === 'vrille' ? AXE_Z : AXE_Y;
      const sens = this.figure === 'salto' ? 1 : this.sensFigure;
      this.rotationFigure.setFromAxisAngle(axe, sens * e * Math.PI * 2);
      this.orientationCible.multiply(this.rotationFigure);
    } else if (this.reception === 'roulade' && j.etat === 'sol') {
      const e = lisse(this.receptionT / DUREE_RECEPTION.roulade);
      this.rotationFigure.setFromAxisAngle(AXE_X, e * Math.PI * 2);
      this.orientationCible.multiply(this.rotationFigure);
    }
  }

  /** Descente du corps : genou à terre, roulade groupée, rebond des foulées. */
  private abaissement(j: Joueur): number {
    if (this.reception === 'genou') {
      const t = this.receptionT / DUREE_RECEPTION.genou;
      return 0.42 * (t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3);
    }
    if (this.reception === 'roulade') return 0.3;
    if (j.etat === 'sol') {
      const vh = Math.hypot(j.vitesse.x, j.vitesse.z);
      if (vh > 0.6) return (vh > PHYSIQUE.vitesseMarche + 2 ? 0.07 : 0.04) * Math.abs(Math.sin(this.phaseCourse));
      return 0;
    }
    return 0;
  }

  private poseCible(j: Joueur, temps: number): Pose {
    const p = poseNeutre();
    const vh = Math.hypot(j.vitesse.x, j.vitesse.z);
    switch (j.etat) {
      case 'sol': {
        if (this.reception === 'genou') {
          // Réception en force : genou droit au sol, main à plat, l'autre bras en arrière.
          p.bassin = [0.15, 0.25, 0];
          p.torse = [0.55, 0.15, 0];
          p.tete = [-0.55, -0.2, 0];
          p.hancheG = [-1.55, 0, 0.3];
          p.genouG = [1.95, 0, 0];
          p.hancheD = [0.35, 0, -0.12];
          p.genouD = [2.3, 0, 0];
          p.epauleD = [-0.55, 0, -0.3];
          p.coudeD = [-0.1, 0, 0];
          p.epauleG = [0.95, 0, 1.0];
          p.coudeG = [-0.35, 0, 0];
          break;
        }
        if (this.reception === 'roulade') {
          Object.assign(p, poseGroupee());
          break;
        }
        if (vh < 0.6) {
          // Au repos : respiration, report du poids d'une jambe sur l'autre, regard qui balaie.
          const r = Math.sin(temps * 2) * 0.03;
          const poids = Math.sin(temps * 0.55);
          const regard = Math.sin(temps * 0.31) * Math.sin(temps * 0.17);
          p.bassin = [0, 0, poids * 0.06];
          p.torse = [0.05 + r, -regard * 0.12, -poids * 0.05];
          p.tete = [-r * 0.6, regard * 0.5, 0];
          p.epauleG = [0.05 + r, 0, 0.14 + poids * 0.03];
          p.epauleD = [0.05 + r, 0, -0.14 + poids * 0.03];
          p.coudeG = [-0.3, 0, 0];
          p.coudeD = [-0.3, 0, 0];
          p.hancheG = [0, 0, 0.04 - poids * 0.06];
          p.hancheD = [0, 0, -0.04 - poids * 0.06];
          p.genouG = [0.06 + Math.max(0, poids) * 0.3, 0, 0];
          p.genouD = [0.06 + Math.max(0, -poids) * 0.3, 0, 0];
          break;
        }
        const sprint = vh > PHYSIQUE.vitesseMarche + 2;
        const amp = sprint ? 1.15 : 0.75;
        const s = Math.sin(this.phaseCourse);
        const c = Math.cos(this.phaseCourse);
        // Hanches et épaules se tordent en sens contraire ; la tête reste dans l'axe.
        p.bassin = [0, -s * 0.18, 0];
        p.torse = [sprint ? 0.45 : 0.15, s * 0.3, 0];
        p.tete = [sprint ? -0.35 : -0.1, -s * 0.12, 0];
        p.hancheG = [-s * amp, 0, 0.03];
        p.hancheD = [s * amp, 0, -0.03];
        p.genouG = [0.3 + Math.max(0, c) * 1.5 * amp, 0, 0];
        p.genouD = [0.3 + Math.max(0, -c) * 1.5 * amp, 0, 0];
        if (sprint) {
          // Bras en arrière, façon parkour.
          p.epauleG = [1.0 + s * 0.2, 0, 0.35];
          p.epauleD = [1.0 - s * 0.2, 0, -0.35];
          p.coudeG = [-0.4, 0, 0];
          p.coudeD = [-0.4, 0, 0];
        } else {
          p.epauleG = [s * 0.9, 0, 0.12];
          p.epauleD = [-s * 0.9, 0, -0.12];
          p.coudeG = [-1.0 - Math.max(0, -s) * 0.5, 0, 0];
          p.coudeD = [-1.0 - Math.max(0, s) * 0.5, 0, 0];
        }
        break;
      }
      case 'perche': {
        // Accroupi sur l'arête, le regard qui guette la rue.
        const guet = Math.sin(temps * 0.45);
        p.bassin = [0.2, 0, 0];
        p.torse = [0.75 + Math.sin(temps * 2) * 0.03, guet * 0.1, 0];
        p.tete = [-0.5, guet * 0.55, 0];
        p.hancheG = [-2.1, 0, 0.35];
        p.hancheD = [-2.1, 0, -0.35];
        p.genouG = [2.5, 0, 0];
        p.genouD = [2.5, 0, 0];
        p.epauleG = [-0.9, 0, 0.15];
        p.epauleD = [-0.9, 0, -0.15];
        p.coudeG = [-0.5, 0, 0];
        p.coudeD = [-0.5, 0, 0];
        break;
      }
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
        const cote = j.main === -1 ? -1 : 1; // +1 : la main gauche tient
        const ciseaux = Math.sin(temps * 5) * 0.18 * (1 - repli);
        p.torse = [-0.15 + repli * 0.4, cote * 0.22, -cote * 0.08];
        p.tete = [-0.25 - repli * 0.2, -cote * 0.2, 0];
        if (repli > 0.5) {
          // En remontée, le bras libre se tend déjà vers le prochain point d'accroche.
          const libre: Angles = [-1.4 - repli * 0.5, 0, -cote * 0.45];
          if (cote === 1) p.epauleD = libre;
          else p.epauleG = [libre[0], 0, -libre[2]];
        }
        p.hancheG = [THREE.MathUtils.lerp(0.35, -1.5, repli) + ciseaux, 0, 0.12];
        p.hancheD = [THREE.MathUtils.lerp(0.15, -1.2, repli) - ciseaux, 0, -0.12];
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
      case 'planeur': {
        const vent = Math.sin(temps * 11) * 0.05;
        p.epauleG = [0.1, 0, 1.55 + vent];
        p.epauleD = [0.1, 0, -1.55 + vent];
        p.coudeG = [-0.1, 0, 0];
        p.coudeD = [-0.1, 0, 0];
        p.hancheG = [0.1, 0, 0.3];
        p.hancheD = [0.1, 0, -0.3];
        p.genouG = [0.25 + vent, 0, 0];
        p.genouD = [0.25 - vent, 0, 0];
        p.tete = [-0.9, 0, 0];
        break;
      }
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
        if (this.figure) {
          const t = this.figureT / DUREE_FIGURE[this.figure];
          const ouvert = t < 0.12 || t > 0.86; // on se groupe, puis on s'ouvre avant la fin
          if (this.figure === 'salto' && !ouvert) Object.assign(p, poseGroupee());
          else if (this.figure === 'vrille' && !ouvert) {
            // Gainé, bras croisés sur la poitrine, une jambe repliée.
            p.epauleG = [-0.4, 0, -0.55];
            p.epauleD = [-0.4, 0, 0.55];
            p.coudeG = [-2.2, 0, 0];
            p.coudeD = [-2.2, 0, 0];
            p.hancheG = [-0.6, 0, 0.05];
            p.genouG = [1.4, 0, 0];
            p.tete = [-0.2, 0, 0];
          } else if (this.figure === 'toupie' && !ouvert) {
            // Bras en croix, une jambe groupée.
            p.epauleG = [0, 0, 1.4];
            p.epauleD = [0, 0, -1.4];
            p.coudeG = [-0.2, 0, 0];
            p.coudeD = [-0.2, 0, 0];
            p.hancheG = [-1.5, 0, 0.2];
            p.genouG = [2.2, 0, 0];
            p.hancheD = [-0.2, 0, -0.1];
            p.genouD = [0.5, 0, 0];
          } else {
            // Ouverture : bras et jambes écartés, comme une signature.
            p.epauleG = [-0.3, 0, 1.9];
            p.epauleD = [0.3, 0, -1.6];
            p.coudeG = [-0.3, 0, 0];
            p.coudeD = [-0.6, 0, 0];
            p.hancheG = [-1.1, 0, 0.3];
            p.genouG = [1.5, 0, 0];
            p.hancheD = [0.35, 0, -0.2];
            p.genouD = [0.6, 0, 0];
          }
          break;
        }
        if (j.plonge) {
          // Plongeon : bras collés en arrière, jambes serrées, tête vers la cible.
          const vibre = Math.sin(temps * 17) * 0.04;
          p.epauleG = [0.35 + vibre, 0, 0.32];
          p.epauleD = [0.35 - vibre, 0, -0.32];
          p.coudeG = [-0.15, 0, 0];
          p.coudeD = [-0.15, 0, 0];
          p.hancheG = [0.05, 0, 0.04];
          p.hancheD = [0.05, 0, -0.04];
          p.genouG = [0.15 + vibre, 0, 0];
          p.genouD = [0.25 - vibre, 0, 0];
          p.tete = [-0.75, 0, 0];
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

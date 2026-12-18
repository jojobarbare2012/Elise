// Le personnage : un squelette de 14 os. À chaque image on calcule une pose cible
// (poses.ts), on y ajoute le regard et la visée du bras qui tient le fil, puis chaque os
// rejoint sa cible par un ressort amorti (ressorts.ts) : mouvement continu, membres qui
// partent après le corps et dépassent un peu avant de se poser. Le corps entier s'oriente
// lui aussi par un ressort, penché dans les virages et les accélérations, et ses pieds
// restent posés au sol (le bassin descend quand les jambes plient). Il porte le modèle 3D
// du héros (peau sur le squelette, voir heros-modele.ts) ou une tenue dessinée (tenues.ts).

import * as THREE from 'three';
import { ANIMATION, PHYSIQUE, RENDU } from '../config';
import { materiauToon } from '../rendu/materiaux';
import { chargerHeros, herosCharge, type HerosModele } from './heros-modele';
import type { EtatJoueur, Joueur } from './joueur';
import {
  ARTICULATIONS,
  frequenceFoulee,
  hauteurFoulee,
  lisse,
  poseCible,
  poseNeutre,
  type ContextePose,
  type Figure,
  type Reception,
} from './poses';
import { RessortRotation, Ressort1D, borner } from './ressorts';
import { TENUES, fabriqueMateriaux, type Articulation, type Cote, type Habilleur, type Tenue } from './tenues';

const HAUT = new THREE.Vector3(0, 1, 0);
const IDENTITE = new THREE.Quaternion();

const FIGURES: Figure[] = ['salto', 'vrille', 'toupie'];
const DUREE_FIGURE: Record<Figure, number> = { salto: 0.62, vrille: 0.55, toupie: 0.5 };
const DUREE_RECEPTION: Record<Reception, number> = { genou: 0.7, roulade: 0.42 };
const AXE_X = new THREE.Vector3(1, 0, 0);
const AXE_Y = new THREE.Vector3(0, 1, 0);
const AXE_Z = new THREE.Vector3(0, 0, 1);

/** Accélère puis freine (rotation des figures). */
const lisseCos = (t: number) => (t >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * t));

/**
 * Ressort de chaque os : fréquence (Hz) et amortissement. Le tronc est ferme, les bras
 * plus souples (ils traînent et rebondissent un peu), la tête entre les deux.
 */
const RESSORTS: Record<Articulation, [number, number]> = {
  bassin: [9, 0.8],
  torse: [8.5, 0.75],
  poitrine: [7.5, 0.7],
  tete: [6.5, 0.75],
  epauleG: [7.5, 0.68],
  coudeG: [7, 0.62],
  epauleD: [7.5, 0.68],
  coudeD: [7, 0.62],
  hancheG: [9.5, 0.75],
  genouG: [9.5, 0.7],
  chevilleG: [8.5, 0.7],
  hancheD: [9.5, 0.75],
  genouD: [9.5, 0.7],
  chevilleD: [8.5, 0.7],
};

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

  // Animation
  private readonly pose = poseNeutre();
  private readonly cibles = {} as Record<Articulation, THREE.Quaternion>;
  private readonly ressorts = {} as Record<Articulation, RessortRotation>;
  private readonly orientation = new RessortRotation(ANIMATION.frequenceOrientation, ANIMATION.amortissementOrientation);
  private readonly orientationCible = new THREE.Quaternion();
  /** Descente du corps (pieds au sol), amorti des jambes, écrasement et étirement. */
  private readonly hauteur = new Ressort1D(9, 0.9);
  private readonly flexion = new Ressort1D(4, 0.45);
  private readonly etirement = new Ressort1D(5, 0.35);
  /** Pendant la roulade : décalage vertical qui garde le corps qui tourne au contact du sol. */
  private readonly contactRoulade = new Ressort1D(14, 0.9);
  private compensation = 0;
  private premier = true;
  private cumul = 0;
  private phase = 0;
  private etatPrecedent: EtatJoueur = 'air';
  private tempsTransition = 10;
  private envol = 0;
  private meneuse = 1;
  private brasFil = 0;
  private readonly vitessePrecedente = new THREE.Vector3();
  /** Accélération lissée (monde) et vitesse de lacet lissée (rad/s, positive à gauche). */
  private readonly accel = new THREE.Vector3();
  private capPrecedent = 0;
  private lacet = 0;
  /** Pied : du centre de la cheville à la semelle, et longueur vers les orteils. */
  private semelle = 0.07;
  private orteils = 0.15;
  private readonly contexte: ContextePose = {
    temps: 0,
    etat: 'air',
    plonge: false,
    vitesse: 0,
    vitesseH: 0,
    vitesseY: 0,
    pente: 0,
    phase: 0,
    tenant: 1,
    lacet: 0,
    flexion: 0,
    envol: 0,
    meneuse: 1,
    figure: null,
    avanceeFigure: 0,
    reception: null,
    avanceeReception: 0,
    vitesseMur: 0,
  };

  // Figures en l'air (au lâcher du fil) et réceptions (genou à terre, roulade).
  private figure: Figure | null = null;
  private figureT = 0;
  private sensFigure = 1;
  private nbFigures = 0;
  private horloge = 0;
  private derniereFigure = -10;
  private reception: Reception | null = null;
  private receptionT = 0;
  private readonly rotationFigure = new THREE.Quaternion();

  // Calculs (sans allocation à chaque image)
  private readonly m = new THREE.Matrix4();
  private readonly euler = new THREE.Euler();
  private readonly qParent = new THREE.Quaternion();
  private readonly qInverse = new THREE.Quaternion();
  private readonly qMonde = new THREE.Quaternion();
  private readonly qCorrection = new THREE.Quaternion();
  private readonly axeU = new THREE.Vector3();
  private readonly axeF = new THREE.Vector3();
  private readonly vn = new THREE.Vector3();
  private readonly aH = new THREE.Vector3();
  private readonly regard = new THREE.Vector3();
  private readonly t1 = new THREE.Vector3();
  private readonly t2 = new THREE.Vector3();
  private readonly t3 = new THREE.Vector3();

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
      this.cibles[nom] = new THREE.Quaternion();
      const [f, a] = RESSORTS[nom];
      this.ressorts[nom] = new RessortRotation(f, a);
      return g;
    };

    // Le centre physique est à 0 ; les pieds touchent le sol à -rayon.
    this.racine.add(this.corps);
    const bassin = groupe('bassin', this.corps, 0, 0.4, 0);
    const torse = groupe('torse', bassin, 0, 0.06, 0);
    const poitrine = groupe('poitrine', torse, 0, 0.22, 0);
    groupe('tete', poitrine, 0, 0.34, 0);
    for (const cote of [1, -1]) {
      const g = cote === 1;
      const epaule = groupe(g ? 'epauleG' : 'epauleD', poitrine, 0.21 * cote, 0.22, 0);
      const coude = groupe(g ? 'coudeG' : 'coudeD', epaule, 0, -0.3, 0);
      const main = g ? this.mainG : this.mainD;
      main.position.y = -0.32;
      coude.add(main);
      const hanche = groupe(g ? 'hancheG' : 'hancheD', bassin, 0.1 * cote, -0.06, 0);
      const genou = groupe(g ? 'genouG' : 'genouD', hanche, 0, -0.42, 0);
      const cheville = groupe(g ? 'chevilleG' : 'chevilleD', genou, 0, -0.4, 0);
      this.cotes.push({ cote, epaule, coude, hanche, genou, cheville });
    }

    this.attacheEcharpe.position.set(0, 0.31, -0.09);
    poitrine.add(this.attacheEcharpe);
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
    this.attacheEcharpe.position.set(0, this.os.tete.position.y - 0.03, -0.09);
    const r = modele?.rig.reperes;
    this.semelle = r ? r.chevilleY - r.piedY : 0.07;
    this.orteils = r ? 0.16 : 0.15;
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
    for (const a of ARTICULATIONS) this.os[a].quaternion.copy(this.ressorts[a].q);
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
        // Le haut du torse suit la poitrine, les pieds suivent les chevilles.
        let support = parent;
        const p = new THREE.Vector3(pos[0], pos[1], pos[2]);
        if (parent === this.os.torse && p.y >= this.os.poitrine.position.y - 0.02) {
          support = this.os.poitrine;
          p.sub(this.os.poitrine.position);
        }
        for (const c of this.cotes) {
          if (parent === c.genou && p.y <= c.cheville.position.y + 0.03) {
            support = c.cheville;
            p.sub(c.cheville.position);
          }
        }
        const maillage = new THREE.Mesh(geo, mat);
        maillage.position.copy(p);
        if (rot) maillage.rotation.set(rot[0], rot[1], rot[2]);
        if (echelle) maillage.scale.set(echelle[0], echelle[1], echelle[2]);
        maillage.castShadow = true;
        support.add(maillage);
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
    poser(new THREE.CapsuleGeometry(0.15, 0.1, 4, 10), mat(c.torse), os.torse, [0, 0.12, 0], undefined, [1.1, 1, 0.76]);
    poser(new THREE.CapsuleGeometry(0.165, 0.2, 4, 10), mat(c.torse), os.torse, [0, 0.33, 0], undefined, [1.12, 1, 0.78]);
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

  /** Accroche d'un fil : le corps s'étire, le bras part vers le point d'accroche. */
  etirer() {
    this.etirement.v += 3.2;
    this.brasFil = 0.2;
  }

  /** Lâcher du fil : une figure si l'élan s'y prête (lâcher parfait, ou grande vitesse). */
  lacher(j: Joueur, parfait: boolean) {
    const v = j.vitesse.length();
    // Pas une figure à chaque lâcher : elles restent un moment fort.
    if (v < 14 || (!parfait && v < 24) || this.horloge - this.derniereFigure < 1.8) return;
    this.derniereFigure = this.horloge;
    this.absorberRotation();
    this.figure = FIGURES[this.nbFigures % FIGURES.length];
    this.sensFigure = this.nbFigures % 2 === 0 ? 1 : -1;
    this.figureT = 0;
    this.nbFigures++;
  }

  /** Réception : toujours un amorti ; genou à terre après une chute rude, roulade si l'on arrive lancé. */
  atterrir(j: Joueur, vitesse: number) {
    const vh = Math.hypot(j.vitesse.x, j.vitesse.z);
    this.etirement.v -= Math.min(2.6, vitesse * 0.09);
    let reception: Reception | null = null;
    if (vitesse > 22) reception = vh > 10 ? 'roulade' : 'genou';
    else if (vitesse > 14 && vh > 12) reception = 'roulade';
    if (!reception) {
      this.flexion.v += Math.min(24, vitesse * 1.1);
      return;
    }
    this.absorberRotation();
    this.figure = null;
    this.reception = reception;
    this.receptionT = 0;
  }

  mettreAJour(dtBrut: number, position: THREE.Vector3, j: Joueur, temps: number) {
    const dt = THREE.MathUtils.clamp(dtBrut, 1e-4, 0.1);
    this.horloge += dt;
    const v = j.vitesse;
    const vh = Math.hypot(v.x, v.z);
    this.suivreEtat(j, dt);
    this.mesurerMouvement(j, dt, vh);

    if (this.figure) {
      this.figureT += dt;
      if (j.etat !== 'air' || j.plonge) {
        this.absorberRotation();
        this.figure = null;
      } else if (this.figureT > DUREE_FIGURE[this.figure]) this.figure = null;
    }
    if (this.reception) {
      this.receptionT += dt;
      const fin = DUREE_RECEPTION[this.reception] * (this.reception === 'genou' && vh > 4 ? 0.5 : 1);
      if (j.etat !== 'sol') {
        this.absorberRotation();
        this.reception = null;
      } else if (this.receptionT > fin) this.reception = null;
    }

    // Foulée (au sol, et au mur où l'on court aussi).
    if (j.etat === 'sol') this.phase += dt * frequenceFoulee(vh);
    else if (j.etat === 'mur') this.phase += dt * frequenceFoulee(Math.max(9, v.length())) * lisse(0.6, 3, v.length());
    this.phase -= Math.floor(this.phase);

    // 1. Le corps entier : orientation (ressort), figures, écrasement et étirement.
    this.calculerOrientation(j, vh);
    if (this.premier) this.orientation.placer(this.orientationCible);
    else this.orientation.suivre(this.orientationCible, dt, (j.etat === 'balancement' ? 1.3 : 1) * this.souplesseTransition());
    this.calculerRotationFigure(j);
    this.racine.quaternion.copy(this.orientation.q).multiply(this.rotationFigure);
    this.racine.position.copy(position);
    if (this.reception === 'roulade') {
      // La roulade tourne autour du corps groupé, pas autour du centre physique.
      const pivot = this.t1.set(0, this.hauteur.x + 0.35, 0);
      const decalage = this.t2.copy(pivot).applyQuaternion(this.rotationFigure).sub(pivot).applyQuaternion(this.orientation.q);
      this.racine.position.sub(decalage);
    }
    const auSol = j.etat === 'sol' || j.etat === 'perche';
    const s = THREE.MathUtils.clamp(this.etirement.suivre(0, dt), -0.16, 0.2);
    const sxz = 1 / Math.sqrt(1 + s);
    this.corps.scale.set(sxz, 1 + s, sxz);
    this.compensation = auSol ? PHYSIQUE.rayonJoueur * s : 0; // pieds au sol malgré l'écrasement
    this.corps.position.y = this.hauteur.x + this.compensation;
    this.racine.updateMatrixWorld(true);

    // 2. La pose cible, puis le regard et la visée (qui dépendent du corps dans le monde).
    poseCible(this.pose, this.remplirContexte(j, temps, vh));
    for (const a of ARTICULATIONS) {
      const p = this.pose[a];
      this.cibles[a].setFromEuler(this.euler.set(p[0], p[1], p[2]));
    }
    const pointFil = j.ancrageVisuel ?? j.ancrage;
    if (j.etat === 'balancement' && pointFil) this.viser(j.main === -1 ? 'epauleD' : 'epauleG', pointFil, 1);
    else if (j.etat === 'zip' && j.cibleZip) {
      this.viser('epauleG', j.cibleZip, 0.9);
      this.viser('epauleD', j.cibleZip, 0.9);
    }
    this.regarder(j, temps, vh);

    // 3. Les ressorts : chaque os rejoint sa cible.
    // Figures et réceptions doivent claquer : pas d'assouplissement de transition pour elles.
    const souple = this.figure || this.reception ? 1 : this.souplesseTransition();
    const raideur = this.raideurEtat(j, vh) * souple * ANIMATION.souplesse;
    const brasTenant: Articulation = j.main === -1 ? 'epauleD' : 'epauleG';
    for (const a of ARTICULATIONS) {
      if (this.premier) this.ressorts[a].placer(this.cibles[a]);
      else this.ressorts[a].suivre(this.cibles[a], dt, a === brasTenant && this.brasFil > 0 ? raideur * 2.2 : raideur);
    }
    // Option « en deux » : les membres ne changent qu'à 12 i/s (le corps reste fluide).
    const pas = RENDU.imagesParSecondePersonnage > 0 ? 1 / RENDU.imagesParSecondePersonnage : 0;
    this.cumul += dt;
    if (pas === 0 || this.cumul >= pas || this.premier) {
      this.cumul = pas > 0 ? this.cumul % pas : 0;
      for (const a of ARTICULATIONS) this.os[a].quaternion.copy(this.ressorts[a].q);
    }
    this.racine.updateMatrixWorld(true);

    // 4. Les pieds au sol : le bassin descend quand les jambes plient.
    this.majHauteur(j, dt, vh);
    this.corps.position.y = this.hauteur.x + this.compensation;
    this.racine.updateMatrixWorld(true);
    // Roulade : le dos, puis les épaules, puis les pieds touchent le sol à tour de rôle.
    if (this.reception === 'roulade' || Math.abs(this.contactRoulade.x) > 0.002) {
      // (mesuré sans le décalage : la racine vient d'être replacée sur la position physique)
      const ecart = this.reception === 'roulade' ? position.y - PHYSIQUE.rayonJoueur - this.pointBasCorps() : 0;
      this.contactRoulade.suivre(ecart, dt);
      this.racine.position.y += this.contactRoulade.x;
      this.racine.updateMatrixWorld(true);
    }

    this.majAiles(j.etat === 'planeur');
    this.majEcharpe(dt, temps);
    this.premier = false;
  }

  // ---------------------------------------------------------------- Mouvement du corps

  private suivreEtat(j: Joueur, dt: number) {
    if (j.etat !== this.etatPrecedent) {
      if (this.etatPrecedent === 'sol' && j.etat === 'air' && j.vitesse.y > 3) {
        // Saut : impulsion, jambe meneuse alternée.
        this.envol = 1;
        this.meneuse = -this.meneuse;
        this.etirement.v += 2.2;
      }
      if (j.etat === 'perche' && this.etatPrecedent !== 'perche') this.flexion.v += 9;
      this.etatPrecedent = j.etat;
      this.tempsTransition = 0;
    }
    this.tempsTransition += dt;
    this.envol = Math.max(0, this.envol - dt * 2.2);
    this.brasFil = Math.max(0, this.brasFil - dt);
    this.flexion.suivre(0, dt);
  }

  /** Accélération et lacet lissés : de quoi se pencher dans les virages. */
  private mesurerMouvement(j: Joueur, dt: number, vh: number) {
    const a = this.t1.subVectors(j.vitesse, this.vitessePrecedente).divideScalar(dt);
    if (this.premier) a.set(0, 0, 0);
    if (a.lengthSq() > 6400) a.setLength(80);
    this.accel.lerp(a, Math.min(1, dt * 7));
    this.vitessePrecedente.copy(j.vitesse);
    const cap = vh > 1 ? Math.atan2(j.vitesse.x, j.vitesse.z) : Math.atan2(j.orientation.x, j.orientation.z);
    let d = cap - this.capPrecedent;
    d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
    this.capPrecedent = cap;
    const lacet = this.premier ? 0 : THREE.MathUtils.clamp(d / dt, -6, 6);
    this.lacet += (lacet - this.lacet) * Math.min(1, dt * 6);
  }

  /** Juste après un changement d'état, les ressorts s'assouplissent : la transition se fond. */
  private souplesseTransition(): number {
    return THREE.MathUtils.lerp(0.55, 1, lisse(0, ANIMATION.transition, this.tempsTransition));
  }

  private raideurEtat(j: Joueur, vh: number): number {
    if (this.reception === 'roulade') return 2;
    if (this.figure || this.reception) return 1.5;
    if (j.etat === 'sol') return THREE.MathUtils.lerp(1, 1.5, lisse(0.5, 3, vh));
    if (j.etat === 'mur') return 1.4;
    return 1;
  }

  /** Une figure ou une roulade interrompue : sa rotation passe au ressort, qui la défait en douceur. */
  private absorberRotation() {
    if (this.rotationFigure.w > 0.99999) return;
    this.orientation.q.multiply(this.rotationFigure).normalize();
    this.rotationFigure.identity();
  }

  private calculerRotationFigure(j: Joueur) {
    if (this.figure && j.etat === 'air') {
      const e = lisseCos(this.figureT / DUREE_FIGURE[this.figure]);
      const axe = this.figure === 'salto' ? AXE_X : this.figure === 'vrille' ? AXE_Z : AXE_Y;
      const sens = this.figure === 'salto' ? 1 : this.sensFigure;
      this.rotationFigure.setFromAxisAngle(axe, sens * e * Math.PI * 2);
    } else if (this.reception === 'roulade' && j.etat === 'sol') {
      const e = lisseCos(this.receptionT / DUREE_RECEPTION.roulade);
      this.rotationFigure.setFromAxisAngle(AXE_X, e * Math.PI * 2);
    } else this.rotationFigure.identity();
  }

  private calculerOrientation(j: Joueur, vh: number) {
    const U = this.axeU.set(0, 1, 0);
    const F = this.axeF.copy(j.orientation);
    const v = j.vitesse;
    const vn = this.vn.copy(v.lengthSq() > 0.25 ? v : j.orientation).normalize();
    const aH = this.aH.set(this.accel.x, 0, this.accel.z);
    switch (j.etat) {
      case 'sol': {
        // On se penche dans les virages (force centripète) et dans les élans et freinages.
        const incl = aH.multiplyScalar(ANIMATION.inclinaisonSol);
        if (incl.length() > ANIMATION.inclinaisonMax) incl.setLength(ANIMATION.inclinaisonMax);
        if (!this.reception) U.add(incl).normalize();
        break;
      }
      case 'balancement':
        // Le corps pend dans l'axe du fil, mais se redresse quand le fil part loin devant
        // (sinon on volerait à plat) : le bras tendu rattrape l'écart.
        if (j.ancrage) U.copy(j.ancrage).sub(j.position).normalize().addScaledVector(HAUT, ANIMATION.redressementFil).normalize();
        F.copy(vn);
        break;
      case 'mur':
        U.copy(j.normaleMur);
        F.copy(v.lengthSq() > 1 ? vn : HAUT);
        break;
      case 'planeur':
        // Ventre vers le sol, incliné dans les virages.
        U.copy(vn);
        F.set(0, -1, 0).addScaledVector(aH, 0.035);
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
          // Penché dans le sens de la chute ; couché dans le sens du vol quand on file vite.
          const elan = lisse(14, 28, vh) * ANIMATION.penteElan;
          const horizontale = this.t1.set(vn.x, 0, vn.z);
          U.addScaledVector(vn, -0.25 * Math.max(0, -vn.y)).addScaledVector(horizontale, elan).addScaledVector(aH, 0.01).normalize();
          F.copy(horizontale);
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
    const X = this.t2.crossVectors(U, F);
    this.m.makeBasis(X, U, F);
    this.orientationCible.setFromRotationMatrix(this.m);
  }

  private remplirContexte(j: Joueur, temps: number, vh: number): ContextePose {
    const c = this.contexte;
    const v = j.vitesse;
    c.temps = temps;
    c.etat = j.etat;
    c.plonge = j.plonge;
    c.vitesse = v.length();
    c.vitesseH = vh;
    c.vitesseY = v.y;
    c.pente = v.y / Math.max(1, c.vitesse);
    c.phase = this.phase;
    c.tenant = j.main === -1 ? -1 : 1;
    c.lacet = this.lacet;
    c.flexion = THREE.MathUtils.clamp(this.flexion.x, 0, 0.75);
    c.envol = lisse(0, 1, this.envol);
    c.meneuse = this.meneuse;
    c.figure = this.figure;
    c.avanceeFigure = this.figure ? Math.min(1, this.figureT / DUREE_FIGURE[this.figure]) : 0;
    c.reception = this.reception;
    c.avanceeReception = this.reception ? Math.min(1, this.receptionT / DUREE_RECEPTION[this.reception]) : 0;
    c.vitesseMur = j.etat === 'mur' ? c.vitesse : 0;
    return c;
  }

  // ---------------------------------------------------------------- Regard et visée

  /** Tourne la cible d'un os pour que son axe (bras : -y, tête : +z) vise une direction du monde. */
  private corriger(nom: Articulation, axeLocal: THREE.Vector3, voulue: THREE.Vector3, angleMax: number, poids: number) {
    (this.os[nom].parent as THREE.Object3D).getWorldQuaternion(this.qParent);
    this.qMonde.copy(this.qParent).multiply(this.cibles[nom]);
    const actuelle = this.t3.copy(axeLocal).applyQuaternion(this.qMonde);
    this.qCorrection.setFromUnitVectors(actuelle, voulue);
    borner(this.qCorrection, angleMax);
    if (poids < 1) this.qCorrection.slerp(IDENTITE, 1 - poids);
    // locale = parent⁻¹ · correction · parent · locale
    this.qInverse.copy(this.qParent).invert();
    this.cibles[nom].premultiply(this.qParent).premultiply(this.qCorrection).premultiply(this.qInverse);
  }

  /** Le bras pointe vers un point du monde (le point d'accroche du fil, la cible du zip). */
  private viser(nom: 'epauleG' | 'epauleD', point: THREE.Vector3, poids: number) {
    const depart = this.os[nom].getWorldPosition(this.t1);
    const voulue = this.t2.subVectors(point, depart);
    if (voulue.lengthSq() < 1e-4) return;
    this.corriger(nom, this.t1.set(0, -1, 0), voulue.normalize(), 1.4, poids);
  }

  /** La tête regarde où l'on va (ou balaie le paysage), dans la limite de la nuque. */
  private regarder(j: Joueur, temps: number, vh: number) {
    if (this.figure || this.reception === 'roulade') return;
    const d = this.directionRegard(j, temps, vh);
    this.corriger('tete', this.t1.set(0, 0, 1), d, ANIMATION.regardMax, ANIMATION.regard);
  }

  private directionRegard(j: Joueur, temps: number, vh: number): THREE.Vector3 {
    const d = this.regard;
    const v = j.vitesse;
    switch (j.etat) {
      case 'sol':
        if (this.reception === 'genou') d.copy(j.orientation).setY(0.2);
        else if (vh > 1) {
          // Devant soi, en anticipant le virage.
          d.set(v.x, 0, v.z).normalize().applyAxisAngle(HAUT, THREE.MathUtils.clamp(this.lacet * 0.3, -0.6, 0.6));
          d.y = -0.12;
        } else {
          // Au repos, le regard balaie lentement les alentours.
          const balayage = Math.sin(temps * 0.31) * Math.sin(temps * 0.17) * 1.1 + Math.sin(temps * 0.07) * 0.2;
          d.copy(j.orientation).setY(0).normalize().applyAxisAngle(HAUT, balayage);
          d.y = -0.04 + Math.sin(temps * 0.23) * 0.08;
        }
        break;
      case 'perche':
        d.copy(j.orientation).setY(0).normalize().applyAxisAngle(HAUT, Math.sin(temps * 0.29) * 0.8);
        d.y = -0.55;
        break;
      case 'balancement':
        d.copy(v).normalize();
        d.y += 0.3;
        break;
      case 'mur':
        d.copy(v.lengthSq() > 1 ? v : HAUT).normalize().addScaledVector(j.normaleMur, 0.25);
        break;
      case 'zip':
        if (j.cibleZip) d.subVectors(j.cibleZip, j.position);
        else d.copy(v);
        break;
      default:
        d.copy(v.lengthSq() > 1 ? v : j.orientation);
        if (j.etat === 'air' && !j.plonge) d.y *= 0.5;
        break;
    }
    if (d.lengthSq() < 1e-6) d.copy(j.orientation);
    if (d.lengthSq() < 1e-6) d.set(0, 0, 1);
    return d.normalize();
  }

  // ---------------------------------------------------------------- Appuis au sol

  /** Le point le plus bas des pieds (talon, orteils) et des genoux, dans le monde. */
  private pointBas(): number {
    let bas = Infinity;
    for (const { genou, cheville } of this.cotes) {
      bas = Math.min(bas, cheville.localToWorld(this.t1.set(0, -this.semelle, -0.05)).y);
      bas = Math.min(bas, cheville.localToWorld(this.t1.set(0, -this.semelle * 0.8, this.orteils)).y);
      bas = Math.min(bas, genou.getWorldPosition(this.t1).y - 0.06);
    }
    return bas;
  }

  /** Le point le plus bas de tout le corps (tête, dos, bassin, membres), pour la roulade. */
  private pointBasCorps(): number {
    let bas = this.pointBas();
    const rayons: [Articulation, number, number][] = [
      ['tete', 0.12, 0.13],
      ['poitrine', 0.12, 0.16],
      ['torse', 0, 0.14],
      ['bassin', 0, 0.13],
      ['coudeG', 0, 0.05],
      ['coudeD', 0, 0.05],
    ];
    for (const [nom, haut, rayon] of rayons) bas = Math.min(bas, this.os[nom].localToWorld(this.t1.set(0, haut, 0)).y - rayon);
    for (const main of [this.mainG, this.mainD]) bas = Math.min(bas, main.getWorldPosition(this.t1).y - 0.04);
    return bas;
  }

  private majHauteur(j: Joueur, dt: number, vh: number) {
    let cible = 0;
    if (j.etat === 'sol' || j.etat === 'perche') {
      // À l'arrêt, accroupi ou à genoux : le point le plus bas touche le sol. En course,
      // le rebond de la foulée (les pieds ne sont pas posés en permanence).
      let appui = j.etat === 'perche' || this.reception === 'genou' ? 1 : 1 - lisse(0.6, 2.5, vh);
      let libre = hauteurFoulee(this.phase, vh) * lisse(0.25, 1.2, vh) - THREE.MathUtils.clamp(this.flexion.x, 0, 0.75) * 0.32;
      if (this.reception === 'roulade') {
        libre = -0.4;
        appui = 0;
      }
      let pose = libre;
      if (appui > 0) {
        const solY = this.racine.position.y - PHYSIQUE.rayonJoueur - (j.etat === 'perche' ? 0.05 : 0);
        pose = THREE.MathUtils.clamp(this.hauteur.x - (this.pointBas() - solY), -0.75, 0.06);
      }
      cible = THREE.MathUtils.lerp(libre, pose, appui);
    } else if (j.etat === 'mur') cible = -0.08;
    if (this.premier) this.hauteur.x = cible;
    this.hauteur.suivre(cible, dt);
  }

  // ---------------------------------------------------------------- Ailes et écharpe

  private majAiles(visibles: boolean) {
    const a = this.t1;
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

    // Segments placés dans le repère de l'avatar.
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
}

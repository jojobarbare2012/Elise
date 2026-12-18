// Le héros : machine à états et physique de déplacement.
// Aucun rendu ici : ce module tourne aussi dans Node pour les simulations.

import { Vector3 } from 'three';
import { PHYSIQUE } from '../config';
import type { Boite } from '../monde/ville';
import type { Contact, MondePhysique } from '../monde/collision';
import { chercherAncrage } from './ancrages';

export type EtatJoueur = 'sol' | 'air' | 'balancement' | 'mur' | 'zip' | 'perche' | 'planeur';

/** Intentions du joueur pour un pas de simulation (déjà exprimées dans le monde). */
export interface Commandes {
  /** Direction souhaitée dans le plan horizontal, longueur 0..1 (relative à la caméra). */
  direction: Vector3;
  /** Stick gauche brut : x = droite, y = avant. */
  stickX: number;
  stickY: number;
  balancer: boolean; // gâchette droite maintenue
  saut: boolean; // appui (front montant)
  sautMaintenu: boolean;
  propulsion: boolean; // appui
  perche: boolean; // appui
  plongeon: boolean; // maintenu
  planeur: boolean; // appui
  /** Direction de visée de la caméra (normalisée). */
  vue: Vector3;
  /** Cible de perche actuellement visée (calculée hors de la physique). */
  cibleperche: Vector3 | null;
}

export type Evenement =
  | { type: 'accroche'; point: Vector3; main: number }
  | { type: 'lacher'; parfait: boolean; saut: boolean }
  | { type: 'propulsion'; point: Vector3 }
  | { type: 'zip'; point: Vector3 }
  | { type: 'lancement' }
  | { type: 'atterrissage'; vitesse: number }
  | { type: 'mur' }
  | { type: 'sommet' }
  | { type: 'planeur'; actif: boolean }
  | { type: 'eau' };

export function commandesVides(): Commandes {
  return {
    direction: new Vector3(),
    stickX: 0,
    stickY: 0,
    balancer: false,
    saut: false,
    sautMaintenu: false,
    propulsion: false,
    perche: false,
    plongeon: false,
    planeur: false,
    vue: new Vector3(0, 0, -1),
    cibleperche: null,
  };
}

const HAUT = new Vector3(0, 1, 0);
const P = PHYSIQUE;
const B = PHYSIQUE.balancement;

function versValeur(actuel: number, cible: number, pas: number): number {
  if (actuel < cible) return Math.min(cible, actuel + pas);
  return Math.max(cible, actuel - pas);
}

export class Joueur {
  readonly position = new Vector3();
  readonly vitesse = new Vector3();
  etat: EtatJoueur = 'air';
  tempsEtat = 0;

  // Balancement
  /** Pivot physique (ramené vers l'axe de la course). */
  ancrage: Vector3 | null = null;
  /** Point réellement touché par le fil (pour le dessin). */
  ancrageVisuel: Vector3 | null = null;
  longueurFil = 0;
  longueurCible = 0;
  main = 1;
  private tempsDepuisLacher = 10;
  private prochaineRecherche = 0;

  // Murs
  readonly normaleMur = new Vector3();
  private boiteMur: Boite | null = null;
  courseMur = false;

  // Point de perche / zip
  cibleZip: Vector3 | null = null;
  private tamponSaut = 0;

  // Propulsion
  rechargePropulsion = 0;

  // Planeur
  cap = 0;
  tangage = 0;
  vitessePlaneur = 0;

  plonge = false;
  /** Orientation du regard du personnage (direction horizontale). */
  readonly orientation = new Vector3(0, 0, -1);
  readonly dernierePositionSure = new Vector3();
  evenements: Evenement[] = [];

  private readonly contacts: Contact[] = [];
  private tempsSansSol = 0;

  constructor(x: number, y: number, z: number) {
    this.position.set(x, y, z);
    this.dernierePositionSure.copy(this.position);
  }

  reapparaitre(x: number, y: number, z: number) {
    this.position.set(x, y, z);
    this.vitesse.set(0, 0, 0);
    this.changerEtat('air');
    this.ancrage = null;
  }

  private changerEtat(e: EtatJoueur) {
    if (e === this.etat) return;
    if (this.etat === 'planeur') this.evenements.push({ type: 'planeur', actif: false });
    this.etat = e;
    this.tempsEtat = 0;
    if (e !== 'balancement') {
      this.ancrage = null;
      this.ancrageVisuel = null;
    }
  }

  /** Avance la simulation d'un pas fixe. */
  pas(dt: number, c: Commandes, monde: MondePhysique) {
    this.tempsEtat += dt;
    this.tempsDepuisLacher += dt;
    this.rechargePropulsion = Math.max(0, this.rechargePropulsion - dt);
    this.prochaineRecherche -= dt;
    if (c.saut) this.tamponSaut = P.perche.tamponSaut;
    else this.tamponSaut = Math.max(0, this.tamponSaut - dt);

    // Actions disponibles dans la plupart des états aériens.
    const enVol = this.etat === 'air' || this.etat === 'balancement' || this.etat === 'planeur' || this.etat === 'mur';
    if (c.perche && c.cibleperche && this.etat !== 'zip') {
      this.demarrerZip(c.cibleperche);
    } else if (c.propulsion && this.rechargePropulsion <= 0 && (enVol || this.etat === 'perche')) {
      this.propulser(c, monde);
    }

    switch (this.etat) {
      case 'sol':
        this.pasSol(dt, c);
        break;
      case 'air':
        this.pasAir(dt, c, monde);
        break;
      case 'balancement':
        this.pasBalancement(dt, c);
        break;
      case 'mur':
        this.pasMur(dt, c, monde);
        return; // le mur gère son propre déplacement
      case 'zip':
        this.pasZip(dt);
        return;
      case 'perche':
        this.pasPerche(c);
        return;
      case 'planeur':
        this.pasPlaneur(dt, c, monde);
        break;
    }

    this.integrer(dt, monde);
  }

  // ---------------------------------------------------------------- Sol

  private pasSol(dt: number, c: Commandes) {
    const sprint = c.balancer;
    const vMax = sprint ? P.vitesseSprint : P.vitesseMarche;
    const cibleX = c.direction.x * vMax;
    const cibleZ = c.direction.z * vMax;
    const accel = c.direction.lengthSq() > 0.01 ? P.accelSol : P.accelSol * 0.8;
    this.vitesse.x = versValeur(this.vitesse.x, cibleX, accel * dt);
    this.vitesse.z = versValeur(this.vitesse.z, cibleZ, accel * dt);
    this.vitesse.y -= P.gravite * dt;
    if (c.saut) {
      this.vitesse.y = P.impulsionSaut + (sprint ? 2.5 : 0);
      this.tempsDepuisLacher = 0;
      this.changerEtat('air');
    }
  }

  // ---------------------------------------------------------------- Air

  private pasAir(dt: number, c: Commandes, monde: MondePhysique) {
    this.plonge = c.plongeon;
    const g = P.gravite * (this.plonge ? P.plongeon.multiplicateurGravite : 1);
    this.vitesse.y -= g * dt;
    this.controleAerien(dt, c);
    if (this.plonge) {
      const vh = Math.hypot(this.vitesse.x, this.vitesse.z);
      if (vh > 1) {
        this.vitesse.x += (this.vitesse.x / vh) * P.plongeon.accelAvant * dt;
        this.vitesse.z += (this.vitesse.z / vh) * P.plongeon.accelAvant * dt;
      }
    }
    this.traineeAir(dt, this.plonge ? P.plongeon.traineeVerticale : 1);

    // Gâchette maintenue : le fil suivant part dès qu'on redescend.
    if (
      c.balancer &&
      this.tempsDepuisLacher > B.delaiReaccroche &&
      (this.vitesse.y < 4 || this.tempsDepuisLacher > 0.55) &&
      this.prochaineRecherche <= 0
    ) {
      this.tenterAccroche(c, monde);
    }
    if (c.planeur) this.ouvrirPlaneur();
  }

  private controleAerien(dt: number, c: Commandes) {
    const n = c.direction.length();
    if (n < 0.05) return;
    const vh = Math.hypot(this.vitesse.x, this.vitesse.z);
    if (vh > 9) {
      // À grande vitesse on oriente la trajectoire plutôt que d'accélérer.
      const angleActuel = Math.atan2(this.vitesse.x, this.vitesse.z);
      const angleVoulu = Math.atan2(c.direction.x, c.direction.z);
      let delta = angleVoulu - angleActuel;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      const tour = Math.sign(delta) * Math.min(Math.abs(delta), 1.6 * n * dt);
      const a = angleActuel + tour;
      this.vitesse.x = Math.sin(a) * vh;
      this.vitesse.z = Math.cos(a) * vh;
      // Freinage si on tire vers l'arrière.
      if (Math.abs(delta) > 2.4) {
        this.vitesse.x *= 1 - 0.6 * dt;
        this.vitesse.z *= 1 - 0.6 * dt;
      }
    } else {
      this.vitesse.x += c.direction.x * P.accelAir * dt;
      this.vitesse.z += c.direction.z * P.accelAir * dt;
    }
  }

  private trainee(dt: number, k: number) {
    const v = this.vitesse.length();
    if (v > 0) this.vitesse.multiplyScalar(Math.max(0, 1 - k * v * dt));
  }

  /** Traînée séparée : faible à l'horizontale, forte à la verticale (chute plafonnée). */
  private traineeAir(dt: number, facteurVertical: number) {
    const vh = Math.hypot(this.vitesse.x, this.vitesse.z);
    const kh = Math.max(0, 1 - P.trainAirHorizontal * vh * dt);
    this.vitesse.x *= kh;
    this.vitesse.z *= kh;
    const vy = this.vitesse.y;
    this.vitesse.y -= Math.sign(vy) * P.trainAirVertical * facteurVertical * vy * vy * dt;
  }

  /** Régulateur : 1 à basse vitesse, 0 à la vitesse de croisière. */
  private regulateur(v: number): number {
    return Math.max(0, Math.min(1, (B.vitesseCroisiere - v) / (B.vitesseCroisiere - B.vitessePleinePoussee)));
  }

  /** Direction horizontale « avant » : la course, sinon le stick, sinon la caméra. */
  private directionAvant(c: Commandes): Vector3 {
    const vh = new Vector3(this.vitesse.x, 0, this.vitesse.z);
    const d = new Vector3(c.direction.x, 0, c.direction.z);
    if (vh.lengthSq() > 16) {
      vh.normalize();
      if (d.lengthSq() > 0.04) vh.lerp(d.normalize(), 0.45).normalize();
      return vh;
    }
    if (d.lengthSq() > 0.04) return d.normalize();
    const v = new Vector3(c.vue.x, 0, c.vue.z);
    return v.lengthSq() > 1e-6 ? v.normalize() : new Vector3(0, 0, -1);
  }

  // ---------------------------------------------------------------- Balancement

  private tenterAccroche(c: Commandes, monde: MondePhysique) {
    this.prochaineRecherche = 0.05;
    const avant = this.directionAvant(c);
    const point = chercherAncrage(monde, this.position, this.vitesse, avant, this.main);
    if (!point) return;

    // Le fil touche la façade, mais le pivot physique est ramené en grande partie
    // dans le plan vertical de la course : on se balance le long de la rue au lieu
    // d'être tiré contre les murs.
    const cote = new Vector3(-avant.z, 0, avant.x);
    const decalage = point.clone().sub(this.position).dot(cote);
    const pivot = point.clone().addScaledVector(cote, -decalage * B.recentrage);
    this.ancrage = pivot;
    this.ancrageVisuel = point;
    const dist = this.position.distanceTo(pivot);
    const longueurMax = pivot.y - B.gardeSol;
    this.longueurFil = dist;
    this.longueurCible = Math.max(8, Math.min(dist * B.raccourcissementMax, longueurMax));
    this.etat = 'balancement';
    this.tempsEtat = 0;
    this.plonge = false;
    this.evenements.push({ type: 'accroche', point: point.clone(), main: this.main });
    this.main = -this.main;

    // Coup de tirage : si l'on va trop lentement, le fil nous lance vers l'avant.
    const v = this.vitesse.length();
    if (v < B.vitesseMinAccroche) {
      const r = this.position.clone().sub(pivot).normalize();
      const t = avant.clone().addScaledVector(r, -avant.dot(r)).normalize();
      this.vitesse.addScaledVector(t, Math.min(B.tractionInitiale, B.vitesseMinAccroche - v));
    }
  }

  private pasBalancement(dt: number, c: Commandes) {
    const A = this.ancrage!;
    if (!c.balancer) {
      this.lacher(false);
      return;
    }
    if (c.saut) {
      this.lacher(true);
      return;
    }

    this.vitesse.y -= P.gravite * dt;

    const r = this.position.clone().sub(A);
    const dist = r.length();
    const rUnit = r.divideScalar(dist);
    const v = this.vitesse.length();
    const vUnit = v > 1e-3 ? this.vitesse.clone().divideScalar(v) : new Vector3();

    // Poussée tangentielle vers l'avant pendant la descente (stick ou sens de la course).
    const avant = this.directionAvant(c);
    const regul = this.regulateur(v);
    const tangente = avant.clone().addScaledVector(rUnit, -avant.dot(rUnit));
    if (tangente.lengthSq() > 1e-6 && this.vitesse.y < 2) {
      tangente.normalize();
      const intensite = Math.max(0.55, Math.min(1, c.direction.length()));
      this.vitesse.addScaledVector(tangente, B.accelPoussee * intensite * regul * dt);
    }

    // Coup de fouet au bas de l'arc (seulement si l'on va vers l'avant).
    const bas = Math.max(0, -rUnit.y);
    if (vUnit.dot(avant) > 0.2) this.vitesse.addScaledVector(vUnit, B.accelBas * bas * bas * regul * dt);

    // Guidage de cap : une poussée latérale horizontale ramène la course vers la
    // direction voulue (stick, sinon caméra). C'est ce qui évite le pendule qui dérive.
    const vh = Math.hypot(this.vitesse.x, this.vitesse.z);
    if (vh > 2) {
      const cote = new Vector3(-this.vitesse.z / vh, 0, this.vitesse.x / vh);
      const voulu = c.direction.lengthSq() > 0.04 ? c.direction : new Vector3(c.vue.x, 0, c.vue.z).normalize();
      const lateral = Math.max(-1, Math.min(1, voulu.dot(cote) * 1.6));
      this.vitesse.addScaledVector(cote, lateral * B.accelDirection * dt);
    }

    // Raccourcissement du fil : conservation du moment cinétique → accélération.
    const longueurMax = A.y - B.gardeSol;
    const cible = Math.min(this.longueurCible, longueurMax);
    const ancienne = this.longueurFil;
    const vitesseEnroulement = ancienne > longueurMax ? Math.max(B.raccourcissement, (ancienne - longueurMax) * 5) : B.raccourcissement;
    this.longueurFil = versValeur(this.longueurFil, cible, vitesseEnroulement * dt);
    if (this.longueurFil < ancienne && dist >= ancienne - 0.05) {
      const vr = this.vitesse.dot(rUnit);
      const vt = this.vitesse.clone().addScaledVector(rUnit, -vr);
      vt.multiplyScalar(Math.min(1.03, ancienne / this.longueurFil));
      this.vitesse.copy(vt).addScaledVector(rUnit, vr);
    }

    this.trainee(dt, B.trainBalancement);
    // Au-delà de la vitesse de croisière, un frein doux : l'élan d'un piqué se dissipe
    // en quelques balancements au lieu de s'accumuler.
    if (v > B.vitesseCroisiere) {
      const frein = B.freinSurvitesse * (v - B.vitesseCroisiere) * dt;
      this.vitesse.multiplyScalar(Math.max(0, 1 - frein / v));
    }

    // Lâcher automatique en fin d'arc : on ne repart jamais en arrière.
    const devantAncrage = (this.position.x - A.x) * this.vitesse.x + (this.position.z - A.z) * this.vitesse.z > 0;
    const angle = Math.acos(Math.max(-1, Math.min(1, -rUnit.y)));
    if (devantAncrage && angle > 0.55 && (angle > B.angleLacherAuto || this.vitesse.y < 3.5)) {
      this.lacher(false);
      return;
    }
    if (this.position.y > A.y - 1.5 && this.vitesse.y > 0) {
      this.lacher(false);
      return;
    }
    if (this.tempsEtat > 4.5) this.lacher(false);
  }

  /** Contrainte du fil (appelée après l'intégration de la position). */
  private contrainteFil() {
    const A = this.ancrage;
    if (!A) return;
    const r = this.position.clone().sub(A);
    const dist = r.length();
    if (dist <= this.longueurFil) return;
    r.divideScalar(dist);
    this.position.copy(A).addScaledVector(r, this.longueurFil);
    const vr = this.vitesse.dot(r);
    if (vr > 0) {
      const avant = this.vitesse.length();
      this.vitesse.addScaledVector(r, -vr);
      const apres = this.vitesse.length();
      if (apres > 1e-3) {
        // Le fil qui se tend ne doit pas « manger » l'élan : on en restitue l'essentiel.
        const vise = apres + (avant - apres) * B.conservation;
        this.vitesse.multiplyScalar(vise / apres);
      }
    }
  }

  private lacher(saut: boolean) {
    const v = this.vitesse.length();
    const fraction = v > 1 ? this.vitesse.y / v : 0;
    const avant = new Vector3(this.vitesse.x, 0, this.vitesse.z);
    if (avant.lengthSq() > 1e-4) avant.normalize();
    const L = P.lacher;
    const parfait = saut && v > 14 && fraction >= L.fenetreParfaite[0] && fraction <= L.fenetreParfaite[1];
    const regul = Math.max(0.25, this.regulateur(v));
    // L'élan part vers l'avant : on limite l'inclinaison de la vitesse au lâcher,
    // sans perdre de vitesse (sinon on s'envole au-dessus des toits).
    const h = Math.hypot(this.vitesse.x, this.vitesse.z);
    const inclinaison = Math.atan2(this.vitesse.y, h);
    const maxInclinaison = saut ? L.inclinaisonMaxSaut : L.inclinaisonMax;
    if (inclinaison > maxInclinaison && h > 0.5) {
      const vv = v * 0.98;
      this.vitesse.x = (this.vitesse.x / h) * vv * Math.cos(maxInclinaison);
      this.vitesse.z = (this.vitesse.z / h) * vv * Math.cos(maxInclinaison);
      this.vitesse.y = vv * Math.sin(maxInclinaison);
    }
    if (saut) {
      this.vitesse.y = Math.max(this.vitesse.y, 0) + L.sautHaut;
      this.vitesse.addScaledVector(avant, L.sautAvant * regul);
    } else if (fraction > -0.15) {
      const q = Math.min(1, Math.max(0, fraction + 0.35));
      this.vitesse.y += L.haut * q;
      this.vitesse.addScaledVector(avant, L.avant * q * regul);
    }
    if (parfait) {
      // Lâcher parfait : coup de boost, plus net quand on n'est pas déjà lancé.
      this.vitesse.multiplyScalar(1 + (L.bonusParfait - 1) * Math.max(0.45, regul));
    }
    this.evenements.push({ type: 'lacher', parfait, saut });
    this.tempsDepuisLacher = 0;
    this.changerEtat('air');
  }

  // ---------------------------------------------------------------- Propulsion (web-zip)

  private propulser(c: Commandes, monde: MondePhysique) {
    const dir = c.vue.clone();
    // On limite l'angle vertical : la propulsion part vers l'avant, un peu vers le haut.
    const h = Math.hypot(dir.x, dir.z);
    const tangage = Math.max(-0.15, Math.min(0.45, Math.atan2(dir.y, h) + 0.12));
    const hx = h > 1e-4 ? dir.x / h : 0;
    const hz = h > 1e-4 ? dir.z / h : -1;
    dir.set(hx * Math.cos(tangage), Math.sin(tangage), hz * Math.cos(tangage));
    const v = this.vitesse.length();
    const nouvelle = Math.max(P.propulsion.vitesse, Math.min(v + P.propulsion.gainSurVitesse, P.vitesseMax * 0.7));
    this.vitesse.copy(dir).multiplyScalar(nouvelle);
    this.rechargePropulsion = P.propulsion.recharge;
    const impact = monde.lancerRayon(this.position, dir, P.propulsion.portee, false);
    const point = impact ? impact.point : this.position.clone().addScaledVector(dir, P.propulsion.portee);
    this.evenements.push({ type: 'propulsion', point });
    this.tempsDepuisLacher = 0;
    this.changerEtat('air');
  }

  // ---------------------------------------------------------------- Point de perche

  private demarrerZip(cible: Vector3) {
    this.cibleZip = cible.clone();
    this.changerEtat('zip');
    this.tamponSaut = 0;
    this.evenements.push({ type: 'zip', point: cible.clone() });
  }

  private pasZip(dt: number) {
    const cible = this.cibleZip!;
    const arrivee = cible.clone().add(new Vector3(0, P.rayonJoueur + 0.05, 0));
    const vers = arrivee.clone().sub(this.position);
    const dist = vers.length();
    const v = Math.min(P.perche.vitesse, Math.max(this.vitesse.length(), 20) + 160 * dt);
    if (dist <= v * dt + 0.3) {
      this.position.copy(arrivee);
      const avant = new Vector3(vers.x, 0, vers.z);
      if (avant.lengthSq() < 1e-4) avant.copy(this.orientation);
      avant.normalize();
      this.orientation.copy(avant);
      if (this.tamponSaut > 0) {
        this.lancer(avant, 1);
      } else {
        this.vitesse.set(0, 0, 0);
        this.changerEtat('perche');
        this.dernierePositionSure.copy(this.position);
      }
      return;
    }
    this.vitesse.copy(vers).divideScalar(dist).multiplyScalar(v);
    this.position.addScaledVector(this.vitesse, dt);
    this.mettreAJourOrientation();
  }

  private pasPerche(c: Commandes) {
    this.vitesse.set(0, 0, 0);
    if (c.saut) {
      const avant = new Vector3(c.vue.x, 0, c.vue.z);
      if (c.direction.lengthSq() > 0.04) avant.copy(c.direction);
      this.lancer(avant.normalize(), 0.85);
      return;
    }
    if (c.direction.lengthSq() > 0.09 && this.tempsEtat > 0.15) {
      this.changerEtat('sol');
    }
  }

  private lancer(avant: Vector3, force: number) {
    this.vitesse.copy(avant).multiplyScalar(P.perche.lancementAvant * force);
    this.vitesse.y = P.perche.lancementHaut * force;
    this.tempsDepuisLacher = 0;
    this.changerEtat('air');
    this.evenements.push({ type: 'lancement' });
  }

  // ---------------------------------------------------------------- Murs

  private entrerMur(normale: Vector3, boite: Boite | null, depuis: EtatJoueur) {
    this.normaleMur.copy(normale);
    this.boiteMur = boite;
    const v = this.vitesse.length();
    // L'élan se convertit en course verticale.
    const lateral = new Vector3().crossVectors(HAUT, normale);
    const vLat = this.vitesse.dot(lateral) * 0.45;
    const vHaut = depuis === 'sol' ? Math.max(P.mur.vitesseCourse * 0.8, v) : Math.max(this.vitesse.y, v * 0.72);
    this.vitesse.copy(lateral).multiplyScalar(vLat).addScaledVector(HAUT, Math.min(vHaut, 34));
    this.courseMur = v > 9 || depuis === 'sol';
    this.changerEtat('mur');
    this.evenements.push({ type: 'mur' });
  }

  private pasMur(dt: number, c: Commandes, monde: MondePhysique) {
    const n = this.normaleMur;
    const lateral = new Vector3().crossVectors(HAUT, n);
    const versMur = -c.direction.dot(n); // pousser vers le mur = monter
    const surCote = c.direction.dot(lateral);
    if (!c.balancer && this.vitesse.length() < P.mur.vitesseCourse * 0.6) this.courseMur = false;
    if (c.balancer && c.direction.lengthSq() > 0.04) this.courseMur = true;

    if (c.saut) {
      const avantPlan = c.vue.clone().addScaledVector(n, -c.vue.dot(n));
      avantPlan.y = Math.max(0, avantPlan.y);
      this.vitesse
        .copy(n)
        .multiplyScalar(P.mur.sautNormal)
        .addScaledVector(HAUT, P.mur.sautHaut)
        .addScaledVector(avantPlan.normalize(), P.mur.sautAvant);
      this.tempsDepuisLacher = 0;
      this.changerEtat('air');
      return;
    }
    if (c.plongeon) {
      this.vitesse.copy(n).multiplyScalar(4);
      this.tempsDepuisLacher = 0;
      this.changerEtat('air');
      return;
    }

    if (this.courseMur) {
      const monte = Math.max(0.4, versMur);
      const cibleHaut = P.mur.vitesseCourse * monte;
      const vHaut = this.vitesse.y;
      // On garde l'élan s'il est supérieur, sinon on accélère vers la vitesse de course.
      const nouveauHaut = vHaut > cibleHaut ? vHaut - P.gravite * P.mur.graviteCourse * dt : versValeur(vHaut, cibleHaut, 45 * dt);
      const vLat = versValeur(this.vitesse.dot(lateral), surCote * P.mur.vitesseCourse * 0.8, 30 * dt);
      this.vitesse.copy(lateral).multiplyScalar(vLat).addScaledVector(HAUT, nouveauHaut);
    } else {
      const cible = lateral
        .clone()
        .multiplyScalar(surCote)
        .addScaledVector(HAUT, versMur)
        .multiplyScalar(P.mur.vitesseRampe);
      this.vitesse.lerp(cible, Math.min(1, 12 * dt));
    }

    this.position.addScaledVector(this.vitesse, dt);
    this.mettreAJourOrientation();

    // En bas du mur : retour au sol.
    if (this.position.y <= P.rayonJoueur + 0.02 && this.vitesse.y <= 0) {
      this.position.y = P.rayonJoueur;
      this.changerEtat('sol');
      return;
    }

    // Toujours collé au mur ?
    const sonde = monde.lancerRayon(this.position, n.clone().negate(), P.rayonJoueur + 0.8, false);
    if (!sonde) {
      const b = this.boiteMur;
      if (b && this.position.y > b.maxY - 0.2 && this.vitesse.y > -1) {
        // Passage du sommet : bond par-dessus le rebord.
        this.position.y = Math.max(this.position.y, b.maxY + 0.35);
        this.vitesse
          .copy(n)
          .multiplyScalar(-P.mur.eleveAvant)
          .addScaledVector(HAUT, Math.max(P.mur.eleveSommet, Math.min(this.vitesse.y * 0.7, 26)));
        this.evenements.push({ type: 'sommet' });
      }
      this.tempsDepuisLacher = 0.3;
      this.changerEtat('air');
      return;
    }
    if (sonde.boite) this.boiteMur = sonde.boite;
    // Recaler à distance constante du mur.
    const ecart = sonde.distance - P.rayonJoueur;
    this.position.addScaledVector(n, -ecart);
    if (sonde.normale.lengthSq() > 0) this.normaleMur.copy(sonde.normale);
  }

  // ---------------------------------------------------------------- Planeur

  private ouvrirPlaneur() {
    const v = this.vitesse.length();
    this.vitessePlaneur = Math.max(v, P.planeur.vitesseEntree);
    this.cap = Math.atan2(this.vitesse.x, this.vitesse.z);
    if (Math.hypot(this.vitesse.x, this.vitesse.z) < 2) this.cap = Math.atan2(this.orientation.x, this.orientation.z);
    this.tangage = Math.max(-0.6, Math.min(0.1, Math.atan2(this.vitesse.y, Math.hypot(this.vitesse.x, this.vitesse.z))));
    this.changerEtat('planeur');
    this.evenements.push({ type: 'planeur', actif: true });
  }

  private pasPlaneur(dt: number, c: Commandes, monde: MondePhysique) {
    const G = P.planeur;
    if (c.planeur && this.tempsEtat > 0.1) {
      this.changerEtat('air');
      return;
    }
    if (c.balancer && this.tempsEtat > 0.15 && this.prochaineRecherche <= 0) {
      this.tenterAccroche(c, monde);
      if (this.etat === 'balancement') {
        this.evenements.push({ type: 'planeur', actif: false });
        return;
      }
    }
    if (c.plongeon) {
      this.changerEtat('air');
      return;
    }
    const sy = c.stickY;
    let tangageCible = G.tangageRepos + (sy > 0 ? sy * (G.tangagePique - G.tangageRepos) : -sy * (G.tangageCabre - G.tangageRepos));
    if (this.vitessePlaneur < G.vitesseMin) tangageCible = Math.min(tangageCible, -0.5);
    this.tangage = versValeur(this.tangage, tangageCible, 1.4 * dt);
    this.cap -= c.stickX * G.vitesseVirage * dt;
    this.vitessePlaneur += -P.gravite * Math.sin(this.tangage) * dt - G.trainee * this.vitessePlaneur * this.vitessePlaneur * dt;
    this.vitessePlaneur = Math.max(G.vitesseMin * 0.6, this.vitessePlaneur);
    const ch = Math.cos(this.tangage);
    this.vitesse.set(Math.sin(this.cap) * ch, Math.sin(this.tangage), Math.cos(this.cap) * ch).multiplyScalar(this.vitessePlaneur);
  }

  // ---------------------------------------------------------------- Intégration et collisions

  private integrer(dt: number, monde: MondePhysique) {
    const v = this.vitesse.length();
    if (v > P.vitesseMax) this.vitesse.multiplyScalar(P.vitesseMax / v);
    const sousPas = Math.max(1, Math.ceil((v * dt) / (P.rayonJoueur * 0.7)));
    const h = dt / sousPas;
    let sol = false;
    for (let i = 0; i < sousPas; i++) {
      this.position.addScaledVector(this.vitesse, h);
      if (this.etat === 'balancement') this.contrainteFil();
      const vitesseAvant = this.vitesse.clone();
      monde.resoudreSphere(this.position, this.vitesse, P.rayonJoueur, this.contacts);
      for (const ct of this.contacts) {
        if (ct.normale.y > 0.65) {
          sol = true;
          if (this.etat !== 'sol') {
            this.evenements.push({ type: 'atterrissage', vitesse: -vitesseAvant.y });
            // On conserve l'élan horizontal à l'atterrissage (roulade).
            this.vitesse.x = vitesseAvant.x * 0.85;
            this.vitesse.z = vitesseAvant.z * 0.85;
            this.changerEtat('sol');
          }
        } else if (Math.abs(ct.normale.y) < 0.3) {
          const entrant = -vitesseAvant.dot(ct.normale);
          const versLeMur = this.etat !== 'sol' || this.vitessePlusQue(P.vitesseSprint * 0.75);
          if (versLeMur && entrant > 1.5 && this.etat !== 'mur') {
            this.vitesse.copy(vitesseAvant);
            this.entrerMur(ct.normale, ct.boite, this.etat);
            this.position.addScaledVector(ct.normale, 0.02);
            return;
          }
        } else if (ct.normale.y < -0.65 && this.vitesse.y > 0) {
          this.vitesse.y = 0;
        }
      }
    }

    if (this.etat === 'sol') {
      if (sol) {
        this.tempsSansSol = 0;
        this.dernierePositionSure.copy(this.position);
      } else {
        this.tempsSansSol += dt;
        if (this.tempsSansSol > 0.08) {
          this.tempsDepuisLacher = 0.3;
          this.changerEtat('air');
        }
      }
    }

    // Chute dans la mer.
    if (!monde.surTerre(this.position.x, this.position.z) && this.position.y < -1.5) {
      this.evenements.push({ type: 'eau' });
    }
    this.mettreAJourOrientation();
  }

  private vitessePlusQue(s: number): boolean {
    return Math.hypot(this.vitesse.x, this.vitesse.z) > s;
  }

  private mettreAJourOrientation() {
    const vh = Math.hypot(this.vitesse.x, this.vitesse.z);
    if (this.etat === 'mur') {
      this.orientation.copy(this.normaleMur).negate();
      return;
    }
    if (vh > 0.8) this.orientation.set(this.vitesse.x / vh, 0, this.vitesse.z / vh);
  }

  get vitesseKmh(): number {
    return this.vitesse.length() * 3.6;
  }
}

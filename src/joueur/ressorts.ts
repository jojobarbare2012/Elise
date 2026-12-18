// Ressorts amortis pour l'animation. Chaque os suit sa pose cible avec un peu d'inertie :
// les membres partent après le corps et dépassent légèrement avant de se poser, comme
// le « chevauchement » d'un animateur. Plus de pose qui saute d'un coup à la suivante.

import * as THREE from 'three';

/** Sous-pas maximal : les ressorts raides restent stables même à 10 images/s. */
const PAS_MAX = 1 / 120;

const _erreur = new THREE.Quaternion();
const _inverse = new THREE.Quaternion();
const _delta = new THREE.Quaternion();
const _v = new THREE.Vector3();

/** Vecteur rotation (axe × angle, radians) de la plus courte rotation équivalente à q. */
export function versVecteur(q: THREE.Quaternion, sortie: THREE.Vector3): THREE.Vector3 {
  let { x, y, z, w } = q;
  if (w < 0) {
    x = -x;
    y = -y;
    z = -z;
    w = -w;
  }
  const s = Math.sqrt(x * x + y * y + z * z);
  if (s < 1e-9) return sortie.set(2 * x, 2 * y, 2 * z);
  const angle = 2 * Math.atan2(s, w);
  return sortie.set(x, y, z).multiplyScalar(angle / s);
}

/** Quaternion d'un vecteur rotation (l'inverse de `versVecteur`). */
export function depuisVecteur(v: THREE.Vector3, sortie: THREE.Quaternion): THREE.Quaternion {
  const angle = v.length();
  if (angle < 1e-9) return sortie.set(v.x / 2, v.y / 2, v.z / 2, 1).normalize();
  const s = Math.sin(angle / 2) / angle;
  return sortie.set(v.x * s, v.y * s, v.z * s, Math.cos(angle / 2));
}

/** Limite une rotation à `angleMax` radians (même axe). */
export function borner(q: THREE.Quaternion, angleMax: number): THREE.Quaternion {
  versVecteur(q, _v);
  const angle = _v.length();
  if (angle > angleMax) depuisVecteur(_v.multiplyScalar(angleMax / angle), q);
  return q;
}

/** Une rotation qui suit sa cible comme un ressort amorti (fréquence en Hz, amortissement relatif). */
export class RessortRotation {
  readonly q = new THREE.Quaternion();
  /** Vitesse angulaire (rad/s), dans le repère du parent. */
  readonly omega = new THREE.Vector3();

  constructor(
    public frequence = 8,
    public amortissement = 0.75,
  ) {}

  /** `raideur` multiplie la fréquence : transitions plus souples (< 1) ou figures plus vives (> 1). */
  suivre(cible: THREE.Quaternion, dt: number, raideur = 1) {
    const w0 = 2 * Math.PI * this.frequence * raideur;
    const k = w0 * w0;
    const c = 2 * this.amortissement * w0;
    let reste = Math.min(dt, 0.25);
    while (reste > 1e-6) {
      const h = Math.min(PAS_MAX, reste);
      reste -= h;
      _erreur.copy(cible).multiply(_inverse.copy(this.q).invert());
      versVecteur(_erreur, _v);
      // Euler semi-implicite, amortissement implicite : stable pour ces raideurs.
      this.omega.addScaledVector(_v, k * h).multiplyScalar(1 / (1 + c * h));
      depuisVecteur(_v.copy(this.omega).multiplyScalar(h), _delta);
      this.q.premultiply(_delta).normalize();
    }
  }

  placer(q: THREE.Quaternion) {
    this.q.copy(q);
    this.omega.set(0, 0, 0);
  }
}

/** Une valeur qui suit sa cible comme un ressort amorti (hauteur du corps, amorti des jambes…). */
export class Ressort1D {
  x = 0;
  v = 0;

  constructor(
    public frequence = 6,
    public amortissement = 0.8,
  ) {}

  suivre(cible: number, dt: number) {
    const w0 = 2 * Math.PI * this.frequence;
    const k = w0 * w0;
    const c = 2 * this.amortissement * w0;
    let reste = Math.min(dt, 0.25);
    while (reste > 1e-6) {
      const h = Math.min(PAS_MAX, reste);
      reste -= h;
      this.v = (this.v + k * (cible - this.x) * h) / (1 + c * h);
      this.x += this.v * h;
    }
    return this.x;
  }
}

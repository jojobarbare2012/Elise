// Caméra à la troisième personne : orbite au stick droit (ou à la souris),
// recentrage automatique derrière la course, champ de vision qui s'ouvre avec la
// vitesse, légère inclinaison dans les virages et petits à-coups sur les temps forts.

import * as THREE from 'three';
import { CAMERA } from '../config';
import type { MondePhysique } from '../monde/collision';
import type { Joueur } from '../joueur/joueur';

export class CameraPoursuite {
  readonly camera: THREE.PerspectiveCamera;
  lacet = 0; // 0 : caméra au sud du joueur, regard vers le nord (-Z)
  tangage = 0.22;
  /** Distance imposée (mode photo), sinon celle des réglages selon la vitesse. */
  distanceForcee: number | null = null;
  private tempsSansEntree = 10;
  private fovActuel = CAMERA.fovBase;
  private coupFov = 0;
  private secousse = 0;
  private roulis = 0;
  private readonly position = new THREE.Vector3();
  private readonly regard = new THREE.Vector3();
  private initialisee = false;
  private derniereVitesse = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(CAMERA.fovBase, aspect, 0.5, 6000);
  }

  /** Direction horizontale « avant » de la caméra. */
  avant(sortie: THREE.Vector3): THREE.Vector3 {
    return sortie.set(-Math.sin(this.lacet), 0, -Math.cos(this.lacet));
  }

  coup(fov: number, secousse: number) {
    this.coupFov = Math.max(this.coupFov, fov);
    this.secousse = Math.max(this.secousse, secousse);
  }

  recentrer(j: Joueur) {
    const vh = Math.hypot(j.vitesse.x, j.vitesse.z);
    const d = vh > 1 ? new THREE.Vector3(j.vitesse.x, 0, j.vitesse.z) : j.orientation.clone();
    this.lacet = Math.atan2(-d.x, -d.z);
    this.tangage = 0.22;
  }

  mettreAJour(
    dt: number,
    cible: THREE.Vector3,
    j: Joueur,
    entreeX: number,
    entreeY: number,
    sourisX: number,
    sourisY: number,
    monde: MondePhysique,
  ) {
    const manuel = Math.abs(entreeX) + Math.abs(entreeY) > 0.01 || sourisX !== 0 || sourisY !== 0;
    this.lacet -= entreeX * CAMERA.sensibiliteManette * dt + sourisX * CAMERA.sensibiliteSouris;
    this.tangage += entreeY * CAMERA.sensibiliteManette * 0.7 * dt + sourisY * CAMERA.sensibiliteSouris;
    this.tangage = THREE.MathUtils.clamp(this.tangage, -0.9, 1.25);
    this.tempsSansEntree = manuel ? 0 : this.tempsSansEntree + dt;

    const v = j.vitesse.length();
    const vh = Math.hypot(j.vitesse.x, j.vitesse.z);
    const facteur = THREE.MathUtils.clamp(v / CAMERA.vitesseRef, 0, 1);

    // Recentrage derrière la course quand on ne touche pas à la caméra.
    if (this.tempsSansEntree > CAMERA.delaiRecentrage && vh > 6 && j.etat !== 'mur' && j.etat !== 'perche') {
      const lacetVise = Math.atan2(-j.vitesse.x, -j.vitesse.z);
      let delta = lacetVise - this.lacet;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      const force = CAMERA.forceRecentrage * (0.4 + facteur);
      this.lacet += delta * Math.min(1, force * dt);
      // En piqué, la caméra regarde un peu plus vers le bas.
      const tangageVise = j.vitesse.y < -20 ? 0.5 : 0.2;
      this.tangage += (tangageVise - this.tangage) * Math.min(1, 1.2 * dt);
    }

    const distance = this.distanceForcee ?? CAMERA.distance + CAMERA.distanceVitesse * facteur;
    const dir = new THREE.Vector3(
      Math.sin(this.lacet) * Math.cos(this.tangage),
      Math.sin(this.tangage),
      Math.cos(this.lacet) * Math.cos(this.tangage),
    );
    const pivot = cible.clone().add(new THREE.Vector3(0, CAMERA.hauteur * 0.6, 0));
    const voulue = pivot.clone().addScaledVector(dir, distance);
    // Le ressort traîne de v / raideur : on vise d'autant plus loin devant.
    const avance = j.vitesse.clone().multiplyScalar(CAMERA.compensationRetard / CAMERA.ressort);

    // Collision : la caméra ne traverse pas les murs.
    const versCam = voulue.clone().sub(pivot);
    const longueur = versCam.length();
    versCam.divideScalar(longueur);
    const impact = monde.lancerRayon(pivot, versCam, longueur + 0.3, true);
    if (impact) voulue.copy(pivot).addScaledVector(versCam, Math.max(1.2, impact.distance - 0.4));

    if (!this.initialisee) {
      this.position.copy(voulue);
      this.initialisee = true;
    }
    // Ressort : un peu de retard donne la sensation de vitesse, sans perdre le joueur.
    const k = 1 - Math.exp(-CAMERA.ressort * dt);
    this.position.lerp(voulue.clone().add(avance), k);
    // Jamais trop loin derrière, même à pleine vitesse.
    const ecart = this.position.distanceTo(pivot);
    const maxEcart = distance * CAMERA.ecartMax;
    if (ecart > maxEcart) this.position.sub(pivot).multiplyScalar(maxEcart / ecart).add(pivot);

    // Point regardé : légèrement devant le joueur dans le sens de la course.
    const anticipation = j.vitesse.clone().multiplyScalar(0.06);
    anticipation.y *= 0.4;
    const regardVise = pivot.clone().add(anticipation);
    this.regard.lerp(regardVise, 1 - Math.exp(-20 * dt));
    if (this.regard.lengthSq() === 0) this.regard.copy(regardVise);

    // Champ de vision dynamique.
    this.coupFov = Math.max(0, this.coupFov - dt * 22);
    const fovVise = CAMERA.fovBase + CAMERA.fovVitesse * Math.pow(facteur, 1.3) + this.coupFov;
    this.fovActuel += (fovVise - this.fovActuel) * Math.min(1, 6 * dt);

    // Roulis selon l'accélération latérale (virages, balancements).
    const acc = j.vitesse.clone().sub(this.derniereVitesse).divideScalar(Math.max(dt, 1e-3));
    this.derniereVitesse.copy(j.vitesse);
    const droite = new THREE.Vector3(Math.cos(this.lacet), 0, -Math.sin(this.lacet));
    const lateral = THREE.MathUtils.clamp(acc.dot(droite) / 60, -1, 1);
    this.roulis += (lateral * 0.07 - this.roulis) * Math.min(1, 4 * dt);

    this.secousse = Math.max(0, this.secousse - dt * 3);
    const s = this.secousse * this.secousse;
    const t = performance.now() * 0.001;

    this.camera.position.copy(this.position);
    this.camera.position.x += Math.sin(t * 61) * s * 0.25;
    this.camera.position.y += Math.sin(t * 53 + 1) * s * 0.25;
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.regard);
    this.camera.rotateZ(this.roulis);
    this.camera.fov = this.fovActuel;
    this.camera.updateProjectionMatrix();
  }

  get vue(): THREE.Vector3 {
    return this.camera.getWorldDirection(new THREE.Vector3());
  }
}

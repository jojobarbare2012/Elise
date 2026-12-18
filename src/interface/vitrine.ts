// Vitrine des tenues (?vitrine) : les trois costumes côte à côte sur le toit de départ,
// pour les comparer et faire les captures de la fiche de concepts.
//   ?vitrine                 plateau tournant, pose de repos
//   ?vitrine&angle=2.4       héros tournés d'un angle fixe (radians, 0 = face à la caméra)
//   ?vitrine&vue=0.6         caméra décalée autour du groupe (radians)
//   ?vitrine&pose=planeur    repos | course | balancement | planeur | air
//   ?vitrine&nu              sans étiquettes (captures à recadrer)
//   ?vitrine&tenues=0,4,5    tenues montrées (index dans TENUES, trois au plus ; par défaut 0,1,2)

import * as THREE from 'three';
import { Avatar } from '../joueur/avatar';
import type { EtatJoueur, Joueur } from '../joueur/joueur';
import { TENUES } from '../joueur/tenues';

type PoseVitrine = 'repos' | 'course' | 'balancement' | 'planeur' | 'air';

interface FauxJoueur {
  etat: EtatJoueur;
  vitesse: THREE.Vector3;
  orientation: THREE.Vector3;
  position: THREE.Vector3;
  ancrage: THREE.Vector3 | null;
  normaleMur: THREE.Vector3;
  main: number;
  plonge: boolean;
  tempsEtat: number;
}

export class Vitrine {
  readonly camera: THREE.PerspectiveCamera;
  readonly centre: THREE.Vector3;
  private readonly avatars: Avatar[] = [];
  private readonly faux: FauxJoueur[] = [];
  private readonly etiquettes: HTMLElement[] = [];
  /** Direction horizontale du groupe vers la caméra. */
  private readonly versCamera: THREE.Vector3;
  private readonly angleFixe: number | null;
  private readonly pose: PoseVitrine;

  constructor(scene: THREE.Scene, depart: { x: number; y: number; z: number; dirX: number; dirZ: number }, aspect: number) {
    const p = new URLSearchParams(location.search);
    const a = p.get('angle');
    this.angleFixe = a !== null && a !== '' ? Number(a) : null;
    const pose = p.get('pose');
    this.pose = (['repos', 'course', 'balancement', 'planeur', 'air'] as const).find((x) => x === pose) ?? 'repos';

    // Le départ est 1,5 m au-dessus du toit : on pose les pieds dessus.
    this.centre = new THREE.Vector3(depart.x, depart.y - 1.5 + 0.55, depart.z);
    const vue = Number(p.get('vue') ?? 0.5);
    this.versCamera = new THREE.Vector3(depart.dirX, 0, depart.dirZ).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), vue);
    // Côté droit de l'image : le premier costume est à gauche.
    const droite = new THREE.Vector3().crossVectors(this.versCamera.clone().negate(), new THREE.Vector3(0, 1, 0));
    this.camera = new THREE.PerspectiveCamera(30, aspect, 0.2, 6000);

    const ecart = this.pose === 'planeur' ? 2.1 : 1.5;
    const choix = (p.get('tenues') ?? '0,1,2')
      .split(',')
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0 && n < TENUES.length)
      .slice(0, 3);
    choix.forEach((index, i) => {
      const tenue = TENUES[index];
      const avatar = new Avatar(index);
      scene.add(avatar.racine);
      this.avatars.push(avatar);
      const pos = this.centre.clone().addScaledVector(droite, (i - (choix.length - 1) / 2) * ecart);
      if (this.pose === 'planeur' || this.pose === 'air' || this.pose === 'balancement') pos.y += 1.2;
      this.faux.push({
        etat: 'sol',
        vitesse: new THREE.Vector3(),
        orientation: this.versCamera.clone(),
        position: pos,
        ancrage: null,
        normaleMur: new THREE.Vector3(),
        main: i % 2 === 0 ? 1 : -1,
        plonge: false,
        tempsEtat: 1,
      });
      const etiquette = document.createElement('div');
      etiquette.className = 'etiquette-vitrine';
      etiquette.innerHTML = `<b>${index + 1} · ${tenue.nom}</b><span>${tenue.devise}</span>`;
      etiquette.dataset.tenue = tenue.id;
      if (!p.has('nu')) document.body.appendChild(etiquette);
      this.etiquettes.push(etiquette);
    });
    document.body.classList.add('mode-vitrine');
  }

  redimensionner(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  mettreAJour(dt: number, temps: number) {
    const angle = this.angleFixe ?? temps * 0.35;
    const regard = this.versCamera.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
    const haut = new THREE.Vector3(0, 1, 0);

    this.faux.forEach((f, i) => {
      f.orientation.copy(regard);
      switch (this.pose) {
        case 'course':
          f.etat = 'sol';
          f.vitesse.copy(regard).multiplyScalar(16);
          break;
        case 'balancement':
          f.etat = 'balancement';
          f.vitesse.copy(regard).multiplyScalar(24).addScaledVector(haut, 4 + i * 2);
          f.ancrage = f.position.clone().addScaledVector(haut, 12).addScaledVector(regard, 2);
          break;
        case 'planeur':
          f.etat = 'planeur';
          f.vitesse.copy(regard).multiplyScalar(22).addScaledVector(haut, -4);
          break;
        case 'air':
          f.etat = 'air';
          f.vitesse.copy(regard).multiplyScalar(14).addScaledVector(haut, 6);
          break;
        default:
          f.etat = 'sol';
          f.vitesse.set(0, 0, 0);
          break;
      }
      // Le héros est immobile : on simule l'air qui défile pour que l'écharpe flotte.
      this.avatars[i].vent.copy(f.vitesse).multiplyScalar(-1);
      this.avatars[i].mettreAJour(dt, f.position, f as unknown as Joueur, temps);
    });

    // Caméra fixe face au groupe, légèrement en contre-plongée (héroïque).
    const distance = this.pose === 'planeur' ? 9.5 : 6.6;
    const cible = this.centre.clone().addScaledVector(haut, this.pose === 'repos' || this.pose === 'course' ? 0.45 : 1.4);
    this.camera.position.copy(cible).addScaledVector(this.versCamera, distance).addScaledVector(haut, this.pose === 'planeur' ? 2.6 : -0.1);
    this.camera.lookAt(cible);
    this.camera.updateMatrixWorld();

    // Étiquettes au-dessus de chaque héros.
    const p = new THREE.Vector3();
    this.faux.forEach((f, i) => {
      p.copy(f.position).addScaledVector(haut, f.etat === 'sol' ? 1.75 : 2.3).project(this.camera);
      const e = this.etiquettes[i];
      const y = Math.max(78, ((1 - p.y) / 2) * window.innerHeight);
      e.style.transform = `translate(-50%, -100%) translate(${((p.x + 1) / 2) * window.innerWidth}px, ${y}px)`;
    });
  }
}

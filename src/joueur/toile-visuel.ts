// Dessin des fils de toile : un trait blanc cerné d'encre, à épaisseur constante à
// l'écran, qui « part » de la main et file jusqu'au point d'accroche, où il s'écrase
// en une petite étoile.

import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

interface Fil {
  ligne: Line2;
  encre: Line2;
  impact: THREE.Sprite;
  geometrie: LineGeometry;
  actif: boolean;
  depart: THREE.Vector3;
  arrivee: THREE.Vector3;
  progression: number; // 0 → 1 pendant le tir
  vie: number; // < 0 : permanent tant qu'on le tient
  main: number;
  attache: boolean; // suit la main du joueur
  age: number; // depuis l'accroche (étoile d'impact)
}

const NB_POINTS = 12;

export class ToileVisuel {
  readonly groupe = new THREE.Group();
  private readonly fils: Fil[] = [];
  private readonly materiau: LineMaterial;
  private readonly materiauEncre: LineMaterial;
  private readonly tampon = new Float32Array(NB_POINTS * 3);

  constructor() {
    this.materiau = new LineMaterial({
      color: 0xf4f8ff,
      linewidth: 3,
      worldUnits: false,
    });
    this.materiauEncre = new LineMaterial({
      color: 0x1b1230,
      linewidth: 5.6,
      worldUnits: false,
    });
    const etoile = new THREE.SpriteMaterial({ map: textureImpact(), depthWrite: false });
    for (let i = 0; i < 4; i++) {
      const geometrie = new LineGeometry();
      geometrie.setPositions(this.tampon);
      // Le trait d'encre passe d'abord ; le blanc, à la même profondeur, le recouvre.
      const encre = new Line2(geometrie, this.materiauEncre);
      encre.renderOrder = 1;
      const ligne = new Line2(geometrie, this.materiau);
      ligne.renderOrder = 2;
      const impact = new THREE.Sprite(etoile);
      impact.renderOrder = 3;
      for (const o of [encre, ligne, impact]) {
        o.frustumCulled = false;
        o.visible = false;
        this.groupe.add(o);
      }
      this.fils.push({
        ligne,
        encre,
        impact,
        geometrie,
        actif: false,
        depart: new THREE.Vector3(),
        arrivee: new THREE.Vector3(),
        progression: 0,
        vie: 0,
        main: 1,
        attache: true,
        age: 0,
      });
    }
  }

  redimensionner(largeur: number, hauteur: number, echelle: number) {
    this.materiau.resolution.set(largeur, hauteur);
    this.materiau.linewidth = 3 * echelle;
    this.materiauEncre.resolution.set(largeur, hauteur);
    this.materiauEncre.linewidth = 5.6 * echelle;
  }

  private libre(): Fil {
    return this.fils.find((f) => !f.actif) ?? this.fils[0];
  }

  /** Fil tenu pendant un balancement ou un zip (jusqu'à `relacher`). */
  tirerTenu(main: number, arrivee: THREE.Vector3) {
    this.relacherTenus();
    const f = this.libre();
    f.actif = true;
    f.arrivee.copy(arrivee);
    f.progression = 0;
    f.vie = -1;
    f.main = main;
    f.attache = true;
  }

  /** Fil bref (propulsion) qui disparaît tout seul. */
  tirerBref(main: number, arrivee: THREE.Vector3, duree = 0.22) {
    const f = this.libre();
    f.actif = true;
    f.arrivee.copy(arrivee);
    f.progression = 0;
    f.vie = duree;
    f.main = main;
    f.attache = true;
  }

  relacherTenus() {
    for (const f of this.fils) {
      if (f.actif && f.vie < 0) {
        // Le fil lâché reste un instant, détaché de la main.
        f.vie = 0.12;
        f.attache = false;
      }
    }
  }

  mettreAJour(dt: number, mainG: THREE.Vector3, mainD: THREE.Vector3) {
    for (const f of this.fils) {
      if (!f.actif) {
        f.ligne.visible = f.encre.visible = f.impact.visible = false;
        continue;
      }
      if (f.attache) f.depart.copy(f.main === 1 ? mainD : mainG);
      f.progression = Math.min(1, f.progression + dt / 0.07);
      if (f.vie >= 0) {
        f.vie -= dt;
        if (f.vie <= 0) {
          f.actif = false;
          f.ligne.visible = f.encre.visible = f.impact.visible = false;
          continue;
        }
      }
      // Pendant le tir le fil ondule un peu, puis se tend.
      const bout = new THREE.Vector3().lerpVectors(f.depart, f.arrivee, f.progression);
      const ondulation = (1 - f.progression) * 0.6 + (f.attache ? 0 : 0.8);
      const longueur = f.depart.distanceTo(bout);
      for (let i = 0; i < NB_POINTS; i++) {
        const t = i / (NB_POINTS - 1);
        const x = f.depart.x + (bout.x - f.depart.x) * t;
        const y = f.depart.y + (bout.y - f.depart.y) * t - Math.sin(t * Math.PI) * ondulation * longueur * 0.04;
        const z = f.depart.z + (bout.z - f.depart.z) * t;
        this.tampon[i * 3] = x;
        this.tampon[i * 3 + 1] = y;
        this.tampon[i * 3 + 2] = z;
      }
      f.geometrie.setPositions(this.tampon);
      f.ligne.visible = f.encre.visible = true;
      // L'étoile d'impact apparaît quand le fil touche, gonfle puis se pose.
      f.impact.visible = f.progression >= 1 && f.attache;
      if (f.impact.visible) {
        f.impact.position.copy(f.arrivee);
        const taille = 0.9 + 0.5 * Math.exp(-f.age * 14);
        f.impact.scale.setScalar(taille);
        f.age += dt;
      } else {
        f.age = 0;
      }
    }
  }
}

/** Petite étoile blanche cernée d'encre, dessinée une fois dans un canevas. */
function textureImpact(): THREE.Texture {
  const t = 128;
  const canevas = document.createElement('canvas');
  canevas.width = canevas.height = t;
  const ctx = canevas.getContext('2d')!;
  ctx.translate(t / 2, t / 2);
  ctx.beginPath();
  const branches = 7;
  for (let i = 0; i <= branches * 2; i++) {
    const a = (i / (branches * 2)) * Math.PI * 2;
    const r = i % 2 === 0 ? t * 0.42 : t * 0.17;
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = t * 0.07;
  ctx.strokeStyle = '#1b1230';
  ctx.stroke();
  ctx.fillStyle = '#f4f8ff';
  ctx.fill();
  const texture = new THREE.CanvasTexture(canevas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

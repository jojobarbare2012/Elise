// Construction des maillages de la ville à partir des données générées.
// Les bâtiments sont fusionnés par quartier (un appel de dessin par quartier).

import * as THREE from 'three';
import type { Boite, Ville, Batiment, Accessoire } from './ville';
import { STYLES } from './ville';
import { materiauBatiments, materiauChaussee, materiauEau, materiauToon, type UniformsVille } from '../rendu/materiaux';

const STYLE_UNI = 5;

interface Attributs {
  couleur: THREE.Color;
  style: number;
  graine: number;
  hauteurEtage: number;
  travee: number;
  eclairage: number;
  vitrine: number;
}

class Lot {
  positions: number[] = [];
  normales: number[] = [];
  couleurs: number[] = [];
  params: number[] = [];
  extra: number[] = [];
  indices: number[] = [];

  private sommet(x: number, y: number, z: number, n: THREE.Vector3, a: Attributs) {
    this.positions.push(x, y, z);
    this.normales.push(n.x, n.y, n.z);
    this.couleurs.push(a.couleur.r, a.couleur.g, a.couleur.b);
    this.params.push(a.style, a.graine, a.hauteurEtage, a.travee);
    this.extra.push(a.eclairage, a.vitrine, 0, 0);
    return this.positions.length / 3 - 1;
  }

  /** Quadrilatère o, o+du, o+du+dv, o+dv orienté selon la normale n. */
  quad(o: THREE.Vector3, du: THREE.Vector3, dv: THREE.Vector3, n: THREE.Vector3, a: Attributs) {
    const croix = new THREE.Vector3().crossVectors(du, dv);
    if (croix.dot(n) < 0) {
      const t = du;
      du = dv;
      dv = t;
    }
    const i0 = this.sommet(o.x, o.y, o.z, n, a);
    const i1 = this.sommet(o.x + du.x, o.y + du.y, o.z + du.z, n, a);
    const i2 = this.sommet(o.x + du.x + dv.x, o.y + du.y + dv.y, o.z + du.z + dv.z, n, a);
    const i3 = this.sommet(o.x + dv.x, o.y + dv.y, o.z + dv.z, n, a);
    this.indices.push(i0, i1, i2, i0, i2, i3);
  }

  boite(b: Boite, a: Attributs, dessous = false) {
    const dx = b.maxX - b.minX;
    const dy = b.maxY - b.minY;
    const dz = b.maxZ - b.minZ;
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    this.quad(V(b.minX, b.maxY, b.minZ), V(dx, 0, 0), V(0, 0, dz), V(0, 1, 0), a);
    if (dessous) this.quad(V(b.minX, b.minY, b.minZ), V(dx, 0, 0), V(0, 0, dz), V(0, -1, 0), a);
    this.quad(V(b.minX, b.minY, b.minZ), V(dx, 0, 0), V(0, dy, 0), V(0, 0, -1), a);
    this.quad(V(b.minX, b.minY, b.maxZ), V(dx, 0, 0), V(0, dy, 0), V(0, 0, 1), a);
    this.quad(V(b.minX, b.minY, b.minZ), V(0, 0, dz), V(0, dy, 0), V(-1, 0, 0), a);
    this.quad(V(b.maxX, b.minY, b.minZ), V(0, 0, dz), V(0, dy, 0), V(1, 0, 0), a);
  }

  cylindre(cx: number, y0: number, cz: number, r: number, h: number, seg: number, a: Attributs, couvercle = true) {
    const base = this.positions.length / 3;
    for (let i = 0; i <= seg; i++) {
      const t = (i / seg) * Math.PI * 2;
      const nx = Math.cos(t);
      const nz = Math.sin(t);
      const n = new THREE.Vector3(nx, 0, nz);
      this.sommet(cx + nx * r, y0, cz + nz * r, n, a);
      this.sommet(cx + nx * r, y0 + h, cz + nz * r, n, a);
    }
    for (let i = 0; i < seg; i++) {
      const k = base + i * 2;
      this.indices.push(k, k + 1, k + 3, k, k + 3, k + 2);
    }
    if (couvercle) {
      const n = new THREE.Vector3(0, 1, 0);
      const centre = this.sommet(cx, y0 + h, cz, n, a);
      const debut = this.positions.length / 3;
      for (let i = 0; i <= seg; i++) {
        const t = (i / seg) * Math.PI * 2;
        this.sommet(cx + Math.cos(t) * r, y0 + h, cz + Math.sin(t) * r, n, a);
      }
      for (let i = 0; i < seg; i++) this.indices.push(centre, debut + i + 1, debut + i);
    }
  }

  cone(cx: number, y0: number, cz: number, r: number, h: number, seg: number, a: Attributs) {
    const pente = r / h;
    for (let i = 0; i < seg; i++) {
      const t0 = (i / seg) * Math.PI * 2;
      const t1 = ((i + 1) / seg) * Math.PI * 2;
      const tm = (t0 + t1) / 2;
      const n = new THREE.Vector3(Math.cos(tm), pente, Math.sin(tm)).normalize();
      const s = this.sommet(cx, y0 + h, cz, n, a);
      const p0 = this.sommet(cx + Math.cos(t0) * r, y0, cz + Math.sin(t0) * r, n, a);
      const p1 = this.sommet(cx + Math.cos(t1) * r, y0, cz + Math.sin(t1) * r, n, a);
      this.indices.push(s, p1, p0);
    }
  }

  geometrie(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normales, 3));
    g.setAttribute('aCouleur', new THREE.Float32BufferAttribute(this.couleurs, 3));
    g.setAttribute('aParams', new THREE.Float32BufferAttribute(this.params, 4));
    g.setAttribute('aExtra', new THREE.Float32BufferAttribute(this.extra, 4));
    g.setIndex(this.positions.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.indices, 1) : new THREE.Uint16BufferAttribute(this.indices, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }

  get vide() {
    return this.indices.length === 0;
  }
}

function uni(hex: number): Attributs {
  return { couleur: new THREE.Color(hex), style: STYLE_UNI, graine: 0, hauteurEtage: 3, travee: 3, eclairage: 0, vitrine: 0 };
}

function attributsBatiment(b: Batiment): Attributs {
  return {
    couleur: new THREE.Color(b.couleur),
    style: STYLES.indexOf(b.style),
    graine: b.graine,
    hauteurEtage: b.hauteurEtage,
    travee: b.largeurTravee,
    eclairage: b.eclairage,
    vitrine: b.vitrine ? 1 : 0,
  };
}

function couleurCorniche(b: Batiment): number {
  const c = new THREE.Color(b.couleur);
  if (b.style === 'brique') return 0xd9ccb4;
  if (b.style === 'deco') return c.offsetHSL(0, -0.05, 0.08).getHex();
  return c.offsetHSL(0, 0, -0.08).getHex();
}

function ajouterAccessoire(lot: Lot, a: Accessoire, b: Batiment, panneaux: Accessoire[]) {
  switch (a.type) {
    case 'boite':
      lot.boite(a.boite, uni(a.couleur));
      break;
    case 'chateauEau': {
      const pied = uni(0x3b3036);
      const d = a.rayon * 0.62;
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const x = a.x + sx * d;
        const z = a.z + sz * d;
        lot.boite({ minX: x - 0.18, minY: a.y, minZ: z - 0.18, maxX: x + 0.18, maxY: a.y + 3.1, maxZ: z + 0.18 }, pied);
      }
      lot.cylindre(a.x, a.y + 3, a.z, a.rayon, a.hauteur, 14, uni(0x9c6b45), false);
      lot.cone(a.x, a.y + 3 + a.hauteur, a.z, a.rayon * 1.08, a.rayon * 0.7, 14, uni(0x5b3b2c));
      break;
    }
    case 'antenne':
      lot.cylindre(a.x, a.y, a.z, 0.18, a.hauteur, 6, uni(0x4a4f5c));
      lot.boite({ minX: a.x - 0.6, minY: a.y + a.hauteur * 0.7, minZ: a.z - 0.06, maxX: a.x + 0.6, maxY: a.y + a.hauteur * 0.7 + 0.12, maxZ: a.z + 0.06 }, uni(0x4a4f5c));
      break;
    case 'fleche':
      lot.cone(a.x, a.y, a.z, a.rayon, a.hauteur, 8, uni(couleurCorniche(b)));
      lot.cylindre(a.x, a.y + a.hauteur * 0.9, a.z, 0.15, a.hauteur * 0.35, 6, uni(0xd0d4dc));
      break;
    case 'panneau': {
      // Montants ; le panneau illustré est dessiné à part (texture).
      const montant = uni(0x2f2b3a);
      const lx = a.normaleX !== 0 ? 0 : a.largeur / 2 - 0.5;
      const lz = a.normaleX !== 0 ? a.largeur / 2 - 0.5 : 0;
      for (const s of [-1, 1]) {
        const x = a.x + s * lx - a.normaleX * 0.4;
        const z = a.z + s * lz - a.normaleZ * 0.4;
        lot.boite({ minX: x - 0.15, minY: a.y - 1.5, minZ: z - 0.15, maxX: x + 0.15, maxY: a.y + a.hauteur, maxZ: z + 0.15 }, montant);
      }
      panneaux.push(a);
      break;
    }
  }
}

export interface MaillagesVille {
  groupe: THREE.Group;
  panneaux: Accessoire[];
  materiauBatiments: THREE.Material;
}

export function construireVille(ville: Ville, u: UniformsVille): MaillagesVille {
  const groupe = new THREE.Group();
  groupe.name = 'ville';
  const materiau = materiauBatiments(u);

  // ---- Bâtiments, regroupés par quartier.
  const TAILLE_QUARTIER = 260;
  const lots = new Map<string, Lot>();
  const lotPour = (x: number, z: number) => {
    const cle = `${Math.floor(x / TAILLE_QUARTIER)},${Math.floor(z / TAILLE_QUARTIER)}`;
    let l = lots.get(cle);
    if (!l) lots.set(cle, (l = new Lot()));
    return l;
  };
  const panneaux: Accessoire[] = [];
  for (const b of ville.batiments) {
    const e0 = b.etages[0];
    const lot = lotPour((e0.minX + e0.maxX) / 2, (e0.minZ + e0.maxZ) / 2);
    const a = attributsBatiment(b);
    for (const e of b.etages) lot.boite(e, a);
    const ac = uni(couleurCorniche(b));
    for (const c of b.corniches) lot.boite(c, ac, true);
    for (const acc of b.accessoires) ajouterAccessoire(lot, acc, b, panneaux);
  }
  for (const lot of lots.values()) {
    if (lot.vide) continue;
    const m = new THREE.Mesh(lot.geometrie(), materiau);
    m.castShadow = true;
    m.receiveShadow = true;
    groupe.add(m);
  }

  // ---- Sol : trottoirs, parcs, place.
  const sol = new Lot();
  const trottoir = uni(0xa7a2a0);
  const herbe = uni(0x58b368);
  const allee = uni(0xe3cf9f);
  const dalles = uni(0xd8c8b4);
  for (const il of ville.ilots) {
    const h = il.type === 'parc' ? 0.35 : 0.22;
    const coul = il.type === 'parc' ? herbe : il.type === 'place' ? dalles : trottoir;
    sol.boite({ minX: il.minX, minY: -0.5, minZ: il.minZ, maxX: il.maxX, maxY: h, maxZ: il.maxZ }, coul);
    if (il.type === 'parc') {
      const cx = (il.minX + il.maxX) / 2;
      const cz = (il.minZ + il.maxZ) / 2;
      sol.boite({ minX: cx - 3.5, minY: 0, minZ: il.minZ, maxX: cx + 3.5, maxY: h + 0.04, maxZ: il.maxZ }, allee);
      sol.boite({ minX: il.minX, minY: 0, minZ: cz - 3.5, maxX: il.maxX, maxY: h + 0.04, maxZ: cz + 3.5 }, allee);
      sol.boite({ minX: il.minX, minY: 0, minZ: il.minZ, maxX: il.maxX, maxY: h + 0.03, maxZ: il.minZ + 3 }, allee);
    }
    if (il.type === 'place') {
      const cx = (il.minX + il.maxX) / 2;
      const cz = (il.minZ + il.maxZ) / 2;
      sol.cylindre(cx, 0.2, cz, 9, 0.8, 24, uni(0xcfc0a8));
      sol.cylindre(cx, 0.2, cz, 7.8, 0.85, 24, uni(0x3fa7c4));
      sol.cylindre(cx, 0.2, cz, 1.4, 3.2, 12, uni(0xcfc0a8));
    }
  }
  const maillageSol = new THREE.Mesh(sol.geometrie(), materiau);
  maillageSol.receiveShadow = true;
  groupe.add(maillageSol);

  // ---- Chaussée (dalle de terre ferme) et mer.
  const pasX = ville.largeurIlot + ville.largeurAvenue;
  const pasZ = ville.profondeurIlot + ville.largeurRue;
  const largeur = ville.maxX - ville.minX;
  const profondeur = ville.maxZ - ville.minZ;
  const chaussee = new THREE.Mesh(
    new THREE.PlaneGeometry(largeur, profondeur, 1, 1).rotateX(-Math.PI / 2),
    materiauChaussee({ x0: ville.minX, z0: ville.minZ, pasX, pasZ, avenue: ville.largeurAvenue, rue: ville.largeurRue }),
  );
  chaussee.position.set((ville.minX + ville.maxX) / 2, 0, (ville.minZ + ville.maxZ) / 2);
  chaussee.receiveShadow = true;
  groupe.add(chaussee);

  const quai = new Lot();
  const pierre = uni(0x8f8a86);
  const e = 3;
  quai.boite({ minX: ville.minX - e, minY: -8, minZ: ville.minZ - e, maxX: ville.maxX + e, maxY: 0.3, maxZ: ville.minZ }, pierre);
  quai.boite({ minX: ville.minX - e, minY: -8, minZ: ville.maxZ, maxX: ville.maxX + e, maxY: 0.3, maxZ: ville.maxZ + e }, pierre);
  quai.boite({ minX: ville.minX - e, minY: -8, minZ: ville.minZ, maxX: ville.minX, maxY: 0.3, maxZ: ville.maxZ }, pierre);
  quai.boite({ minX: ville.maxX, minY: -8, minZ: ville.minZ, maxX: ville.maxX + e, maxY: 0.3, maxZ: ville.maxZ }, pierre);
  // Bollards le long des quais.
  for (let x = ville.minX; x < ville.maxX; x += 9) {
    quai.cylindre(x, 0.3, ville.minZ - 1.5, 0.25, 0.9, 6, uni(0x2f2b3a));
    quai.cylindre(x, 0.3, ville.maxZ + 1.5, 0.25, 0.9, 6, uni(0x2f2b3a));
  }
  const maillageQuai = new THREE.Mesh(quai.geometrie(), materiau);
  maillageQuai.receiveShadow = true;
  groupe.add(maillageQuai);

  const eau = new THREE.Mesh(new THREE.PlaneGeometry(14000, 14000, 1, 1).rotateX(-Math.PI / 2), materiauEau(u));
  eau.position.y = -1.6;
  eau.receiveShadow = true;
  groupe.add(eau);

  // ---- Mobilier urbain et végétation (instanciés).
  groupe.add(construireLampadaires(ville));
  groupe.add(construireArbres(ville));
  groupe.add(construireVoitures(ville));
  groupe.add(construireLointain(ville));

  return { groupe, panneaux, materiauBatiments: materiau };
}

function construireLampadaires(ville: Ville): THREE.InstancedMesh {
  const mat = materiauToon(0x2a3340);
  const poteau = new THREE.CylinderGeometry(0.09, 0.13, 6.5, 6).translate(0, 3.25, 0);
  const bras = new THREE.BoxGeometry(0.12, 0.12, 2.2).translate(0, 6.4, 1.0);
  const tete = new THREE.BoxGeometry(0.5, 0.22, 0.9).translate(0, 6.3, 2.0);
  const g = fusionner([poteau, bras, tete]);
  const im = new THREE.InstancedMesh(g, mat, ville.lampadaires.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  ville.lampadaires.forEach((l, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), l.angle);
    m.compose(new THREE.Vector3(l.x, 0.2, l.z), q, new THREE.Vector3(1, 1, 1));
    im.setMatrixAt(i, m);
  });
  im.castShadow = true;
  return im;
}

function construireArbres(ville: Ville): THREE.Group {
  const g = new THREE.Group();
  const tronc = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.35, 3, 6).translate(0, 1.5, 0), materiauToon(0x6b4630), ville.arbres.length);
  const feuillage = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.6, 1).translate(0, 4.6, 0), materiauToon(0xffffff), ville.arbres.length);
  const m = new THREE.Matrix4();
  const verts = [0x3f9d4f, 0x4fb35a, 0x2f8a52, 0x67b84a, 0x3c8f6a];
  const c = new THREE.Color();
  ville.arbres.forEach((a, i) => {
    const s = a.taille;
    m.makeScale(s, s, s).setPosition(a.x, 0.3, a.z);
    tronc.setMatrixAt(i, m);
    m.makeScale(s * 1.1, s * (0.9 + ((i * 7) % 5) * 0.06), s * 1.1).setPosition(a.x, 0.3, a.z);
    feuillage.setMatrixAt(i, m);
    feuillage.setColorAt(i, c.setHex(verts[i % verts.length]));
  });
  tronc.castShadow = feuillage.castShadow = true;
  feuillage.receiveShadow = true;
  g.add(tronc, feuillage);
  return g;
}

function construireVoitures(ville: Ville): THREE.InstancedMesh {
  const caisse = new THREE.BoxGeometry(1.9, 0.75, 4.4).translate(0, 0.65, 0);
  const habitacle = new THREE.BoxGeometry(1.7, 0.6, 2.3).translate(0, 1.32, -0.2);
  const roues = new THREE.BoxGeometry(2.0, 0.55, 3.0).translate(0, 0.3, 0);
  // Couleurs de sommets : carrosserie blanche (teintée par instance), vitres et roues sombres.
  const teinter = (geo: THREE.BufferGeometry, hex: number) => {
    const col = new THREE.Color(hex);
    const n = geo.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([col.r, col.g, col.b], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return geo;
  };
  const g = fusionner([teinter(caisse, 0xffffff), teinter(habitacle, 0x26304a), teinter(roues, 0x1a1a22)]);
  const mat = materiauToon(0xffffff, { vertexColors: true });
  const im = new THREE.InstancedMesh(g, mat, ville.voitures.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const c = new THREE.Color();
  ville.voitures.forEach((v, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), v.angle);
    m.compose(new THREE.Vector3(v.x, 0, v.z), q, new THREE.Vector3(1, 1, 1));
    im.setMatrixAt(i, m);
    im.setColorAt(i, c.setHex(v.couleur));
  });
  im.castShadow = true;
  im.receiveShadow = true;
  return im;
}

/** Rives lointaines : collines et une autre ville de l'autre côté de la baie. */
function construireLointain(ville: Ville): THREE.Group {
  const g = new THREE.Group();
  const lot = new Lot();
  const cx = (ville.minX + ville.maxX) / 2;
  const cz = (ville.minZ + ville.maxZ) / 2;
  let graine = 7;
  const alea = () => {
    graine = (graine * 16807) % 2147483647;
    return graine / 2147483647;
  };
  // Collines tout autour.
  for (let i = 0; i < 70; i++) {
    const t = (i / 70) * Math.PI * 2;
    const r = 3400 + alea() * 900;
    const x = cx + Math.cos(t) * r;
    const z = cz + Math.sin(t) * r;
    lot.cone(x, -2, z, 380 + alea() * 420, 120 + alea() * 260, 7, uni(alea() < 0.5 ? 0x6c8f6a : 0x7d9a72));
  }
  // Ville d'en face (à l'est, de l'autre côté de l'eau).
  for (let i = 0; i < 90; i++) {
    const x = ville.maxX + 1300 + alea() * 900;
    const z = cz - 900 + alea() * 1800;
    const w = 25 + alea() * 45;
    const h = 30 + Math.pow(alea(), 2) * 220;
    lot.boite({ minX: x, minY: -2, minZ: z, maxX: x + w, maxY: h, maxZ: z + w }, uni(alea() < 0.5 ? 0x8d8fb5 : 0xa497b8));
  }
  const m = new THREE.Mesh(lot.geometrie(), materiauBatimentsLointains());
  g.add(m);
  return g;
}

let matLointain: THREE.Material | null = null;
function materiauBatimentsLointains(): THREE.Material {
  if (matLointain) return matLointain;
  const m = materiauToon(0xffffff);
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aCouleur;\nvarying vec3 vCouleur;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvCouleur = aCouleur;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCouleur;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vCouleur;');
  };
  m.customProgramCacheKey = () => 'lointain-v1';
  matLointain = m;
  return m;
}

/** Fusion simple de géométries indexées ou non (mêmes attributs). */
function fusionner(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const non = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const noms = Object.keys(non[0].attributes);
  const sortie = new THREE.BufferGeometry();
  for (const nom of noms) {
    const taille = non[0].getAttribute(nom).itemSize;
    const total = non.reduce((s, g) => s + g.getAttribute(nom).count * taille, 0);
    const arr = new Float32Array(total);
    let o = 0;
    for (const g of non) {
      const a = g.getAttribute(nom).array as Float32Array;
      arr.set(a, o);
      o += a.length;
    }
    sortie.setAttribute(nom, new THREE.BufferAttribute(arr, taille));
  }
  sortie.computeBoundingSphere();
  return sortie;
}

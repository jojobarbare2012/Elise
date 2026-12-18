// Construction des maillages de la ville à partir des données générées.
// Les bâtiments sont fusionnés par quartier (un appel de dessin par quartier).

import * as THREE from 'three';
import type { Boite, Ville, Batiment, Accessoire } from './ville';
import { STYLES } from './ville';
import { materiauBatiments, materiauChaussee, materiauEau, materiauToon, type UniformsVille } from '../rendu/materiaux';
import { ajouterDetails, STYLE_TROTTOIR, STYLE_UNI, type Attributs, type Constructeur } from './details-ville';

class Lot implements Constructeur {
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

/**
 * Corniche : un anneau autour du volume qu'elle ceinture, pas une dalle pleine. Pleine,
 * sa face du dessus se confondait avec le toit et les deux se disputaient la profondeur
 * (des marches d'escalier claires et sombres sur les toits vus de loin).
 */
function anneauCorniche(lot: Lot, c: Boite, b: Batiment, a: Attributs) {
  let e: Boite | undefined;
  for (const v of b.etages) {
    const dedans = v.minX >= c.minX && v.maxX <= c.maxX && v.minZ >= c.minZ && v.maxZ <= c.maxZ;
    const meme = v.minY < c.maxY - 0.01 && v.maxY > c.minY + 0.01;
    if (dedans && meme && (!e || v.maxX - v.minX > e.maxX - e.minX)) e = v;
  }
  if (!e) {
    lot.boite(c, a, true);
    return;
  }
  const y = { minY: c.minY, maxY: c.maxY };
  lot.boite({ ...y, minX: c.minX, maxX: c.maxX, minZ: c.minZ, maxZ: e.minZ }, a, true);
  lot.boite({ ...y, minX: c.minX, maxX: c.maxX, minZ: e.maxZ, maxZ: c.maxZ }, a, true);
  lot.boite({ ...y, minX: c.minX, maxX: e.minX, minZ: e.minZ, maxZ: e.maxZ }, a, true);
  lot.boite({ ...y, minX: e.maxX, maxX: c.maxX, minZ: e.minZ, maxZ: e.maxZ }, a, true);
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
  const lots = new Map<string, { plein: Lot; fer: Lot }>();
  const lotPour = (x: number, z: number) => {
    const cle = `${Math.floor(x / TAILLE_QUARTIER)},${Math.floor(z / TAILLE_QUARTIER)}`;
    let l = lots.get(cle);
    if (!l) lots.set(cle, (l = { plein: new Lot(), fer: new Lot() }));
    return l;
  };
  const panneaux: Accessoire[] = [];
  for (const b of ville.batiments) {
    const e0 = b.etages[0];
    const l = lotPour((e0.minX + e0.maxX) / 2, (e0.minZ + e0.maxZ) / 2);
    const lot = l.plein;
    const a = attributsBatiment(b);
    for (const e of b.etages) lot.boite(e, a);
    const corniche = couleurCorniche(b);
    const ac = uni(corniche);
    for (const c of b.corniches) anneauCorniche(lot, c, b, ac);
    for (const acc of b.accessoires) ajouterAccessoire(lot, acc, b, panneaux);
    ajouterDetails(l, b, ville, corniche);
  }
  for (const { plein, fer } of lots.values()) {
    if (!plein.vide) {
      const m = new THREE.Mesh(plein.geometrie(), materiau);
      m.castShadow = true;
      m.receiveShadow = true;
      groupe.add(m);
    }
    if (!fer.vide) {
      // La ferronnerie ajourée ne porte pas d'ombre : la carte d'ombres en ferait des aplats.
      const m = new THREE.Mesh(fer.geometrie(), materiau);
      m.receiveShadow = true;
      groupe.add(m);
    }
  }

  // ---- Sol : trottoirs, parcs, place.
  const sol = new Lot();
  const trottoir = { ...uni(0xa9a3a0), style: STYLE_TROTTOIR };
  const herbe = uni(0x58b368);
  const allee = uni(0xe3cf9f);
  const dalles = { ...uni(0xd8c8b4), style: STYLE_TROTTOIR };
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

function construireLampadaires(ville: Ville): THREE.Group {
  const groupe = new THREE.Group();
  const mat = materiauToon(0x2a3340);
  const socle = new THREE.CylinderGeometry(0.2, 0.24, 0.6, 8).translate(0, 0.3, 0);
  const poteau = new THREE.CylinderGeometry(0.08, 0.12, 6.5, 8).translate(0, 3.25, 0);
  const bras = new THREE.BoxGeometry(0.1, 0.1, 2.2).translate(0, 6.4, 1.0);
  const tete = new THREE.BoxGeometry(0.5, 0.2, 0.9).translate(0, 6.32, 2.0);
  const g = fusionner([socle, poteau, bras, tete]);
  const im = new THREE.InstancedMesh(g, mat, ville.lampadaires.length);
  // Ampoule : un aplat lumineux sous la tête, que le halo du post-traitement fait briller.
  const verre = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.38, 0.05, 0.72).translate(0, 6.2, 2.0),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe2a6).multiplyScalar(1.6) }),
    ville.lampadaires.length,
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  ville.lampadaires.forEach((l, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), l.angle);
    m.compose(new THREE.Vector3(l.x, 0.2, l.z), q, new THREE.Vector3(1, 1, 1));
    im.setMatrixAt(i, m);
    verre.setMatrixAt(i, m);
  });
  im.castShadow = true;
  groupe.add(im, verre);
  return groupe;
}

function construireArbres(ville: Ville): THREE.Group {
  const g = new THREE.Group();
  const bois = fusionner([
    new THREE.CylinderGeometry(0.18, 0.32, 3.2, 7).translate(0, 1.6, 0),
    new THREE.CylinderGeometry(0.06, 0.12, 1.8, 5).rotateZ(-0.7).translate(0.55, 3.3, 0),
    new THREE.CylinderGeometry(0.06, 0.12, 1.6, 5).rotateZ(0.8).rotateY(0.9).translate(-0.35, 3.2, -0.3),
  ]);
  const tronc = new THREE.InstancedMesh(bois, materiauToon(0x6b4630), ville.arbres.length);
  // Feuillage en grappe : plusieurs boules facettées plutôt qu'une sphère.
  const boule = (r: number, x: number, y: number, z: number) => new THREE.IcosahedronGeometry(r, 1).translate(x, y, z);
  const grappe = fusionner([boule(2.1, 0, 4.7, 0), boule(1.5, 1.4, 4.2, 0.5), boule(1.6, -1.3, 4.3, -0.4), boule(1.4, 0.3, 5.9, -0.2), boule(1.3, -0.2, 4.0, 1.4)]);
  const feuillage = new THREE.InstancedMesh(grappe, materiauToon(0xffffff), ville.arbres.length);
  const m = new THREE.Matrix4();
  const r = new THREE.Matrix4();
  const verts = [0x3f9d4f, 0x4fb35a, 0x2f8a52, 0x67b84a, 0x3c8f6a];
  const c = new THREE.Color();
  ville.arbres.forEach((a, i) => {
    const s = a.taille;
    r.makeRotationY(i * 2.39996);
    m.makeScale(s, s, s).premultiply(r).setPosition(a.x, 0.3, a.z);
    tronc.setMatrixAt(i, m);
    m.makeScale(s * 1.05, s * (0.9 + ((i * 7) % 5) * 0.06), s * 1.05).premultiply(r).setPosition(a.x, 0.3, a.z);
    feuillage.setMatrixAt(i, m);
    feuillage.setColorAt(i, c.setHex(verts[i % verts.length]));
  });
  tronc.castShadow = feuillage.castShadow = true;
  feuillage.receiveShadow = true;
  g.add(tronc, feuillage);
  return g;
}

const JAUNE_TAXI = 0xf1c40f;

function construireVoitures(ville: Ville): THREE.Group {
  // Couleurs de sommets : carrosserie blanche (teintée par instance), le reste fixe.
  const teinter = (geo: THREE.BufferGeometry, hex: number) => {
    const col = new THREE.Color(hex);
    const n = geo.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([col.r, col.g, col.b], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    if (geo.getAttribute('uv')) geo.deleteAttribute('uv');
    return geo;
  };
  const B = (x: number, y: number, z: number, px: number, py: number, pz: number) => new THREE.BoxGeometry(x, y, z).translate(px, py, pz);
  const pieces: THREE.BufferGeometry[] = [
    teinter(B(1.9, 0.5, 4.4, 0, 0.62, 0), 0xffffff), // caisse
    teinter(B(1.86, 0.16, 1.2, 0, 0.94, 1.55), 0xffffff), // capot bombé
    teinter(B(1.66, 0.56, 2.1, 0, 1.14, -0.2), 0x24304a), // vitres
    teinter(B(1.7, 0.1, 1.9, 0, 1.46, -0.2), 0xffffff), // pavillon
    teinter(B(0.12, 0.5, 0.12, 0.8, 1.15, 0.82), 0xffffff), // montants
    teinter(B(0.12, 0.5, 0.12, -0.8, 1.15, 0.82), 0xffffff),
    teinter(B(1.96, 0.18, 4.5, 0, 0.42, 0), 0x2b2b33), // pare-chocs
    teinter(B(0.36, 0.14, 0.06, 0.62, 0.72, 2.21), 0xfff4d0), // phares
    teinter(B(0.36, 0.14, 0.06, -0.62, 0.72, 2.21), 0xfff4d0),
    teinter(B(0.32, 0.14, 0.06, 0.66, 0.74, -2.21), 0xe0283e), // feux arrière
    teinter(B(0.32, 0.14, 0.06, -0.66, 0.74, -2.21), 0xe0283e),
  ];
  for (const x of [-0.86, 0.86]) {
    for (const z of [-1.4, 1.4]) {
      pieces.push(teinter(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 12).rotateZ(Math.PI / 2).translate(x, 0.36, z), 0x15151b));
    }
  }
  const g = fusionner(pieces);
  const mat = materiauToon(0xffffff, { vertexColors: true });
  const groupe = new THREE.Group();
  const im = new THREE.InstancedMesh(g, mat, ville.voitures.length);
  const taxis = ville.voitures.filter((v) => v.couleur === JAUNE_TAXI);
  const enseigne = new THREE.InstancedMesh(
    fusionner([teinter(B(0.7, 0.24, 0.3, 0, 1.63, -0.2), 0xfdf6e3), teinter(B(0.74, 0.06, 0.34, 0, 1.52, -0.2), 0x1d1d2b)]),
    mat,
    Math.max(1, taxis.length),
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const c = new THREE.Color();
  let k = 0;
  ville.voitures.forEach((v, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), v.angle);
    m.compose(new THREE.Vector3(v.x, 0, v.z), q, new THREE.Vector3(1, 1, 1));
    im.setMatrixAt(i, m);
    im.setColorAt(i, c.setHex(v.couleur));
    if (v.couleur === JAUNE_TAXI) {
      enseigne.setMatrixAt(k, m);
      enseigne.setColorAt(k++, c.setHex(0xffffff));
    }
  });
  enseigne.count = k;
  im.castShadow = true;
  im.receiveShadow = true;
  groupe.add(im, enseigne);
  return groupe;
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

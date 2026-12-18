// Monde physique : grille spatiale de volumes alignés sur les axes,
// collisions sphère/boîte et lancer de rayons rapide.

import { Vector3 } from 'three';
import type { Boite, Point3, Ville } from './ville';

export interface Contact {
  normale: Vector3;
  boite: Boite | null; // null = sol
}

export interface Impact {
  distance: number;
  point: Vector3;
  normale: Vector3;
  boite: Boite | null;
}

const TAILLE_CELLULE = 24;

export class MondePhysique {
  readonly boites: Boite[];
  readonly perches: Point3[];
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  private readonly cellules = new Map<number, number[]>();
  private readonly tampons: Uint32Array;
  private tampon = 1;

  constructor(ville: Ville) {
    this.boites = ville.solides;
    this.perches = ville.perches;
    this.minX = ville.minX;
    this.maxX = ville.maxX;
    this.minZ = ville.minZ;
    this.maxZ = ville.maxZ;
    this.tampons = new Uint32Array(this.boites.length);
    this.boites.forEach((b, i) => {
      const cx0 = Math.floor(b.minX / TAILLE_CELLULE);
      const cx1 = Math.floor(b.maxX / TAILLE_CELLULE);
      const cz0 = Math.floor(b.minZ / TAILLE_CELLULE);
      const cz1 = Math.floor(b.maxZ / TAILLE_CELLULE);
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cz = cz0; cz <= cz1; cz++) {
          const cle = this.cle(cx, cz);
          let liste = this.cellules.get(cle);
          if (!liste) this.cellules.set(cle, (liste = []));
          liste.push(i);
        }
      }
    });
  }

  private cle(cx: number, cz: number): number {
    return (cx + 32768) * 65536 + (cz + 32768);
  }

  /** Vrai si le point est au-dessus de la terre ferme (sinon : la mer). */
  surTerre(x: number, z: number): boolean {
    return x > this.minX && x < this.maxX && z > this.minZ && z < this.maxZ;
  }

  /** Boîtes dont l'emprise touche le disque (x, z, rayon). */
  boitesProches(x: number, z: number, rayon: number, sortie: Boite[]): Boite[] {
    sortie.length = 0;
    this.tampon++;
    const cx0 = Math.floor((x - rayon) / TAILLE_CELLULE);
    const cx1 = Math.floor((x + rayon) / TAILLE_CELLULE);
    const cz0 = Math.floor((z - rayon) / TAILLE_CELLULE);
    const cz1 = Math.floor((z + rayon) / TAILLE_CELLULE);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const liste = this.cellules.get(this.cle(cx, cz));
        if (!liste) continue;
        for (const i of liste) {
          if (this.tampons[i] === this.tampon) continue;
          this.tampons[i] = this.tampon;
          sortie.push(this.boites[i]);
        }
      }
    }
    return sortie;
  }

  private readonly prochesTmp: Boite[] = [];

  /**
   * Repousse une sphère hors des volumes et du sol. Retourne les contacts.
   * La vitesse est corrigée : la composante qui entre dans la surface est retirée.
   */
  resoudreSphere(pos: Vector3, vitesse: Vector3, rayon: number, contacts: Contact[]): Contact[] {
    contacts.length = 0;
    const proches = this.boitesProches(pos.x, pos.z, rayon + 1, this.prochesTmp);
    for (let iteration = 0; iteration < 3; iteration++) {
      let corrige = false;
      for (const b of proches) {
        const qx = Math.max(b.minX, Math.min(pos.x, b.maxX));
        const qy = Math.max(b.minY, Math.min(pos.y, b.maxY));
        const qz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
        const dx = pos.x - qx;
        const dy = pos.y - qy;
        const dz = pos.z - qz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= rayon * rayon) continue;
        let n: Vector3;
        let enfoncement: number;
        if (d2 > 1e-10) {
          const d = Math.sqrt(d2);
          n = new Vector3(dx / d, dy / d, dz / d);
          enfoncement = rayon - d;
        } else {
          // Centre à l'intérieur : sortie par la face la plus proche.
          const faces = [
            [pos.x - b.minX, -1, 0, 0],
            [b.maxX - pos.x, 1, 0, 0],
            [pos.y - b.minY, 0, -1, 0],
            [b.maxY - pos.y, 0, 1, 0],
            [pos.z - b.minZ, 0, 0, -1],
            [b.maxZ - pos.z, 0, 0, 1],
          ];
          faces.sort((a, c) => a[0] - c[0]);
          const f = faces[0];
          n = new Vector3(f[1], f[2], f[3]);
          enfoncement = f[0] + rayon;
        }
        // Arêtes : privilégier une normale franche pour éviter les glissades bizarres.
        if (Math.abs(n.y) > 0.6) n.set(0, Math.sign(n.y), 0);
        else if (Math.abs(n.y) < 0.4) {
          n.y = 0;
          if (Math.abs(n.x) > Math.abs(n.z) * 1.6) n.set(Math.sign(n.x), 0, 0);
          else if (Math.abs(n.z) > Math.abs(n.x) * 1.6) n.set(0, 0, Math.sign(n.z));
          n.normalize();
        }
        pos.addScaledVector(n, enfoncement + 1e-4);
        const vn = vitesse.dot(n);
        if (vn < 0) vitesse.addScaledVector(n, -vn);
        contacts.push({ normale: n, boite: b });
        corrige = true;
      }
      if (!corrige) break;
    }
    // Sol (chaussée) seulement sur la terre ferme.
    if (this.surTerre(pos.x, pos.z) && pos.y < rayon) {
      pos.y = rayon;
      if (vitesse.y < 0) vitesse.y = 0;
      contacts.push({ normale: new Vector3(0, 1, 0), boite: null });
    }
    return contacts;
  }

  /**
   * Lancer de rayon (direction normalisée). Parcours de la grille cellule par cellule.
   * Le sol compte si `avecSol` est vrai.
   */
  lancerRayon(origine: Vector3, direction: Vector3, distanceMax: number, avecSol = true): Impact | null {
    let meilleurT = distanceMax;
    let meilleure: Boite | null = null;
    let normale = new Vector3();
    let trouve = false;

    if (avecSol && direction.y < -1e-6 && origine.y > 0) {
      const t = -origine.y / direction.y;
      if (t < meilleurT) {
        const x = origine.x + direction.x * t;
        const z = origine.z + direction.z * t;
        if (this.surTerre(x, z)) {
          meilleurT = t;
          normale = new Vector3(0, 1, 0);
          trouve = true;
        }
      }
    }

    this.tampon++;
    // Traversée 2D (Amanatides & Woo) sur le plan XZ.
    let cx = Math.floor(origine.x / TAILLE_CELLULE);
    let cz = Math.floor(origine.z / TAILLE_CELLULE);
    const pasX = direction.x > 0 ? 1 : -1;
    const pasZ = direction.z > 0 ? 1 : -1;
    const invX = Math.abs(direction.x) > 1e-9 ? 1 / direction.x : Infinity;
    const invZ = Math.abs(direction.z) > 1e-9 ? 1 / direction.z : Infinity;
    const bordX = (cx + (pasX > 0 ? 1 : 0)) * TAILLE_CELLULE;
    const bordZ = (cz + (pasZ > 0 ? 1 : 0)) * TAILLE_CELLULE;
    let tMaxX = invX === Infinity ? Infinity : (bordX - origine.x) * invX;
    let tMaxZ = invZ === Infinity ? Infinity : (bordZ - origine.z) * invZ;
    const tDeltaX = invX === Infinity ? Infinity : TAILLE_CELLULE * Math.abs(invX);
    const tDeltaZ = invZ === Infinity ? Infinity : TAILLE_CELLULE * Math.abs(invZ);
    let tEntree = 0;

    for (let garde = 0; garde < 256; garde++) {
      if (tEntree > meilleurT) break;
      const liste = this.cellules.get(this.cle(cx, cz));
      if (liste) {
        for (const i of liste) {
          if (this.tampons[i] === this.tampon) continue;
          this.tampons[i] = this.tampon;
          const b = this.boites[i];
          const r = intersectionBoite(origine, direction, b, meilleurT);
          if (r) {
            meilleurT = r.t;
            meilleure = b;
            normale = r.normale;
            trouve = true;
          }
        }
      }
      if (tMaxX < tMaxZ) {
        tEntree = tMaxX;
        tMaxX += tDeltaX;
        cx += pasX;
      } else {
        tEntree = tMaxZ;
        tMaxZ += tDeltaZ;
        cz += pasZ;
      }
      if (tEntree === Infinity) break;
    }

    if (!trouve) return null;
    return {
      distance: meilleurT,
      point: origine.clone().addScaledVector(direction, meilleurT),
      normale,
      boite: meilleure,
    };
  }
}

/** Intersection rayon / boîte (méthode des dalles), en partant de l'extérieur. */
export function intersectionBoite(
  o: Vector3,
  d: Vector3,
  b: Boite,
  tMax: number,
): { t: number; normale: Vector3 } | null {
  let tMin = 0;
  let tSortie = tMax;
  let axe = -1;
  let signe = 0;
  const mins = [b.minX, b.minY, b.minZ];
  const maxs = [b.maxX, b.maxY, b.maxZ];
  const os = [o.x, o.y, o.z];
  const ds = [d.x, d.y, d.z];
  for (let k = 0; k < 3; k++) {
    if (Math.abs(ds[k]) < 1e-12) {
      if (os[k] < mins[k] || os[k] > maxs[k]) return null;
      continue;
    }
    const inv = 1 / ds[k];
    let t1 = (mins[k] - os[k]) * inv;
    let t2 = (maxs[k] - os[k]) * inv;
    let s = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      s = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      axe = k;
      signe = s;
    }
    if (t2 < tSortie) tSortie = t2;
    if (tMin > tSortie) return null;
  }
  if (axe < 0) return null; // origine à l'intérieur
  const normale = new Vector3();
  normale.setComponent(axe, signe);
  return { t: tMin, normale };
}

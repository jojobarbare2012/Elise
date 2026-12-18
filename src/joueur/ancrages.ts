// Choix du point d'accroche d'un fil et des points de perche.
// Plutôt que de lancer des rayons au hasard, on calcule un point d'accroche
// « idéal » (devant et au-dessus du joueur) puis on cherche la surface de bâtiment
// la plus proche de ce point, visible depuis le joueur.

import { Vector3 } from 'three';
import { PHYSIQUE } from '../config';
import type { Boite, Point3 } from '../monde/ville';
import type { MondePhysique } from '../monde/collision';

const B = PHYSIQUE.balancement;
const HAUT = new Vector3(0, 1, 0);

interface Candidat {
  point: Vector3;
  score: number;
}

const prochesTmp: Boite[] = [];

/** Point de la surface de la boîte le plus proche de `p`, côté joueur si `p` est dedans. */
function pointSurBoite(b: Boite, p: Vector3, joueur: Vector3): Vector3 {
  const q = new Vector3(
    Math.max(b.minX, Math.min(p.x, b.maxX)),
    Math.max(b.minY, Math.min(p.y, b.maxY)),
    Math.max(b.minZ, Math.min(p.z, b.maxZ)),
  );
  const dedans = q.x === p.x && q.y === p.y && q.z === p.z;
  if (!dedans) return q;
  // Le point idéal est dans le bâtiment : on le ramène sur la face tournée vers le joueur.
  const options: [number, Vector3][] = [];
  if (joueur.x < b.minX) options.push([p.x - b.minX, new Vector3(b.minX, q.y, q.z)]);
  if (joueur.x > b.maxX) options.push([b.maxX - p.x, new Vector3(b.maxX, q.y, q.z)]);
  if (joueur.z < b.minZ) options.push([p.z - b.minZ, new Vector3(q.x, q.y, b.minZ)]);
  if (joueur.z > b.maxZ) options.push([b.maxZ - p.z, new Vector3(q.x, q.y, b.maxZ)]);
  if (options.length === 0) return q;
  options.sort((a, c) => a[0] - c[0]);
  return options[0][1];
}

/**
 * Cherche un point d'accroche.
 * @param avant direction horizontale de la course (normalisée)
 * @param main -1 = main gauche, 1 = main droite (on alterne pour varier les côtés)
 */
export function chercherAncrage(
  monde: MondePhysique,
  pos: Vector3,
  vitesse: Vector3,
  avant: Vector3,
  main: number,
): Vector3 | null {
  const vh = Math.hypot(vitesse.x, vitesse.z);
  const ideal = Math.min(44, Math.max(24, B.longueurIdeale + vh * 0.18));
  const droite = new Vector3().crossVectors(avant, HAUT).normalize();

  // Points idéaux : devant, au-dessus, légèrement décalés à gauche ou à droite.
  const ideaux: { p: Vector3; bonus: number }[] = [];
  for (const cote of [main, 0, -main]) {
    for (const k of [0.55, 0.75]) {
      const p = pos
        .clone()
        .addScaledVector(avant, ideal * k)
        .addScaledVector(droite, cote * ideal * 0.2)
        .addScaledVector(HAUT, ideal * Math.sqrt(1 - k * k) + 4);
      ideaux.push({ p, bonus: cote === main ? 4 : cote === 0 ? 2 : 0 });
    }
  }

  const candidats: Candidat[] = [];
  const proches = monde.boitesProches(pos.x, pos.z, B.porteeMax, prochesTmp);
  for (const b of proches) {
    if (b.maxY < pos.y + B.hauteurMinAncrage) continue;
    for (const { p, bonus } of ideaux) {
      const q = pointSurBoite(b, p, pos);
      const versQ = q.clone().sub(pos);
      const dist = versQ.length();
      if (dist > Math.min(B.porteeMax, ideal * 1.6) || dist < 8) continue;
      if (q.y - pos.y < B.hauteurMinAncrage) continue;
      const devant = (versQ.x * avant.x + versQ.z * avant.z) / Math.max(1e-3, Math.hypot(versQ.x, versQ.z));
      if (devant < 0.35) continue;
      const longueurUtile = Math.min(dist, q.y - B.gardeSol);
      if (longueurUtile < 10) continue;
      const score = -q.distanceTo(p) - Math.abs(longueurUtile - ideal) * 0.6 + devant * 8 + bonus;
      candidats.push({ point: q, score });
    }
  }
  if (candidats.length === 0) return null;
  candidats.sort((a, c) => c.score - a.score);

  // Vérification de visibilité sur les meilleurs candidats.
  const dir = new Vector3();
  for (let i = 0; i < Math.min(6, candidats.length); i++) {
    const c = candidats[i].point;
    dir.copy(c).sub(pos);
    const dist = dir.length();
    dir.divideScalar(dist);
    const impact = monde.lancerRayon(pos, dir, dist + 0.5, false);
    if (!impact) continue;
    if (impact.distance >= dist - 0.75) return impact.point;
    // Masqué par un autre bâtiment : son point d'impact peut servir s'il est assez haut.
    if (impact.point.y - pos.y >= B.hauteurMinAncrage && impact.distance > 10) return impact.point;
  }
  return null;
}

/** Meilleur point de perche dans l'axe de la caméra, visible depuis le joueur. */
export function chercherPerche(
  monde: MondePhysique,
  pos: Vector3,
  origineVue: Vector3,
  directionVue: Vector3,
): Vector3 | null {
  const P = PHYSIQUE.perche;
  const cosMax = Math.cos(P.angleMax);
  const candidats: { p: Point3; score: number }[] = [];
  const v = new Vector3();
  for (const p of monde.perches) {
    v.set(p.x - origineVue.x, p.y - origineVue.y, p.z - origineVue.z);
    const d = v.length();
    if (d > P.porteeMax + 10 || d < 6) continue;
    const cos = v.dot(directionVue) / d;
    if (cos < cosMax) continue;
    const dj = Math.hypot(p.x - pos.x, p.y - pos.y, p.z - pos.z);
    if (dj > P.porteeMax || dj < 6) continue;
    candidats.push({ p, score: (1 - cos) * 900 + dj * 0.08 });
  }
  candidats.sort((a, c) => a.score - c.score);
  const dir = new Vector3();
  for (let i = 0; i < Math.min(5, candidats.length); i++) {
    const p = candidats[i].p;
    const cible = new Vector3(p.x, p.y + 0.6, p.z);
    dir.copy(cible).sub(pos);
    const dist = dir.length();
    dir.divideScalar(dist);
    const impact = monde.lancerRayon(pos, dir, dist, true);
    if (!impact || impact.distance >= dist - 1.2) return new Vector3(p.x, p.y, p.z);
  }
  return null;
}

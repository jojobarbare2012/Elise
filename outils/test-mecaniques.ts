// Tests des mécaniques de déplacement, hors navigateur.
// Lancer : npm test

import { Vector3 } from 'three';
import { PHYSIQUE } from '../src/config';
import { genererVille, type Boite } from '../src/monde/ville';
import { MondePhysique } from '../src/monde/collision';
import { Joueur, commandesVides, type Commandes, type Evenement } from '../src/joueur/joueur';
import { chercherPerche } from '../src/joueur/ancrages';
import { ORDRE_OS, normaliser, riguer } from '../src/joueur/rig-heros';
import { poseCible, poseNeutre, poseFinie, type ContextePose } from '../src/joueur/poses';
import { RessortRotation } from '../src/joueur/ressorts';
import { Quaternion, Euler } from 'three';
import { readFileSync } from 'node:fs';

const ville = genererVille();
const monde = new MondePhysique(ville);
const dt = PHYSIQUE.pasFixe;
let echecs = 0;

function verifier(nom: string, ok: boolean, detail: string) {
  console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${nom} — ${detail}`);
  if (!ok) echecs++;
}

function simuler(j: Joueur, secondes: number, regler: (c: Commandes, t: number) => void): Evenement[] {
  const c = commandesVides();
  const evts: Evenement[] = [];
  for (let t = 0; t < secondes; t += dt) {
    c.saut = c.propulsion = c.perche = c.planeur = false;
    regler(c, t);
    j.pas(dt, c, monde);
    evts.push(...j.evenements);
    j.evenements.length = 0;
  }
  return evts;
}

// Un immeuble assez haut, avec de la place devant sa façade sud.
const cible = ville.batiments
  .map((b) => b.etages[0])
  .find((e) => e.maxY > 60 && e.maxY < 120 && ville.rues.some((z) => Math.abs(e.maxZ - (z - ville.largeurRue / 2 - ville.trottoir)) < 3)) as Boite;

// 1. Course sur un mur : sprint vers la façade, on doit monter puis passer le sommet.
{
  const x = (cible.minX + cible.maxX) / 2;
  const j = new Joueur(x, PHYSIQUE.rayonJoueur, cible.maxZ + 12);
  const evts = simuler(j, 8, (c) => {
    c.direction.set(0, 0, -1);
    c.vue.set(0, 0, -1);
    c.balancer = true; // sprint au sol, course sur le mur
  });
  const mur = evts.some((e) => e.type === 'mur');
  const sommet = evts.some((e) => e.type === 'sommet');
  verifier('Course sur les murs', mur && sommet, `mur=${mur} sommet=${sommet} hauteur finale ${j.position.y.toFixed(0)} m (toit à ${cible.maxY.toFixed(0)} m)`);
}

// 2. Point de perche : viser un coin de toit, y filer, se percher, puis bondir.
{
  const x = (cible.minX + cible.maxX) / 2;
  const depart = new Vector3(x, 30, cible.maxZ + 40);
  const j = new Joueur(depart.x, depart.y, depart.z);
  const vise = new Vector3(cible.minX, cible.maxY, cible.maxZ).sub(depart).normalize();
  const perche = chercherPerche(monde, j.position, j.position, vise);
  let etats = new Set<string>();
  let vyMax = 0;
  simuler(j, 5, (c, t) => {
    c.vue.copy(vise);
    c.cibleperche = perche;
    if (t < dt) c.perche = true;
    if (t > 3 && t < 3 + dt) c.saut = true;
    etats.add(j.etat);
    vyMax = Math.max(vyMax, j.vitesse.y);
  });
  verifier(
    'Point de perche',
    !!perche && etats.has('zip') && etats.has('perche') && vyMax > 15,
    `cible=${perche ? perche.toArray().map((v) => v.toFixed(0)).join(',') : 'aucune'} états=${[...etats].join('>')} élan vertical max ${vyMax.toFixed(0)} m/s`,
  );
  etats = new Set();
}

// 3. Planeur : on ouvre les ailes en hauteur, la chute doit ralentir et l'élan rester.
{
  const j = new Joueur(0, 400, 0);
  j.vitesse.set(0, -5, -20);
  let vy = 0;
  let vh = 0;
  simuler(j, 4, (c, t) => {
    if (t < dt) c.planeur = true;
    if (t > 3.5) {
      vy = j.vitesse.y;
      vh = Math.hypot(j.vitesse.x, j.vitesse.z);
    }
  });
  verifier('Planeur', j.etat === 'planeur' && vy > -12 && vh > 15, `état=${j.etat} chute ${vy.toFixed(1)} m/s, vitesse horizontale ${vh.toFixed(1)} m/s`);
}

// 4. Plongeon : plus rapide qu'une chute normale.
{
  const normal = new Joueur(0, 600, 0);
  simuler(normal, 5, () => {});
  const pique = new Joueur(0, 600, 0);
  simuler(pique, 5, (c) => {
    c.plongeon = true;
  });
  verifier(
    'Plongeon',
    -pique.vitesse.y > -normal.vitesse.y + 10,
    `chute normale ${(-normal.vitesse.y * 3.6).toFixed(0)} km/h, en piqué ${(-pique.vitesse.y * 3.6).toFixed(0)} km/h`,
  );
}

// 5. Propulsion avant : gain de vitesse immédiat.
{
  const j = new Joueur(0, 300, 0);
  j.vitesse.set(0, 0, -10);
  simuler(j, 0.05, (c, t) => {
    c.vue.set(0, 0, -1);
    if (t < dt) c.propulsion = true;
  });
  verifier('Propulsion', j.vitesse.length() >= PHYSIQUE.propulsion.vitesse - 1, `vitesse ${(j.vitesse.length() * 3.6).toFixed(0)} km/h`);
}

// 6. Balancement : jamais au sol, jamais dans un mur, sur 20 s gâchette maintenue.
{
  const d = ville.depart;
  const j = new Joueur(d.x, d.y, d.z);
  const avenue = ville.avenues.reduce((a, b) => (Math.abs(b - d.x) < Math.abs(a - d.x) ? b : a));
  let hMin = Infinity;
  const evts = simuler(j, 20, (c, t) => {
    c.direction.set(Math.max(-0.8, Math.min(0.8, (avenue - j.position.x) * 0.08)), 0, -1).normalize();
    c.vue.copy(c.direction);
    c.balancer = true;
    if (j.etat === 'sol') c.saut = true;
    if (t > 3 && j.etat === 'balancement') hMin = Math.min(hMin, j.position.y);
  });
  const accroches = evts.filter((e) => e.type === 'accroche').length;
  const murs = evts.filter((e) => e.type === 'mur').length;
  verifier('Balancement en chaîne', accroches >= 10 && murs <= 1 && hMin > 2, `${accroches} accroches, ${murs} murs, hauteur min en balancement ${hMin.toFixed(1)} m`);
}

// 7. Squelette automatique du héros 3D : repères plausibles, poids complets, et aucun
// sommet du bas du corps rattaché aux bras.
{
  const glb = readFileSync(new URL('../src/personnage/heros.glb', import.meta.url));
  const longueurJson = glb.readUInt32LE(12);
  const gltf = JSON.parse(glb.subarray(20, 20 + longueurJson).toString());
  const debutBin = 20 + longueurJson + 8;
  const lire = (n: number) => {
    const a = gltf.accessors[n];
    const vue = gltf.bufferViews[a.bufferView];
    const o = debutBin + (vue.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const t = a.type === 'VEC3' ? 3 : 1;
    const sortie = new Float32Array(a.count * t);
    for (let i = 0; i < sortie.length; i++)
      sortie[i] = a.componentType === 5126 ? glb.readFloatLE(o + i * 4) : a.componentType === 5125 ? glb.readUInt32LE(o + i * 4) : glb.readUInt16LE(o + i * 2);
    return sortie;
  };
  const prim = gltf.meshes[0].primitives[0];
  const pos = lire(prim.attributes.POSITION);
  normaliser(pos);
  const rig = riguer(pos, lire(prim.indices));
  const r = rig.reperes;
  const bras = new Set(['epauleG', 'coudeG', 'epauleD', 'coudeD'].map((o) => ORDRE_OS.indexOf(o as (typeof ORDRE_OS)[number])));
  let sommesFausses = 0;
  let basSurBras = 0;
  for (let i = 0; i < pos.length / 3; i++) {
    let somme = 0;
    for (let k = 0; k < 4; k++) {
      somme += rig.poidsOs[i * 4 + k];
      if (pos[i * 3 + 1] < r.tailleY && bras.has(rig.indicesOs[i * 4 + k]) && rig.poidsOs[i * 4 + k] > 0.01) basSurBras++;
    }
    if (Math.abs(somme - 1) > 1e-3) sommesFausses++;
  }
  const plausible =
    r.epauleX > 0.12 && r.epauleX < 0.3 && r.brasY > 0.7 && r.brasY < 1.0 && r.entrejambeY > 0.1 && r.entrejambeY < 0.4 && r.hancheX > 0.05 && r.hancheX < 0.2 &&
    r.poitrineY > r.tailleY && r.poitrineY < r.aisselleY && r.chevilleY > r.piedY + 0.05 && r.chevilleY < r.genouY - 0.25 && r.chevilleX < 0.25;
  verifier(
    'Squelette du héros 3D',
    plausible && sommesFausses === 0 && basSurBras === 0,
    `épaules ±${r.epauleX.toFixed(2)} m à ${(r.brasY + 0.55).toFixed(2)} m du sol, entrejambe à ${(r.entrejambeY + 0.55).toFixed(2)} m, ${basSurBras} sommet(s) du bas sur les bras`,
  );
}

// 8. Poses du héros : tous les états, toutes les allures, figures et réceptions donnent des
// angles finis ; les ressorts des os rejoignent leur cible sans s'emballer.
{
  const p = poseNeutre();
  const c: ContextePose = {
    temps: 0, etat: 'sol', plonge: false, vitesse: 0, vitesseH: 0, vitesseY: 0, pente: 0, phase: 0, tenant: 1, lacet: 0,
    flexion: 0, envol: 0, meneuse: 1, figure: null, avanceeFigure: 0, reception: null, avanceeReception: 0, vitesseMur: 0,
  };
  let poses = 0;
  let fausses = 0;
  let maxAngle = 0;
  const etats = ['sol', 'air', 'balancement', 'mur', 'zip', 'perche', 'planeur'] as const;
  for (const etat of etats)
    for (const v of [0, 1, 3, 7.5, 12, 17, 30, 45])
      for (const vy of [-35, -12, 0, 6, 12])
        for (const extra of [0, 1, 2, 3, 4]) {
          Object.assign(c, {
            etat, vitesse: Math.hypot(v, vy), vitesseH: v, vitesseY: vy, pente: vy / Math.max(1, Math.hypot(v, vy)),
            phase: (extra * 0.23 + v * 0.07) % 1, temps: extra * 1.7 + v, tenant: extra % 2 ? -1 : 1, lacet: extra - 2,
            flexion: extra * 0.15, envol: extra === 2 ? 0.6 : 0, plonge: extra === 3 && etat === 'air', vitesseMur: etat === 'mur' ? v : 0,
            figure: etat === 'air' && extra === 4 ? (['salto', 'vrille', 'toupie'] as const)[Math.floor(v) % 3] : null,
            avanceeFigure: (vy + 35) / 47,
            reception: etat === 'sol' && extra >= 3 ? (extra === 3 ? 'genou' : 'roulade') : null,
            avanceeReception: (vy + 35) / 47,
          });
          poseCible(p, c);
          poses++;
          if (!poseFinie(p)) fausses++;
          for (const a of ORDRE_OS) for (const x of p[a]) maxAngle = Math.max(maxAngle, Math.abs(x));
        }
  const ressort = new RessortRotation(8, 0.7);
  const cible = new Quaternion().setFromEuler(new Euler(2.6, -0.4, 1.2));
  for (let t = 0; t < 0.6; t += 1 / 60) ressort.suivre(cible, 1 / 60, 1);
  const ecart = ressort.q.angleTo(cible);
  const lent = new RessortRotation(8, 0.7);
  lent.suivre(cible, 0.1, 1); // une image très longue : stable grâce aux sous-pas
  verifier(
    'Poses du héros',
    fausses === 0 && maxAngle < 3.3 && ecart < 0.02 && Number.isFinite(lent.q.w),
    `${poses} poses, ${fausses} non finies, angle max ${maxAngle.toFixed(2)} rad, ressort à ${(ecart * 57.3).toFixed(2)}° de sa cible après 0,6 s`,
  );
}

if (echecs > 0) {
  console.log(`\n${echecs} test(s) en échec`);
  process.exit(1);
}
console.log('\nTout est bon.');

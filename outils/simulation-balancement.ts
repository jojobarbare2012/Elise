// Simulation hors navigateur : un « bot » se balance le long d'une avenue.
// Sert à régler les sensations sur des chiffres (vitesse moyenne, hauteur, ratés).
// Lancer : npm run sim

import { PHYSIQUE } from '../src/config';
import { genererVille } from '../src/monde/ville';
import { MondePhysique } from '../src/monde/collision';
import { Joueur, commandesVides, type EtatJoueur } from '../src/joueur/joueur';

interface Resultat {
  nom: string;
  vitesseMoy: number;
  vitesseMax: number;
  hauteurMin: number;
  hauteurMoy: number;
  distance: number;
  accroches: number;
  lachers: number;
  parfaits: number;
  murs: number;
  atterrissages: number;
  tempsParEtat: Record<string, number>;
  vitesses: number[];
}

function simuler(nom: string, duree: number, sauterAuBonMoment: boolean, sensZ = -1): Resultat {
  const ville = genererVille();
  const monde = new MondePhysique(ville);
  const d = ville.depart;
  const j = new Joueur(d.x, d.y, d.z);
  j.etat = 'sol' as EtatJoueur;
  const avenue = ville.avenues.reduce((a, b) => (Math.abs(b - d.x) < Math.abs(a - d.x) ? b : a));
  const c = commandesVides();
  const dt = PHYSIQUE.pasFixe;
  const r: Resultat = {
    nom,
    vitesseMoy: 0,
    vitesseMax: 0,
    hauteurMin: Infinity,
    hauteurMoy: 0,
    distance: 0,
    accroches: 0,
    lachers: 0,
    parfaits: 0,
    murs: 0,
    atterrissages: 0,
    tempsParEtat: {},
    vitesses: [],
  };
  const depart = j.position.clone();
  let n = 0;
  let enAir = 0;
  let sommeH = 0;
  let sautDemande = false;

  for (let t = 0; t < duree; t += dt) {
    // Le bot vise le milieu de l'avenue, cap au nord ou au sud.
    const dx = (avenue - j.position.x) * 0.08;
    c.direction.set(Math.max(-0.8, Math.min(0.8, dx)), 0, sensZ).normalize();
    c.stickX = 0;
    c.stickY = 1;
    c.vue.set(c.direction.x, -0.1, c.direction.z).normalize();
    c.balancer = true;
    c.saut = false;
    // Au départ : courir puis sauter du toit.
    if (j.etat === 'sol' && t > 0.4) c.saut = true;
    if (sauterAuBonMoment && j.etat === 'balancement') {
      const v = j.vitesse.length();
      const f = j.vitesse.y / Math.max(1, v);
      if (!sautDemande && f > 0.3 && f < 0.5 && j.tempsEtat > 0.3) {
        c.saut = true;
        sautDemande = true;
      }
    }
    if (j.etat !== 'balancement') sautDemande = false;

    j.pas(dt, c, monde);
    for (const e of j.evenements) {
      if (e.type === 'accroche') r.accroches++;
      if (e.type === 'lacher') {
        r.lachers++;
        if (e.parfait) r.parfaits++;
      }
      if (e.type === 'mur') r.murs++;
      if (e.type === 'atterrissage') r.atterrissages++;
    }
    if (j.evenements.some((e) => e.type === 'eau')) {
      r.nom += ' (sortie de la ville à ' + t.toFixed(1) + ' s)';
      j.evenements.length = 0;
      break;
    }
    j.evenements.length = 0;

    const etat: EtatJoueur = j.etat;
    r.tempsParEtat[etat] = (r.tempsParEtat[etat] ?? 0) + dt;
    if (t > 2) {
      const v = j.vitesse.length();
      r.vitesseMoy += v;
      r.vitesseMax = Math.max(r.vitesseMax, v);
      r.vitesses.push(v);
      if (etat === 'balancement' || etat === 'air') {
        r.hauteurMin = Math.min(r.hauteurMin, j.position.y);
        sommeH += j.position.y;
        enAir++;
      }
      n++;
    }
  }
  r.vitesseMoy /= Math.max(1, n);
  r.hauteurMoy = sommeH / Math.max(1, enAir);
  r.distance = j.position.clone().sub(depart).setY(0).length();
  return r;
}

function afficher(r: Resultat) {
  const kmh = (v: number) => `${(v * 3.6).toFixed(0)} km/h`;
  console.log(`\n== ${r.nom}`);
  console.log(`  vitesse moyenne ${kmh(r.vitesseMoy)} · max ${kmh(r.vitesseMax)} · distance ${r.distance.toFixed(0)} m`);
  console.log(`  hauteur min ${r.hauteurMin.toFixed(1)} m · moyenne ${r.hauteurMoy.toFixed(1)} m`);
  console.log(
    `  accroches ${r.accroches} · lâchers ${r.lachers} (parfaits ${r.parfaits}) · murs ${r.murs} · atterrissages ${r.atterrissages}`,
  );
  const tri = [...r.vitesses].sort((a, b) => a - b);
  const q = (p: number) => kmh(tri[Math.floor(p * (tri.length - 1))] ?? 0);
  console.log(`  vitesse p10 ${q(0.1)} · p50 ${q(0.5)} · p90 ${q(0.9)}`);
  const etats = Object.entries(r.tempsParEtat)
    .map(([k, v]) => `${k} ${v.toFixed(1)}s`)
    .join(' · ');
  console.log(`  ${etats}`);
}

afficher(simuler('Gâchette maintenue (lâchers automatiques), vers le nord', 30, false, -1));
afficher(simuler('Avec sauts au bon moment, vers le nord', 30, true, -1));
afficher(simuler('Avec sauts au bon moment, vers le sud', 30, true, 1));

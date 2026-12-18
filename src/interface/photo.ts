// Mode photo (?photo=nom) : le héros est posé à un endroit précis, la physique est
// arrêtée, la caméra est fixe et l'interface masquée. Sert à comparer le rendu avant
// et après une retouche, toujours depuis les mêmes points de vue (outils/photos.cjs).

import { PHYSIQUE } from '../config';
import type { EtatJoueur } from '../joueur/joueur';
import type { Ville } from '../monde/ville';

export interface PointDeVue {
  x: number;
  y: number;
  z: number;
  etat: EtatJoueur;
  /** Lacet de la caméra (0 : caméra au sud du héros, regard vers le nord). */
  lacet: number;
  tangage: number;
  distance: number;
}

export const NOMS_PHOTOS = ['toit', 'heros', 'rue', 'boutiques', 'carrefour', 'aerien', 'tours'] as const;

export function pointDeVue(nom: string, ville: Ville): PointDeVue | null {
  const d = ville.depart;
  const r = PHYSIQUE.rayonJoueur;
  // L'avenue qui longe le toit de départ, et la rue la plus proche au nord.
  const avenue = ville.avenues.reduce((a, b) => (Math.abs(b - d.x) < Math.abs(a - d.x) ? b : a));
  const trottoir = avenue - ville.largeurAvenue / 2 - 1.6;
  const rueNord = ville.rues.filter((z) => z < d.z - 30).reduce((a, b) => (Math.abs(b - d.z) < Math.abs(a - d.z) ? b : a));
  switch (nom) {
    case 'toit':
      return { x: d.x, y: d.y - 1.5 + r, z: d.z, etat: 'sol', lacet: 0.35, tangage: 0.14, distance: 4.3 };
    case 'heros':
      // De face, en gros plan.
      return { x: d.x, y: d.y - 1.5 + r, z: d.z, etat: 'sol', lacet: Math.PI - 0.45, tangage: 0.06, distance: 3.1 };
    case 'rue':
      return { x: trottoir, y: 0.22 + r, z: d.z - 12, etat: 'sol', lacet: 0.25, tangage: 0.02, distance: 4.6 };
    case 'boutiques': {
      // Devant l'immeuble de briques à vitrines le plus proche, le long de l'avenue.
      const bordure = avenue - ville.largeurAvenue / 2 - ville.trottoir;
      let z = d.z - 12;
      let meilleur = Infinity;
      for (const b of ville.batiments) {
        const e = b.etages[0];
        if (!b.vitrine || b.style !== 'brique' || Math.abs(e.maxX - bordure) > 4 || e.maxZ - e.minZ < 18) continue;
        const ecart = Math.abs((e.minZ + e.maxZ) / 2 - d.z);
        if (ecart < meilleur) {
          meilleur = ecart;
          z = (e.minZ + e.maxZ) / 2;
        }
      }
      return { x: trottoir, y: 0.22 + r, z, etat: 'sol', lacet: 0.62, tangage: 0.1, distance: 5.5 };
    }
    case 'carrefour':
      return { x: avenue - 4, y: r, z: rueNord + ville.largeurRue / 2 + 8, etat: 'sol', lacet: -0.55, tangage: 0.12, distance: 9 };
    case 'aerien':
      return { x: avenue, y: d.y + 55, z: d.z - 40, etat: 'air', lacet: 0.15, tangage: 0.38, distance: 16 };
    case 'tours':
      return { x: avenue, y: 42, z: d.z - 60, etat: 'planeur', lacet: Math.PI + 0.3, tangage: 0.05, distance: 7 };
    default:
      return null;
  }
}

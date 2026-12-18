// Générateur pseudo-aléatoire à graine : la ville est identique à chaque lancement.

export class Aleatoire {
  private etat: number;

  constructor(graine: number) {
    this.etat = graine >>> 0;
  }

  /** Nombre dans [0, 1[ (mulberry32). */
  suivant(): number {
    this.etat = (this.etat + 0x6d2b79f5) >>> 0;
    let t = this.etat;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  entre(min: number, max: number): number {
    return min + (max - min) * this.suivant();
  }

  entier(min: number, maxInclus: number): number {
    return Math.floor(this.entre(min, maxInclus + 1));
  }

  chance(p: number): boolean {
    return this.suivant() < p;
  }

  choix<T>(liste: readonly T[]): T {
    return liste[Math.floor(this.suivant() * liste.length)];
  }
}

/** Hachage 2D déterministe dans [0, 1[. */
export function hachage2(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Bruit de valeur lissé, sur une grille de pas 1. */
export function bruit2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hachage2(xi, yi);
  const b = hachage2(xi + 1, yi);
  const c = hachage2(xi, yi + 1);
  const d = hachage2(xi + 1, yi + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

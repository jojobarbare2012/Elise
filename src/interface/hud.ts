// Interface à l'écran : vitesse, onomatopées, réticule de perche, aide des commandes.

import * as THREE from 'three';
import { TENUES } from '../joueur/tenues';

const ONOMATOPEES = {
  accroche: ['ZIP !', 'FWIP !', 'TCHAK !'],
  parfait: ['PARFAIT !', 'WHOOSH !', 'YAAH !'],
  propulsion: ['VZOUM !', 'ZWING !'],
  lancement: ['BOING !', 'HOP !'],
  sommet: ['HOP !'],
  atterrissage: ['BAM !', 'TCHONK !'],
  planeur: ['FLAP !'],
};

export type Onomatopee = keyof typeof ONOMATOPEES;

export class Hud {
  private readonly racine: HTMLElement;
  private readonly vitesse: HTMLElement;
  private readonly unite: HTMLElement;
  private readonly hauteur: HTMLElement;
  private readonly reticule: HTMLElement;
  private readonly aide: HTMLElement;
  private readonly etat: HTMLElement;
  private readonly bulles: HTMLElement;
  private readonly manette: HTMLElement;
  private aideVisible = true;
  private aideTouchee = false;
  private modeAide: 'manette' | 'clavier' | null = null;
  private readonly indice: HTMLElement;
  private derniereBulle = 0;
  private readonly annonceEl: HTMLElement;
  private chronoAnnonce = 0;

  constructor(parent: HTMLElement) {
    this.racine = document.createElement('div');
    this.racine.className = 'hud';
    this.racine.innerHTML = `
      <div class="compteur"><span class="vitesse">0</span><span class="unite">KM/H</span><span class="hauteur">0 m</span></div>
      <div class="reticule"><span>LT</span></div>
      <div class="bulles"></div>
      <div class="manette"></div>
      <div class="etat"></div>
      <div class="aide"></div>
      <div class="indice cachee"></div>
      <div class="annonce"><b></b><span></span></div>`;
    parent.appendChild(this.racine);
    this.vitesse = this.racine.querySelector('.vitesse')!;
    this.unite = this.racine.querySelector('.unite')!;
    this.hauteur = this.racine.querySelector('.hauteur')!;
    this.reticule = this.racine.querySelector('.reticule')!;
    this.aide = this.racine.querySelector('.aide')!;
    this.etat = this.racine.querySelector('.etat')!;
    this.bulles = this.racine.querySelector('.bulles')!;
    this.manette = this.racine.querySelector('.manette')!;
    this.indice = this.racine.querySelector('.indice')!;
    this.annonceEl = this.racine.querySelector('.annonce')!;
    this.afficherAide('manette');
  }

  afficherAide(mode: 'manette' | 'clavier') {
    if (mode === this.modeAide) return;
    this.modeAide = mode;
    this.indice.textContent = mode === 'manette' ? 'Vue / Share : commandes' : 'H : commandes';
    const lignes =
      mode === 'manette'
        ? [
            ['RT / R2 maintenu', 'se balancer · sprint · courir sur les murs'],
            ['A / ✕', 'sauter · lâcher le fil avec élan (au bon moment : PARFAIT)'],
            ['X / □', 'propulsion avant'],
            ['LT / L2', 'filer vers le point visé'],
            ['B / ○ maintenu', 'plongeon'],
            ['Y / △', 'ailes de planeur'],
            ['R3', 'recentrer la caméra'],
            ['Croix ← →', 'changer de tenue'],
            ['Vue / Share', 'masquer cette aide'],
          ]
        : [
            ['Clic gauche / Maj', 'se balancer · sprint · murs'],
            ['Espace', 'sauter · lâcher avec élan'],
            ['E', 'propulsion avant'],
            ['Clic droit / R', 'filer vers le point visé'],
            ['C maintenu', 'plongeon'],
            ['F', 'ailes de planeur'],
            ['Z Q S D', 'se déplacer · souris : caméra'],
            [`1 à ${TENUES.length}`, 'changer de tenue'],
            ['H', 'masquer cette aide'],
          ];
    this.aide.innerHTML = lignes.map(([t, d]) => `<div><b>${t}</b><span>${d}</span></div>`).join('');
    this.reticule.querySelector('span')!.textContent = mode === 'manette' ? 'LT' : 'R';
  }

  basculerAide() {
    this.aideTouchee = true;
    this.regler(!this.aideVisible);
  }

  /** Repli automatique de l'aide après les premières secondes de jeu. */
  replierAide() {
    if (!this.aideTouchee && this.aideVisible) this.regler(false);
    this.aideTouchee = true;
  }

  private regler(visible: boolean) {
    this.aideVisible = visible;
    this.aide.classList.toggle('cachee', !visible);
    this.indice.classList.toggle('cachee', visible);
  }

  mettreAJour(vitesseKmh: number, hauteur: number, etat: string, manette: string) {
    const v = Math.round(vitesseKmh);
    this.vitesse.textContent = String(v);
    this.racine.style.setProperty('--intensite', String(Math.min(1, vitesseKmh / 200)));
    this.unite.classList.toggle('rapide', vitesseKmh > 150);
    this.hauteur.textContent = `${Math.max(0, Math.round(hauteur))} m`;
    this.etat.textContent = etat;
    this.manette.textContent = manette;
  }

  placerReticule(point: THREE.Vector3 | null, camera: THREE.Camera) {
    if (!point) {
      this.reticule.classList.remove('visible');
      return;
    }
    const p = point.clone().project(camera);
    if (p.z > 1) {
      this.reticule.classList.remove('visible');
      return;
    }
    this.reticule.classList.add('visible');
    this.reticule.style.transform = `translate(${((p.x + 1) / 2) * 100}vw, ${((1 - p.y) / 2) * 100}vh)`;
  }

  bulle(type: Onomatopee) {
    const maintenant = performance.now();
    if (maintenant - this.derniereBulle < 180 && type !== 'parfait') return;
    this.derniereBulle = maintenant;
    const liste = ONOMATOPEES[type];
    const el = document.createElement('div');
    el.className = `bulle ${type}`;
    el.textContent = liste[Math.floor(Math.random() * liste.length)];
    const x = 50 + (Math.random() - 0.5) * 34;
    const y = 38 + (Math.random() - 0.5) * 20;
    el.style.left = `${x}%`;
    el.style.top = `${y}%`;
    el.style.setProperty('--rot', `${(Math.random() - 0.5) * 24}deg`);
    this.bulles.appendChild(el);
    setTimeout(() => el.remove(), 900);
  }

  /** Bandeau en haut de l'écran (changement de tenue, etc.). */
  annonce(titre: string, detail: string, duree = 2600) {
    this.annonceEl.querySelector('b')!.textContent = titre;
    this.annonceEl.querySelector('span')!.textContent = detail;
    this.annonceEl.classList.remove('visible');
    void this.annonceEl.offsetWidth; // relance l'animation
    this.annonceEl.classList.add('visible');
    clearTimeout(this.chronoAnnonce);
    this.chronoAnnonce = window.setTimeout(() => this.annonceEl.classList.remove('visible'), duree);
  }
}

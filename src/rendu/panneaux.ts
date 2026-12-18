// Panneaux publicitaires illustrés (marques imaginaires de Port-Lumière),
// dessinés dans des canevas avec la police de bande dessinée.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Accessoire } from '../monde/ville';
import { rampeToon } from './materiaux';

const AFFICHES = [
  { titre: 'SODA ZÉNITH', sous: 'ÇA PÉTILLE !', fond: '#ff3d7f', encre: '#1b1035', accent: '#ffe14d' },
  { titre: 'CAFÉ ÉCLAIR', sous: 'RÉVEIL GARANTI', fond: '#ffcf3d', encre: '#2a1a3f', accent: '#ff5a36' },
  { titre: 'CINÉ LUMIÈRE', sous: 'CE SOIR 21 H', fond: '#3d7bff', encre: '#0f1030', accent: '#ffffff' },
  { titre: 'PIZZA VOLCAN', sous: 'LIVRÉE EN 10 MIN', fond: '#ff6a2b', encre: '#2b0f12', accent: '#fff2c4' },
  { titre: 'RADIO 99.9', sous: 'LE SON DE LA VILLE', fond: '#2fe0b5', encre: '#0d2430', accent: '#ff3d7f' },
  { titre: 'MÉTRO', sous: 'LIGNE 7 · QUAIS', fond: '#ffffff', encre: '#18204a', accent: '#3d7bff' },
];

function dessiner(ctx: CanvasRenderingContext2D, a: (typeof AFFICHES)[number]) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  ctx.fillStyle = a.fond;
  ctx.fillRect(0, 0, W, H);
  // Trame de points.
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  for (let y = 0; y < H; y += 14) {
    for (let x = (y / 14) % 2 ? 7 : 0; x < W; x += 14) {
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Éclat.
  ctx.save();
  ctx.translate(W * 0.84, H * 0.5);
  ctx.fillStyle = a.accent;
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const r = i % 2 ? 46 : 86;
    const t = (i / 16) * Math.PI * 2;
    ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = a.encre;
  ctx.stroke();
  ctx.restore();
  ctx.font = '96px Bangers, Impact, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 12;
  ctx.strokeStyle = a.encre;
  ctx.fillStyle = a.accent === '#ffffff' && a.fond === '#ffffff' ? '#ff3d7f' : '#ffffff';
  ctx.strokeText(a.titre, 34, H * 0.42);
  ctx.fillText(a.titre, 34, H * 0.42);
  ctx.font = '44px Bangers, Impact, sans-serif';
  ctx.lineWidth = 8;
  ctx.strokeText(a.sous, 38, H * 0.78);
  ctx.fillStyle = a.accent;
  ctx.fillText(a.sous, 38, H * 0.78);
  // Cadre d'encre.
  ctx.lineWidth = 14;
  ctx.strokeStyle = a.encre;
  ctx.strokeRect(7, 7, W - 14, H - 14);
}

export function construirePanneaux(panneaux: Accessoire[]): THREE.Group {
  const groupe = new THREE.Group();
  const textures: THREE.CanvasTexture[] = [];
  const canevas: HTMLCanvasElement[] = [];
  for (const a of AFFICHES) {
    const c = document.createElement('canvas');
    c.width = 768;
    c.height = 256;
    dessiner(c.getContext('2d')!, a);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    textures.push(t);
    canevas.push(c);
  }
  // Redessiner quand la police est chargée.
  document.fonts?.load('96px Bangers').then(() => {
    canevas.forEach((c, i) => {
      dessiner(c.getContext('2d')!, AFFICHES[i]);
      textures[i].needsUpdate = true;
    });
  });

  const parTexture: THREE.BufferGeometry[][] = AFFICHES.map(() => []);
  for (const p of panneaux) {
    if (p.type !== 'panneau') continue;
    const i = Math.floor(p.teinte * AFFICHES.length) % AFFICHES.length;
    const largeur = Math.max(6, p.largeur);
    const hauteur = Math.min(p.hauteur, largeur / 3);
    const g = new THREE.PlaneGeometry(largeur, hauteur);
    const angle = Math.atan2(p.normaleX, p.normaleZ);
    g.rotateY(angle);
    g.translate(p.x, p.y + p.hauteur - hauteur / 2, p.z);
    parTexture[i].push(g);
    // Dos du panneau.
    const dos = new THREE.PlaneGeometry(largeur, hauteur);
    dos.rotateY(angle + Math.PI);
    dos.translate(p.x - p.normaleX * 0.05, p.y + p.hauteur - hauteur / 2, p.z - p.normaleZ * 0.05);
    parTexture[i].push(dos);
  }
  parTexture.forEach((geos, i) => {
    if (geos.length === 0) return;
    const m = new THREE.Mesh(
      mergeGeometries(geos),
      new THREE.MeshToonMaterial({ map: textures[i], gradientMap: rampeToon(), emissive: 0xffffff, emissiveMap: textures[i], emissiveIntensity: 0.28 }),
    );
    m.castShadow = true;
    groupe.add(m);
  });
  return groupe;
}

// Chargement du héros généré par IA (fichier GLB) : mise à l'échelle du jeu, normales
// lissées, squelette automatique (rig-heros.ts) et matériau « cel-shading » qui garde
// la texture du modèle. Le fichier est src/personnage/heros.glb, intégré au code en
// base64 et lu sans requête réseau (la page publiée n'autorise ni .glb ni fetch).
//
// ?poids dans l'adresse : colore le modèle selon les os (contrôle du squelette).

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { rampeToon, trameOmbres } from '../rendu/materiaux';
import { ORDRE_OS, normaliser, riguer, type RigHeros } from './rig-heros';
import type { ModeleHeros } from './tenues';

export interface HerosModele {
  geometrie: THREE.BufferGeometry;
  materiau: THREE.Material;
  /** Coque inversée qui dessine le trait d'encre autour de la silhouette. */
  contour: THREE.Material | null;
  rig: RigHeros;
}

const chargements = new Map<string, Promise<HerosModele>>();
const prets = new Map<string, HerosModele>();

/** Le modèle s'il est déjà chargé (sinon undefined). */
export function herosCharge(cle: string): HerosModele | undefined {
  return prets.get(cle);
}

/** Charge (une seule fois) le modèle. */
export function chargerHeros(source: ModeleHeros): Promise<HerosModele> {
  let p = chargements.get(source.cle);
  if (!p) {
    p = source
      .donnees()
      .then((adresse) => {
        const chargeur = new GLTFLoader();
        // Texture lue par une balise <img> (adresse blob:), pas par fetch : la page
        // publiée bloque fetch vers blob:.
        chargeur.register((parser) => {
          const p = parser as unknown as { textureLoader: THREE.Loader; options: { manager: THREE.LoadingManager } };
          p.textureLoader = new THREE.TextureLoader(p.options.manager);
          return { name: 'images-par-balise' };
        });
        return chargeur.parseAsync(enOctets(adresse), '');
      })
      .then((gltf) => {
        const modele = preparer(gltf.scene);
        prets.set(source.cle, modele);
        return modele;
      });
    chargements.set(source.cle, p);
  }
  return p;
}

/** Adresse data: (base64) vers octets, sans fetch. */
function enOctets(adresse: string): ArrayBuffer {
  const binaire = atob(adresse.slice(adresse.indexOf(',') + 1));
  const octets = new Uint8Array(binaire.length);
  for (let i = 0; i < binaire.length; i++) octets[i] = binaire.charCodeAt(i);
  return octets.buffer;
}

function preparer(scene: THREE.Object3D): HerosModele {
  scene.updateMatrixWorld(true);
  let source: THREE.Mesh | undefined;
  scene.traverse((o) => {
    if (!source && (o as THREE.Mesh).isMesh) source = o as THREE.Mesh;
  });
  if (!source) throw new Error('Aucun maillage dans le modèle du héros');
  const g = source.geometry;

  // Positions dans le repère du fichier (transformations des nœuds comprises), puis
  // à l'échelle du joueur.
  const attrib = g.getAttribute('position');
  const positions = new Float32Array(attrib.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < attrib.count; i++) {
    v.fromBufferAttribute(attrib, i).applyMatrix4(source.matrixWorld);
    positions.set([v.x, v.y, v.z], i * 3);
  }
  normaliser(positions);
  const index = g.index ? Array.from(g.index.array) : Array.from({ length: attrib.count }, (_, i) => i);
  const rig = riguer(positions, index);

  const geometrie = new THREE.BufferGeometry();
  geometrie.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const uv = g.getAttribute('uv');
  if (uv) geometrie.setAttribute('uv', uv.clone());
  geometrie.setIndex(index);
  geometrie.setAttribute('normal', normalesLissees(positions, index));
  geometrie.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(rig.indicesOs, 4));
  geometrie.setAttribute('skinWeight', new THREE.Float32BufferAttribute(rig.poidsOs, 4));
  geometrie.computeBoundingSphere();

  const original = (Array.isArray(source.material) ? source.material[0] : source.material) as THREE.MeshStandardMaterial;
  const controle = new URLSearchParams(location.search).has('poids');
  const materiau = controle ? materiauPoids(geometrie, rig) : materiauToonTexture(original);
  return { geometrie, materiau, contour: controle ? null : materiauContour(), rig };
}

/**
 * Normales lissées par-dessus les coutures de la texture : les sommets dupliqués au
 * même endroit partagent une normale (sinon le cel-shading dessinerait les coutures).
 */
function normalesLissees(p: Float32Array, index: number[]): THREE.BufferAttribute {
  const n = p.length / 3;
  const groupe = new Int32Array(n);
  const cles = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const cle = `${Math.round(p[i * 3] * 1e4)},${Math.round(p[i * 3 + 1] * 1e4)},${Math.round(p[i * 3 + 2] * 1e4)}`;
    let gid = cles.get(cle);
    if (gid === undefined) cles.set(cle, (gid = cles.size));
    groupe[i] = gid;
  }
  const somme = new Float32Array(cles.size * 3);
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3();
  for (let t = 0; t < index.length; t += 3) {
    const [i, j, k] = [index[t], index[t + 1], index[t + 2]];
    a.fromArray(p, i * 3);
    b.fromArray(p, j * 3).sub(a);
    c.fromArray(p, k * 3).sub(a);
    b.cross(c); // pondérée par l'aire du triangle
    for (const s of [i, j, k]) {
      somme[groupe[s] * 3] += b.x;
      somme[groupe[s] * 3 + 1] += b.y;
      somme[groupe[s] * 3 + 2] += b.z;
    }
  }
  const normales = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a.fromArray(somme, groupe[i] * 3).normalize();
    a.toArray(normales, i * 3);
  }
  return new THREE.BufferAttribute(normales, 3);
}

/** Aplats en trois tons sur la texture ; les liserés cyan brillent comme des néons. */
function materiauToonTexture(original: THREE.MeshStandardMaterial): THREE.MeshToonMaterial {
  const carte = original.map ?? null;
  if (carte) {
    carte.colorSpace = THREE.SRGBColorSpace;
    carte.anisotropy = 4;
  }
  const m = new THREE.MeshToonMaterial({
    map: carte,
    color: carte ? 0xffffff : original.color,
    gradientMap: rampeToon(),
  });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
// Un peu de lumière propre (comme les autres tenues), plus les néons : le cyan de la
// texture (coutures, visière, emblème) est repéré à sa couleur.
float neon = smoothstep(0.25, 0.55, diffuseColor.b - diffuseColor.r) * smoothstep(0.1, 0.3, diffuseColor.g);
totalEmissiveRadiance += diffuseColor.rgb * (0.26 + neon * 1.6);
// Liseré de contre-jour, net comme un aplat : détache le héros du décor.
float lisere = 1.0 - max(dot(normalize(vViewPosition), normal), 0.0);
float bord = smoothstep(0.52, 0.6, lisere) * smoothstep(-0.4, 0.3, normal.y);
totalEmissiveRadiance += mix(vec3(1.0, 0.6, 0.42), vec3(0.5, 0.75, 1.0), step(normal.x, 0.0)) * bord * 0.6;`,
    );
    trameOmbres(shader);
  };
  m.customProgramCacheKey = () => 'heros-ia-v2';
  return m;
}

/**
 * Trait d'encre de la silhouette : la même peau, retournée (faces arrière) et gonflée le
 * long des normales, d'une épaisseur proportionnelle à la distance (largeur constante à
 * l'écran, comme un trait de feutre).
 */
function materiauContour(): THREE.Material {
  const m = new THREE.MeshBasicMaterial({ color: 0x1b1230, side: THREE.BackSide });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <skinning_vertex>',
      `#include <skinning_vertex>
float distanceVue = length((modelViewMatrix * vec4(transformed, 1.0)).xyz);
transformed += normalize(objectNormal) * 0.0032 * clamp(distanceVue, 2.0, 45.0);`,
    );
  };
  m.customProgramCacheKey = () => 'heros-contour-v1';
  return m;
}

/** Contrôle du squelette : chaque os a sa couleur, mélangée selon les poids. */
function materiauPoids(geometrie: THREE.BufferGeometry, rig: RigHeros): THREE.Material {
  const teintes = ORDRE_OS.map((_, i) => new THREE.Color().setHSL(i / ORDRE_OS.length, 0.85, 0.55));
  const n = rig.poidsOs.length / 4;
  const couleurs = new Float32Array(n * 3);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    c.setRGB(0, 0, 0);
    for (let j = 0; j < 4; j++) {
      const t = teintes[rig.indicesOs[i * 4 + j]];
      const w = rig.poidsOs[i * 4 + j];
      c.r += t.r * w;
      c.g += t.g * w;
      c.b += t.b * w;
    }
    c.toArray(couleurs, i * 3);
  }
  geometrie.setAttribute('color', new THREE.BufferAttribute(couleurs, 3));
  return new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: rampeToon() });
}

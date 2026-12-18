// Matériaux « cel-shading » : éclairage en aplats, façades procédurales,
// chaussée marquée, eau stylisée.

import * as THREE from 'three';

let degradeToon: THREE.DataTexture | null = null;

/** Rampe d'éclairage en 3 tons (ombre, demi-teinte, lumière). */
export function rampeToon(): THREE.DataTexture {
  if (degradeToon) return degradeToon;
  const valeurs = new Uint8Array([70, 70, 70, 255, 150, 150, 150, 255, 255, 255, 255, 255]);
  degradeToon = new THREE.DataTexture(valeurs, 3, 1, THREE.RGBAFormat);
  degradeToon.minFilter = THREE.NearestFilter;
  degradeToon.magFilter = THREE.NearestFilter;
  degradeToon.generateMipmaps = false;
  degradeToon.needsUpdate = true;
  return degradeToon;
}

export function materiauToon(couleur: THREE.ColorRepresentation, options: THREE.MeshToonMaterialParameters = {}) {
  return new THREE.MeshToonMaterial({ color: couleur, gradientMap: rampeToon(), ...options });
}

export interface UniformsVille {
  uNuit: { value: number };
  uCielHaut: { value: THREE.Color };
  uCielBas: { value: THREE.Color };
  uTemps: { value: number };
}

export function creerUniformsVille(): UniformsVille {
  return {
    uNuit: { value: 0.22 },
    uCielHaut: { value: new THREE.Color(0x5a6fd6) },
    uCielBas: { value: new THREE.Color(0xffb38a) },
    uTemps: { value: 0 },
  };
}

const GLSL_HACHAGE = /* glsl */ `
float hachage12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;

/**
 * Matériau des bâtiments : les fenêtres sont dessinées par le shader à partir de la
 * position dans le monde (aucune texture), selon le style de façade.
 * Attributs : aCouleur (vec3), aParams (style, graine, hauteur d'étage, travée),
 * aExtra (éclairage, vitrine, -, -). Style 5 = aplat uni (corniches, accessoires).
 */
export function materiauBatiments(u: UniformsVille): THREE.MeshToonMaterial {
  const m = materiauToon(0xffffff);
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aCouleur;
attribute vec4 aParams;
attribute vec4 aExtra;
varying vec3 vPosMonde;
varying vec3 vNormMonde;
varying vec3 vCouleur;
varying vec4 vParams;
varying vec4 vExtra;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vPosMonde = (modelMatrix * vec4(transformed, 1.0)).xyz;
vNormMonde = normalize(mat3(modelMatrix) * objectNormal);
vCouleur = aCouleur;
vParams = aParams;
vExtra = aExtra;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uNuit;
uniform vec3 uCielHaut;
uniform vec3 uCielBas;
varying vec3 vPosMonde;
varying vec3 vNormMonde;
varying vec3 vCouleur;
varying vec4 vParams;
varying vec4 vExtra;
${GLSL_HACHAGE}
vec3 emissionFacade = vec3(0.0);

float boiteLisse(vec2 f, vec4 r, vec2 fw) {
  vec2 a = smoothstep(r.xy - fw, r.xy + fw, f);
  vec2 b = 1.0 - smoothstep(r.zw - fw, r.zw + fw, f);
  return a.x * a.y * b.x * b.y;
}

vec3 couleurFacade() {
  int style = int(vParams.x + 0.5);
  vec3 base = vCouleur;
  if (style >= 5) return base;
  if (vNormMonde.y > 0.5) {
    // Toit : gravier / bitume, légèrement teinté par la façade.
    float g = hachage12(floor(vPosMonde.xz * 0.5));
    return mix(vec3(0.36, 0.34, 0.38), base * 0.6, 0.35) * (0.92 + 0.12 * g);
  }
  float u = (abs(vNormMonde.x) > 0.5 ? vPosMonde.z : vPosMonde.x) + vParams.y * 3.7;
  float y = vPosMonde.y;
  float H = vParams.z;
  float W = vParams.w;

  vec3 vitreCiel = mix(uCielBas, uCielHaut, clamp(y / 200.0, 0.0, 1.0));
  vec3 vitre = vitreCiel * 0.42 + vec3(0.03, 0.05, 0.1);
  vec3 lumiere = vec3(1.0, 0.76, 0.42);
  // Reflets en diagonale, façon bande dessinée.
  float reflet = smoothstep(0.42, 0.46, fract((u * 0.7 + y) / 38.0)) * (1.0 - smoothstep(0.5, 0.54, fract((u * 0.7 + y) / 38.0)));

  // Rez-de-chaussée commerçant.
  if (y < 4.6 && vExtra.y > 0.5) {
    vec2 c = vec2(u / 6.0, y / 4.6);
    vec2 f = fract(c);
    vec2 fw = fwidth(c);
    float fen = boiteLisse(f, vec4(0.07, 0.06, 0.93, 0.78), fw);
    float allume = step(hachage12(floor(c) + vParams.y), 0.75);
    emissionFacade = lumiere * allume * fen * (0.35 + 0.8 * uNuit);
    return mix(base * 0.55, vitre * 0.7 + lumiere * 0.12 * allume, fen);
  }

  vec2 cell = vec2(u / W, y / H);
  vec2 id = floor(cell);
  vec2 f = fract(cell);
  vec2 fw = fwidth(cell);
  vec4 r;
  float bandeau = 0.0;
  if (style == 0) r = vec4(0.24, 0.26, 0.76, 0.8);            // brique
  else if (style == 1) {                                        // Art déco : fenêtres étroites, piliers
    r = vec4(0.3, 0.14, 0.7, 0.88);
    bandeau = 1.0 - smoothstep(0.08, 0.1, abs(fract(cell.x * 0.5) - 0.5));
  }
  else if (style == 2) r = vec4(0.025, 0.04, 0.975, 0.96);     // verre
  else if (style == 3) r = vec4(0.0, 0.34, 1.0, 0.82);         // béton : bandeaux filants
  else r = vec4(0.12, 0.3, 0.88, 0.86);                         // entrepôt
  float fen = boiteLisse(f, r, fw);
  if (style == 3) fen *= smoothstep(0.03 - fw.x, 0.03 + fw.x, f.x); // meneaux fins
  if (style == 4) {
    // Petits carreaux d'entrepôt.
    vec2 g = fract(f * vec2(3.0, 2.0));
    fen *= smoothstep(0.06, 0.1, g.x) * smoothstep(0.06, 0.12, g.y);
  }
  float allume = step(hachage12(id + vParams.y), vExtra.x * (style == 2 ? 0.35 : 1.0));
  vec3 vitreFinale = vitre + reflet * 0.08;
  vec3 mur = base * (1.0 - bandeau * 0.12);
  if (style == 2) {
    // Mur-rideau : verre teinté qui reflète le ciel, grands reflets en diagonale,
    // meneaux métalliques clairs.
    vec3 verre = mix(base * 0.5, vitreCiel * 0.55, 0.4) * (0.8 + 0.35 * clamp(y / 260.0, 0.0, 1.0));
    float bande = fract((u * 0.55 + y * 0.85) / 60.0);
    float trait1 = smoothstep(0.0, 0.015, bande) * (1.0 - smoothstep(0.09, 0.105, bande));
    float trait2 = smoothstep(0.15, 0.16, bande) * (1.0 - smoothstep(0.18, 0.19, bande));
    vitreFinale = mix(verre, vec3(1.0, 0.96, 0.9), (trait1 + trait2) * 0.5);
    mur = mix(base, vec3(0.86, 0.9, 0.96), 0.55);
  }
  vec3 c = mix(mur, vitreFinale, fen);
  c = mix(c, lumiere * 0.85, fen * allume * (0.25 + 0.5 * uNuit));
  emissionFacade = lumiere * allume * fen * (0.12 + 0.6 * uNuit);

  // Au loin, le motif se fond en une teinte moyenne (pas de moirage).
  float lod = clamp(max(fw.x, fw.y) * 2.2 - 0.6, 0.0, 1.0);
  float aire = (r.z - r.x) * (r.w - r.y);
  vec3 moyenne = mix(base, vitreFinale, aire * 0.85) + lumiere * aire * vExtra.x * (0.1 + 0.3 * uNuit);
  emissionFacade *= 1.0 - lod;
  emissionFacade += lumiere * aire * vExtra.x * (0.05 + 0.4 * uNuit) * lod;
  return mix(c, moyenne, lod);
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
diffuseColor.rgb = couleurFacade();`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += emissionFacade;`,
      );
  };
  m.customProgramCacheKey = () => 'batiments-v1';
  return m;
}

/** Chaussée : asphalte, lignes, passages piétons, calculés depuis la grille de rues. */
export function materiauChaussee(grille: {
  x0: number;
  z0: number;
  pasX: number;
  pasZ: number;
  avenue: number;
  rue: number;
}): THREE.MeshToonMaterial {
  const m = materiauToon(0x3a3d4a);
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uGrille = { value: new THREE.Vector4(grille.x0, grille.z0, grille.pasX, grille.pasZ) };
    shader.uniforms.uLargeurs = { value: new THREE.Vector2(grille.avenue, grille.rue) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPosMonde;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvPosMonde = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec4 uGrille;
uniform vec2 uLargeurs;
varying vec3 vPosMonde;
${GLSL_HACHAGE}
float trait(float x, float c, float l, float fw) {
  return 1.0 - smoothstep(l - fw, l + fw, abs(x - c));
}
vec3 couleurChaussee() {
  vec3 asphalte = vec3(0.23, 0.24, 0.3);
  vec3 blanc = vec3(0.92, 0.9, 0.85);
  vec3 jaune = vec3(0.98, 0.78, 0.2);
  float lx = mod(vPosMonde.x - uGrille.x, uGrille.z);
  float lz = mod(vPosMonde.z - uGrille.y, uGrille.w);
  float A = uLargeurs.x;
  float R = uLargeurs.y;
  float fwx = fwidth(lx) + 0.01;
  float fwz = fwidth(lz) + 0.01;
  vec3 c = asphalte * (0.94 + 0.08 * hachage12(floor(vPosMonde.xz * 0.7)));
  bool avenue = lx < A;
  bool rue = lz < R;
  if (avenue && rue) return c;
  if (avenue) {
    float m = A * 0.5;
    float jaunes = trait(lx, m - 0.3, 0.1, fwx) + trait(lx, m + 0.3, 0.1, fwx);
    float tirets = (trait(lx, m - 4.6, 0.1, fwx) + trait(lx, m + 4.6, 0.1, fwx)) * step(0.5, fract(vPosMonde.z / 7.0));
    float zebra = (step(lz, R + 4.5) + step(uGrille.w - 4.5, lz)) * step(0.5, fract(lx / 1.3)) * step(1.5, lx) * step(lx, A - 1.5);
    c = mix(c, jaune, clamp(jaunes, 0.0, 1.0));
    c = mix(c, blanc, clamp(tirets + zebra, 0.0, 1.0));
    return c;
  }
  if (rue) {
    float m = R * 0.5;
    float tirets = trait(lz, m, 0.1, fwz) * step(0.5, fract(vPosMonde.x / 6.0));
    float zebra = (step(lx, A + 4.0) + step(uGrille.z - 4.0, lx)) * step(0.5, fract(lz / 1.3)) * step(1.5, lz) * step(lz, R - 1.5);
    c = mix(c, blanc, clamp(tirets + zebra, 0.0, 1.0));
    return c;
  }
  return vec3(0.62, 0.6, 0.58);
}`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = couleurChaussee();');
  };
  m.customProgramCacheKey = () => 'chaussee-v1';
  return m;
}

/** Eau de la baie : aplats bleu-vert, vaguelettes dessinées, reflets du soleil. */
export function materiauEau(u: UniformsVille): THREE.MeshToonMaterial {
  const m = materiauToon(0x1f7f9a);
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTemps = u.uTemps;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPosMonde;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvPosMonde = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTemps;
varying vec3 vPosMonde;
vec3 couleurEau() {
  vec2 p = vPosMonde.xz;
  float t = uTemps;
  float v1 = sin(p.x * 0.045 + p.y * 0.02 + t * 0.9) + sin(p.y * 0.06 - p.x * 0.015 - t * 0.7) * 0.7;
  float fw = fwidth(v1) + 0.001;
  float vague = smoothstep(1.25 - fw, 1.25 + fw, v1);
  vec3 c = mix(vec3(0.09, 0.42, 0.55), vec3(0.32, 0.72, 0.8), vague * 0.6);
  return c;
}`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = couleurEau();');
  };
  m.customProgramCacheKey = () => 'eau-v1';
  return m;
}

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

/**
 * Réglages partagés de la trame d'ombre (points d'encre posés dans les ombres par les
 * matériaux eux-mêmes, et non plus d'après la luminosité de l'image).
 */
export const UNIFORMS_TRAME = {
  /** Taille d'une cellule de trame, en pixels. */
  uCelluleTrame: { value: 7 },
  /** Éclairage direct d'une surface blanche en plein soleil (pour normaliser). */
  uLumiereRef: { value: 0.64 },
  uForceTrame: { value: 1 },
  uEncreTrame: { value: new THREE.Color(0x2a1d5c) },
};

/**
 * Ajoute la trame BD à un matériau « toon » : des points d'encre dans les ombres
 * (zone sombre de la rampe et ombres portées), plus gros dans le noir, effacés au loin
 * pour éviter le moirage. L'émission (fenêtres, néons) n'est pas tramée.
 */
export function trameOmbres(shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, UNIFORMS_TRAME);
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
uniform float uCelluleTrame;
uniform float uLumiereRef;
uniform float uForceTrame;
uniform vec3 uEncreTrame;`,
    )
    .replace(
      '#include <opaque_fragment>',
      `{
  vec3 eclairage = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  float albedo = max(dot(diffuseColor.rgb, vec3(0.3333)), 0.03);
  float e = dot(reflectedLight.directDiffuse, vec3(0.3333)) / (albedo * uLumiereRef);
  float noirceur = 1.0 - smoothstep(0.12, 0.75, e);
  float proche = 1.0 - smoothstep(45.0, 190.0, length(vViewPosition));
  vec2 q = mat2(0.8, -0.6, 0.6, 0.8) * gl_FragCoord.xy / uCelluleTrame;
  float d = length(fract(q) - 0.5);
  float rayon = 0.42 * sqrt(noirceur);
  float point = (1.0 - smoothstep(rayon - 0.07, rayon + 0.07, d)) * step(0.05, noirceur);
  eclairage = mix(eclairage, eclairage * 0.52 + uEncreTrame * 0.025, point * proche * uForceTrame);
  outgoingLight = eclairage + totalEmissiveRadiance;
}
#include <opaque_fragment>`,
    );
}

export function materiauToon(couleur: THREE.ColorRepresentation, options: THREE.MeshToonMaterialParameters = {}) {
  const m = new THREE.MeshToonMaterial({ color: couleur, gradientMap: rampeToon(), ...options });
  m.onBeforeCompile = (shader) => trameOmbres(shader);
  return m;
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
 * aExtra (éclairage, vitrine, -, -). Styles 0 à 4 : façades (voir STYLES) ;
 * 5 = aplat uni (corniches, accessoires) ; 6 = néon ; 7 = auvent rayé (aParams.z :
 * rayures le long de z) ; 8 = trottoir dallé ; 9 = garde-corps ajouré (aParams.z : bas,
 * aParams.w : hauteur).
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
// « flat » : une valeur par face, sans interpolation. Interpolées, ces valeurs varient
// de quelques ulp d'un pixel à l'autre et le hachage en fait du bruit.
flat varying vec4 vParams;
flat varying vec4 vExtra;`,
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
uniform float uTemps;
uniform vec3 uCielHaut;
uniform vec3 uCielBas;
varying vec3 vPosMonde;
varying vec3 vNormMonde;
varying vec3 vCouleur;
// « flat » : une valeur par face, sans interpolation. Interpolées, ces valeurs varient
// de quelques ulp d'un pixel à l'autre et le hachage en fait du bruit.
flat varying vec4 vParams;
flat varying vec4 vExtra;
${GLSL_HACHAGE}
vec3 emissionFacade = vec3(0.0);

/** Bruit de valeur lissé (taches, usure). */
float bruitLisse(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hachage12(i), hachage12(i + vec2(1.0, 0.0)), f.x),
             mix(hachage12(i + vec2(0.0, 1.0)), hachage12(i + vec2(1.0, 1.0)), f.x), f.y);
}

float boiteLisse(vec2 f, vec4 r, vec2 fw) {
  vec2 a = smoothstep(r.xy - fw, r.xy + fw, f);
  vec2 b = 1.0 - smoothstep(r.zw - fw, r.zw + fw, f);
  return a.x * a.y * b.x * b.y;
}

vec3 directionVue() {
  return normalize(cameraPosition - vPosMonde);
}

/** Ciel reflété par une vitre (dégradé, horizon chaud). */
vec3 refletCiel(vec3 N) {
  vec3 R = reflect(-directionVue(), N);
  vec3 c = mix(uCielBas, uCielHaut, smoothstep(-0.2, 0.55, R.y));
  float horizon = smoothstep(-0.05, 0.1, R.y) * (1.0 - smoothstep(0.1, 0.32, R.y));
  return mix(c, vec3(1.0, 0.74, 0.55), horizon * 0.55);
}

float fresnel(vec3 N) {
  return pow(1.0 - clamp(dot(directionVue(), N), 0.0, 1.0), 2.5);
}

/** Vitre d'une fenêtre : f dans [0,1]² sur le vitrage ; rideaux, stores, reflets, lumière. */
vec3 vitrage(vec2 f, vec2 id, float allume, out vec3 emission) {
  float h = hachage12(id * 1.37 + vParams.y);
  float h2 = hachage12(id * 2.11 + 3.0 + vParams.y);
  vec3 interieur = vec3(0.1, 0.09, 0.16);
  if (h2 < 0.32) {
    float rideau = smoothstep(0.3, 0.24, f.x) + smoothstep(0.7, 0.76, f.x);
    vec3 tissu = h2 < 0.16 ? vec3(0.88, 0.74, 0.56) : vec3(0.62, 0.78, 0.82);
    interieur = mix(interieur, tissu, min(rideau, 1.0) * 0.85);
  } else if (h2 < 0.52) {
    float store = 0.25 + 0.6 * fract(h2 * 7.3);
    float lames = 0.85 + 0.15 * step(0.5, fract(f.y * 9.0));
    interieur = mix(interieur, vec3(0.86, 0.82, 0.72) * lames, step(1.0 - store, f.y) * 0.85);
  }
  vec3 c = mix(interieur, refletCiel(vNormMonde), 0.22 + 0.62 * fresnel(vNormMonde));
  // Reflet en biais, net comme un coup de pinceau.
  float diag = fract(f.x * 0.8 + f.y * 0.55 + h * 3.0);
  c = mix(c, vec3(1.0, 0.96, 0.9), step(0.8, diag) * step(diag, 0.88) * 0.22 * (1.0 - allume));
  // Ombre de l'embrasure en haut de la vitre.
  c *= mix(0.6, 1.0, smoothstep(0.8, 0.58, f.y));
  vec3 teinte = h < 0.55 ? vec3(1.0, 0.76, 0.42) : h < 0.9 ? vec3(1.0, 0.9, 0.7) : vec3(0.8, 0.88, 1.0);
  vec3 lumineux = teinte * (0.7 + 0.3 * smoothstep(0.0, 0.8, f.y));
  emission = lumineux * allume * (0.32 + 0.95 * uNuit);
  return mix(c, lumineux, allume * 0.8);
}

/** Briques en quinconce et joints, visibles de près seulement. */
vec3 briques(vec3 base, float u, float y) {
  float rangee = floor(y / 0.09);
  vec2 b = vec2(u / 0.25 + mod(rangee, 2.0) * 0.5, y / 0.09);
  vec2 fb = fwidth(b);
  float joint = 1.0 - boiteLisse(fract(b), vec4(0.05, 0.13, 0.95, 0.87), fb);
  float teinte = hachage12(floor(b) + vParams.y) - 0.5;
  vec3 c = base * (1.0 + teinte * 0.18);
  c = mix(c, vec3(0.74, 0.69, 0.64), joint * 0.45);
  float fondu = clamp(max(fb.x, fb.y) * 1.6 - 0.35, 0.0, 1.0);
  return mix(c, base * 0.98, fondu);
}

/** Intérieur d'une boutique vu à travers la vitrine : mur du fond, étagères garnies, comptoir. */
vec3 interieurBoutique(vec2 p, float ids, float allume, out vec3 emission) {
  float h = hachage12(vec2(ids, 5.3) + vParams.y);
  vec3 fond = h < 0.33 ? vec3(0.95, 0.85, 0.68) : h < 0.66 ? vec3(0.8, 0.9, 0.86) : vec3(0.96, 0.78, 0.76);
  vec3 c = fond * (0.72 + 0.28 * p.y);
  vec2 q = vec2(p.x * 16.0, p.y * 4.2);
  vec2 cellule = floor(q);
  float etagere = fract(q.y);
  float hp = hachage12(cellule + ids * 3.1 + vParams.y);
  vec3 produit = 0.55 + 0.45 * cos(6.2831 * (hp + vec3(0.0, 0.33, 0.67)));
  float hauteurProduit = 0.25 + 0.5 * fract(hp * 7.3);
  float occupe = step(0.22, hp) * step(0.1, etagere) * step(etagere, 0.1 + hauteurProduit) * step(1.0, cellule.y)
    * step(0.12, fract(q.x)) * step(fract(q.x), 0.88);
  float lod = clamp(max(fwidth(q.x), fwidth(q.y)) * 1.5 - 0.4, 0.0, 1.0);
  c = mix(c, produit * 0.9, occupe * (1.0 - lod));
  c = mix(c, fond * 0.4, step(etagere, 0.09) * step(1.0, cellule.y) * (1.0 - lod));
  // Comptoir au premier plan.
  c = mix(c, vec3(0.28, 0.2, 0.26), step(p.y, 0.22));
  c = mix(c, vec3(0.75, 0.62, 0.5), step(p.y, 0.24) * step(0.2, p.y));
  emission = c * allume * (0.22 + 0.85 * uNuit);
  return c * mix(0.32, 1.0, allume);
}

/** Lettres façon « segments » : traits pleins, une lettre par cellule. */
float lettrage(vec2 lp, float graine) {
  if (lp.y < 0.0 || lp.y > 1.0) return 0.0;
  vec2 id = vec2(floor(lp.x), 0.0);
  vec2 f = vec2(fract(lp.x), lp.y);
  float h = hachage12(id + graine);
  if (h < 0.1) return 0.0;
  vec2 fw = fwidth(lp) * vec2(1.0, 1.0);
  float e = 0.17;
  float s = 0.0;
  s += step(0.15, fract(h * 3.1)) * boiteLisse(f, vec4(0.12, 0.0, 0.12 + e * 1.4, 1.0), fw);
  s += step(0.45, fract(h * 5.7)) * boiteLisse(f, vec4(0.88 - e * 1.4, 0.0, 0.88, 1.0), fw);
  s += step(0.35, fract(h * 7.9)) * boiteLisse(f, vec4(0.12, 1.0 - e, 0.88, 1.0), fw);
  s += step(0.55, fract(h * 11.3)) * boiteLisse(f, vec4(0.12, 0.5 - e * 0.5, 0.88, 0.5 + e * 0.5), fw);
  s += step(0.4, fract(h * 13.7)) * boiteLisse(f, vec4(0.12, 0.0, 0.88, e), fw);
  return min(s, 1.0);
}

/** Rez-de-chaussée commerçant : soubassement, vitrine, porte, enseigne. */
vec3 devanture(float u, float y, vec3 base) {
  float s = u / 6.0;
  float ids = floor(s);
  float fs = fract(s);
  vec2 fw = vec2(fwidth(s), fwidth(y));
  float h = hachage12(vec2(ids, vParams.y * 0.37));
  vec3 enseigne = h < 0.2 ? vec3(0.86, 0.17, 0.27) : h < 0.4 ? vec3(0.12, 0.45, 0.42) : h < 0.55 ? vec3(0.95, 0.72, 0.18)
    : h < 0.7 ? vec3(0.18, 0.22, 0.42) : h < 0.85 ? vec3(0.93, 0.47, 0.6) : vec3(0.15, 0.15, 0.17);
  vec3 c = base * 0.82;
  vec2 p = vec2(fs, y);
  // Soubassement en pierre.
  c = mix(c, base * 0.5, 1.0 - smoothstep(0.42 - fw.y, 0.42 + fw.y, y));
  // Vitrine et son châssis sombre.
  float chassis = boiteLisse(p, vec4(0.05, 0.4, 0.95, 3.4), fw);
  float verre = boiteLisse(p, vec4(0.08, 0.46, 0.92, 3.32), fw);
  // Porte vitrée d'un côté, imposte au-dessus.
  float porte = boiteLisse(p, vec4(0.68, 0.0, 0.86, 2.6), fw);
  float montant = min(boiteLisse(p, vec4(0.655, 0.4, 0.685, 3.32), fw) + boiteLisse(p, vec4(0.08, 2.62, 0.92, 2.7), fw), 1.0);
  float allume = step(h, 0.72);
  vec3 emis;
  vec2 pv = (p - vec2(0.08, 0.46)) / vec2(0.84, 2.86);
  vec3 v = interieurBoutique(pv, ids, allume, emis);
  // Reflets : ciel selon l'angle, et un grand trait en biais.
  float fr = fresnel(vNormMonde);
  v = mix(v, refletCiel(vNormMonde), 0.12 + 0.6 * fr);
  float diag = fract(pv.x * 1.6 + pv.y * 0.9 + h * 2.0);
  v = mix(v, vec3(1.0, 0.98, 0.94), (step(0.82, diag) * step(diag, 0.9) + step(0.93, diag) * step(diag, 0.95)) * 0.3);
  // Vitrophanie : le nom de la boutique peint en arc sur la vitre.
  vec2 vp = (pv - vec2(0.12, 0.62)) / vec2(0.5, 0.09);
  float vitro = lettrage(vec2(vp.x * 6.0, vp.y), ids * 7.7 + 1.0) * step(0.0, vp.x) * step(vp.x, 1.0) * step(0.45, fract(h * 9.1));
  v = mix(v, vec3(0.98, 0.93, 0.8), vitro * 0.85);
  float vitre = max(verre, porte) * (1.0 - montant);
  c = mix(c, vec3(0.13, 0.12, 0.16), chassis);
  c = mix(c, v, vitre);
  emissionFacade = emis * vitre * (1.0 - 0.55 * fr);
  // Enseigne peinte, filet clair et lettres, éclairée en fin de journée.
  float bande = boiteLisse(p, vec4(0.04, 3.52, 0.96, 4.42), fw);
  float filet = bande - boiteLisse(p, vec4(0.06, 3.56, 0.94, 4.38), fw);
  float debut = 0.14 + 0.2 * fract(h * 3.7);
  float fin = 0.86 - 0.2 * fract(h * 6.1);
  vec2 lp = vec2((fs - debut) * 6.0 / 0.46, (y - 3.68) / 0.56);
  float lettres = lettrage(lp, ids * 13.1 + vParams.y) * step(debut, fs) * step(fs, fin);
  vec3 encreLettres = dot(enseigne, vec3(0.33)) > 0.45 ? vec3(0.12, 0.1, 0.16) : vec3(0.98, 0.94, 0.86);
  vec3 panneau = mix(enseigne, mix(enseigne, vec3(1.0), 0.45), filet);
  c = mix(c, mix(panneau, encreLettres, lettres), bande);
  emissionFacade += encreLettres * lettres * bande * step(0.5, fract(h * 5.0)) * (0.25 + 1.2 * uNuit);
  return c;
}

vec3 couleurFacade() {
  int style = int(vParams.x + 0.5);
  vec3 base = vCouleur;
  if (style == 5) return base;
  if (style == 6) {
    // Néon : lumière propre qui palpite un peu.
    emissionFacade = base * (1.5 + 0.25 * sin(uTemps * 3.1 + vParams.y));
    return base;
  }
  if (style == 7) {
    // Auvent rayé.
    float s = (vParams.z > 0.5 ? vPosMonde.z : vPosMonde.x) / 0.75;
    float t = fract(s);
    float fw = fwidth(s) + 0.001;
    float bande = smoothstep(0.5 - fw, 0.5 + fw, t) * (1.0 - smoothstep(1.0 - fw, 1.0, t));
    return mix(base, vec3(0.96, 0.93, 0.86), bande);
  }
  if (style == 9) {
    // Garde-corps en fer : barreaux et lisses, le reste est ajouré. Au loin, un aplat.
    float s = (abs(vNormMonde.x) > 0.5 ? vPosMonde.z : vPosMonde.x) / 0.14;
    float yr = (vPosMonde.y - vParams.z) / vParams.w;
    float plein = step(abs(fract(s) - 0.5), 0.1)
      + step(0.92, yr) + step(yr, 0.05) + step(abs(yr - 0.5), 0.03);
    if (plein < 0.5 && fwidth(s) < 0.45) discard;
    return base;
  }
  if (style == 8) {
    // Trottoir : dalles de béton et bordure.
    vec2 q = vPosMonde.xz / 1.5;
    vec2 fw = fwidth(q);
    float joint = 1.0 - boiteLisse(fract(q), vec4(0.03, 0.03, 0.97, 0.97), fw);
    float t = hachage12(floor(q)) * 0.1;
    vec3 c = base * (0.94 + t) * (1.0 - joint * 0.32 * (1.0 - smoothstep(0.12, 0.45, max(fw.x, fw.y))));
    return vNormMonde.y < 0.5 ? base * 0.9 : c;
  }
  if (vNormMonde.y > 0.5) {
    // Toit : membrane en lés, joints de bitume, taches d'eau, teinté par la façade.
    vec2 q = vPosMonde.xz / vec2(3.2, 2.4);
    vec2 fw = fwidth(q);
    float g = hachage12(floor(q));
    float tache = bruitLisse(vPosMonde.xz / 6.0) * bruitLisse(vPosMonde.xz / 2.7 + 9.1);
    float pres = 1.0 - smoothstep(0.08, 0.3, max(fw.x, fw.y));
    vec3 c = mix(vec3(0.25, 0.24, 0.29), base * 0.42, 0.25) * (1.0 + 0.07 * (g - 0.5) * pres) * (1.0 - 0.22 * tache);
    float joint = 1.0 - boiteLisse(fract(q), vec4(0.02, 0.02, 0.98, 0.98), fw);
    return c * (1.0 - joint * 0.3 * (1.0 - smoothstep(0.2, 0.6, max(fw.x, fw.y))));
  }

  float u = (abs(vNormMonde.x) > 0.5 ? vPosMonde.z : vPosMonde.x) + vParams.y * 3.7;
  float y = vPosMonde.y;
  float H = vParams.z;
  float W = vParams.w;
  vec3 lumiere = vec3(1.0, 0.76, 0.42);

  if (y < 4.6 && vExtra.y > 0.5) return devanture(u, y, base);

  vec2 cell = vec2(u / W, y / H);
  vec2 id = floor(cell);
  vec2 f = fract(cell);
  vec2 fw = fwidth(cell);
  vec2 m = vec2(1.0 / W, 1.0 / H); // un mètre, en cellules
  float lod = clamp(max(fw.x, fw.y) * 2.2 - 0.6, 0.0, 1.0);

  if (style == 2) {
    // Mur-rideau : allège opaque en bas de chaque étage, verre qui reflète le ciel,
    // meneaux fins et sombres, grands reflets en biais.
    float allege = 1.0 - smoothstep(0.2 - fw.y, 0.2 + fw.y, f.y);
    float meneau = 1.0 - boiteLisse(f, vec4(0.03, -1.0, 0.97, 2.0), fw);
    float traverse = boiteLisse(f, vec4(-1.0, 0.2, 2.0, 0.2 + 0.05 * m.y), fw);
    float panneau = hachage12(id + vParams.y);
    vec3 ciel = refletCiel(vNormMonde);
    vec3 verre = mix(base * 0.5, ciel, 0.42 + 0.42 * fresnel(vNormMonde)) * (0.9 + 0.2 * panneau);
    float bande = fract((u * 0.55 + y * 0.85) / 60.0);
    float trait = smoothstep(0.0, 0.012, bande) * (1.0 - smoothstep(0.08, 0.095, bande))
      + smoothstep(0.14, 0.15, bande) * (1.0 - smoothstep(0.17, 0.18, bande));
    verre = mix(verre, vec3(1.0, 0.97, 0.92), min(trait, 1.0) * 0.32);
    float allume = step(hachage12(id * 1.7 + vParams.y), vExtra.x * 0.3);
    vec3 lum = vec3(1.0, 0.9, 0.74);
    verre = mix(verre, lum * 0.85, allume * 0.45);
    vec3 c = mix(verre, base * 0.4, allege);
    c = mix(c, vec3(0.16, 0.17, 0.22), min(meneau + traverse, 1.0) * 0.85);
    emissionFacade = lum * allume * (1.0 - allege) * (0.15 + 0.6 * uNuit) * (1.0 - lod);
    vec3 moyenne = mix(base * 0.5, ciel, 0.45);
    return mix(c, moyenne, lod);
  }

  vec4 r;
  vec3 cadre;
  vec3 mur = base;
  float avecAppui = 1.0;
  if (style == 0) {
    r = vec4(0.27, 0.24, 0.73, 0.78);
    cadre = vec3(0.93, 0.89, 0.8);
    mur = briques(base, u, y);
  } else if (style == 1) {
    r = vec4(0.3, 0.12, 0.7, 0.9);
    cadre = base * 0.35 + vec3(0.08, 0.06, 0.03);
    avecAppui = 0.0;
  } else if (style == 3) {
    r = vec4(0.02, 0.32, 0.98, 0.86);
    cadre = vec3(0.2, 0.22, 0.26);
    avecAppui = 0.0;
  } else {
    r = vec4(0.12, 0.28, 0.88, 0.84);
    cadre = vec3(0.18, 0.2, 0.22);
    mur = briques(base, u, y);
  }

  float fen = boiteLisse(f, r, fw);
  float zoneCadre = max(boiteLisse(f, r + vec4(-0.09, -0.09, 0.09, 0.09) * m.xyxy, fw) - fen, 0.0);
  vec4 ra = vec4(r.x - 0.14 * m.x, r.y - 0.13 * m.y, r.z + 0.14 * m.x, r.y - 0.03 * m.y);
  float appui = boiteLisse(f, ra, fw) * avecAppui;
  float ombreAppui = boiteLisse(f, vec4(ra.x, ra.y - 0.16 * m.y, ra.z, ra.y), fw) * avecAppui;
  float linteau = boiteLisse(f, vec4(r.x - 0.1 * m.x, r.w + 0.09 * m.y, r.z + 0.1 * m.x, r.w + 0.32 * m.y), fw) * (style == 0 ? 1.0 : 0.0);

  vec2 fv = (f - r.xy) / (r.zw - r.xy);
  float allume = step(hachage12(id + vParams.y), vExtra.x);
  vec3 emis;
  vec3 v = vitrage(fv, id, allume, emis);
  if (style == 4) {
    // Châssis d'atelier à petits carreaux.
    vec2 g = fv * vec2(4.0, 3.0);
    float crois = 1.0 - boiteLisse(fract(g), vec4(0.07, 0.07, 0.93, 0.93), fwidth(g));
    v = mix(v, cadre, crois);
    emis *= 1.0 - crois;
  } else if (style == 0) {
    // Fenêtre à guillotine : traverse au milieu.
    float trav = boiteLisse(fv, vec4(-0.1, 0.48, 1.1, 0.53), fwidth(fv));
    v = mix(v, cadre, trav);
    emis *= 1.0 - trav;
  }

  vec3 c = mur;
  if (style == 1) {
    // Art déco : les fenêtres forment des colonnes, avec des allèges sombres ornées.
    float colonne = boiteLisse(vec2(f.x, 0.5), vec4(r.x, 0.0, r.z, 1.0), fw);
    float chevron = step(0.5, fract((abs(f.x - 0.5) * 2.0 + f.y) * 4.0));
    vec3 allegeDeco = base * 0.4 + vec3(0.05, 0.04, 0.02);
    c = mix(c, mix(allegeDeco, allegeDeco * 1.35, chevron * (1.0 - lod)), colonne * (1.0 - fen));
  }
  c = mix(c, c * 0.62, ombreAppui * 0.7);
  c = mix(c, base * 0.78, linteau);
  c = mix(c, vec3(0.87, 0.84, 0.77), appui);
  c = mix(c, cadre, zoneCadre);
  c = mix(c, v, fen);
  emissionFacade = emis * fen * (1.0 - lod);

  // Au loin, le motif se fond en une teinte moyenne (pas de moirage).
  float aire = (r.z - r.x) * (r.w - r.y);
  vec3 moyenne = mix(mur, refletCiel(vNormMonde) * 0.45 + vec3(0.04, 0.04, 0.08), aire * 0.75);
  moyenne += lumiere * aire * vExtra.x * (0.08 + 0.3 * uNuit);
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
    trameOmbres(shader);
  };
  m.customProgramCacheKey = () => 'batiments-v2';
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
    trameOmbres(shader);
  };
  m.customProgramCacheKey = () => 'chaussee-v2';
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
  m.customProgramCacheKey = () => 'eau-v2';
  return m;
}

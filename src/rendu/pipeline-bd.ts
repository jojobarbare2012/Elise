// Post-traitement « bande dessinée animée » :
// traits d'encre (contours de profondeur et d'arêtes, plus épais de près), halo
// lumineux autour des néons, des fenêtres allumées et du soleil, étalonnage
// (ombres froides, lumières chaudes), décalage d'impression au loin et en vitesse,
// lignes de vitesse, flash de réussite et grain de papier.
// La trame de points, elle, est posée par les matériaux dans les ombres (materiaux.ts).

import * as THREE from 'three';
import { UNIFORMS_TRAME } from './materiaux';

const SOMMET_PLEIN_ECRAN = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Halo (bloom) : seuil, puis réductions et agrandissements successifs (filtre « dual »). */
class Halo {
  readonly niveaux: THREE.WebGLRenderTarget[] = [];
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private readonly seuil: THREE.ShaderMaterial;
  private readonly reduire: THREE.ShaderMaterial;
  private readonly agrandir: THREE.ShaderMaterial;

  constructor(nbNiveaux: number) {
    for (let i = 0; i < nbNiveaux; i++) {
      this.niveaux.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
    }
    const commun = { depthTest: false, depthWrite: false, vertexShader: SOMMET_PLEIN_ECRAN };
    this.seuil = new THREE.ShaderMaterial({
      ...commun,
      uniforms: { tSource: { value: null }, uTexel: { value: new THREE.Vector2() }, uSeuil: { value: 0.92 } },
      fragmentShader: /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
uniform float uSeuil;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSource, vUv + uTexel * vec2(-0.5, -0.5)).rgb;
  c += texture2D(tSource, vUv + uTexel * vec2(0.5, -0.5)).rgb;
  c += texture2D(tSource, vUv + uTexel * vec2(-0.5, 0.5)).rgb;
  c += texture2D(tSource, vUv + uTexel * vec2(0.5, 0.5)).rgb;
  c = min(c * 0.25, vec3(8.0));
  float l = max(c.r, max(c.g, c.b));
  float k = smoothstep(uSeuil, uSeuil + 0.45, l);
  gl_FragColor = vec4(c * k, 1.0);
}`,
    });
    this.reduire = new THREE.ShaderMaterial({
      ...commun,
      uniforms: { tSource: { value: null }, uTexel: { value: new THREE.Vector2() } },
      fragmentShader: /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSource, vUv).rgb * 4.0;
  c += texture2D(tSource, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  c += texture2D(tSource, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  c += texture2D(tSource, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  c += texture2D(tSource, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  gl_FragColor = vec4(c / 8.0, 1.0);
}`,
    });
    this.agrandir = new THREE.ShaderMaterial({
      ...commun,
      blending: THREE.AdditiveBlending,
      uniforms: { tSource: { value: null }, uTexel: { value: new THREE.Vector2() } },
      fragmentShader: /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 c = vec3(0.0);
  c += texture2D(tSource, vUv + uTexel * vec2(-2.0, 0.0)).rgb;
  c += texture2D(tSource, vUv + uTexel * vec2(2.0, 0.0)).rgb;
  c += texture2D(tSource, vUv + uTexel * vec2(0.0, -2.0)).rgb;
  c += texture2D(tSource, vUv + uTexel * vec2(0.0, 2.0)).rgb;
  c += texture2D(tSource, vUv + uTexel * vec2(-1.0, -1.0)).rgb * 2.0;
  c += texture2D(tSource, vUv + uTexel * vec2(1.0, -1.0)).rgb * 2.0;
  c += texture2D(tSource, vUv + uTexel * vec2(-1.0, 1.0)).rgb * 2.0;
  c += texture2D(tSource, vUv + uTexel * vec2(1.0, 1.0)).rgb * 2.0;
  gl_FragColor = vec4(c / 12.0, 1.0);
}`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.seuil);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  redimensionner(w: number, h: number) {
    this.niveaux.forEach((n, i) => n.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
  }

  private passe(mat: THREE.ShaderMaterial, source: THREE.Texture, texel: THREE.Vector2, cible: THREE.WebGLRenderTarget, rendu: THREE.WebGLRenderer) {
    mat.uniforms.tSource.value = source;
    mat.uniforms.uTexel.value.copy(texel);
    this.quad.material = mat;
    rendu.setRenderTarget(cible);
    rendu.render(this.scene, this.camera);
  }

  rendre(rendu: THREE.WebGLRenderer, source: THREE.WebGLRenderTarget) {
    const t = new THREE.Vector2();
    const n = this.niveaux;
    const autoClear = rendu.autoClear;
    rendu.autoClear = true;
    this.passe(this.seuil, source.texture, t.set(1 / source.width, 1 / source.height), n[0], rendu);
    for (let i = 1; i < n.length; i++) {
      this.passe(this.reduire, n[i - 1].texture, t.set(0.5 / n[i - 1].width, 0.5 / n[i - 1].height), n[i], rendu);
    }
    // Remontée : chaque niveau reçoit en plus le niveau plus flou.
    rendu.autoClear = false;
    for (let i = n.length - 1; i > 0; i--) {
      this.passe(this.agrandir, n[i].texture, t.set(0.5 / n[i].width, 0.5 / n[i].height), n[i - 1], rendu);
    }
    rendu.autoClear = autoClear;
  }
}

export class PipelineBD {
  private readonly cible: THREE.WebGLRenderTarget;
  private readonly scenePost = new THREE.Scene();
  private readonly cameraPost = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly halo: Halo | null;
  readonly uniforms = {
    tCouleur: { value: null as THREE.Texture | null },
    tProfondeur: { value: null as THREE.Texture | null },
    tHalo: { value: null as THREE.Texture | null },
    uForceHalo: { value: 0.9 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uProche: { value: 0.5 },
    uLoin: { value: 6000 },
    uAnglePixel: { value: 0.001 },
    uEchelle: { value: 1 },
    uTemps: { value: 0 },
    uVitesse: { value: 0 },
    uFlash: { value: 0 },
    uCouleurFlash: { value: new THREE.Color(0xff3d7f) },
    uEncre: { value: new THREE.Color(0x15102e) },
  };

  constructor(
    private readonly rendu: THREE.WebGLRenderer,
    echantillons: number,
  ) {
    this.cible = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: echantillons,
      depthBuffer: true,
    });
    this.cible.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.uniforms.tCouleur.value = this.cible.texture;
    this.uniforms.tProfondeur.value = this.cible.depthTexture;
    this.halo = echantillons > 0 ? new Halo(5) : new Halo(3);
    this.uniforms.tHalo.value = this.halo.niveaux[0].texture;

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: SOMMET_PLEIN_ECRAN,
      fragmentShader: /* glsl */ `
#include <packing>
uniform sampler2D tCouleur;
uniform sampler2D tProfondeur;
uniform sampler2D tHalo;
uniform float uForceHalo;
uniform vec2 uResolution;
uniform float uProche;
uniform float uLoin;
uniform float uAnglePixel;
uniform float uEchelle;
uniform float uTemps;
uniform float uVitesse;
uniform float uFlash;
uniform vec3 uCouleurFlash;
uniform vec3 uEncre;
varying vec2 vUv;

float profondeur(vec2 uv) {
  float d = texture2D(tProfondeur, uv).x;
  return -perspectiveDepthToViewZ(d, uProche, uLoin);
}
float h11(float x) { return fract(sin(x * 12.9898) * 43758.5453); }
float h21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 px = uEchelle / uResolution;
  float zc = profondeur(vUv);
  bool ciel = zc > uLoin * 0.6;

  // --- Traits d'encre (plus épais au premier plan, comme un trait de plume)
  float encre = 0.0;
  if (!ciel) {
    vec2 e = px * mix(1.7, 1.0, smoothstep(4.0, 40.0, zc));
    float zl = profondeur(vUv - vec2(e.x, 0.0));
    float zr = profondeur(vUv + vec2(e.x, 0.0));
    float zd = profondeur(vUv - vec2(0.0, e.y));
    float zu = profondeur(vUv + vec2(0.0, e.y));
    // Silhouettes : sauts de profondeur relatifs.
    float saut = max(max(zl - zc, zr - zc), max(zd - zc, zu - zc)) / zc;
    float silhouette = smoothstep(0.018, 0.04, saut);
    // Arêtes : rupture de pente de 1/z (linéaire en espace écran sur un plan).
    float ic = 1.0 / zc;
    float ax = abs((1.0 / zr - ic) - (ic - 1.0 / zl));
    float ay = abs((1.0 / zu - ic) - (ic - 1.0 / zd));
    float arete = smoothstep(0.55, 1.1, max(ax, ay) / (ic * uAnglePixel * uEchelle * e.x / px.x));
    encre = max(silhouette, arete * 0.85);
    // Les traits s'estompent au loin (perspective atmosphérique).
    encre *= 1.0 - smoothstep(380.0, 1400.0, zc) * 0.85;
  }

  // --- Couleur, avec décalage d'impression (au loin et en vitesse seulement)
  vec2 centre = vUv - 0.5;
  float loin = ciel ? 0.5 : smoothstep(220.0, 1100.0, zc);
  vec2 decalage = centre * uVitesse * 0.006 + vec2(px.x, -px.y) * 2.4 * loin;
  vec3 col;
  col.r = texture2D(tCouleur, vUv + decalage).r;
  col.g = texture2D(tCouleur, vUv).g;
  col.b = texture2D(tCouleur, vUv - decalage).b;
  col = max(col, vec3(0.0));

  // --- Halo lumineux
  vec3 halo = texture2D(tHalo, vUv).rgb;
  col += halo * uForceHalo;

  // --- Étalonnage : ombres froides et violettes, lumières chaudes, couleurs vives
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col *= mix(vec3(0.86, 0.88, 1.12), vec3(1.07, 1.0, 0.92), smoothstep(0.08, 0.75, lum));
  lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, 1.16);
  col = max(col, vec3(0.0));
  col = col / (1.0 + col * 0.2); // tasse doucement les hautes lumières
  vec3 cs = clamp(col, 0.0, 1.0); // la courbe en S s'effondre au-delà de 1 (le rouge passait en négatif)
  col = mix(col, cs * cs * (3.0 - 2.0 * cs), 0.22); // un peu de contraste

  // --- Lignes de vitesse (rafraîchies 12 fois par seconde, comme l'animation)
  vec2 c2 = centre * vec2(uResolution.x / uResolution.y, 1.0);
  float r = length(c2);
  if (uVitesse > 0.5) {
    float ang = atan(c2.y, c2.x);
    float t = floor(uTemps * 12.0);
    float secteur = ang * 110.0;
    float n = h11(floor(secteur) + t * 17.0);
    // Traits fins, seulement sur les bords de l'image, plus nombreux à grande vitesse.
    float force = smoothstep(0.5, 1.0, uVitesse);
    float trait = step(0.93 - force * 0.08, n) * smoothstep(0.42 + (1.0 - force) * 0.12, 0.85, r);
    float fin = smoothstep(0.3, 0.45, fract(secteur)) * smoothstep(0.7, 0.55, fract(secteur));
    col = mix(col, vec3(1.0, 0.98, 0.95), trait * fin * 0.38 * force);
  }

  // --- Flash de réussite (lâcher parfait) : rayons tramés colorés
  if (uFlash > 0.001) {
    float ang = atan(c2.y, c2.x);
    float rayons = step(0.5, fract(ang * 12.0 / 6.2831 + uTemps * 0.3));
    float cellule = 7.0 * uEchelle;
    vec2 g3 = fract(gl_FragCoord.xy / (cellule * 1.4)) - 0.5;
    float pts = 1.0 - smoothstep(0.25, 0.32, length(g3));
    float masque = smoothstep(0.25, 0.8, r) * uFlash;
    col = mix(col, uCouleurFlash, masque * mix(0.25, 0.6, rayons * pts));
  }

  // --- Encre (teintée par le décor au loin), vignette, grain
  vec3 couleurEncre = mix(uEncre, col * 0.35, loin * 0.6);
  col = mix(col, couleurEncre, encre * 0.92);
  col *= 1.0 - 0.24 * smoothstep(0.5, 0.98, r);
  col += (h21(gl_FragCoord.xy + floor(uTemps * 12.0) * 31.0) - 0.5) * 0.014;

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    this.scenePost.add(quad);
  }

  redimensionner(largeur: number, hauteur: number, camera: THREE.PerspectiveCamera) {
    const ratio = this.rendu.getPixelRatio();
    const w = Math.floor(largeur * ratio);
    const h = Math.floor(hauteur * ratio);
    this.cible.setSize(w, h);
    this.halo?.redimensionner(w, h);
    this.uniforms.uResolution.value.set(w, h);
    this.uniforms.uEchelle.value = Math.max(1, h / 900);
    UNIFORMS_TRAME.uCelluleTrame.value = 6.5 * Math.max(1, h / 800);
    this.mettreAJourCamera(camera);
  }

  mettreAJourCamera(camera: THREE.PerspectiveCamera) {
    this.uniforms.uProche.value = camera.near;
    this.uniforms.uLoin.value = camera.far;
    const h = this.uniforms.uResolution.value.y;
    this.uniforms.uAnglePixel.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / h;
  }

  rendre(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.mettreAJourCamera(camera);
    this.rendu.setRenderTarget(this.cible);
    this.rendu.render(scene, camera);
    this.halo?.rendre(this.rendu, this.cible);
    this.rendu.setRenderTarget(null);
    this.rendu.render(this.scenePost, this.cameraPost);
  }
}

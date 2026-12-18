// Post-traitement « bande dessinée animée » :
// traits d'encre (contours de profondeur et d'arêtes), trame de points dans les ombres,
// décalage des couleurs façon impression (plus fort au loin et en vitesse),
// lignes de vitesse, flash de réussite et grain de papier.

import * as THREE from 'three';

export class PipelineBD {
  private readonly cible: THREE.WebGLRenderTarget;
  private readonly scenePost = new THREE.Scene();
  private readonly cameraPost = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly uniforms = {
    tCouleur: { value: null as THREE.Texture | null },
    tProfondeur: { value: null as THREE.Texture | null },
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
    uTrame: { value: 1 },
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

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`,
      fragmentShader: /* glsl */ `
#include <packing>
uniform sampler2D tCouleur;
uniform sampler2D tProfondeur;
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
uniform float uTrame;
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

  // --- Traits d'encre
  float encre = 0.0;
  if (!ciel) {
    float zl = profondeur(vUv - vec2(px.x, 0.0));
    float zr = profondeur(vUv + vec2(px.x, 0.0));
    float zd = profondeur(vUv - vec2(0.0, px.y));
    float zu = profondeur(vUv + vec2(0.0, px.y));
    // Silhouettes : sauts de profondeur relatifs.
    float saut = max(max(zl - zc, zr - zc), max(zd - zc, zu - zc)) / zc;
    float silhouette = smoothstep(0.018, 0.04, saut);
    // Arêtes : rupture de pente de 1/z (linéaire en espace écran sur un plan).
    float ic = 1.0 / zc;
    float ax = abs((1.0 / zr - ic) - (ic - 1.0 / zl));
    float ay = abs((1.0 / zu - ic) - (ic - 1.0 / zd));
    float arete = smoothstep(0.55, 1.1, max(ax, ay) / (ic * uAnglePixel * uEchelle));
    encre = max(silhouette, arete * 0.85);
    // Les traits s'estompent au loin (perspective atmosphérique).
    encre *= 1.0 - smoothstep(380.0, 1400.0, zc) * 0.85;
  }

  // --- Couleur, avec décalage d'impression (au loin et en vitesse)
  vec2 centre = vUv - 0.5;
  float loin = ciel ? 0.6 : smoothstep(250.0, 1200.0, zc);
  vec2 decalage = centre * (0.0015 + uVitesse * 0.0065) + vec2(px.x, -px.y) * (0.6 + 2.2 * loin);
  vec3 col;
  col.r = texture2D(tCouleur, vUv + decalage).r;
  col.g = texture2D(tCouleur, vUv).g;
  col.b = texture2D(tCouleur, vUv - decalage).b;
  col = max(col, vec3(0.0));

  // --- Trame de points dans les ombres
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  float cellule = 5.5 * uEchelle;
  float a = 0.62;
  mat2 rot = mat2(cos(a), -sin(a), sin(a), cos(a));
  vec2 g = fract(rot * gl_FragCoord.xy / cellule) - 0.5;
  float rayon = sqrt(clamp((0.46 - lum) * 1.9, 0.0, 1.0)) * 0.56;
  float point = 1.0 - smoothstep(rayon - 0.09, rayon + 0.09, length(g));
  float forceTrame = (ciel ? 0.0 : 0.6) * (1.0 - loin * 0.7) * uTrame;
  col = mix(col, col * 0.45 + uEncre * 0.35, point * forceTrame);
  // Trame claire dans les hautes lumières (points de couleur, façon Ben-Day).
  vec2 g2 = fract(gl_FragCoord.xy / (cellule * 0.9)) - 0.5;
  float clair = smoothstep(0.62, 0.85, lum) * (1.0 - smoothstep(0.18, 0.26, length(g2)));
  col = mix(col, col * vec3(1.05, 0.96, 0.9), clair * 0.35 * uTrame);

  // --- Couleurs vives
  lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, 1.18);
  col = col / (1.0 + col * 0.18); // tasse doucement les hautes lumières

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
    vec2 g3 = fract(gl_FragCoord.xy / (cellule * 1.4)) - 0.5;
    float pts = 1.0 - smoothstep(0.25, 0.32, length(g3));
    float masque = smoothstep(0.25, 0.8, r) * uFlash;
    col = mix(col, uCouleurFlash, masque * mix(0.25, 0.6, rayons * pts));
  }

  // --- Encre, vignette, grain
  col = mix(col, uEncre, encre * 0.92);
  col *= 1.0 - 0.28 * smoothstep(0.45, 0.95, r);
  col += (h21(gl_FragCoord.xy + floor(uTemps * 12.0) * 31.0) - 0.5) * 0.025;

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
    this.uniforms.uResolution.value.set(w, h);
    this.uniforms.uEchelle.value = Math.max(1, h / 900);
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
    this.rendu.setRenderTarget(null);
    this.rendu.render(this.scenePost, this.cameraPost);
  }
}

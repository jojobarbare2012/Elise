// Ciel de fin d'après-midi : dégradé franc, soleil net et nuages en aplats.

import * as THREE from 'three';

export const DIRECTION_SOLEIL = new THREE.Vector3(-0.62, 0.36, -0.62).normalize();

export const COULEURS_CIEL = {
  haut: new THREE.Color(0x3f56c8),
  milieu: new THREE.Color(0xf08aa8),
  horizon: new THREE.Color(0xffc58e),
  bas: new THREE.Color(0xb48fb8),
  brume: new THREE.Color(0xf0b9a6),
};

export class Ciel {
  readonly maillage: THREE.Mesh;
  readonly uniforms = {
    uSoleil: { value: DIRECTION_SOLEIL.clone() },
    uHaut: { value: COULEURS_CIEL.haut },
    uMilieu: { value: COULEURS_CIEL.milieu },
    uHorizon: { value: COULEURS_CIEL.horizon },
    uBas: { value: COULEURS_CIEL.bas },
    uTemps: { value: 0 },
  };

  constructor() {
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // toujours au fond
}`,
      fragmentShader: /* glsl */ `
uniform vec3 uSoleil;
uniform vec3 uHaut;
uniform vec3 uMilieu;
uniform vec3 uHorizon;
uniform vec3 uBas;
uniform float uTemps;
varying vec3 vDir;

float h21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float bruit(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * bruit(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 c = mix(uHorizon, uMilieu, smoothstep(0.0, 0.22, h));
  c = mix(c, uHaut, smoothstep(0.2, 0.75, h));
  c = mix(c, uBas, smoothstep(0.0, -0.25, h));

  // Soleil : disque net, halo et anneaux façon impression.
  float s = dot(d, uSoleil);
  float angle = acos(clamp(s, -1.0, 1.0));
  c += vec3(1.0, 0.55, 0.3) * pow(max(s, 0.0), 24.0) * 0.45;
  float anneau = step(0.5, fract(angle * 22.0)) * (1.0 - smoothstep(0.05, 0.22, angle)) * 0.08;
  c += vec3(1.0, 0.8, 0.5) * anneau;
  c = mix(c, vec3(1.0, 0.97, 0.86), smoothstep(0.042, 0.038, angle));

  // Nuages en aplats, au bas plat.
  if (h > 0.0) {
    vec2 p = d.xz / (h + 0.12) * 0.9 + vec2(uTemps * 0.004, uTemps * 0.001);
    float n = fbm(p * 1.3);
    float masque = smoothstep(0.02, 0.12, h) * (1.0 - smoothstep(0.45, 0.75, h));
    float nuage = smoothstep(0.56, 0.575, n) * masque;
    float eclaire = smoothstep(0.6, 0.66, n + dot(d.xz, uSoleil.xz) * 0.08);
    vec3 ombre = mix(uMilieu, vec3(0.85, 0.55, 0.75), 0.5);
    vec3 cn = mix(ombre, vec3(1.0, 0.86, 0.72), eclaire);
    c = mix(c, cn, nuage);
  }
  gl_FragColor = vec4(c, 1.0);
}`,
    });
    this.maillage = new THREE.Mesh(new THREE.SphereGeometry(4000, 48, 24), mat);
    this.maillage.frustumCulled = false;
    this.maillage.renderOrder = -1;
    this.maillage.name = 'ciel';
  }

  suivre(camera: THREE.Camera, temps: number) {
    this.maillage.position.copy(camera.position);
    this.uniforms.uTemps.value = temps;
  }
}

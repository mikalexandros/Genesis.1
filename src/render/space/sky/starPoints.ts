/**
 * The bright stars: a few thousand soft points with a realistic magnitude distribution
 * (each magnitude step roughly triples the count) and colour temperatures. They are sized in
 * screen pixels, so they stay crisp at any field of view and never shimmer when the camera turns.
 */
import * as THREE from 'three';
import { makeMetrics, mulberry32, targetMetrics } from '../shared';
import { type SkyFrame, galDir } from './frame';

const VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
uniform float uPxScale;
uniform float uExposure;
out vec3 vColor;
void main() {
  vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
  gl_Position = vec4(p.xy, 0.0, p.w);
  gl_PointSize = aSize * uPxScale;
  vColor = aColor * uExposure;
}`;

const FRAG = /* glsl */ `
precision highp float;
in vec3 vColor;
layout(location = 0) out highp vec4 outColor;

void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  // Gaussian core with a faint skirt; reaches exactly zero at the sprite edge.
  float a = exp(-r2 * 5.5) + 0.06 * exp(-r2 * 1.6);
  a *= clamp(1.0 - r2, 0.0, 1.0);
  outColor = vec4(vColor * a, 1.0);
}`;

/** Linear RGB tints by spectral type, hot to cool, with their share among naked-eye stars. */
const SPECTRA: { color: [number, number, number]; share: number }[] = [
  { color: [0.62, 0.74, 1.0], share: 0.14 }, // O/B blue-white
  { color: [0.78, 0.86, 1.0], share: 0.26 }, // A
  { color: [1.0, 0.98, 0.94], share: 0.2 }, // F white
  { color: [1.0, 0.92, 0.72], share: 0.16 }, // G yellow
  { color: [1.0, 0.76, 0.46], share: 0.16 }, // K orange
  { color: [1.0, 0.56, 0.3], share: 0.08 }, // M
];

export interface StarPoints {
  points: THREE.Points;
  setExposure(e: number): void;
  dispose(): void;
}

export function createStarPoints(frame: SkyFrame, seed: number, count: number): StarPoints {
  const rand = mulberry32(seed ^ 0x57a25);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);

  const M_BRIGHT = -1.2, M_FAINT = 6.6;
  // N(<m) ∝ 10^(0.46 m): inverse-CDF sampling of the apparent magnitude.
  const K = 0.46 * Math.LN10;
  const cLo = Math.exp(K * M_BRIGHT), cHi = Math.exp(K * M_FAINT);

  for (let i = 0; i < count; i++) {
    // Half of the naked-eye stars hug the galactic plane, a few more crowd toward the centre.
    let dir: THREE.Vector3;
    const u = rand();
    if (u < 0.5) {
      const y = rand() * 2 - 1, a = rand() * Math.PI * 2, s = Math.sqrt(1 - y * y);
      dir = new THREE.Vector3(s * Math.cos(a), y, s * Math.sin(a));
    } else {
      const g = (rand() + rand() + rand() + rand() - 2) * 0.9; // ~normal, σ ≈ 0.52
      const lat = g * (u < 0.85 ? 0.42 : 0.2);
      const lon = u < 0.85 ? rand() * Math.PI * 2 : (rand() + rand() + rand() - 1.5) * 0.9;
      dir = galDir(lon, Math.max(-1.5, Math.min(1.5, lat)), frame);
    }
    positions[i * 3] = dir.x;
    positions[i * 3 + 1] = dir.y;
    positions[i * 3 + 2] = dir.z;

    const m = Math.log(cLo + rand() * (cHi - cLo)) / K;
    const flux = Math.pow(10, -0.4 * m);
    // Compressed response: the eye (and a display) cannot show the true 1000:1 range.
    const peak = 5.5 * Math.pow(flux, 0.68);
    sizes[i] = 2.3 + 2.6 * Math.pow(flux, 0.42);

    let t = rand(), k = 0;
    while (k < SPECTRA.length - 1 && t > SPECTRA[k].share) t -= SPECTRA[k++].share;
    const c = SPECTRA[k].color;
    // Faint stars read as less saturated.
    const sat = Math.min(1, 0.55 + 0.45 * Math.min(1, flux * 6));
    colors[i * 3] = (1 + (c[0] - 1) * sat) * peak;
    colors[i * 3 + 1] = (1 + (c[1] - 1) * sat) * peak;
    colors[i * 3 + 2] = (1 + (c[2] - 1) * sat) * peak;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  geometry.boundingBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { uPxScale: { value: 1 }, uExposure: { value: 1 } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'sky:stars';
  points.frustumCulled = false;
  const metrics = makeMetrics();
  points.onBeforeRender = (renderer, _scene, camera) => {
    material.uniforms.uPxScale.value = targetMetrics(renderer, camera, metrics).pxScale;
  };

  return {
    points,
    setExposure(e) {
      // Stars hold on a little longer than the diffuse glow as the eye stops down.
      material.uniforms.uExposure.value = Math.pow(e, 0.8);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

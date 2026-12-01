/**
 * Orbit line: a screen-space ribbon whose vertices are evaluated analytically on the Kepler
 * ellipse in the vertex shader, as offsets from the body's current position.
 *
 * Why not a static polyline of core/orbits.ts orbitPath: the same curve sampled at a fixed step
 * misses the planet by up to the chord sag (≈ 85,000 km for Neptune at 512 segments) and its
 * float32 vertices jitter next to the camera. Here the ribbon always passes exactly through the
 * body (offset 0), the samples crowd toward the body where the camera can get close, and the only
 * large number — the body's position relative to the camera — is computed in float64 on the CPU.
 * The path is the one orbitPath describes: parameter = mean anomaly, starting at periapsis.
 */
import * as THREE from 'three';
import { eccentricAnomaly } from '@/core/orbits';
import type { BodyDescriptor, OrbitElements, PlanetClass, SystemDescriptor } from '@/sim/types';
import type { OrbitView, RenderContext } from '../../internal';
import { makeMetrics, targetMetrics } from '../shared';

const SEGMENTS = 512;
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const VERT = /* glsl */ `
uniform vec3 uA;          // semi-major axis vector (toward periapsis), object units
uniform vec3 uB;          // semi-minor axis vector
uniform float uEcc;
uniform vec2 uE0;         // cos, sin of the body's eccentric anomaly
uniform vec3 uBodyView;   // body position in view space (from float64)
uniform vec2 uViewport;
uniform float uHalfWidth; // px
out float vTau;
out float vEdgeW;
out float vW;

void main() {
  float dM = position.x;
  vTau = position.y;

  // Kepler's equation for the offset in eccentric anomaly:  dE − 2e·cos(E0 + dE/2)·sin(dE/2) = dM
  float e = uEcc;
  float dE = dM * mix(1.0 / (1.0 - e * uE0.x), 1.0, smoothstep(0.0, 1.0, abs(dM)));
  for (int i = 0; i < 6; i++) {
    float sh = sin(0.5 * dE), ch = cos(0.5 * dE);
    float cMid = uE0.x * ch - uE0.y * sh;
    float f = dE - 2.0 * e * cMid * sh - dM;
    float cE = uE0.x * cos(dE) - uE0.y * sin(dE);
    dE -= f / (1.0 - e * cE);
  }
  float sh = sin(0.5 * dE), ch = cos(0.5 * dE);
  float cMid = uE0.x * ch - uE0.y * sh;
  float sMid = uE0.y * ch + uE0.x * sh;
  // P(E0 + dE) − P(E0), written so that it is exact for small dE.
  vec3 offset = 2.0 * sh * (uB * cMid - uA * sMid);
  float cE = uE0.x * cos(dE) - uE0.y * sin(dE);
  float sE = uE0.y * cos(dE) + uE0.x * sin(dE);
  vec3 tangent = uB * cE - uA * sE;

  mat3 mv = mat3(modelViewMatrix);
  vec4 clip = projectionMatrix * vec4(uBodyView + mv * offset, 1.0);
  vec4 clipT = projectionMatrix * vec4(mv * tangent, 0.0);
  // Screen-space direction of the curve (derivative of the perspective divide).
  vec2 dir = (clipT.xy * clip.w - clip.xy * clipT.w) * uViewport;
  float len = length(dir);
  dir = len > 1e-12 ? dir / len : vec2(1.0, 0.0);
  float edge = position.z * (uHalfWidth + 1.0);
  clip.xy += vec2(-dir.y, dir.x) * edge * 2.0 / uViewport * clip.w;
  // Screen-linear interpolation of the edge distance (GLSL ES has no noperspective).
  vEdgeW = edge * clip.w;
  vW = clip.w;
  gl_Position = clip;
}`;

const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uFloor;
uniform float uHalfWidth;
in float vTau;
in float vEdgeW;
in float vW;
layout(location = 0) out highp vec4 outColor;
void main() {
  float edge = abs(vEdgeW / vW);
  float aa = clamp(uHalfWidth + 0.5 - edge, 0.0, 1.0);
  // Brightest at the body, fading behind it; a short soft lead-in just ahead of the body.
  float trail = pow(1.0 - vTau, 2.4);
  float head = smoothstep(0.9985, 1.0, vTau);
  float a = (uFloor + (1.0 - uFloor) * max(trail, head)) * aa * uOpacity;
  outColor = vec4(uColor * a, a * 0.5);
}`;

/** Linear tints: readable against the sky, hinting at what kind of world rides the line. */
const CLASS_TINT: Record<PlanetClass, [number, number, number]> = {
  terran: [0.25, 0.62, 1.0],
  ocean: [0.18, 0.5, 1.0],
  forest: [0.3, 0.85, 0.5],
  desert: [1.0, 0.45, 0.26],
  ice: [0.7, 0.9, 1.0],
  lava: [1.0, 0.36, 0.16],
  toxic: [1.0, 0.8, 0.38],
  barren: [0.66, 0.68, 0.74],
  gasGiant: [1.0, 0.72, 0.46],
  iceGiant: [0.36, 0.82, 0.95],
  volcanic: [1.0, 0.62, 0.22],
  tundra: [0.62, 0.82, 0.8],
};

/** Axis vectors of the ellipse in the engine frame, km: P(E) = A·(cos E − e) + B·sin E. */
export function orbitAxes(o: OrbitElements): { A: [number, number, number]; B: [number, number, number] } {
  const w = o.argPeriapsisDeg * DEG, i = o.inclinationDeg * DEG, O = o.ascendingNodeDeg * DEG;
  const dir = (u: number): [number, number, number] => {
    const cu = Math.cos(u), su = Math.sin(u), ci = Math.cos(i), si = Math.sin(i), cO = Math.cos(O), sO = Math.sin(O);
    const x = cO * cu - sO * su * ci, y = sO * cu + cO * su * ci, z = su * si;
    return [x, z, -y]; // same mapping as core/orbits.ts orbitPosition
  };
  const a = o.semiMajorAxisKm, b = a * Math.sqrt(Math.max(0, 1 - o.eccentricity * o.eccentricity));
  const p = dir(w), q = dir(w + Math.PI / 2);
  return { A: [p[0] * a, p[1] * a, p[2] * a], B: [q[0] * b, q[1] * b, q[2] * b] };
}

let sharedGeometry: THREE.BufferGeometry | null = null;
let sharedGeometryUsers = 0;

function acquireGeometry(): THREE.BufferGeometry {
  sharedGeometryUsers++;
  if (sharedGeometry) return sharedGeometry;
  // position = (signed mean-anomaly offset from the body, fraction of the orbit behind the body, side)
  const data = new Float32Array((SEGMENTS + 1) * 2 * 3);
  for (let s = 0; s <= SEGMENTS; s++) {
    const w = (2 * s) / SEGMENTS - 1;
    const x = 1 - Math.abs(w);
    // Cubic spacing: samples crowd toward the body at both ends of the strip.
    const half = 0.5 * x * x * x;
    const tau = w < 0 ? half : 1 - half;
    const dM = w < 0 ? -TAU * half : TAU * half;
    for (let k = 0; k < 2; k++) {
      const o = (s * 2 + k) * 3;
      data[o] = dM;
      data[o + 1] = tau;
      data[o + 2] = k === 0 ? -1 : 1;
    }
  }
  const index = new Uint16Array(SEGMENTS * 6);
  for (let s = 0; s < SEGMENTS; s++) {
    const a = s * 2;
    index.set([a, a + 1, a + 2, a + 2, a + 1, a + 3], s * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(data, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  sharedGeometry = g;
  return g;
}

function releaseGeometry(): void {
  if (--sharedGeometryUsers <= 0 && sharedGeometry) {
    sharedGeometry.dispose();
    sharedGeometry = null;
    sharedGeometryUsers = 0;
  }
}

export function createOrbitViewImpl(
  _ctx: RenderContext,
  _system: SystemDescriptor,
  body: BodyDescriptor,
  opts: { kmPerUnit: number; knowledge?: number },
): OrbitView {
  const o = body.orbit;
  const k = 1 / opts.kmPerUnit;
  const axes = orbitAxes(o);
  const A = new THREE.Vector3(axes.A[0] * k, axes.A[1] * k, axes.A[2] * k);
  const B = new THREE.Vector3(axes.B[0] * k, axes.B[1] * k, axes.B[2] * k);
  const e = o.eccentricity;

  // The class is known from level 2 (surveyed); before that the line is neutral.
  const tint = (opts.knowledge ?? 3) >= 2 ? CLASS_TINT[body.class] ?? CLASS_TINT.barren : ([0.6, 0.62, 0.66] as const);
  const moon = body.kind === 'moon';
  const base = new THREE.Vector3(tint[0], tint[1], tint[2]);
  if (moon) base.lerp(new THREE.Vector3(0.7, 0.74, 0.8), 0.5);

  const uniforms = {
    uA: { value: A },
    uB: { value: B },
    uEcc: { value: e },
    uE0: { value: new THREE.Vector2(1, 0) },
    uBodyView: { value: new THREE.Vector3() },
    uViewport: { value: new THREE.Vector2(1, 1) },
    uHalfWidth: { value: 0.75 },
    uColor: { value: base.clone() },
    uOpacity: { value: 1 },
    uFloor: { value: 0.16 },
  };
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    transparent: true,
    premultipliedAlpha: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(acquireGeometry(), material);
  mesh.name = `orbit:${body.id}`;
  mesh.frustumCulled = false; // vertices are placed by the shader
  mesh.renderOrder = 2;

  let cosE0 = 1, sinE0 = 0;
  let highlight = false;
  const metrics = makeMetrics();
  const bodyPos = new THREE.Vector3();
  const white = new THREE.Vector3();

  mesh.onBeforeRender = (renderer, _scene, camera) => {
    const m = targetMetrics(renderer, camera, metrics);
    uniforms.uViewport.value.set(m.width, m.height);
    uniforms.uHalfWidth.value = 0.5 * (highlight ? 1.75 : 1.4) * m.pxScale;
    // Float64 all the way to view space; only the small camera-relative result becomes float32.
    bodyPos
      .set(
        A.x * (cosE0 - e) + B.x * sinE0,
        A.y * (cosE0 - e) + B.y * sinE0,
        A.z * (cosE0 - e) + B.z * sinE0,
      )
      .applyMatrix4(mesh.matrixWorld)
      .applyMatrix4(camera.matrixWorldInverse);
    uniforms.uBodyView.value.copy(bodyPos);
  };

  return {
    bodyId: body.id,
    object: mesh,
    update(p) {
      const E0 = eccentricAnomaly(TAU * (p.progress - Math.floor(p.progress)), e);
      cosE0 = Math.cos(E0);
      sinE0 = Math.sin(E0);
      uniforms.uE0.value.set(cosE0, sinE0);
      highlight = p.highlight;
      uniforms.uOpacity.value = Math.min(1, Math.max(0, p.opacity)) * (moon ? 0.8 : 1);
      uniforms.uFloor.value = highlight ? 0.3 : 0.16;
      const gain = highlight ? 1.25 : 0.8;
      uniforms.uColor.value.copy(base).multiplyScalar(gain);
      if (highlight) uniforms.uColor.value.lerp(white.setScalar(gain), 0.25);
    },
    dispose() {
      material.dispose();
      releaseGeometry();
    },
  };
}

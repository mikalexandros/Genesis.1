/**
 * Phase 8: instanced drawing of a Blender model (ModelData) with the GENESIS model shader — ONE draw per model per
 * layer, whatever its node / material count.
 *
 * Shading: metallic-roughness GGX under one star (directional `uSunDir`, or a point star at `uSunPos.xyz` when
 * `uSunPos.w` = 1), a fill / environment term (planet shine from below in planet frames, faint starlight otherwise),
 * an optional planet shadow (planet of radius 1 at the origin: the body-fixed frame of the planet views), a rim term
 * that keeps silhouettes readable against black space, and the material-name hints of modelData.ts (window glow on
 * the night side, blinking nav lights, strobes, engine glow × the instance's throttle, glossy glass).
 * Baked ambient occlusion (ModelData.ao, uv1) darkens the fill / environment light fully and the sun's diffuse term a
 * little (contact shading that keeps panels and trusses legible); parts without it (uv1 < 0) are unoccluded.
 * Parts on `spin*` nodes turn about the model's X axis (`uPivot`, angle = uPivot.w).
 *
 * Per instance: the instance matrix (model frame → layer frame, uniform scale) and instanceColor =
 * (engine throttle 0..1, seed, unused). Lighting uniforms are shared objects owned by the layer (ModelLighting).
 */
import * as THREE from 'three';
import { GLSL_LOGDEPTH_FRAG, GLSL_LOGDEPTH_FRAG_PARS, GLSL_LOGDEPTH_VERT, GLSL_LOGDEPTH_VERT_PARS, RUNTIME_FRAGMENT_HEADER, RUNTIME_VERTEX_HEADER } from '../planet/glsl/runtimeCommon';
import { runtimeMaterial } from '../planet/layers';
import { MODEL_MAX_MATERIALS, type ModelData } from './modelData';

export interface ModelLighting {
  uSunDir: { value: THREE.Vector3 };
  /** xyz star position in the layer frame, w = 1 to use it (point light) instead of uSunDir. */
  uSunPos: { value: THREE.Vector4 };
  uSunColor: { value: THREE.Vector3 };
  uCamPos: { value: THREE.Vector3 };
  /** rgb fill (planet shine / starlight), w flat ambient. */
  uFill: { value: THREE.Vector4 };
  /** x planet frame (1: planet radius 1 at the origin — shadow + shine from below), y time (s), z emissive scale, w rim. */
  uEnv: { value: THREE.Vector4 };
  /** Interior light colour of windows / domes. */
  uTint: { value: THREE.Vector3 };
}

export function createModelLighting(over: Partial<ModelLighting> = {}): ModelLighting {
  return {
    uSunDir: over.uSunDir ?? { value: new THREE.Vector3(1, 0, 0) },
    uSunPos: over.uSunPos ?? { value: new THREE.Vector4(0, 0, 0, 0) },
    uSunColor: over.uSunColor ?? { value: new THREE.Vector3(1, 1, 1) },
    uCamPos: over.uCamPos ?? { value: new THREE.Vector3() },
    uFill: over.uFill ?? { value: new THREE.Vector4(0.02, 0.025, 0.035, 0.004) },
    uEnv: over.uEnv ?? { value: new THREE.Vector4(0, 0, 0.35, 0) },
    uTint: over.uTint ?? { value: new THREE.Vector3(1.0, 0.72, 0.42) },
  };
}

const VERT = /* glsl */ `
${RUNTIME_VERTEX_HEADER}
in vec3 normal;
in vec2 uv;
in vec2 uv1;
in float aMat;
in float aSpin;
in mat4 instanceMatrix;
in vec3 instanceColor;
uniform vec4 uPivot;     // xyz spin pivot (model frame), w angle
out vec3 vPos;
out vec3 vNormal;
out vec2 vUv;
out vec2 vUv1;
out vec3 vInst;
out vec3 vObj;
flat out int vMat;
${GLSL_LOGDEPTH_VERT_PARS}
void main() {
  vec3 p = position;
  vec3 n = normal;
  if (aSpin > 0.5) {
    float c = cos(uPivot.w), s = sin(uPivot.w);
    p = vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z) + uPivot.xyz;
    n = vec3(n.x, c * n.y - s * n.z, s * n.y + c * n.z);
  }
  vec4 w = instanceMatrix * vec4(p, 1.0);
  vPos = w.xyz;
  vNormal = mat3(instanceMatrix) * n;
  vUv = uv;
  vUv1 = uv1;
  vInst = instanceColor;
  vObj = p;
  vMat = int(aMat + 0.5);
  gl_Position = projectionMatrix * modelViewMatrix * w;
  ${GLSL_LOGDEPTH_VERT}
}
`;

const FRAG = /* glsl */ `
${RUNTIME_FRAGMENT_HEADER}
${GLSL_LOGDEPTH_FRAG_PARS}
#define NMAT ${MODEL_MAX_MATERIALS}
uniform vec4 uMatA[NMAT];
uniform vec4 uMatB[NMAT];
uniform vec4 uMatE[NMAT];
uniform sampler2D uTex0;
uniform sampler2D uTex1;
uniform sampler2D uTex2;
uniform sampler2D uTex3;
uniform sampler2D uTex4;
uniform sampler2D uTex5;
uniform sampler2D uAO;
uniform float uHasAO;
uniform vec3 uSunDir;
uniform vec4 uSunPos;
uniform vec3 uSunColor;
uniform vec3 uCamPos;
uniform vec4 uFill;
uniform vec4 uEnv;
uniform vec3 uTint;
in vec3 vPos;
in vec3 vNormal;
in vec2 vUv;
in vec2 vUv1;
in vec3 vInst;
in vec3 vObj;
flat in int vMat;
layout(location = 0) out highp vec4 outColor;
const float PI = 3.14159265;
float mhash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float mnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(mhash(i), mhash(i + vec3(1, 0, 0)), f.x), mix(mhash(i + vec3(0, 1, 0)), mhash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(mhash(i + vec3(0, 0, 1)), mhash(i + vec3(1, 0, 1)), f.x), mix(mhash(i + vec3(0, 1, 1)), mhash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
/* Space has no sky: what a surface reflects is black with a few bright things in it. A soft, faint
   gradient toward the fill direction (planet shine) plus a dim cold floor; metals then read as metal
   (dark with bright highlights) instead of evenly lit plastic. */
vec3 spaceEnv(vec3 R, vec3 down, vec3 fill, float floorAmb) {
  float toward = dot(R, down);
  return fill * (0.12 + 2.2 * smoothstep(-0.15, 0.95, toward)) + vec3(0.55, 0.65, 0.85) * floorAmb * 2.0;
}
vec3 tex(float slot, vec2 uv) {
  if (slot < -0.5) return vec3(1.0);
  if (slot < 0.5) return texture(uTex0, uv).rgb;
  if (slot < 1.5) return texture(uTex1, uv).rgb;
  if (slot < 2.5) return texture(uTex2, uv).rgb;
  if (slot < 3.5) return texture(uTex3, uv).rgb;
  if (slot < 4.5) return texture(uTex4, uv).rgb;
  return texture(uTex5, uv).rgb;
}
void main() {
  ${GLSL_LOGDEPTH_FRAG}
  vec4 A = uMatA[vMat];
  vec4 B = uMatB[vMat];
  vec3 E = uMatE[vMat].rgb;
  int kind = int(B.z + 0.5);
  vec3 base = A.rgb * tex(A.w, vUv);
  float metal = B.x;
  float rough = clamp(B.y, 0.06, 1.0);
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vPos);
  if (dot(N, V) < 0.0) N = -N;
  // Surface wear: real hardware is never one flat colour. Low-frequency albedo / roughness
  // variation in the model frame (it moves with the craft), a little stronger on rough paint.
  float wear = mnoise(vObj * 9.0 + vInst.y * 13.0) * 0.6 + mnoise(vObj * 31.0) * 0.4;
  base *= 0.90 + 0.16 * wear;
  // No real paint or blanket reflects more than ~80 % diffusely; brighter albedo only clips to a
  // flat white under a full sun and loses all its shading.
  base = mix(min(base, vec3(0.78)), base, metal);
  rough = clamp(rough * (0.85 + 0.3 * wear), 0.06, 1.0);
  // Foil and sheet metal crinkle: a gentle normal perturbation on metals, which breaks highlights
  // into the faceted glints of thermal blankets.
  if (metal > 0.5 && kind == 0) {
    vec3 q = vObj * 70.0;
    vec3 nn = vec3(mnoise(q), mnoise(q + 17.1), mnoise(q + 41.7)) - 0.5;
    N = normalize(N + nn * 0.45 * (0.4 + rough));
  }
  vec3 L = uSunPos.w > 0.5 ? normalize(uSunPos.xyz - vPos) : uSunDir;
  float lit = 1.0;
  vec3 down = vec3(0.0, -1.0, 0.0);
  float shine = 1.0;
  if (uEnv.x > 0.5) {
    // Planet of radius 1 at the origin: its shadow cylinder, and its lit face below as the fill light.
    float s = dot(vPos, L);
    float perp = length(vPos - L * s);
    lit = s > 0.0 ? 1.0 : smoothstep(0.985, 1.015, perp);
    down = -normalize(vPos);
    shine = clamp(dot(-down, L) * 0.5 + 0.5, 0.0, 1.0);
  }
  float nl = max(dot(N, L), 0.0);
  float nv = max(dot(N, V), 1e-3);
  vec3 H = normalize(L + V);
  float nh = max(dot(N, H), 0.0);
  float vh = max(dot(V, H), 0.0);
  vec3 F0 = mix(vec3(0.04), base, metal);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - vh, 5.0);
  float a = rough * rough;
  float a2 = a * a;
  float dd = nh * nh * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * dd * dd);
  float k = a * 0.5;
  float Vis = 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
  vec3 kd = (1.0 - F) * (1.0 - metal);
  float ao = (uHasAO > 0.5 && vUv1.x > -1.0) ? texture(uAO, vUv1).r : 1.0;
  // Burley-style retro-reflection: rough paint brightens a little at grazing light instead of the
  // flat Lambert falloff that makes everything read as smooth plastic.
  float fl = pow(1.0 - nl, 5.0), fv = pow(1.0 - nv, 5.0);
  float fd90 = 0.5 + 2.0 * rough * vh * vh;
  float burley = (1.0 + (fd90 - 1.0) * fl) * (1.0 + (fd90 - 1.0) * fv);
  // Terminator softening: a hard N·L edge on low-poly parts looks CG; a narrow wrap hides facets.
  float nlw = clamp((dot(N, L) + 0.06) / 1.06, 0.0, 1.0);
  vec3 col = uSunColor * lit * (nlw * kd * base * burley * (0.55 + 0.45 * ao) + nl * D * Vis * F * PI);
  // Fill / environment.
  vec3 fill = uFill.rgb * shine;
  vec3 R = reflect(-V, N);
  vec3 Fr = F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(1.0 - nv, 5.0);
  vec3 env = spaceEnv(R, down, fill, uFill.w);
  // Specular occlusion from the baked AO (cavities do not reflect the environment).
  float so = clamp(pow(nv + ao, exp2(-16.0 * a - 1.0)) - 1.0 + ao, 0.0, 1.0);
  col += (1.0 - metal) * base * (fill * (0.25 + max(dot(N, down), 0.0)) + uFill.w) * ao;
  col += env * Fr * (1.0 - 0.6 * rough) * so;
  // Rim: keeps the silhouette readable against black space (icons in the system view).
  col += uEnv.w * pow(1.0 - nv, 3.0) * (uSunColor * 0.25 + vec3(0.04, 0.06, 0.09)) * (0.3 + 0.7 * lit);
  // Emissive hints.
  float t = uEnv.y;
  float seed = vInst.y;
  vec3 emit = vec3(0.0);
  if (kind == 1) emit = E * (0.25 + 0.75 * (1.0 - lit)) * 0.6;
  else if (kind == 2) emit = E * (0.15 + 1.4 * pow(0.5 + 0.5 * sin(t * 2.6 + seed * 7.0), 18.0));
  else if (kind == 3) emit = E * (0.05 + 2.0 * step(0.93, fract(t * 0.65 + seed * 0.37)));
  else if (kind == 4) emit = E * clamp(vInst.x, 0.0, 1.5);
  else if (kind == 5) {
    // Dome glass: crisp sky reflection + warm interior light, stronger at night.
    col += env * 0.6 * pow(1.0 - nv, 2.0) + uSunColor * lit * pow(nh, 400.0) * 6.0;
    emit = uTint * (0.05 + 1.1 * (1.0 - lit)) * (0.4 + 0.6 * nv);
  } else emit = E;
  col += emit * uEnv.z;
  outColor = vec4(col, 1.0);
}
`;

let white: THREE.DataTexture | null = null;
function whiteTexture(): THREE.DataTexture {
  if (!white) {
    white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    white.needsUpdate = true;
  }
  return white;
}

export class ModelBatch {
  readonly mesh: THREE.InstancedMesh;
  private readonly material: THREE.RawShaderMaterial;
  private readonly uPivot = { value: new THREE.Vector4() };
  private readonly col = new THREE.Color();

  constructor(renderer: THREE.WebGLRenderer, readonly data: ModelData, readonly capacity: number, light: ModelLighting) {
    const tx = (i: number): { value: THREE.Texture } => ({ value: data.textures[i] ?? whiteTexture() });
    this.material = runtimeMaterial(renderer, VERT, FRAG, {
      uMatA: { value: data.matA }, uMatB: { value: data.matB }, uMatE: { value: data.matE },
      uTex0: tx(0), uTex1: tx(1), uTex2: tx(2), uTex3: tx(3), uTex4: tx(4), uTex5: tx(5),
      uAO: { value: data.ao ?? whiteTexture() }, uHasAO: { value: data.ao ? 1 : 0 },
      uPivot: this.uPivot,
      uSunDir: light.uSunDir, uSunPos: light.uSunPos, uSunColor: light.uSunColor, uCamPos: light.uCamPos,
      uFill: light.uFill, uEnv: light.uEnv, uTint: light.uTint,
    }, {}, { depthWrite: true, side: THREE.DoubleSide });
    this.material.transparent = false;
    this.material.blending = THREE.NoBlending;
    this.mesh = new THREE.InstancedMesh(data.geometry, this.material, capacity);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  /** Spin angle (radians) of the model's spin* parts. */
  setSpin(angle: number): void {
    this.uPivot.value.set(this.data.spinPivot.x, this.data.spinPivot.y, this.data.spinPivot.z, angle);
  }

  set(i: number, m: THREE.Matrix4, engine = 0, seed = i * 0.618): void {
    if (i >= this.capacity) return;
    this.mesh.setMatrixAt(i, m);
    this.mesh.setColorAt(i, this.col.setRGB(engine, seed % 1, 0));
  }

  /** Draw the first n instances (marks the buffers for upload). */
  commit(n: number): void {
    this.mesh.count = Math.min(n, this.capacity);
    if (this.mesh.count > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }

  /** Frees the batch's own GPU resources (the shared ModelData stays cached). */
  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.material.dispose();
  }
}

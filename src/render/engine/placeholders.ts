/**
 * Stand-in view factories: a lit sphere tinted by planet class, a star-point sky, an emissive star
 * with a glow sprite and a plain orbit line. They implement the contracts of ../internal.ts with
 * the least machinery, so the engine can be developed, driven and verified on its own
 * (dev/engine.html, tools/render-engine). The real views live in ../planet and ../space.
 */
import * as THREE from 'three';
import { axisDirection } from '@/core/geo';
import { orbitPath } from '@/core/orbits';
import type { BodyDescriptor } from '@/sim/types';
import type {
  OrbitView,
  PlanetFrame,
  PlanetView,
  PlanetViewOptions,
  RenderContext,
  SkyView,
  StarView,
} from '../internal';
import type { EngineFactories } from './scene';
import { classTint } from './tint';

export interface PlaceholderOptions {
  /**
   * Draw every body unlit in a flat colour, and drop the sky, glow and orbit lines. Discs then have
   * crisp, fully visible outlines that can be measured in a screenshot.
   */
  flat?: boolean;
  /** Seconds a hero view takes to become `ready` (stands in for texture baking). */
  heroBakeSeconds?: number;
}

/* ------------------------------------------------------------------ planet */

const NOISE = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x), mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x), mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < OCTAVES; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + 17.1;
    a *= 0.5;
  }
  return s;
}`;

const PLANET_VERT = /* glsl */ `
out vec3 vBody;
out vec3 vNormal;
out vec3 vRel;
void main() {
  vBody = position;
  // Uniform scale only, so the upper 3×3 of the model matrix also rotates normals.
  mat3 m = mat3(modelMatrix);
  vNormal = normalize(m * normal);
  vRel = m * position; // relative to the body centre, in the units and axes of the pass
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const PLANET_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uCameraPos;
uniform vec3 uTint;
uniform vec3 uTint2;
uniform vec3 uAtmosphere;
uniform float uSeed;
uniform float uBands;
uniform float uReady;
uniform float uFlat;
uniform float uCityLights;
in vec3 vBody;
in vec3 vNormal;
in vec3 vRel;
out vec4 outColor;
${NOISE}
void main() {
  if (uFlat > 0.5) {
    outColor = vec4(uTint, 1.0);
    return;
  }
  vec3 n = normalize(vNormal);
  vec3 b = normalize(vBody);
  float lat = asin(clamp(b.y, -1.0, 1.0));
  float lon = atan(-b.z, b.x); // core/geo.ts: longitude grows toward −Z

  float f = fbm(b * 2.4 + uSeed);
  vec3 albedo = mix(uTint, uTint2, smoothstep(0.42, 0.58, f) * uReady);
  albedo *= 1.0 + uBands * uReady * 0.22 * sin(lat * 16.0 + f * 3.0);
  // A dark tick on the prime meridian makes the spin readable.
  albedo *= 1.0 - 0.4 * uReady * (1.0 - smoothstep(0.0, 0.035, abs(lon))) * smoothstep(1.3, 1.0, abs(lat));

  float ndl = dot(n, uSunDir);
  float gain = pow(max(uSunIntensity, 1e-6), 0.2); // compress the huge range between Mercury and Neptune
  vec3 col = albedo * uSunColor * max(ndl, 0.0) * gain;

  float night = smoothstep(0.05, -0.2, ndl);
  col += albedo * 0.003;
  col += vec3(1.0, 0.72, 0.38) * uCityLights * night * smoothstep(0.52, 0.62, f) * 0.03;

  vec3 v = normalize(uCameraPos - vRel);
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  col += uAtmosphere * rim * smoothstep(-0.25, 0.35, ndl) * gain;
  outColor = vec4(col, 1.0);
}`;

const RING_VERT = /* glsl */ `
out vec3 vRel;
out float vRadius;
void main() {
  vRel = mat3(modelMatrix) * position;
  vRadius = length(position.xy);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const RING_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uTint;
uniform float uInner;
uniform float uOuter;
uniform float uPlanetRadius;
uniform float uOpacity;
in vec3 vRel;
in float vRadius;
out vec4 outColor;
void main() {
  float t = (vRadius - uInner) / (uOuter - uInner);
  float bands = 0.55 + 0.45 * sin(t * 40.0) * sin(t * 13.0 + 1.0);
  float edge = smoothstep(0.0, 0.04, t) * smoothstep(1.0, 0.96, t);
  // Shadow of the planet: the ring point lies behind the globe as seen from the star.
  float along = dot(vRel, uSunDir);
  float off = length(vRel - uSunDir * along);
  float shadow = along < 0.0 ? smoothstep(uPlanetRadius * 0.96, uPlanetRadius * 1.02, off) : 1.0;
  float gain = pow(max(uSunIntensity, 1e-6), 0.2);
  float a = uOpacity * edge * (0.35 + 0.65 * bands);
  vec3 col = uTint * uSunColor * gain * (0.25 + 0.75 * bands) * mix(0.03, 1.0, shadow);
  outColor = vec4(col * a, a);
}`;

function secondaryTint(body: BodyDescriptor, tint: [number, number, number]): [number, number, number] {
  switch (body.class) {
    case 'terran': return [0.2, 0.42, 0.16];
    case 'forest': return [0.08, 0.22, 0.4];
    case 'ocean': return [0.75, 0.82, 0.88];
    case 'desert': return [0.5, 0.22, 0.12];
    case 'lava': return [0.12, 0.08, 0.07];
    default: return [tint[0] * 0.62, tint[1] * 0.6, tint[2] * 0.58];
  }
}

class PlaceholderPlanet implements PlanetView {
  readonly bodyId: string;
  readonly object = new THREE.Group();
  private readonly tilt = new THREE.Group();
  private readonly globe: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private ring: THREE.Mesh | null = null;
  private bakeLeft: number;
  private reveal: number;

  constructor(body: BodyDescriptor, opts: PlanetViewOptions, cfg: PlaceholderOptions) {
    this.bodyId = body.id;
    this.object.name = `placeholder:${body.id}:${opts.detail}`;
    const hero = opts.detail === 'hero';
    this.bakeLeft = hero ? (cfg.heroBakeSeconds ?? 0.35) : 0;
    this.reveal = hero ? 0 : 1;
    const radius = body.radiusKm / opts.kmPerUnit;
    const tint = classTint(body);
    const atmosphere = body.atmosphere ? Math.min(1, 0.35 + 0.15 * Math.log10(1 + body.atmosphere.pressureBar)) : 0;

    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: PLANET_VERT,
      fragmentShader: PLANET_FRAG,
      defines: { OCTAVES: hero ? 5 : 3 },
      uniforms: {
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
        uSunColor: { value: new THREE.Color(1, 1, 1) },
        uSunIntensity: { value: 1 },
        uCameraPos: { value: new THREE.Vector3(0, 0, 1) },
        uTint: { value: new THREE.Color().setRGB(tint[0], tint[1], tint[2]) },
        uTint2: { value: new THREE.Color().setRGB(...secondaryTint(body, tint)) },
        uAtmosphere: { value: new THREE.Color().setRGB(tint[0] * 0.5 + 0.2, tint[1] * 0.5 + 0.3, tint[2] * 0.5 + 0.45).multiplyScalar(atmosphere) },
        uSeed: { value: (body.seed % 1000) * 0.37 },
        uBands: { value: body.class === 'gasGiant' || body.class === 'iceGiant' ? 1 : 0 },
        uReady: { value: this.reveal },
        uFlat: { value: cfg.flat ? 1 : 0 },
        uCityLights: { value: 0 },
      },
    });
    this.globe = new THREE.Mesh(new THREE.SphereGeometry(1, hero ? 128 : 48, hero ? 64 : 24), this.material);
    this.globe.scale.setScalar(radius);

    // Tilt the spin axis (core/geo.ts axisDirection), then spin the globe about it.
    const axis = axisDirection(body.rotation.axialTiltDeg, body.rotation.axisAzimuthDeg);
    this.tilt.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(axis[0], axis[1], axis[2]));
    this.tilt.add(this.globe);
    this.object.add(this.tilt);

    if (body.rings && !cfg.flat) {
      const inner = body.rings.innerRadiusKm / opts.kmPerUnit;
      const outer = body.rings.outerRadiusKm / opts.kmPerUnit;
      const ringMaterial = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        uniforms: {
          uSunDir: this.material.uniforms.uSunDir,
          uSunColor: this.material.uniforms.uSunColor,
          uSunIntensity: this.material.uniforms.uSunIntensity,
          uTint: { value: new THREE.Color().setRGB(tint[0] * 0.9 + 0.1, tint[1] * 0.9 + 0.1, tint[2] * 0.9 + 0.1) },
          uInner: { value: inner },
          uOuter: { value: outer },
          uPlanetRadius: { value: radius },
          uOpacity: { value: body.rings.opacity },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      });
      this.ring = new THREE.Mesh(new THREE.RingGeometry(inner, outer, hero ? 160 : 64, 1), ringMaterial);
      this.ring.rotation.x = -Math.PI / 2; // into the equatorial plane
      this.tilt.add(this.ring);
    }
  }

  get ready(): boolean {
    return this.bakeLeft <= 0;
  }

  update(frame: PlanetFrame): void {
    const u = this.material.uniforms;
    (u.uSunDir.value as THREE.Vector3).copy(frame.sunDir);
    (u.uSunColor.value as THREE.Color).copy(frame.sunColor);
    u.uSunIntensity.value = frame.sunIntensity;
    (u.uCameraPos.value as THREE.Vector3).copy(frame.cameraPos);
    u.uCityLights.value = frame.visual.cityLights;
    this.globe.rotation.y = frame.rotation;
    if (this.bakeLeft > 0) this.bakeLeft -= frame.dtReal;
    else if (this.reveal < 1) this.reveal = Math.min(1, this.reveal + frame.dtReal / 0.3);
    u.uReady.value = this.reveal;
  }

  dispose(): void {
    this.globe.geometry.dispose();
    this.material.dispose();
    if (this.ring) {
      this.ring.geometry.dispose();
      (this.ring.material as THREE.Material).dispose();
    }
  }
}

/* ------------------------------------------------------------------ star */

const STAR_VERT = /* glsl */ `
out vec3 vNormal;
out vec3 vRel;
out vec3 vBody;
void main() {
  mat3 m = mat3(modelMatrix);
  vNormal = normalize(m * normal);
  vRel = m * position;
  vBody = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const STAR_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
uniform vec3 uCameraPos;
uniform float uTime;
uniform float uFlat;
in vec3 vNormal;
in vec3 vRel;
in vec3 vBody;
out vec4 outColor;
#define OCTAVES 4
${NOISE}
void main() {
  if (uFlat > 0.5) {
    outColor = vec4(1.0, 0.85, 0.2, 1.0);
    return;
  }
  vec3 n = normalize(vNormal);
  float mu = max(dot(n, normalize(uCameraPos - vRel)), 0.0);
  float limb = 0.4 + 0.6 * pow(mu, 0.6);
  float granules = 0.85 + 0.3 * fbm(normalize(vBody) * 9.0 + uTime * 0.05);
  // Well above display white: the photosphere is the one thing in the frame that must bloom.
  outColor = vec4(uColor * 9.0 * limb * granules, 1.0);
}`;

const GLOW_VERT = /* glsl */ `
uniform float uRadius;
out vec2 vOffset;
void main() {
  vOffset = position.xy;
  // Camera-facing quad around the star centre.
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * uRadius;
  gl_Position = projectionMatrix * mv;
}`;

const GLOW_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
in vec2 vOffset;
out vec4 outColor;
void main() {
  // r = 1 at the edge of the sprite, 1/8 at the photosphere.
  float r = length(vOffset);
  float glow = exp(-r * 22.0) * 6.0 + exp(-r * 7.0) * 0.12;
  glow *= smoothstep(1.0, 0.7, r);
  outColor = vec4(uColor * glow, 1.0);
}`;

function createPlaceholderStar(star: Parameters<EngineFactories['createStarView']>[1], kmPerUnit: number, cfg: PlaceholderOptions): StarView {
  const object = new THREE.Group();
  object.name = `placeholder:${star.id}`;
  const radius = star.radiusKm / kmPerUnit;
  const color = new THREE.Color().setRGB(star.color[0], star.color[1], star.color[2]);
  const cameraPos = new THREE.Vector3(0, 0, 10);
  const surface = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: STAR_VERT,
    fragmentShader: STAR_FRAG,
    uniforms: { uColor: { value: color }, uCameraPos: { value: cameraPos }, uTime: { value: 0 }, uFlat: { value: cfg.flat ? 1 : 0 } },
  });
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), surface);
  sphere.scale.setScalar(radius);
  object.add(sphere);

  let glow: THREE.Mesh | null = null;
  if (!cfg.flat) {
    const glowMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: GLOW_VERT,
      fragmentShader: GLOW_FRAG,
      uniforms: { uColor: { value: color }, uRadius: { value: radius * 8 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    glow = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), glowMaterial);
    glow.frustumCulled = false; // the shader moves the quad; its geometry bounds mean nothing
    object.add(glow);
  }

  return {
    object,
    update(p) {
      cameraPos.copy(p.cameraPos);
      surface.uniforms.uTime.value = p.time;
    },
    dispose() {
      sphere.geometry.dispose();
      surface.dispose();
      if (glow) {
        glow.geometry.dispose();
        (glow.material as THREE.Material).dispose();
      }
    },
  };
}

/* ------------------------------------------------------------------ sky */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SKY_VERT = /* glsl */ `
in vec3 aColor;
in float aSize;
uniform float uPixelRatio;
uniform float uExposure;
out vec3 vColor;
void main() {
  vColor = aColor * uExposure;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uPixelRatio;
}`;

const SKY_FRAG = /* glsl */ `
precision highp float;
in vec3 vColor;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  outColor = vec4(vColor * a * a, 1.0);
}`;

function createPlaceholderSky(ctx: RenderContext, seed: number, cfg: PlaceholderOptions): SkyView {
  const object = new THREE.Group();
  object.name = 'placeholder:sky';
  if (cfg.flat) return { object, update: () => {}, dispose: () => {} };

  const COUNT = 7000;
  const RADIUS = 500;
  const rand = mulberry32(seed || 1);
  const positions = new Float32Array(COUNT * 3);
  const colors = new Float32Array(COUNT * 3);
  const sizes = new Float32Array(COUNT);
  // A band of extra stars around a tilted great circle hints at the galactic plane.
  const pole = new THREE.Vector3(0.45, 0.5, 0.74).normalize();
  const ref = new THREE.Vector3(1, 0, 0).cross(pole).normalize();
  const ref2 = new THREE.Vector3().crossVectors(pole, ref);
  const v = new THREE.Vector3();
  for (let i = 0; i < COUNT; i++) {
    if (rand() < 0.45) {
      const lon = rand() * Math.PI * 2;
      const lat = (rand() + rand() + rand() - 1.5) * 0.28;
      v.copy(ref).multiplyScalar(Math.cos(lon) * Math.cos(lat)).addScaledVector(ref2, Math.sin(lon) * Math.cos(lat)).addScaledVector(pole, Math.sin(lat));
    } else {
      const z = rand() * 2 - 1;
      const a = rand() * Math.PI * 2;
      const s = Math.sqrt(1 - z * z);
      v.set(s * Math.cos(a), z, s * Math.sin(a));
    }
    positions.set([v.x * RADIUS, v.y * RADIUS, v.z * RADIUS], i * 3);
    const brightness = 0.07 + 2.6 * Math.pow(rand(), 7);
    const kind = rand();
    const c = kind < 0.7 ? [0.78, 0.87, 1.0] : kind < 0.9 ? [1.0, 0.93, 0.8] : [1.0, 0.68, 0.42];
    colors.set([c[0] * brightness, c[1] * brightness, c[2] * brightness], i * 3);
    sizes[i] = 1.4 + 2.4 * Math.pow(rand(), 5);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: { uPixelRatio: { value: 1 }, uExposure: { value: 1 } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  object.add(points);
  return {
    object,
    update(p) {
      material.uniforms.uExposure.value = p.exposure;
      material.uniforms.uPixelRatio.value = ctx.renderer.getPixelRatio();
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/* ------------------------------------------------------------------ orbit line */

const ORBIT_VERT = /* glsl */ `
in float aT;
out float vT;
void main() {
  vT = aT;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const ORBIT_FRAG = /* glsl */ `
precision highp float;
uniform float uOpacity;
uniform float uHighlight;
uniform float uProgress;
in float vT;
out vec4 outColor;
void main() {
  // Brightest at the body, fading along the part of the path it has already travelled.
  float behind = fract(uProgress - vT);
  float trail = mix(1.0, 0.3, smoothstep(0.0, 0.75, behind));
  vec3 col = mix(vec3(0.26, 0.38, 0.6), vec3(0.7, 0.84, 1.0), uHighlight);
  float a = uOpacity * trail * mix(0.5, 0.95, uHighlight);
  outColor = vec4(col * a, a);
}`;

function createPlaceholderOrbit(body: BodyDescriptor, kmPerUnit: number, cfg: PlaceholderOptions): OrbitView {
  const SEGMENTS = 256;
  const path = orbitPath(body.orbit, SEGMENTS);
  const positions = new Float32Array(path.length);
  const along = new Float32Array(SEGMENTS + 1);
  for (let i = 0; i < path.length; i++) positions[i] = path[i] / kmPerUnit;
  for (let i = 0; i <= SEGMENTS; i++) along[i] = i / SEGMENTS;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aT', new THREE.BufferAttribute(along, 1));
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: ORBIT_VERT,
    fragmentShader: ORBIT_FRAG,
    uniforms: { uOpacity: { value: 1 }, uHighlight: { value: 0 }, uProgress: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const line = new THREE.Line(geometry, material);
  line.name = `placeholder:${body.id}:orbit`;
  line.visible = !cfg.flat;
  return {
    bodyId: body.id,
    object: line,
    update(p) {
      material.uniforms.uOpacity.value = p.opacity;
      material.uniforms.uHighlight.value = p.highlight ? 1 : 0;
      material.uniforms.uProgress.value = p.progress;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/* ------------------------------------------------------------------ factories */

export function createPlaceholderFactories(cfg: PlaceholderOptions = {}): EngineFactories {
  return {
    createPlanetView: (_ctx, body, opts) => new PlaceholderPlanet(body, opts, cfg),
    createSkyView: (ctx, opts) => createPlaceholderSky(ctx, opts.seed, cfg),
    createStarView: (_ctx, star, opts) => createPlaceholderStar(star, opts.kmPerUnit, cfg),
    createOrbitView: (_ctx, _system, body, opts) => createPlaceholderOrbit(body, opts.kmPerUnit, cfg),
  };
}

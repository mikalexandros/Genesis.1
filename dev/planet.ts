/**
 * Planet harness: one PlanetView (or a strip of all Solar System bodies) in an HDR pipeline equivalent
 * to the engine's (half-float MSAA target -> ACES filmic -> sRGB), scripted through URL parameters.
 *
 *   body=earth|sol:earth|...     detail=hero|low        quality=low|medium|high|ultra
 *   phase=<deg>    sun phase angle: 0 = sun behind the camera (full disc), 90 = terminator, 180 = back-lit
 *   sunLat=<deg>   lifts the sun out of the camera's horizontal plane
 *   dist=<radii from the centre>  or  alt=<radii above the surface>
 *   lat, lon       sub-camera point (degrees)      pitch=<deg> tilts the view from nadir toward the horizon
 *   fov=<deg>      spin=<deg> body rotation        time=<s> visual time      anim=1 keeps time running
 *   veg, temp, sea, clouds, lights, haze, molten   BodyVisualState overrides
 *   exposure=<n>   msaa=<samples>   budget=<bake budget, weighted px/frame>   hud=0
 *   strip=1        all bodies at detail=low (or detail=hero) in rows of the pixel sizes in sizes=96,32,8
 *   sheet=samples|sol|all   contact sheet of the procedural sample worlds (dev/planetSamples.ts) and/or
 *                  Sol, in a grid of cols=<n> columns, each labelled
 *   sheet=gen      worlds from the sim's generator (seed=<universe seed>): a varied pick across the nearby
 *                  catalogue systems and procedural gx-<n> systems, at most per=<n> of each class
 *   know=0..3      knowledge level the views are limited to (FrameInput.knowledge semantics)
 *   Phase 5:       sheet=life   the life / civilization cases of dev/lifeSamples.ts;  case=<key> one of them
 *                  orbital=<0..1>  mega=orbital-ring  ruins=<0..1>  tint=r,g,b (night-light tint)
 *   Phase 6:       sats=<units>  stations=<n>  colony=<0..1> (colonyLights)  domes=<0..1>
 *                  station=<i>   close-up of station i: camera stationDist=<radii> from it (default 0.0011),
 *                                looking back along azimuth stationAz=<deg> / elevation stationEl=<deg>
 *                  settle=<n>    frames drawn after everything is ready (default 2; orbital layers compile async)
 *
 * window.__ready becomes true once every bake finished and a frame was drawn; window.__error holds a failure.
 */
import * as THREE from 'three';
import { latLonToDir } from '@/core/geo';
import type { QualityLevel } from '@/render/api';
import type { PlanetDetail, PlanetView, RenderContext } from '@/render/internal';
import { LOCAL_KM_PER_UNIT } from '@/render/internal';
import { bodyRotation, createPlanetView, setPlanetBakeBudget } from '@/render/planet';
import type { BodyDescriptor, BodyVisualState } from '@/sim/types';
import { defaultBodyVisual } from '@/sim/universe/defaults';
import { SOL_SYSTEM } from '@/sim/universe/sol';
import { findBodyDescriptor, getSystem, NEARBY_SYSTEM_IDS } from '@/sim/universe';
import { SAMPLE_BODIES } from './planetSamples';
import { stationOrbits, stationPose } from '@/render/planet/stations';
import { LIFE_CASES, lifeCase } from './lifeSamples';

declare global {
  interface Window { __ready?: boolean; __error?: string; __info?: unknown }
}

const params = new URLSearchParams(location.search);
const num = (key: string, fallback: number): number => {
  const v = params.get(key);
  if (v === null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const DEG = Math.PI / 180;

const quality = (params.get('quality') ?? 'high') as QualityLevel;
const detail = (params.get('detail') ?? 'hero') as PlanetDetail;
const strip = params.get('strip') === '1';
const sheet = params.get('sheet');
const knowledge = Math.min(3, Math.max(0, Math.round(num('know', 3)))) as 0 | 1 | 2 | 3;
const ALL_BODIES = [...SOL_SYSTEM.bodies, ...SAMPLE_BODIES];
const universeSeed = params.get('seed') ?? 'genesis';

/** A varied pick of generated worlds: at most `per` of each class, rarest classes first. */
function generatedBodies(): BodyDescriptor[] {
  const per = Math.max(1, Math.round(num('per', 2)));
  const ids = [...NEARBY_SYSTEM_IDS, ...Array.from({ length: Math.round(num('gx', 40)) }, (_, i) => `gx-${i}`)];
  const byClass = new Map<string, BodyDescriptor[]>();
  for (const id of ids) {
    for (const b of getSystem(universeSeed, id).bodies) {
      const list = byClass.get(b.class) ?? [];
      if (list.length < per) list.push(b);
      byClass.set(b.class, list);
    }
  }
  return [...byClass.values()].flat();
}
const hud = document.getElementById('hud') as HTMLDivElement;
if (params.get('hud') === '0') hud.style.display = 'none';

function findBody(key: string): BodyDescriptor {
  const k = key.toLowerCase();
  const b = ALL_BODIES.find((x) => x.id === k || x.id.endsWith(`:${k}`) || x.name.toLowerCase() === k);
  if (!b) {
    const g = findBodyDescriptor(universeSeed, key);
    if (g) return g;
    throw new Error(`unknown body "${key}"`);
  }
  return b;
}

function visualFor(body: BodyDescriptor): BodyVisualState {
  const lc = LIFE_CASES.find((c) => c.body.id === body.id);
  const v = lc ? { ...lc.visual } : defaultBodyVisual(body);
  // Sample worlds: their recipe's vegetation is fully realised and lava worlds start molten only if asked.
  if (body.id.startsWith('sample:')) {
    v.vegetation = body.recipe.cover.vegetation > 0 ? 1 : 0;
    v.molten = 0;
  }
  return {
    vegetation: num('veg', v.vegetation),
    tempAnomalyC: num('temp', v.tempAnomalyC),
    seaLevelM: num('sea', v.seaLevelM),
    cloudiness: num('clouds', v.cloudiness),
    cityLights: num('lights', v.cityLights),
    haze: num('haze', v.haze),
    molten: num('molten', v.molten),
    orbitalActivity: num('orbital', v.orbitalActivity ?? 0),
    megastructure: (params.get('mega') as BodyVisualState['megastructure']) ?? v.megastructure ?? null,
    ruins: num('ruins', v.ruins ?? 0),
    cityLightsTint: params.has('tint') ? (params.get('tint')!.split(',').map(Number) as [number, number, number]) : v.cityLightsTint,
    satellites: num('sats', v.satellites ?? 0),
    stations: num('stations', v.stations ?? 0),
    colonyLights: num('colony', v.colonyLights ?? 0),
    colonyDomes: num('domes', v.colonyDomes ?? 0),
  };
}

/* ------------------------------------------------------------------ renderer + HDR pipeline */

const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.NoToneMapping;
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.autoClear = false;

const W = window.innerWidth;
const H = window.innerHeight;
renderer.setSize(W, H, false);
const target = new THREE.WebGLRenderTarget(W, H, {
  type: THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.LinearSRGBColorSpace,
  depthBuffer: true, samples: num('msaa', 4), minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
});

const postMaterial = new THREE.RawShaderMaterial({
  glslVersion: THREE.GLSL3,
  uniforms: { tScene: { value: target.texture }, uExposure: { value: num('exposure', 1) } },
  vertexShader: /* glsl */ `
    in vec3 position;
    out vec2 vUv;
    void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tScene;
    uniform float uExposure;
    in vec2 vUv;
    out vec4 outColor;
    // ACES filmic (Stephen Hill's fit, as in three's ACESFilmicToneMapping).
    vec3 RRTAndODTFit(vec3 v) {
      vec3 a = v * (v + 0.0245786) - 0.000090537;
      vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
      return a / b;
    }
    vec3 aces(vec3 color) {
      const mat3 inM = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
      const mat3 outM = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
      color *= uExposure / 0.6;
      color = inM * color;
      color = RRTAndODTFit(color);
      color = outM * color;
      return clamp(color, 0.0, 1.0);
    }
    vec3 toSRGB(vec3 c) {
      return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
    }
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec3 c = max(texture(tScene, vUv).rgb, 0.0);
      c = toSRGB(aces(c));
      c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
      outColor = vec4(c, 1.0);
    }`,
  depthTest: false, depthWrite: false,
});
const postScene = new THREE.Scene();
const postTri = new THREE.Mesh(new THREE.BufferGeometry(), postMaterial);
postTri.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
postTri.frustumCulled = false;
postScene.add(postTri);
const postCamera = new THREE.Camera();

/* ------------------------------------------------------------------ views */

interface Entry {
  body: BodyDescriptor;
  view: PlanetView;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  camPos: THREE.Vector3;
  sunDir: THREE.Vector3;
  visual: BodyVisualState;
  spin: number;
  cells: { x: number; y: number; w: number; h: number }[];
}

const ctx: RenderContext = { renderer, quality, assetBase: new URL('../', document.baseURI).href, hardwareGpu: params.get('hw') === '1' };
setPlanetBakeBudget(num('budget', 64e6));

function makeEntry(body: BodyDescriptor, det: PlanetDetail, aspect: number, o: { dist?: number; lat: number; lon: number }): Entry {
  const R = body.radiusKm / LOCAL_KM_PER_UNIT;
  const fov = num('fov', 40);
  const spin = num('spin', 0) * DEG;
  const outer = body.rings ? body.rings.outerRadiusKm / body.radiusKm : 1;
  const fit = (strip || sheet ? 1.25 : 1.15) * Math.max(1, outer * 0.9) / Math.sin((fov * DEG) / 2) / Math.min(1, aspect);
  const dist = o.dist ?? fit;

  const q = bodyRotation(body, spin);
  const d = latLonToDir(o.lat, o.lon);
  const dir = new THREE.Vector3(d[0], d[1], d[2]).applyQuaternion(q).normalize();
  const pole = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  const right = new THREE.Vector3().crossVectors(pole, dir);
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
  right.normalize();
  const up = new THREE.Vector3().crossVectors(dir, right).normalize();

  const camPos = dir.clone().multiplyScalar(dist * R);
  const camera = new THREE.PerspectiveCamera(fov, aspect, Math.max(R * 1e-3, (dist - 1) * R * 0.2), (dist + outer * 2 + 2) * R * 2);
  camera.position.copy(camPos);
  camera.up.copy(up);
  camera.lookAt(0, 0, 0);
  const pitch = num('pitch', 0) * DEG;
  if (pitch !== 0) camera.rotateX(pitch);
  camera.updateMatrixWorld();

  const phase = num('phase', 30) * DEG;
  const sunLat = num('sunLat', 12) * DEG;
  const sunDir = dir.clone().applyAxisAngle(up, phase).applyAxisAngle(right, -sunLat).normalize();

  const view = createPlanetView(ctx, body, { detail: det, kmPerUnit: LOCAL_KM_PER_UNIT, knowledge });
  const scene = new THREE.Scene();
  scene.add(view.object);
  return { body, view, scene, camera, camPos, sunDir, visual: visualFor(body), spin, cells: [] };
}

/** Phase 6 close-up: put the camera next to station `i` (at visual time `time`), the planet behind it. */
function aimAtStation(e: Entry, i: number): void {
  const R = e.body.radiusKm / LOCAL_KM_PER_UNIT;
  const o = stationOrbits(e.body.seed >>> 0)[i]!;
  const p = new THREE.Vector3(), along = new THREE.Vector3(), normal = new THREE.Vector3();
  stationPose(o, num('time', 0), p, along, normal);
  const q = bodyRotation(e.body, e.spin);
  const toParent = (v: THREE.Vector3): THREE.Vector3 => v.applyQuaternion(q);
  toParent(p); toParent(along); toParent(normal);
  const radial = p.clone().normalize();
  const az = num('stationAz', 35) * DEG, el = num('stationEl', 25) * DEG;
  // Offset direction: mostly along-track and above, so the planet fills the lower background.
  const off = along.clone().multiplyScalar(Math.cos(el) * Math.cos(az)).addScaledVector(normal, Math.cos(el) * Math.sin(az)).addScaledVector(radial, Math.sin(el)).normalize();
  const station = p.clone().multiplyScalar(R);
  e.camPos.copy(station).addScaledVector(off, num('stationDist', 0.0011) * R);
  e.camera.position.copy(e.camPos);
  e.camera.up.copy(radial);
  e.camera.near = 1e-5 * R;
  e.camera.far = 6 * R;
  e.camera.lookAt(station.clone().addScaledVector(radial, -num('stationLook', 0.0002) * R));
  // Sun: `phase` degrees around the local vertical from the camera's side, `sunLat` above the horizon.
  const h = off.clone().addScaledVector(radial, -off.dot(radial)).normalize().applyAxisAngle(radial, num('phase', 30) * DEG);
  const sunAlt = num('sunLat', 35) * DEG;
  e.sunDir.copy(radial).multiplyScalar(Math.sin(sunAlt)).addScaledVector(h, Math.cos(sunAlt)).normalize();
  e.camera.updateProjectionMatrix();
  e.camera.updateMatrixWorld();
}

/** Screen position (px) and facing of the Phase 6 stations of the single view, for picking a framing. */
function stationScreen(): string[] {
  const e = entries[0];
  const n = Math.round(num('stations', 0));
  if (!e || entries.length !== 1 || n <= 0) return [];
  const R = e.body.radiusKm / LOCAL_KM_PER_UNIT;
  const q = bodyRotation(e.body, e.spin);
  const p = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  return stationOrbits(e.body.seed >>> 0).slice(0, n).map((o) => {
    stationPose(o, num('time', 0), p, a, b);
    p.applyQuaternion(q).multiplyScalar(R);
    const front = p.dot(e.camPos) > 0;
    p.project(e.camera);
    return `${Math.round((p.x * 0.5 + 0.5) * W)},${Math.round((0.5 - p.y * 0.5) * H)}${front ? '' : ' (far side)'}`;
  });
}

const entries: Entry[] = [];
try {
  if (sheet) {
    const only = (params.get('only') ?? '').split(',').filter(Boolean);
    const pool = sheet === 'sol' ? SOL_SYSTEM.bodies : sheet === 'all' ? ALL_BODIES : sheet === 'gen' ? generatedBodies()
      : sheet === 'life' ? LIFE_CASES.map((c) => c.body) : SAMPLE_BODIES;
    const bodies = only.length ? pool.filter((b) => only.some((k) => b.id.endsWith(`:${k}`))) : pool;
    const cols = Math.max(1, Math.round(num('cols', 6)));
    const rows = Math.ceil(bodies.length / cols);
    const cw = Math.floor(W / cols);
    const ch = Math.floor(H / rows);
    const cell = Math.min(cw, ch - 16);
    bodies.forEach((body, i) => {
      const e = makeEntry(body, detail, 1, { lat: num('lat', 15), lon: num('lon', body.surfaceSource === 'earth' ? 10 : 0) });
      const cx = (i % cols) * cw, cy = Math.floor(i / cols) * ch;
      // GL viewport y runs upward.
      e.cells.push({ x: cx + Math.round((cw - cell) / 2), y: H - cy - cell - 2, w: cell, h: cell });
      const label = document.createElement('div');
      label.className = 'cell-label';
      label.textContent = sheet === 'gen' ? `${body.name} · ${body.class}` : sheet === 'life' ? LIFE_CASES.find((c) => c.body === body)!.label : body.name;
      label.style.cssText = `position:fixed;left:${cx}px;top:${cy + cell + 1}px;width:${cw}px;text-align:center;font:11px/14px ui-monospace,monospace;color:#9fb4d8`;
      document.body.appendChild(label);
      entries.push(e);
    });
  } else if (strip) {
    const bodies = SOL_SYSTEM.bodies;
    const sizes = (params.get('sizes') ?? '96,32,8').split(',').map(Number).filter((n) => n > 0);
    const colW = Math.floor(W / bodies.length);
    bodies.forEach((body, i) => {
      const e = makeEntry(body, detail, 1, { lat: num('lat', 15), lon: num('lon', body.surfaceSource === 'earth' ? 10 : 0) });
      let y = H - 16;
      for (const s of sizes) {
        // the camera frames the disc at 1/1.25 of the cell; ringed bodies are framed to their rings
        const cell = Math.round(s * 1.25);
        y -= cell + 12;
        e.cells.push({ x: i * colW + Math.round((colW - cell) / 2), y, w: cell, h: cell });
      }
      entries.push(e);
    });
  } else {
    const body = params.has('case') ? lifeCase(params.get('case')!)!.body : findBody(params.get('body') ?? 'earth');
    const dist = params.has('alt') ? 1 + num('alt', 0.3) : params.has('dist') ? num('dist', 3) : undefined;
    const e = makeEntry(body, detail, W / H, { dist, lat: num('lat', 20), lon: num('lon', 10) });
    e.cells.push({ x: 0, y: 0, w: W, h: H });
    if (params.has('station')) aimAtStation(e, Math.round(num('station', 0)));
    entries.push(e);
  }
} catch (err) {
  window.__error = String(err);
  throw err;
}

const sunColor = new THREE.Color(1, 0.96, 0.9);
const anim = params.get('anim') === '1';
const t0 = performance.now();
const timeBase = num('time', 0);
let framesAfterReady = 0;
let last = t0;

function frame(): void {
  const now = performance.now();
  const dt = (now - last) / 1000;
  last = now;
  const time = timeBase + (anim ? (now - t0) / 1000 : 0);

  renderer.setRenderTarget(target);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, W, H);
  renderer.setClearColor(0x000000, 1);
  renderer.clear(true, true, true);

  let allReady = true;
  for (const e of entries) {
    const AU = 149_597_870.7;
    const star = SOL_SYSTEM.star;
    const intensity = params.has('sun') ? num('sun', 1) : strip || params.get('trueSun') !== '1' ? 1 : star.luminositySolar / (e.body.orbit.semiMajorAxisKm / AU) ** 2;
    e.view.update({
      dtReal: dt, sunDir: e.sunDir, sunColor, sunIntensity: intensity, cameraPos: e.camPos,
      rotation: e.spin + (anim ? time * 0.02 : 0), time, visual: e.visual,
    });
    allReady &&= e.view.ready;
    renderer.setScissorTest(true);
    for (const c of e.cells) {
      target.viewport.set(c.x, c.y, c.w, c.h);
      target.scissor.set(c.x, c.y, c.w, c.h);
      target.scissorTest = true;
      renderer.setRenderTarget(target);
      renderer.render(e.scene, e.camera);
    }
  }
  target.viewport.set(0, 0, W, H);
  target.scissor.set(0, 0, W, H);
  target.scissorTest = false;

  renderer.setRenderTarget(null);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, W, H);
  renderer.render(postScene, postCamera);

  if (allReady) framesAfterReady++;
  if (framesAfterReady === Math.max(2, num('settle', 2))) {
    window.__info = { ms: Math.round(now - t0), calls: renderer.info.render.calls, textures: renderer.info.memory.textures, stations: stationScreen() };
    window.__ready = true;
  }
  if (hud.style.display !== 'none') {
    hud.textContent = `${entries.map((e) => e.body.name).join(' ')}  ${detail}/${quality}  ${allReady ? 'ready' : 'baking...'}  ${Math.round(now - t0)} ms`;
  }
  // Once ready and static there is nothing left to draw: stop so screenshots are deterministic and cheap.
  if (framesAfterReady < Math.max(3, num('settle', 2) + 1) || anim) requestAnimationFrame(frame);
}

window.addEventListener('error', (ev) => { window.__error = String(ev.message); });
requestAnimationFrame(frame);

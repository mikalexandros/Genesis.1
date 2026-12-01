/**
 * Space-environment harness: the sky, the Sun and the Solar System's orbit lines with stand-in
 * planets, drawn through an HDR pipeline equivalent to the engine's (half-float MSAA target,
 * two scaled passes, bloom, ACES, sRGB). Driven by tools/render-space/shots.cjs.
 *
 * URL parameters
 *   look=sun|core|anticore|pole|band|<lon>,<lat>   what the camera looks at (ecliptic degrees)
 *   fov=<vertical degrees>   roll=<degrees>
 *   dist=<n>au | <n>r | <n>   camera distance from the Sun (AU, solar radii, or scene units of 1e6 km)
 *   az=<deg> el=<deg>        where the camera sits around the Sun (ecliptic longitude / elevation)
 *   at=<body id> off=<km>    instead: sit `off` km from that body, on its orbit line's outer side (occ=1: eclipsing the star)
 *   exposure=<0..1>   quality=low|medium|high|ultra   seed=<int>   t=<orbit time, years>
 *   time=<visual seconds>   highlight=<body id>   opacity=<0..1>
 *   sky=0 star=0 orbits=0 bodies=0 bloom=0 hud=0   switch parts off
 *   wait=0   show the progressive bake live instead of finishing it before the first frame
 *   drag to look around, wheel to change the field of view
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { TexturePass } from 'three/addons/postprocessing/TexturePass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { KM_PER_AU, orbitPath, orbitPosition, orbitProgress, systemPosition } from '@/core/orbits';
import { hashString } from '@/core/rng';
import type { QualityLevel } from '@/render/api';
import { type RenderContext, SYSTEM_KM_PER_UNIT } from '@/render/internal';
import { type SkyViewExtras, createOrbitView, createSkyView, createStarView, orbitAxes } from '@/render/space';
import { SOL_SYSTEM } from '@/sim/universe/sol';

const params = new URLSearchParams(location.search);
const num = (key: string, fallback: number): number => {
  const v = params.get(key);
  if (v === null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const flag = (key: string): boolean => params.get(key) !== '0';

const QUALITIES: QualityLevel[] = ['low', 'medium', 'high', 'ultra'];
const quality = (QUALITIES.includes(params.get('quality') as QualityLevel) ? params.get('quality') : 'medium') as QualityLevel;
const system = SOL_SYSTEM;
const star = system.star;
const K = 1 / SYSTEM_KM_PER_UNIT;
const DEG = Math.PI / 180;

const canvas = document.getElementById('view') as HTMLCanvasElement;
const hud = document.getElementById('hud') as HTMLDivElement;
if (!flag('hud')) document.body.classList.add('nohud');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, num('pr', 2)));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
renderer.autoClear = false;

const assetBase = new URL('../', import.meta.url).href;
const ctx: RenderContext = { renderer, quality, assetBase };

/* ------------------------------------------------------------------ views */

const seed = params.has('seed') ? num('seed', 1) : hashString(system.id);
const skyScene = new THREE.Scene();
const sky = flag('sky') ? (createSkyView(ctx, { seed, galacticPositionLy: system.positionLy }) as ReturnType<typeof createSkyView> & SkyViewExtras) : null;
if (sky) skyScene.add(sky.object);

const systemScene = new THREE.Scene();
const root = new THREE.Group(); // translated so the camera sits at the origin, like the engine's SYSTEM pass
systemScene.add(root);

const starView = flag('star') ? createStarView(ctx, star, { kmPerUnit: SYSTEM_KM_PER_UNIT }) : null;
if (starView) root.add(starView.object);

const tYears = num('t', 0);
const highlightId = params.get('highlight');
const orbitOpacity = num('opacity', 1);
const orbits = system.bodies.map((body) => {
  const view = flag('orbits') ? createOrbitView(ctx, system, body, { kmPerUnit: SYSTEM_KM_PER_UNIT }) : null;
  const holder = new THREE.Group();
  if (view) holder.add(view.object);
  root.add(holder);
  return { body, view, holder };
});

// Stand-in planets: a plain lit sphere at true size, plus a constant-size dot so they show at system scale.
const sunLight = new THREE.PointLight(0xffffff, 3, 0, 0);
root.add(sunLight);
const markerPositions = new Float32Array(system.bodies.length * 3);
const markerGeometry = new THREE.BufferGeometry();
markerGeometry.setAttribute('position', new THREE.BufferAttribute(markerPositions, 3));
const markers = new THREE.Points(markerGeometry, new THREE.PointsMaterial({ color: 0xdfe8ff, size: 4, sizeAttenuation: false }));
markers.frustumCulled = false;
markers.visible = flag('bodies');
root.add(markers);
const spheres = system.bodies.map((body) => {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(body.radiusKm * K, 32, 16),
    new THREE.MeshStandardMaterial({ color: 0x8c96a8, roughness: 1 }),
  );
  root.add(mesh);
  return mesh;
});

function placeBodies(t: number): void {
  const p: [number, number, number] = [0, 0, 0];
  system.bodies.forEach((body, i) => {
    systemPosition(system, body.id, t, p);
    spheres[i].position.set(p[0] * K, p[1] * K, p[2] * K);
    markerPositions.set([p[0] * K, p[1] * K, p[2] * K], i * 3);
    const parent: [number, number, number] = [0, 0, 0];
    if (body.parentId !== star.id) systemPosition(system, body.parentId, t, parent);
    orbits[i].holder.position.set(parent[0] * K, parent[1] * K, parent[2] * K);
    orbits[i].view?.update({ opacity: orbitOpacity, highlight: body.id === highlightId, progress: orbitProgress(body.orbit, t) });
  });
  markerGeometry.attributes.position.needsUpdate = true;
}
placeBodies(tYears);

/* ------------------------------------------------------------------ camera */

function parseDistance(text: string | null): number {
  if (!text) return KM_PER_AU * K;
  const m = /^([\d.eE+-]+)\s*(au|r)?$/i.exec(text.trim());
  if (!m) return KM_PER_AU * K;
  const v = Number(m[1]);
  if (m[2]?.toLowerCase() === 'au') return v * KM_PER_AU * K;
  if (m[2]?.toLowerCase() === 'r') return v * star.radiusKm * K;
  return v;
}

const camPos = new THREE.Vector3();
const atBody = params.get('at') ? system.bodies.find((b) => b.id === params.get('at')) : undefined;
if (atBody) {
  const p = systemPosition(system, atBody.id, tYears);
  const out = new THREE.Vector3(p[0], p[1], p[2]).normalize();
  const off = num('off', 50_000) * K;
  // occ=1: straight behind the body as seen from the star, so the body eclipses it.
  if (params.get('occ') === '1') camPos.set(p[0] * K, p[1] * K, p[2] * K).addScaledVector(out, off);
  else camPos.set(p[0] * K, p[1] * K, p[2] * K).addScaledVector(out, off * 0.5).add(new THREE.Vector3(0, off * 0.6, 0));
} else {
  const d = parseDistance(params.get('dist'));
  const az = num('az', 40) * DEG, el = num('el', 20) * DEG;
  camPos.set(d * Math.cos(el) * Math.cos(az), d * Math.sin(el), -d * Math.cos(el) * Math.sin(az));
}

const camera = new THREE.PerspectiveCamera(num('fov', 45), 1, 0.1, 10);
const skyCamera = new THREE.PerspectiveCamera(45, 1, 0.05, 10);

function lookDirection(): THREE.Vector3 {
  const look = params.get('look') ?? (atBody ? 'body' : 'sun');
  const core = sky?.coreDirection ?? new THREE.Vector3(1, 0, 0);
  const north = sky?.galacticNorth ?? new THREE.Vector3(0, 1, 0);
  if (look === 'core') return core.clone();
  if (look === 'anticore') return core.clone().multiplyScalar(-1);
  if (look === 'pole') return north.clone();
  if (look === 'band') return new THREE.Vector3().crossVectors(core, north).normalize();
  if (look === 'body' && atBody) {
    const p = systemPosition(system, atBody.id, tYears);
    return new THREE.Vector3(p[0] * K, p[1] * K, p[2] * K).sub(camPos).normalize();
  }
  const m = /^(-?[\d.]+),(-?[\d.]+)$/.exec(look);
  if (m) {
    const l = Number(m[1]) * DEG, b = Number(m[2]) * DEG;
    return new THREE.Vector3(Math.cos(b) * Math.cos(l), Math.sin(b), -Math.cos(b) * Math.sin(l));
  }
  return camPos.clone().multiplyScalar(-1).normalize();
}

{
  const dir = lookDirection();
  const up = Math.abs(dir.y) > 0.98 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  camera.position.set(0, 0, 0);
  camera.up.copy(up);
  camera.lookAt(dir);
  camera.rotateZ(num('roll', 0) * DEG);
}

// Mouse look.
let dragging = false;
canvas.addEventListener('pointerdown', (e) => { dragging = true; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointerup', () => { dragging = false; });
canvas.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const s = (camera.fov * DEG) / canvas.clientHeight;
  camera.rotateY(e.movementX * s);
  camera.rotateX(e.movementY * s);
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  camera.fov = Math.min(120, Math.max(2, camera.fov * Math.exp(e.deltaY * 0.001)));
}, { passive: false });

/* ------------------------------------------------------------------ HDR pipeline */

let hdr: THREE.WebGLRenderTarget | null = null;
let composer: EffectComposer | null = null;
let texturePass: TexturePass | null = null;

function resize(): void {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  hdr?.dispose();
  hdr = new THREE.WebGLRenderTarget(size.x, size.y, {
    type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace, samples: num('msaa', 4), depthBuffer: true,
  });
  composer?.dispose();
  composer = new EffectComposer(renderer);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(w, h);
  texturePass = new TexturePass(hdr.texture);
  composer.addPass(texturePass);
  if (flag('bloom')) composer.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), num('bloomStrength', 0.12), 0.3, 1.0));
  composer.addPass(new OutputPass());
  camera.aspect = w / h;
  skyCamera.aspect = w / h;
}
resize();
window.addEventListener('resize', resize);

const exposure = num('exposure', 1);
const startTime = num('time', 0);
let visualTime = startTime;
const camRel = new THREE.Vector3();

function frame(dt: number, dtVisual: number): void {
  visualTime += dtVisual;
  sky?.update({ dtReal: dt, time: visualTime, exposure });
  camRel.copy(camPos); // star at the origin of the system
  starView?.update({ dtReal: dt, time: visualTime, cameraPos: camRel });

  root.position.copy(camPos).multiplyScalar(-1);
  const d = camPos.length();
  const far = (d + 4500 * 1.5) * 1.2;
  let near = 0.05 * Math.max(d - star.radiusKm * K, star.radiusKm * K * 0.01);
  if (atBody) near = Math.min(near, 0.2 * num('off', 50_000) * K);
  camera.near = Math.max(near, far * 1e-8);
  camera.far = far;
  camera.updateProjectionMatrix();
  skyCamera.fov = camera.fov;
  skyCamera.quaternion.copy(camera.quaternion);
  skyCamera.updateProjectionMatrix();

  renderer.setRenderTarget(hdr);
  renderer.setClearColor(0x000000, 1);
  renderer.clear();
  if (sky) renderer.render(skyScene, skyCamera);
  renderer.clearDepth();
  renderer.render(systemScene, camera);
  renderer.setRenderTarget(null);
  composer!.render(dt);
}

/* ------------------------------------------------------------------ numeric self-checks */

function orbitChecks(): Record<string, number> {
  // The analytic axes used by the orbit shader against core/orbits.ts, in km.
  const out: Record<string, number> = {};
  for (const body of system.bodies) {
    const o = body.orbit;
    const { A, B } = orbitAxes(o);
    const path = orbitPath(o, 64);
    let worst = 0;
    for (let s = 0; s <= 64; s++) {
      const M = (s / 64) * Math.PI * 2;
      let E = M;
      for (let i = 0; i < 30; i++) E -= (E - o.eccentricity * Math.sin(E) - M) / (1 - o.eccentricity * Math.cos(E));
      for (let c = 0; c < 3; c++) {
        const v = A[c] * (Math.cos(E) - o.eccentricity) + B[c] * Math.sin(E);
        worst = Math.max(worst, Math.abs(v - path[s * 3 + c]));
      }
    }
    const now = orbitPosition(o, tYears);
    out[body.id] = worst / o.semiMajorAxisKm;
    void now;
  }
  return out;
}

declare global {
  interface Window {
    __ready?: boolean;
    __space?: unknown;
  }
}

const waitForBake = flag('wait');
if (waitForBake && sky) {
  let guard = 0;
  while (!sky.ready && guard++ < 2000) sky.update({ dtReal: 0.25, time: startTime, exposure });
}

let last = performance.now();
let frames = 0;
let bakeFrames = 0;
function loop(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  bakeFrames += sky && !sky.ready ? 1 : 0;
  frame(dt, params.get('freeze') === '1' ? 0 : dt);
  frames++;
  hud.textContent = `quality ${quality}  fov ${camera.fov.toFixed(1)}°  dist ${(camPos.length() / (KM_PER_AU * K)).toFixed(3)} AU  exposure ${exposure}  sky ${sky ? (sky.ready ? 'ready' : 'baking') : 'off'}`;
  if (!window.__ready && frames >= 2 && (!sky || sky.ready)) {
    window.__space = { bakeFrames, orbitAxisError: orbitChecks(), info: { calls: renderer.info.render.calls, textures: renderer.info.memory.textures } };
    window.__ready = true;
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

/** Lets a script check that everything disposes without errors. */
(window as unknown as { __dispose: () => void }).__dispose = () => {
  sky?.dispose();
  starView?.dispose();
  for (const o of orbits) o.view?.dispose();
};

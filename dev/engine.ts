/**
 * Render-engine harness: runs the engine with the stand-in views on the Solar System, shows its
 * label anchors and view state, and exposes everything on `window.__engine` for scripted checks
 * (tools/render-engine/shots.cjs).
 *
 * URL parameters
 *   quality=low|medium|high|ultra   rate=<simulated years per second>   focus=<body id>
 *   manual=1   no frame loop; frames are stepped from script with a fixed dt
 *   flat=1     unlit flat-colour bodies, no sky — measurable outlines
 *   hud=0      hide the HUD      labels=0   hide the label overlay
 *   pr=<pixel ratio cap>   scale=<render scale>   msaa=<samples>   bake=<seconds a hero takes to get ready>
 *   real=1     the real planet / star / sky / orbit views instead of the stand-ins (Phase 4 system views)
 *   system=sol|kepra|epseri   the system shown first
 *   mega=dyson-swarm|statite-swarm|orbital-ring   Phase 5: epseri:terra carries a spacefaring civ with it
 *   missions=demo   Phase 6: the player's craft of dev/spaceSamples.ts in Sol (FrameInput.space); window.__engine.setCrafts
 *   space=demo      Phase 6: satellites + stations at Earth, outposts on the Moon and Mars (BodyVisualState)
 *   galaxy=demo     Phase 7: a synthetic galaxy map (dev/galaxySamples.ts); `g` / window.__engine.setMode toggles the map
 *   mode=galaxy     open on the galaxy map
 */
import { systemPosition } from '@/core/orbits';
import type { QualityLevel } from '@/render/api';
import { type EngineHost, type QualitySettings, createRendererWith } from '@/render/engine';
import { createPlaceholderFactories } from '@/render/engine/placeholders';
import { createPlanetView } from '@/render/planet';
import { createGalaxyView, createOrbitView, createSkyView, createSpaceTrafficView, createStarView } from '@/render/space';
import type { GalaxyFrameInput } from '@/render/api';
import type { BodyDescriptor, BodyId, BodyVisualState, CraftVisual, KnowledgeLevel, SpaceVisualState, SystemDescriptor } from '@/sim/types';
import { defaultBodyVisual } from '@/sim/universe/defaults';
import { SOL_SYSTEM } from '@/sim/universe/sol';
import { makeSampleSystem } from './planetSamples';
import { DEMO_CRAFTS } from './spaceSamples';
import { makeDemoGalaxyMap } from './galaxySamples';

const params = new URLSearchParams(location.search);
const num = (key: string): number | undefined => {
  const v = params.get(key);
  if (v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

const QUALITIES: QualityLevel[] = ['low', 'medium', 'high', 'ultra'];
const qualityParam = params.get('quality') as QualityLevel | null;
let quality: QualityLevel = qualityParam && QUALITIES.includes(qualityParam) ? qualityParam : 'high';

const overrides: Partial<QualitySettings> = {};
if (num('pr') !== undefined) overrides.pixelRatioCap = num('pr');
if (num('scale') !== undefined) overrides.renderScale = num('scale');
if (num('msaa') !== undefined) overrides.msaaSamples = num('msaa');

const canvas = document.getElementById('view') as HTMLCanvasElement;
const labelRoot = document.getElementById('labels') as HTMLDivElement;
const hud = document.getElementById('hud') as HTMLDivElement;
if (params.get('hud') === '0') document.body.classList.add('nohud');
if (params.get('labels') === '0') document.body.classList.add('nolabels');

const host: EngineHost = createRendererWith(
  params.get('real') === '1'
    ? { createPlanetView, createSkyView, createStarView, createOrbitView, createSpaceTrafficView, createGalaxyView }
    : createPlaceholderFactories({ flat: params.get('flat') === '1', heroBakeSeconds: num('bake') }),
  { canvas, quality, qualityOverrides: overrides },
);

/* ------------------------------------------------------------------ simulation stand-in */

/**
 * A second, synthetic system (an orange dwarf with a close-in lava world, a ringed giant and its
 * moon) to exercise the rebuild that happens when the displayed system changes.
 */
function makeTestSystem(): SystemDescriptor {
  const AU = 149_597_870.7;
  const base = SOL_SYSTEM.bodies[0];
  const body = (patch: Partial<BodyDescriptor> & Pick<BodyDescriptor, 'id' | 'name' | 'orbit'>): BodyDescriptor => ({
    ...base, kind: 'planet', parentId: 'kepra:star', class: 'barren', rings: null, atmosphere: null, seed: 77, ...patch,
  });
  const orbit = (aKm: number, periodYears: number, e = 0.02, m0 = 40): BodyDescriptor['orbit'] => ({
    semiMajorAxisKm: aKm, eccentricity: e, inclinationDeg: 2, ascendingNodeDeg: 30, argPeriapsisDeg: 10, meanAnomalyDeg: m0, periodYears,
  });
  return {
    id: 'kepra', name: 'Kepra', galaxyId: 'milkyway', positionLy: [21_000, -30, 4_000],
    star: {
      id: 'kepra:star', name: 'Kepra', spectralClass: 'K4V', temperatureK: 4600, radiusKm: 500_000, massSolar: 0.7,
      luminositySolar: 0.2, color: [1.0, 0.72, 0.45], formedAt: 1e10, lifetime: 3e10, distanceLy: 4000,
    },
    bodies: [
      body({ id: 'kepra:ember', name: 'Ember', class: 'lava', radiusKm: 5200, orbit: orbit(0.12 * AU, 0.05) }),
      body({
        id: 'kepra:halo', name: 'Halo', class: 'gasGiant', radiusKm: 48_000, orbit: orbit(1.4 * AU, 2.0, 0.05, 200),
        rings: { innerRadiusKm: 70_000, outerRadiusKm: 120_000, opacity: 0.6 },
        rotation: { periodHours: 11, axialTiltDeg: 18, axisAzimuthDeg: 40 },
      }),
      body({
        id: 'kepra:halo:pearl', name: 'Pearl', kind: 'moon', parentId: 'kepra:halo', class: 'ice', radiusKm: 1900,
        orbit: orbit(520_000, 0.012, 0.01, 90), rotation: { periodHours: 0.012 * 8765.8128, axialTiltDeg: 0, axisAzimuthDeg: 0 },
      }),
    ],
    origin: { star: 'procedural', bodies: 'procedural' },
  };
}

const SYSTEMS: Record<string, SystemDescriptor> = { sol: SOL_SYSTEM, kepra: makeTestSystem(), epseri: makeSampleSystem() };
const state = { simRate: num('rate') ?? 1, age: 13_787_000_000, frames: 0, system: SYSTEMS[params.get('system') ?? 'sol'] ?? SOL_SYSTEM };
/** Knowledge per body (FrameInput.knowledge); unset bodies are fully known. */
const knowledge = new Map<BodyId, KnowledgeLevel>();
const visuals = new Map<BodyId, BodyVisualState>();
for (const system of Object.values(SYSTEMS)) {
  for (const body of system.bodies) {
    const v = defaultBodyVisual(body);
    if (body.id === 'sol:earth') v.cityLights = 0.6;
    if (system.id === 'epseri') {
      v.vegetation = body.recipe.cover.vegetation > 0 ? 1 : 0;
      v.molten = 0;
    }
    visuals.set(body.id, v);
  }
}
{
  const mega = params.get('mega') as BodyVisualState['megastructure'] | null;
  if (mega) {
    const v = visuals.get('epseri:terra')!;
    Object.assign(v, { cityLights: 1, orbitalActivity: 1, megastructure: mega, cityLightsTint: [0.85, 1.0, 0.45] });
  }
}
if (params.get('space') === 'demo') {
  Object.assign(visuals.get('sol:earth')!, { satellites: 11, stations: 2 });
  Object.assign(visuals.get('sol:earth:moon')!, { colonyLights: 0.3, colonyDomes: 0.6, satellites: 1 });
  Object.assign(visuals.get('sol:mars')!, { colonyLights: 0.7, colonyDomes: 0.7, satellites: 3, stations: 1 });
}
const visual = (id: BodyId): BodyVisualState => visuals.get(id)!;
/** Phase 6 craft shown in Sol (FrameInput.space). */
const spaceState: SpaceVisualState = { crafts: params.get('missions') === 'demo' ? DEMO_CRAFTS.map((c) => ({ ...c })) : [] };
const emptySpace: SpaceVisualState = { crafts: [] };
const space = (): SpaceVisualState => (state.system.id === 'sol' ? spaceState : emptySpace);

/** Phase 7 galaxy map (FrameInput.mode / galaxy). */
const galaxyInput: GalaxyFrameInput | null = params.get('galaxy') === 'demo' ? { map: makeDemoGalaxyMap(), selectedId: null, hoveredId: null } : null;
let viewMode: 'system' | 'galaxy' = params.get('mode') === 'galaxy' && galaxyInput ? 'galaxy' : 'system';
host.onGalaxyPick((id) => {
  if (galaxyInput) galaxyInput.selectedId = id;
});
canvas.addEventListener('pointermove', (e) => {
  if (!galaxyInput || viewMode !== 'galaxy') return;
  const r = canvas.getBoundingClientRect();
  galaxyInput.hoveredId = host.galaxySystemAt(e.clientX - r.left, e.clientY - r.top);
});
const galaxyLabelNodes = new Map<string, HTMLDivElement>();

const picks: BodyId[] = [];
host.onPick((id) => {
  picks.push(id);
});
host.focus(params.get('focus') ?? 'sol:earth', { instant: true });

/* ------------------------------------------------------------------ GL call counters */

const gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
const glCounters = { blits: 0 };
{
  const blit = gl.blitFramebuffer.bind(gl);
  gl.blitFramebuffer = (...args: Parameters<WebGL2RenderingContext['blitFramebuffer']>): void => {
    glCounters.blits++;
    blit(...args);
  };
}

/* ------------------------------------------------------------------ overlay */

const labelNodes = new Map<BodyId, HTMLDivElement>();

function updateOverlay(): void {
  for (const a of host.getLabels()) {
    let node = labelNodes.get(a.id);
    if (!node) {
      node = document.createElement('div');
      node.className = `label ${a.kind}`;
      node.textContent = a.name;
      labelRoot.append(node);
      labelNodes.set(a.id, node);
    }
    if (!a.visible) {
      node.style.display = 'none';
      continue;
    }
    // Beside the disc, never on top of it.
    const offset = 7 + Math.min(a.screenRadius, 400) * 0.72;
    node.style.display = 'block';
    node.style.opacity = a.emphasis.toFixed(3);
    node.style.transform = `translate(${(a.x + offset).toFixed(1)}px, ${(a.y - offset - 6).toFixed(1)}px)`;
  }
  for (const [id, node] of labelNodes) {
    if (!host.getLabels().some((a) => a.id === id)) {
      node.remove();
      labelNodes.delete(id);
    }
  }

  // Galaxy labels (Phase 7): one node per anchor slot.
  const gl = host.getGalaxyLabels();
  const seen = new Set<string>();
  gl.forEach((a, k) => {
    const key = String(k);
    seen.add(key);
    let node = galaxyLabelNodes.get(key);
    if (!node) {
      node = document.createElement('div');
      node.className = 'label planet';
      labelRoot.append(node);
      galaxyLabelNodes.set(key, node);
    }
    node.textContent = a.name;
    node.style.display = a.visible ? 'block' : 'none';
    node.style.opacity = a.emphasis.toFixed(3);
    node.style.transform = `translate(${(a.x + 9).toFixed(1)}px, ${(a.y - 16).toFixed(1)}px)`;
  });
  for (const [key, node] of galaxyLabelNodes) {
    if (!seen.has(key)) {
      node.remove();
      galaxyLabelNodes.delete(key);
    }
  }

  const v = host.getView();
  const s = host.stats();
  const scene = host.debug.scene();
  const f = host.debug.frame();
  const km = (x: number): string => (x >= 1e6 ? `${(x / 149_597_870.7).toFixed(4)} AU` : `${Math.round(x).toLocaleString('en-US')} km`);
  hud.textContent = [
    `level ${v.level}   focus ${v.focusId ?? '—'}${v.transitioning ? '   (transition)' : ''}${host.isBusy() ? '   BUSY' : ''}`,
    `distance ${km(v.distanceKm)}   altitude ${km(v.altitudeKm)}`,
    `rate ${state.simRate} y/s   sky exposure ${host.debug.skyExposure().toFixed(2)}`,
    `${quality}  ${f.bufferWidth}×${f.bufferHeight}  msaa ${f.msaaSamples}  ${s.fps.toFixed(0)} fps  ${s.frameMs.toFixed(1)} ms  ${s.drawCalls} calls  ${Math.round(s.triangles)} tris`,
    scene ? `local [${scene.local.map((l) => `${l.id.split(':').pop()}:${l.kind}${l.ready ? '' : '*'}`).join(' ')}]  anchor ${scene.anchorId ?? '—'}` : '',
  ].join('\n');
}

/* ------------------------------------------------------------------ frames */

function frame(dt: number): void {
  state.age += state.simRate * dt;
  state.frames++;
  host.resize();
  const t0 = performance.now();
  host.frame({
    dtReal: dt, simRate: state.simRate, age: state.age, system: state.system, visual, knowledge: (id) => knowledge.get(id) ?? 3, space,
    mode: viewMode, galaxy: () => galaxyInput,
  });
  frameTimes.push(performance.now() - t0);
  if (frameTimes.length > 600) frameTimes.shift();
  updateOverlay();
}

/** Wall time of the recent host.frame calls (ms), for freeze measurements. */
const frameTimes: number[] = [];
let looping = false;
let last = 0;
function tick(now: number): void {
  if (!looping) return;
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  frame(dt);
  requestAnimationFrame(tick);
}
function loop(on: boolean): void {
  if (on === looping) return;
  looping = on;
  if (on) {
    last = performance.now();
    requestAnimationFrame(tick);
  }
}

/** Copy of the canvas as RGBA bytes at CSS-pixel resolution. Call right after `step` (same task). */
function readPixels(): { width: number; height: number; data: Uint8ClampedArray } {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const copy = document.createElement('canvas');
  copy.width = w;
  copy.height = h;
  const c2d = copy.getContext('2d', { willReadFrequently: true })!;
  c2d.drawImage(canvas, 0, 0, w, h);
  return { width: w, height: h, data: c2d.getImageData(0, 0, w, h).data };
}

const api = {
  host,
  debug: host.debug,
  get system(): SystemDescriptor {
    return state.system;
  },
  state,
  picks,
  glCounters,
  loop,
  /** Advance `n` frames synchronously with a fixed real-time step. */
  step(n = 1, dt = 1 / 60): void {
    for (let i = 0; i < n; i++) frame(dt);
  },
  setSimRate(rate: number): void {
    state.simRate = rate;
  },
  setQuality(q: QualityLevel): void {
    quality = q;
    host.setQuality(q);
  },
  /** Switch the displayed star system ('sol' or the synthetic 'kepra'). */
  useSystem(name: string): void {
    state.system = SYSTEMS[name] ?? SOL_SYSTEM;
  },
  /** Ephemeris straight from core/orbits.ts, for cross-checking the engine. */
  position(id: BodyId, tYears: number): [number, number, number] {
    return systemPosition(state.system, id, tYears);
  },
  readPixels,
  frameTimes,
  /** Set what the player knows of a body (0..3); null clears it (fully known). */
  setKnowledge(id: BodyId, level: KnowledgeLevel | null): void {
    if (level === null) knowledge.delete(id);
    else knowledge.set(id, level);
  },
  labels: () => host.getLabels().map((a) => ({ ...a })),
  /** Phase 5: patch a body's visual state (e.g. megastructure, orbitalActivity, ruins). */
  setVisual(id: BodyId, patch: Partial<BodyVisualState>): void {
    const v = visuals.get(id);
    if (v) Object.assign(v, patch);
  },
  /** Phase 6: replace the craft shown in Sol. */
  setCrafts(crafts: CraftVisual[]): void {
    spaceState.crafts = crafts;
  },
  demoCrafts: (): CraftVisual[] => DEMO_CRAFTS.map((c) => ({ ...c })),
  /** Phase 7: switch between the system view and the galaxy map (needs galaxy=demo). */
  setMode(m: 'system' | 'galaxy'): void {
    viewMode = m;
  },
  galaxy: galaxyInput,
};
(window as unknown as { __engine: typeof api }).__engine = api;

window.addEventListener('keydown', (e) => {
  const focusKeys: Record<string, BodyId> = {
    e: 'sol:earth', m: 'sol:earth:moon', s: 'sol:sun', j: 'sol:jupiter', n: 'sol:neptune', a: 'sol:mars', t: 'sol:saturn', v: 'sol:venus', c: 'sol:mercury', u: 'sol:uranus',
  };
  if (e.key === '1') host.zoomToLevel('planet');
  else if (e.key === '2') host.zoomToLevel('system');
  else if (e.key === ' ') state.simRate = state.simRate > 0 ? 0 : (num('rate') ?? 1) || 1;
  else if (e.key === 'g') viewMode = viewMode === 'galaxy' ? 'system' : 'galaxy';
  else if (e.key === 'q') api.setQuality(QUALITIES[(QUALITIES.indexOf(quality) + 1) % QUALITIES.length]);
  else if (focusKeys[e.key]) host.focus(focusKeys[e.key]);
});

if (params.get('manual') !== '1') loop(true);

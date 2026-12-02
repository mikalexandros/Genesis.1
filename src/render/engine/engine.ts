/**
 * The render engine: composes the frame pipeline, the camera rig, the visual clock and the scene
 * manager behind the public `RenderHost` contract.
 */
import type { BodyId, KnowledgeLevel, SystemDescriptor, SystemId } from '@/sim/types';
import type {
  CameraState,
  FrameInput,
  GalaxyLabelAnchor,
  LabelAnchor,
  MapOverlay,
  MapPointerEvent,
  MapTerritoryKey,
  QualityLevel,
  QualityPreference,
  RenderHost,
  RenderQualityInfo,
  RendererOptions,
  RenderStats,
  ViewInfo,
  ViewLevel,
} from '../api';
import * as THREE from 'three';
import { dirToLatLon } from '@/core/geo';
import { LOCAL_KM_PER_UNIT, type RenderContext } from '../internal';
import { MapLayer } from '../planet/mapLayer';
import { bodyRotation } from '../planet/orientation';
import { CameraRig } from './camera';
import {
  type ClockLimits,
  FASTEST_ORBIT_SECONDS,
  FOCUS_YEAR_SECONDS,
  LOCKED_FOCUS_ORBIT_SECONDS,
  VisualClock,
} from './clock';
import { Controls } from './controls';
import { pickBody, resetLabels, updateLabels } from './labels';
import { GalaxyMode } from './galaxyMode';
import { type FrameCounters, FramePipeline, ScaledPass } from './pipeline';
import { type DeviceProbe, type QualitySettings, isHardwareGpu, lowerQuality, noteGpuReset, postFxOf, recentGpuReset, resolvePreference, resolveQuality } from './quality';
import { type EngineFactories, type SceneDescription, SceneManager } from './scene';
import { SystemModel } from './system-model';
import { clamp, expStep } from './vec';

export interface EngineOptions extends RendererOptions {
  /** Base URL of static assets, ending with '/'. Defaults to the application's base URL. */
  assetBase?: string;
  /** Overrides on top of the quality table — for tools and tests. */
  qualityOverrides?: Partial<QualitySettings>;
}

/** Read-only view into the engine for tools and tests. Not part of the game-facing contract. */
export interface EngineDebug {
  /** Camera position relative to the star, km (float64). */
  cameraPositionKm(): [number, number, number];
  /** Point the camera looks at, relative to the star, km. */
  pivotKm(): [number, number, number];
  /** Camera basis vectors in the ecliptic frame. */
  cameraBasis(): { right: [number, number, number]; up: [number, number, number]; forward: [number, number, number] };
  bodyPositionKm(id: BodyId): [number, number, number] | null;
  /** Spin angle (radians) currently passed to a body's views. */
  bodyRotation(id: BodyId): number | null;
  clock(): { orbitYears: number; spinHours: number; seconds: number; orbitRate: number; spinRate: number };
  /** Vertical field of view in radians and the focal length in CSS pixels. */
  projection(): { fovY: number; focalPx: number; width: number; height: number };
  scene(): SceneDescription | null;
  skyExposure(): number;
  frame(): { pixelRatio: number; bufferWidth: number; bufferHeight: number; msaaSamples: number; hdr: boolean; contextLost: boolean };
  /** Body under a canvas position (CSS px), exactly as a click would resolve it. */
  pick(x: number, y: number): BodyId | null;
  /** The world-map layer: its body, whether the id grid is baked, and how long decode + rasterisation took. */
  map(): { bodyId: BodyId | null; ready: boolean; loading: boolean; bakeMs: number; width: number; height: number };
  /** GPU objects three currently tracks — rises and falls with view creation and disposal. */
  memory(): { geometries: number; textures: number; programs: number };
  /** Phase 7: what the 3D view shows and the galaxy camera (ly, relative to Sol). */
  mode(): 'system' | 'galaxy';
  galaxyCamera(): { target: [number, number, number]; distLy: number; yaw: number; pitch: number; transitioning: boolean };
  /**
   * Phase 8 (captures): position of a named object of the LOCAL pass (instance `index` of an InstancedMesh) relative
   * to the anchor body's centre, km, in the ecliptic frame — e.g. 'stations' to frame a station close-up.
   */
  localObjectKm(name: string, index?: number): [number, number, number] | null;
}

export interface EngineHost extends RenderHost {
  readonly debug: EngineDebug;
}

type Pending =
  | { kind: 'focus'; id: BodyId; distanceRadii?: number }
  | { kind: 'camera'; state: CameraState }
  | null;

function defaultAssetBase(): string {
  // Vite's BASE_URL is '/' in dev and './' in the production build; resolving it against the
  // document keeps asset URLs right when the built game is served from a sub-path.
  let base = '/';
  try {
    base = new URL(import.meta.env.BASE_URL || './', globalThis.document?.baseURI ?? globalThis.location?.href ?? 'http://localhost/').href;
  } catch { /* keep '/' */ }
  return base.endsWith('/') ? base : `${base}/`;
}

/** The system restricted to the bodies the player knows of (the same object when nothing is hidden). */
/**
 * Never let three.js forget a shader it has compiled. When the last material using a shader is disposed,
 * three.js deletes the program and drops the shader's id; the next identical material then gets a new id
 * and a brand-new program, so the very same GLSL is compiled again. Starting a game, a discovery or a
 * quality change rebuilds the scene and hit this for dozens of large planet shaders at once. On Windows
 * (ANGLE / Direct3D) those compiles are slow, and Empire mode, whose start rebuilds the whole system,
 * froze the GPU for a minute and crashed the tab. So the first material of each distinct shader is kept
 * (its dispose is skipped): the program and shader ids stay alive and later copies reuse them.
 */
const keptShaders = new Set<string>();
const disposeMaterial = THREE.Material.prototype.dispose;
THREE.ShaderMaterial.prototype.dispose = function dispose(this: THREE.ShaderMaterial): void {
  const key = `${this.type}\u0000${this.vertexShader}\u0000${this.fragmentShader}\u0000${JSON.stringify(this.defines ?? {})}`;
  if (!keptShaders.has(key)) {
    keptShaders.add(key);
    return;
  }
  disposeMaterial.call(this);
};

function visibleSystem(system: SystemDescriptor, knowledgeOf: (id: BodyId) => KnowledgeLevel): SystemDescriptor {
  if (system.bodies.every((b) => knowledgeOf(b.id) > 0)) return system;
  return { ...system, bodies: system.bodies.filter((b) => knowledgeOf(b.id) > 0) };
}

function sameSystem(a: SystemDescriptor, b: SystemDescriptor): boolean {
  // Descriptors may be regenerated objects; identity of the system is its id and shape.
  return a === b || (a.id === b.id && a.star.id === b.star.id && a.bodies.length === b.bodies.length);
}

/** Eye adaptation for the sky: stops down quickly next to something bright, recovers slowly in the dark. */
class SkyExposure {
  value = 1;
  private primed = false;

  update(glare: number, dt: number): number {
    const target = clamp(1 / (1 + 8 * glare), 0.2, 1);
    if (!this.primed) {
      this.primed = true;
      this.value = target;
    } else {
      this.value += (target - this.value) * expStep(dt, target < this.value ? 0.35 : 1.1);
    }
    return this.value;
  }

  /** Start from the right value instead of fading in (after a system change or a camera jump). */
  reset(): void {
    this.primed = false;
  }
}

export class Engine implements EngineHost {
  readonly canvas: HTMLCanvasElement;
  readonly debug: EngineDebug;

  private readonly factories: EngineFactories;
  private readonly pipeline: FramePipeline;
  private readonly ctx: RenderContext;
  private readonly background = new ScaledPass('background');
  private readonly systemPass = new ScaledPass('system');
  private readonly localPass = new ScaledPass('local');
  private readonly passes: readonly ScaledPass[];
  private readonly rig = new CameraRig();
  private readonly clock = new VisualClock();
  private readonly exposure = new SkyExposure();
  private readonly controls: Controls;
  private readonly labels: LabelAnchor[] = [];
  private readonly pickListeners = new Set<(id: BodyId) => void>();
  private readonly mapListeners = new Set<(e: MapPointerEvent) => void>();
  private readonly map: MapLayer;
  private readonly qMap = new THREE.Quaternion();
  private readonly vMap = new THREE.Vector3();
  /** Last pointer position reported as a hover (re-resolved every frame: the globe turns under a resting pointer). */
  private hoverPos: { x: number; y: number } | null = null;
  private hoverTerritory = -1;
  private hoverX = 0;
  private hoverY = 0;
  private qualityOverrides: Partial<QualitySettings> | undefined;
  private readonly counters: FrameCounters = { drawCalls: 0, triangles: 0 };
  private readonly abort = new AbortController();

  private model: SystemModel | null = null;
  /** The system as given by the app (all bodies); `model` holds only the bodies the player knows of. */
  private source: SystemDescriptor | null = null;
  /** Knowledge level per body of `source` at the last check (FrameInput.knowledge). */
  private readonly levels = new Map<BodyId, KnowledgeLevel>();
  private readonly knowledgeOf = (id: BodyId): KnowledgeLevel => this.levels.get(id) ?? 3;
  private scene: SceneManager | null = null;
  private pending: Pending = null;
  private quality: QualityLevel;
  private preference: QualityPreference;
  private qualityReason: string | null;
  /** Phase 7 galaxy map: its pass, view, camera and labels (galaxyMode.ts). */
  private readonly galaxy: GalaxyMode;
  private readonly galaxyPasses: readonly ScaledPass[];
  private readonly noGalaxyLabels: GalaxyLabelAnchor[] = [];
  private readonly galaxyPickListeners = new Set<(id: SystemId | null) => void>();
  private viewMode: 'system' | 'galaxy' = 'system';
  private lastGalaxyClick: { t: number; id: SystemId } | null = null;
  private probe: DeviceProbe | null = null;
  private hardwareGpu = false;
  /** Seconds the smoothed frame time has stayed too slow ('auto' steps the level down after a while). */
  private slowSeconds = 0;
  private contextLost = false;
  private viewsStale = false;
  private disposed = false;
  private lastFrameAt = 0;
  private frameMs = 0;

  constructor(factories: EngineFactories, opts: EngineOptions) {
    this.canvas = opts.canvas;
    this.factories = factories;
    let resolved = resolvePreference(opts.quality);
    this.preference = opts.quality;
    this.qualityOverrides = opts.qualityOverrides;
    this.pipeline = new FramePipeline(opts.canvas, resolveQuality(resolved.level, opts.qualityOverrides));
    // Probe the context the pipeline just made: 'auto' settles its level from it, and every level uses it to
    // give hardware GPUs sharper planet maps.
    this.probe = probeDevice(this.pipeline.renderer, opts.canvas);
    this.hardwareGpu = isHardwareGpu(this.probe);
    if (opts.quality === 'auto') resolved = resolvePreference('auto', this.probe);
    this.pipeline.setQuality(resolveQuality(resolved.level, opts.qualityOverrides, this.hardwareGpu));
    this.quality = resolved.level;
    this.qualityReason = resolved.reason;
    const assetBase = opts.assetBase ?? defaultAssetBase();
    this.map = new MapLayer(assetBase);
    this.ctx = { renderer: this.pipeline.renderer, quality: this.quality, assetBase, map: this.map, hardwareGpu: this.hardwareGpu };
    this.passes = [this.background, this.systemPass, this.localPass];
    this.localPass.enabled = false;
    this.rig.setViewport(this.pipeline.cssWidth, this.pipeline.cssHeight);
    this.galaxy = new GalaxyMode(this.ctx, factories.createGalaxyView, { seed: 0x9a1a, glare: this.currentSettings().glare });
    this.galaxyPasses = [this.background, this.galaxy.pass];

    // Input goes to the camera of the current mode.
    const drag = (): { beginDrag(): void; dragBy(dx: number, dy: number): void; endDrag(vx: number, vy: number): void; zoomBy(d: number): void } =>
      this.viewMode === 'galaxy' ? this.galaxy.camera : this.rig;
    this.controls = new Controls(opts.canvas, {
      rig: {
        beginDrag: () => drag().beginDrag(),
        dragBy: (dx, dy) => drag().dragBy(dx, dy),
        endDrag: (vx, vy) => drag().endDrag(vx, vy),
        zoomBy: (d) => drag().zoomBy(d),
      },
      pick: (x, y) => (this.viewMode === 'galaxy' ? null : this.pickAt(x, y)),
      onPick: (id) => this.emitPick(id),
      onFly: (id) => this.focus(id),
      onHover: (pos) => {
        this.hoverPos = pos;
        this.updateHover();
      },
      onClickAt: (x, y) => {
        if (this.viewMode === 'galaxy') {
          this.galaxyClick(x, y);
          return;
        }
        if (!this.map.interactive || this.mapListeners.size === 0) return;
        this.emitMap({ type: 'click', territory: this.territoryAt(x, y), x, y });
      },
    });

    // three keeps its own state consistent across a context loss; the engine's part is to stop
    // drawing while the context is gone and to rebuild every view (their baked textures are lost).
    const o = { signal: this.abort.signal };
    opts.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      // The GPU gave up under this load: remember it, and come back at the lightest level.
      noteGpuReset();
    }, o);
    opts.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.viewsStale = true;
      if (this.preference === 'auto' && this.quality !== 'low') {
        this.qualityReason = 'The graphics driver was reset: switched to low to keep the GPU load small.';
        this.applyLevel('low');
      }
    }, o);

    this.debug = this.createDebug();
  }

  /* ------------------------------------------------------------------ RenderHost */

  setQuality(pref: QualityPreference): void {
    if (this.disposed) return;
    this.preference = pref;
    if (pref === 'auto' && !this.probe) this.probe = probeDevice(this.pipeline.renderer, this.canvas);
    const resolved = resolvePreference(pref, this.probe);
    this.qualityReason = resolved.reason;
    this.slowSeconds = 0;
    this.applyLevel(resolved.level);
  }

  setToneMapping(op: 'aces' | 'agx'): void {
    if (this.disposed || (op !== 'aces' && op !== 'agx') || this.currentSettings().toneMapping === op) return;
    this.qualityOverrides = { ...this.qualityOverrides, toneMapping: op };
    // A uniform of the output stage: no target or view needs rebuilding.
    this.pipeline.setQuality(this.currentSettings());
  }

  private currentSettings(): QualitySettings {
    return resolveQuality(this.quality, this.qualityOverrides, this.hardwareGpu);
  }

  private applyLevel(q: QualityLevel): void {
    if (q === this.quality) return;
    this.quality = q;
    this.pipeline.setQuality(resolveQuality(q, this.qualityOverrides, this.hardwareGpu));
    this.ctx.quality = q;
    // Views size their bakes from the quality level at creation: recreate them on the next frame.
    this.viewsStale = true;
    this.galaxy.invalidate(this.currentSettings().glare);
    this.rig.setViewport(this.pipeline.cssWidth, this.pipeline.cssHeight);
  }

  /** 'auto' only: step one level down after frames have stayed slow for a while (never up: no oscillation). */
  private adaptQuality(dt: number): void {
    if (this.preference !== 'auto' || this.quality === 'low' || this.isBusy()) {
      this.slowSeconds = 0;
      return;
    }
    this.slowSeconds = this.frameMs > 45 ? this.slowSeconds + dt : 0;
    if (this.slowSeconds < 4) return;
    const from = this.quality;
    const to = lowerQuality(from);
    this.qualityReason = `Stepped down from ${from} to ${to}: frames took about ${Math.round(this.frameMs)} ms.`;
    this.slowSeconds = 0;
    this.applyLevel(to);
  }

  resize(): void {
    if (this.disposed) return;
    if (this.pipeline.resize()) this.rig.setViewport(this.pipeline.cssWidth, this.pipeline.cssHeight);
  }

  frame(input: FrameInput): void {
    if (this.disposed) return;
    const now = performance.now();
    if (this.lastFrameAt > 0) {
      const ms = now - this.lastFrameAt;
      // Smoothed frame interval; a long stall (tab in the background) is not a frame time.
      if (ms < 1000) this.frameMs = this.frameMs === 0 ? ms : this.frameMs + (ms - this.frameMs) * 0.08;
    }
    this.lastFrameAt = now;
    if (this.contextLost) return;

    if (!this.model || !this.source || !sameSystem(this.source, input.system)) {
      this.readKnowledge(input);
      this.source = input.system;
      this.buildSystem(visibleSystem(input.system, this.knowledgeOf));
    } else {
      const change = this.readKnowledge(input);
      if (change === 'visibility') this.rebuildVisible(visibleSystem(input.system, this.knowledgeOf));
      else if (change === 'level' || this.viewsStale) this.buildViews();
    }
    const model = this.model!;
    const scene = this.scene!;
    if (!this.pipeline.drawable) return;

    const dt = Number.isFinite(input.dtReal) ? clamp(input.dtReal, 0, 0.25) : 0;
    const rig = this.rig;
    this.adaptQuality(dt);

    // Phase 7: the galaxy map replaces the SYSTEM / LOCAL passes; the system scene stays alive for the way back.
    const galaxyInput = input.mode === 'galaxy' && input.galaxy ? input.galaxy() : null;
    if (galaxyInput) {
      if (this.viewMode !== 'galaxy') this.enterGalaxy();
      this.clock.advance(dt, input.simRate, this.clockLimits(model, input.realTime === true));
      this.galaxy.update(galaxyInput, dt, this.clock.seconds, rig);
      scene.updateSky(dt, this.clock.seconds, this.galaxy.skyFade(), rig, this.galaxy.camera.quaternion);
      this.background.enabled = this.galaxy.skyFade() > 0.002;
      this.pipeline.render(this.galaxyPasses, this.counters);
      return;
    }
    if (this.viewMode === 'galaxy') this.leaveGalaxy();

    // Visual clock → ephemeris → camera (which follows this frame's positions, so nothing lags).
    this.clock.advance(dt, input.simRate, this.clockLimits(model, input.realTime === true));
    model.update(this.clock.orbitYears);
    rig.update(dt);

    scene.update({ dtReal: dt, clock: this.clock, rig, visual: input.visual, pixelRatio: this.pipeline.pixelRatio, space: input.space });
    scene.updateSky(dt, this.clock.seconds, this.exposure.update(scene.glare(rig), dt), rig);
    updateLabels(this.labels, scene, rig);
    this.updateHover();

    this.pipeline.render(this.passes, this.counters);
  }

  focus(bodyId: BodyId, opts?: { instant?: boolean; distanceRadii?: number }): void {
    if (this.disposed) return;
    if (this.model && this.rig.focus(bodyId, opts)) {
      this.pending = null;
      if (opts?.instant) this.exposure.reset();
      return;
    }
    // No system on screen yet (or the body belongs to the one about to be shown): apply on arrival.
    this.pending = { kind: 'focus', id: bodyId, distanceRadii: opts?.distanceRadii };
  }

  zoomToLevel(level: ViewLevel): void {
    if (this.disposed) return;
    this.rig.zoomToLevel(level);
  }

  getView(): ViewInfo {
    return this.rig.viewInfo();
  }

  getCameraState(): CameraState | null {
    if (this.pending?.kind === 'camera') return { ...this.pending.state };
    return this.rig.getState();
  }

  setCameraState(s: CameraState): void {
    if (this.disposed) return;
    if (this.model && this.rig.setState(s)) {
      this.pending = null;
      this.exposure.reset();
      return;
    }
    this.pending = { kind: 'camera', state: { ...s } };
  }

  qualityInfo(): RenderQualityInfo {
    return { preference: this.preference, level: this.quality, postFx: postFxOf(this.currentSettings(), this.pipeline.exposure), reason: this.qualityReason };
  }

  /* ---- Phase 7 galaxy map ---- */
  getGalaxyLabels(): readonly GalaxyLabelAnchor[] {
    return this.viewMode === 'galaxy' ? this.galaxy.labels : this.noGalaxyLabels;
  }

  galaxySystemAt(x: number, y: number): SystemId | null {
    return this.viewMode === 'galaxy' ? this.galaxy.systemAt(x, y) : null;
  }

  onGalaxyPick(cb: (systemId: SystemId | null) => void): () => void {
    this.galaxyPickListeners.add(cb);
    return () => {
      this.galaxyPickListeners.delete(cb);
    };
  }

  focusGalaxy(systemId: SystemId, opts?: { instant?: boolean; radiusLy?: number }): void {
    if (this.disposed) return;
    this.galaxy.focus(systemId, opts);
  }

  private enterGalaxy(): void {
    this.viewMode = 'galaxy';
    // Body labels and the map hover belong to the system view.
    for (const a of this.labels) a.visible = false;
    this.hoverPos = null;
    this.updateHover();
  }

  private leaveGalaxy(): void {
    this.viewMode = 'system';
    this.lastGalaxyClick = null;
    // The sky goes back to the system frame on this frame's updateSky; the system camera was never touched.
    this.exposure.reset();
  }

  /** Click on the galaxy map: report the system (or null); a second click on the same one flies to it. */
  private galaxyClick(x: number, y: number): void {
    const id = this.galaxy.systemAt(x, y);
    const now = performance.now();
    const last = this.lastGalaxyClick;
    if (id && last && last.id === id && now - last.t < 400) {
      this.lastGalaxyClick = null;
      this.galaxy.focus(id, {});
    } else {
      this.lastGalaxyClick = id ? { t: now, id } : null;
    }
    for (const cb of [...this.galaxyPickListeners]) {
      try {
        cb(id);
      } catch (err) {
        console.error('[genesis/render] galaxy pick listener failed', err);
      }
    }
  }

  getLabels(): readonly LabelAnchor[] {
    return this.labels;
  }

  onPick(cb: (bodyId: BodyId) => void): () => void {
    this.pickListeners.add(cb);
    return () => {
      this.pickListeners.delete(cb);
    };
  }

  setMap(bodyId: BodyId | null, territories: readonly MapTerritoryKey[]): void {
    if (this.disposed) return;
    // A hero view decides at creation whether it carries the map: rebuild when the map moves to another body.
    if (this.map.setTerritories(bodyId, territories) && this.scene) this.viewsStale = true;
  }

  setMapOverlay(overlay: MapOverlay | null): void {
    if (this.disposed) return;
    this.map.setOverlay(overlay);
    if (!this.map.interactive && this.hoverTerritory !== -1) this.updateHover();
  }

  /**
   * Territory under a canvas position: the view ray against the map body's sphere, the hit point
   * taken into the body-fixed frame (the same rotation the planet view uses), then the id grid.
   */
  territoryAt(x: number, y: number): number {
    const map = this.map;
    const scene = this.scene;
    if (!scene || !map.bodyId || !map.raster) return -1;
    const rec = scene.record(map.bodyId);
    // Only a globe that is really on screen, and nothing (a moon) in front of the pointer.
    if (!rec || rec.vz <= 0 || rec.pxRadius < 40 || pickBody(scene, this.rig, x, y) !== map.bodyId) return -1;
    const rig = this.rig;
    const dx = (x - rig.width / 2) / rig.focalPx;
    const dy = -(y - rig.height / 2) / rig.focalPx;
    const dl = Math.hypot(dx, dy, 1);
    const rx = dx / dl, ry = dy / dl, rz = 1 / dl;
    const along = rec.vx * rx + rec.vy * ry + rec.vz * rz;
    const miss2 = rec.vx * rec.vx + rec.vy * rec.vy + rec.vz * rec.vz - along * along;
    const r2 = rec.radiusKm * rec.radiusKm;
    if (along <= 0 || miss2 > r2) return -1;
    const t = along - Math.sqrt(r2 - miss2);
    // Hit point relative to the body centre: view space → ecliptic frame → body-fixed frame.
    const hx = rx * t - rec.vx, hy = ry * t - rec.vy, hz = rz * t - rec.vz;
    const R = rig.right, U = rig.up, F = rig.forward;
    this.vMap.set(R[0] * hx + U[0] * hy + F[0] * hz, R[1] * hx + U[1] * hy + F[1] * hz, R[2] * hx + U[2] * hy + F[2] * hz);
    this.vMap.applyQuaternion(bodyRotation(rec.node.desc, rec.rotation, this.qMap).invert());
    const { latDeg, lonDeg } = dirToLatLon([this.vMap.x, this.vMap.y, this.vMap.z]);
    return map.territoryAt(latDeg, lonDeg);
  }

  onMapPointer(cb: (e: MapPointerEvent) => void): () => void {
    this.mapListeners.add(cb);
    return () => {
      this.mapListeners.delete(cb);
    };
  }

  isBusy(): boolean {
    return (this.scene ? this.scene.busy : false) || this.map.loading;
  }

  stats(): RenderStats {
    return {
      fps: this.frameMs > 0 ? 1000 / this.frameMs : 0,
      frameMs: this.frameMs,
      drawCalls: this.counters.drawCalls,
      triangles: this.counters.triangles,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort();
    this.controls.dispose();
    this.scene?.dispose();
    this.scene = null;
    this.model = null;
    this.rig.setModel(null);
    resetLabels(this.labels, null);
    for (const pass of this.passes) pass.dispose();
    this.galaxy.dispose();
    this.galaxyPickListeners.clear();
    this.pickListeners.clear();
    this.mapListeners.clear();
    this.map.dispose();
    this.pipeline.dispose();
  }

  /* ------------------------------------------------------------------ internals */

  /**
   * Refresh `levels` from FrameInput.knowledge. Returns what changed: the set of drawn bodies
   * ('visibility'), only how much is shown of some ('level'), or nothing. A moon of an unknown
   * planet is unknown too (it has nowhere to be drawn).
   */
  private readKnowledge(input: FrameInput): 'visibility' | 'level' | null {
    const know = input.knowledge;
    let change: 'visibility' | 'level' | null = null;
    const fresh = this.source !== input.system && (!this.source || this.source.id !== input.system.id);
    if (fresh) this.levels.clear();
    for (const b of input.system.bodies) {
      let lv: KnowledgeLevel = 3;
      if (know) {
        const k = know(b.id);
        lv = k >= 3 ? 3 : k >= 2 ? 2 : k >= 1 ? 1 : 0;
      }
      const parent = this.levels.get(b.parentId);
      if (parent === 0) lv = 0;
      const prev = this.levels.get(b.id);
      if (prev !== lv) {
        if (prev === undefined || (prev === 0) !== (lv === 0)) change = 'visibility';
        else if (change === null) change = 'level';
        this.levels.set(b.id, lv);
      }
    }
    return change;
  }

  /** Same system, a different set of known bodies: new model and views, the camera stays where it is if it can. */
  private rebuildVisible(system: SystemDescriptor): void {
    const cam = this.rig.getState();
    this.scene?.dispose();
    this.model = new SystemModel(system);
    this.rig.setModel(this.model);
    this.scene = new SceneManager(this.ctx, this.factories, this.model, this.background, this.systemPass, this.localPass, this.knowledgeOf);
    this.viewsStale = false;
    resetLabels(this.labels, this.scene);
    if (!cam || !this.rig.setState(cam)) this.rig.zoomToLevel('system');
  }

  /** A different star system: rebuild everything and settle the camera. */
  private buildSystem(system: SystemDescriptor): void {
    this.scene?.dispose();
    this.model = new SystemModel(system);
    this.clock.reset();
    this.rig.setModel(this.model);
    this.scene = new SceneManager(this.ctx, this.factories, this.model, this.background, this.systemPass, this.localPass, this.knowledgeOf);
    this.viewsStale = false;
    resetLabels(this.labels, this.scene);
    this.exposure.reset();

    const pending = this.pending;
    this.pending = null;
    let placed = false;
    if (pending?.kind === 'focus') placed = this.rig.focus(pending.id, { instant: true, distanceRadii: pending.distanceRadii });
    else if (pending?.kind === 'camera') placed = this.rig.setState(pending.state);
    if (pending && !placed) console.warn('[genesis/render] camera request for a body that is not in this system was dropped', pending);
    // Nothing asked for: open on the whole system.
    if (!placed) this.rig.zoomToLevel('system');
  }

  /** Same system, fresh views (quality change, restored GL context). Camera and clock carry on. */
  private buildViews(): void {
    this.scene?.dispose();
    this.scene = new SceneManager(this.ctx, this.factories, this.model!, this.background, this.systemPass, this.localPass, this.knowledgeOf);
    this.viewsStale = false;
    resetLabels(this.labels, this.scene);
  }

  /**
   * Caps for the visual clock. Orbital motion is paced by the fastest orbit that matters to the
   * current view; spin by the focused body's own day.
   */
  private clockLimits(model: SystemModel, realTime: boolean): ClockLimits {
    const focus = model.body(this.rig.focusId);
    // System level: the innermost planet sets the pace.
    let orbitCap = model.innermostPeriodYears / FASTEST_ORBIT_SECONDS;
    if (focus) {
      for (const moon of focus.moons) orbitCap = Math.min(orbitCap, moon.desc.orbit.periodYears / FASTEST_ORBIT_SECONDS);
      const period = focus.desc.orbit.periodYears;
      if (period > 0) {
        const seconds = focus.parent ? (focus.tidallyLocked ? LOCKED_FOCUS_ORBIT_SECONDS : FASTEST_ORBIT_SECONDS) : FOCUS_YEAR_SECONDS;
        orbitCap = Math.min(orbitCap, period / seconds);
      }
    }
    // A locked moon turns with its orbit, so the day that sets the spin pace is its planet's.
    let ref = focus ?? model.body(this.rig.lastBody);
    if (ref && ref.tidallyLocked && ref.parent) ref = ref.parent;
    const day = ref ? Math.abs(ref.desc.rotation.periodHours) : 0;
    return { orbitCapYearsPerSec: orbitCap, spinReferenceHours: day > 0 ? day : 24, realTime };
  }

  private pickAt(x: number, y: number): BodyId | null {
    return this.scene ? pickBody(this.scene, this.rig, x, y) : null;
  }

  /** Resolve the resting pointer to a territory and report it when it changed (or moved). */
  private updateHover(): void {
    const pos = this.hoverPos;
    const territory = pos && this.map.interactive && this.viewMode === 'system' ? this.territoryAt(pos.x, pos.y) : -1;
    const px = pos?.x ?? 0, py = pos?.y ?? 0;
    if (territory === this.hoverTerritory && (territory === -1 || (px === this.hoverX && py === this.hoverY))) return;
    this.hoverTerritory = territory;
    this.hoverX = px;
    this.hoverY = py;
    this.emitMap({ type: 'hover', territory, x: pos?.x ?? 0, y: pos?.y ?? 0 });
  }

  private emitMap(e: MapPointerEvent): void {
    for (const cb of [...this.mapListeners]) {
      try {
        cb(e);
      } catch (err) {
        console.error('[genesis/render] map listener failed', err);
      }
    }
  }

  private emitPick(id: BodyId): void {
    for (const cb of [...this.pickListeners]) {
      try {
        cb(id);
      } catch (err) {
        console.error('[genesis/render] pick listener failed', err);
      }
    }
  }

  private createDebug(): EngineDebug {
    const tuple = (v: readonly number[]): [number, number, number] => [v[0], v[1], v[2]];
    return {
      cameraPositionKm: () => tuple(this.rig.posKm),
      pivotKm: () => tuple(this.rig.pivotKm),
      cameraBasis: () => ({ right: tuple(this.rig.right), up: tuple(this.rig.up), forward: tuple(this.rig.forward) }),
      bodyPositionKm: (id) => {
        const m = this.model;
        if (!m) return null;
        if (m.isStar(id)) return [0, 0, 0];
        const n = m.body(id);
        return n ? tuple(n.posKm) : null;
      },
      bodyRotation: (id) => this.scene?.record(id)?.rotation ?? null,
      clock: () => ({
        orbitYears: this.clock.orbitYears, spinHours: this.clock.spinHours, seconds: this.clock.seconds,
        orbitRate: this.clock.orbitRate, spinRate: this.clock.spinRate,
      }),
      projection: () => ({ fovY: this.rig.fovY, focalPx: this.rig.focalPx, width: this.rig.width, height: this.rig.height }),
      scene: () => this.scene?.describe() ?? null,
      skyExposure: () => this.exposure.value,
      frame: () => ({
        pixelRatio: this.pipeline.pixelRatio, bufferWidth: this.pipeline.bufferWidth, bufferHeight: this.pipeline.bufferHeight,
        msaaSamples: this.pipeline.msaaSamples, hdr: this.pipeline.hdr, contextLost: this.contextLost,
      }),
      pick: (x, y) => this.pickAt(x, y),
      map: () => ({
        bodyId: this.map.bodyId, ready: this.map.raster !== null, loading: this.map.loading, bakeMs: this.map.bakeMs,
        width: this.map.raster?.width ?? 0, height: this.map.raster?.height ?? 0,
      }),
      memory: () => {
        const info = this.pipeline.renderer.info;
        return { geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs?.length ?? 0 };
      },
      mode: () => this.viewMode,
      localObjectKm: (name, index = 0) => {
        const root = this.localPass.root;
        root.updateMatrixWorld(true);
        const o = root.getObjectByName(name);
        if (!o) return null;
        const p = new THREE.Vector3();
        const inst = o as THREE.InstancedMesh;
        if (inst.isInstancedMesh) {
          if (index >= inst.count) return null;
          const m = new THREE.Matrix4();
          inst.getMatrixAt(index, m);
          p.setFromMatrixPosition(m).applyMatrix4(inst.matrixWorld);
        } else o.getWorldPosition(p);
        const r = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld);
        p.sub(r).multiplyScalar(LOCAL_KM_PER_UNIT);
        return [p.x, p.y, p.z];
      },
      galaxyCamera: () => {
        const c = this.galaxy.camera;
        return { target: [c.target.x, c.target.y, c.target.z], distLy: c.dist, yaw: c.yaw, pitch: c.pitch, transitioning: c.transitioning };
      },
    };
  }
}

/** What 'auto' quality needs to know about the device (engine/quality.ts resolveAutoQuality). */
function probeDevice(renderer: THREE.WebGLRenderer, canvas: HTMLCanvasElement): DeviceProbe {
  const gl = renderer.getContext();
  let name = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  } catch { /* unknown GPU */ }
  const dpr = globalThis.devicePixelRatio || 1;
  let coarse = false;
  try {
    coarse = !!globalThis.matchMedia?.('(pointer: coarse)').matches;
  } catch { /* no media queries */ }
  return {
    renderer: name,
    maxTextureSize: renderer.capabilities.maxTextureSize,
    physicalPixels: Math.max(1, canvas.clientWidth) * Math.max(1, canvas.clientHeight) * dpr * dpr,
    coarsePointer: coarse,
    hardwareConcurrency: globalThis.navigator?.hardwareConcurrency ?? 4,
    recentGpuReset: recentGpuReset(),
  };
}

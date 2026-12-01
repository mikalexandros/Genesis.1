/**
 * Scene manager: owns every view of the displayed system and decides, each frame, which
 * representation of each body is drawn in which scaled-space pass.
 *
 *   SYSTEM (1 unit = 1,000,000 km)  star, orbit lines, a 'low' view of every body, marker dots
 *   LOCAL  (1 unit = 1,000 km)      'hero' view of the focused body (and, while a transition is
 *                                   settling, of the previous one), 'low' views of the anchor's
 *                                   moons and parent planet
 *
 * A body drawn in LOCAL is never also drawn in SYSTEM. Both representations are placed from the
 * same float64 camera-relative vector and lit with the same star direction and irradiance, so the
 * silhouette and terminator are identical at the moment one replaces the other.
 */
import * as THREE from 'three';
import { rotationAngle, orbitProgress } from '@/core/orbits';
import type { BodyId, BodyVisualState, KnowledgeLevel, SpaceVisualState } from '@/sim/types';
import {
  LOCAL_KM_PER_UNIT,
  SYSTEM_KM_PER_UNIT,
  type OrbitView,
  type OrbitViewFactory,
  type PlanetDetail,
  type PlanetFrame,
  type PlanetView,
  type PlanetViewFactory,
  type RenderContext,
  type SkyView,
  type SkyViewFactory,
  type SpaceTrafficFrame,
  type SpaceTrafficView,
  type SpaceTrafficViewFactory,
  type GalaxyViewFactory,
  type StarView,
  type StarViewFactory,
} from '../internal';
import type { CameraRig } from './camera';
import type { VisualClock } from './clock';
import { MarkerLayer } from './markers';
import type { ScaledPass } from './pipeline';
import { type BodyNode, HOURS_PER_YEAR, type SystemModel } from './system-model';

import { classTint } from './tint';
import { starColor } from '../space/star/starView';
import { STAR_DIMMING, StarSwarm, type StellarMegastructure } from '../space/star/swarm';
import { type Vec3, smoothstep, vec3 } from './vec';

/** Marker colour of a body whose class is not known yet. */
const UNKNOWN_TINT: [number, number, number] = [0.55, 0.55, 0.55];

export interface EngineFactories {
  createPlanetView: PlanetViewFactory;
  createSkyView: SkyViewFactory;
  createStarView: StarViewFactory;
  createOrbitView: OrbitViewFactory;
  /** Phase 6 craft / transfer arcs; absent (stand-in tools) = no traffic drawn. */
  createSpaceTrafficView?: SpaceTrafficViewFactory;
  /** Phase 7 galaxy map (FrameInput.mode 'galaxy'); absent = the galaxy mode draws only the sky. */
  createGalaxyView?: GalaxyViewFactory;
}

/** Bodies with an apparent radius below this (CSS px) are not drawn as spheres at all. */
const SPHERE_MIN_PX = 0.6;
/** Marker dots fade in between these apparent radii (CSS px): fully on below the first. */
const MARKER_FULL_PX = 2.0;
const MARKER_GONE_PX = 3.2;
/** A previous hero is released once it is this small, off screen, hidden — or after this long. */
const UNOBTRUSIVE_PX = 8;
const LINGER_MAX_SECONDS = 8;
/** A replacement view takes over when it is ready, or after this long regardless. */
const SWAP_TIMEOUT_SECONDS = 2.5;

/** Geometry of one body (or the star) relative to the camera this frame. */
export interface Projected {
  readonly id: BodyId;
  readonly radiusKm: number;
  /** Camera-relative position, km. */
  readonly rel: Vec3;
  dist: number;
  /** View space, km: x right, y up, z forward (positive = in front of the camera). */
  vx: number;
  vy: number;
  vz: number;
  /** CSS pixels from the canvas top-left; meaningful only when vz > 0. */
  sx: number;
  sy: number;
  /** Apparent radius, CSS pixels. */
  pxRadius: number;
  /** Bounding sphere touches the view frustum. */
  inView: boolean;
  /** Centre hidden behind another body. */
  occluded: boolean;
}

interface Slot {
  view: PlanetView;
  /** Positioned by the engine; the view's own object is its only child and is never touched. */
  holder: THREE.Group;
  kmPerUnit: number;
  detail: PlanetDetail;
  /** Each slot gets its own frame object: a view may keep references between calls. */
  frame: PlanetFrame;
  failed: boolean;
}

export interface BodyRecord extends Projected {
  readonly node: BodyNode;
  readonly tint: readonly [number, number, number];
  /** 'low' view in the SYSTEM pass; always alive. */
  system: Slot;
  /** View in the LOCAL pass, if the body currently lives there. */
  local: Slot | null;
  localKind: PlanetDetail | null;
  /** Replacement for `local` of the other detail level, warming up out of sight. */
  next: { slot: Slot; kind: PlanetDetail; waited: number } | null;
  orbit: { view: OrbitView; holder: THREE.Group; failed: boolean; opacity: number } | null;
  /** Unit vector toward the star and relative irradiance at the body. */
  readonly sunDir: Vec3;
  irradiance: number;
  rotation: number;
  /** Lit fraction of the disc as seen from the camera, 0..1. */
  litFraction: number;
  /** 0..1 strength of the marker dot this frame. */
  markerAlpha: number;
  /** Screen distance to the parent (the star for planets), CSS px; Infinity when either is behind the camera. */
  parentSeparationPx: number;
  sphereVisible: boolean;
  visualFrame: number;
  visual: BodyVisualState | null;
}

export interface StarRecord extends Projected {
  view: StarView;
  holder: THREE.Group;
  failed: boolean;
  markerAlpha: number;
  readonly cameraPos: THREE.Vector3;
}

export interface SceneFrameInput {
  dtReal: number;
  clock: VisualClock;
  rig: CameraRig;
  visual: (bodyId: BodyId) => BodyVisualState;
  pixelRatio: number;
  /** Phase 6 FrameInput.space (the player's craft in this system). */
  space?: () => SpaceVisualState;
}

/** Frames between scans of the bodies' visual state for a stellar megastructure. */
const SWARM_SCAN = 30;

const NULL_VIEW_OBJECT = (): THREE.Object3D => new THREE.Group();
const NO_CRAFTS: SpaceVisualState['crafts'] = [];

function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The Sun's light tint, which the Sol looks were tuned under. */
const SUN_TINT: readonly [number, number, number] = [1.0, 0.957, 0.898];
/** Share of a star's tint (relative to the Sun's) kept after the eye's white balance. */
const RESIDUAL_TINT = 0.35;

/**
 * Chromatic adaptation: under a red dwarf the eye white-balances, so ice still reads as ice and rock
 * as rock; a residual tint keeps each star's character. The Sun's light is unchanged.
 */
export function adaptedLight(c: readonly [number, number, number]): [number, number, number] {
  const out = SUN_TINT.map((s, i) => s * (1 + RESIDUAL_TINT * (c[i]! / s - 1))) as [number, number, number];
  const m = Math.max(out[0], out[1], out[2], 1e-3);
  return [out[0] / m, out[1] / m, out[2] / m];
}

/**
 * Irradiance a planet view is lit with: an eye adapting to the world in view. Physical irradiance
 * spans 1e-3 (Neptune) to ~100 (worlds hugging a hot star); lit linearly, the outer worlds are black
 * discs and the inner ones white. Below Earth's level it is compressed (∝ I^0.3, floor 0.3), above it
 * rolls off softly toward 1.6, so surface detail survives at both ends while dim worlds still read
 * as dimmer and hot ones as brighter.
 */
export function displayIrradiance(irradiance: number): number {
  const i = Math.max(0, irradiance);
  if (i <= 1) return Math.max(0.3, Math.pow(i, 0.3));
  return 1 + 0.6 * (1 - Math.exp(-(i - 1) / 1.2));
}

export class SceneManager {
  readonly bodies: BodyRecord[] = [];
  readonly star: StarRecord;
  /** Body at the LOCAL origin, or null while nothing is drawn in LOCAL. */
  anchor: BodyRecord | null = null;

  private readonly byId = new Map<BodyId, BodyRecord>();
  private sky: SkyView | null = null;
  private skyHolder = new THREE.Group();
  private skyBoundsAge = Infinity;
  private skyNear = 0.01;
  private skyFar = 1000;
  private readonly systemMarkers: MarkerLayer;
  private readonly localMarkers: MarkerLayer;
  private readonly sunColor = new THREE.Color();
  /** Light the planet views are shaded with: the star's colour, partly white-balanced (adaptedLight). */
  private readonly lightColor = new THREE.Color();
  private readonly quaternion = new THREE.Quaternion();
  private readonly basis = new THREE.Matrix4();

  /** Body holding hero detail because it is focused / because it was focused just before. */
  private heroFocus: BodyRecord | null = null;
  private heroPrev: BodyRecord | null = null;
  private lingerSeconds = 0;
  private lastFocusId: BodyId | null = null;
  private frameNo = 0;
  private warmCursor = 0;
  private readonly anchorPos = vec3();
  private readonly tmp = vec3();
  private errorsLogged = 0;
  /** Phase 5 stellar megastructure (from the bodies' visual state), rescanned every SWARM_SCAN frames. */
  private swarm: StarSwarm | null = null;
  private swarmCarrier: BodyId | null = null;
  private starDimming = 0;
  /** Phase 6 the player's craft (SYSTEM pass, rebuilt with the scene). */
  private traffic: SpaceTrafficView | null = null;
  private readonly trafficFrame: SpaceTrafficFrame;
  private readonly trafficPos = new THREE.Vector3();
  private readonly trafficCam = new THREE.Vector3();

  constructor(
    private readonly ctx: RenderContext,
    private readonly factories: EngineFactories,
    readonly model: SystemModel,
    private readonly background: ScaledPass,
    private readonly systemPass: ScaledPass,
    private readonly localPass: ScaledPass,
    /** What the player knows of each body (FrameInput.knowledge); level-0 bodies are not in `model`. */
    private readonly knowledgeOf: (id: BodyId) => KnowledgeLevel = () => 3,
  ) {
    const star = model.star;
    this.sunColor.setRGB(...starColor(star));
    this.lightColor.setRGB(...adaptedLight(starColor(star)));

    // Sky
    this.skyHolder.name = 'sky';
    background.root.add(this.skyHolder);
    try {
      this.sky = factories.createSkyView(ctx, { seed: hashString(model.system.id), galacticPositionLy: model.system.positionLy });
      this.skyHolder.add(this.sky.object);
    } catch (err) {
      this.report('sky view', err);
    }

    // Star
    const starHolder = new THREE.Group();
    starHolder.name = star.id;
    let starView: StarView;
    let starFailed = false;
    try {
      starView = factories.createStarView(ctx, star, { kmPerUnit: SYSTEM_KM_PER_UNIT });
    } catch (err) {
      this.report('star view', err);
      starFailed = true;
      starView = { object: NULL_VIEW_OBJECT(), update: () => {}, dispose: () => {} };
    }
    starHolder.add(starView.object);
    systemPass.root.add(starHolder);
    this.star = {
      id: star.id, radiusKm: star.radiusKm, rel: vec3(), dist: 1, vx: 0, vy: 0, vz: 1, sx: 0, sy: 0, pxRadius: 0,
      inView: true, occluded: false, view: starView, holder: starHolder, failed: starFailed, markerAlpha: 0,
      cameraPos: new THREE.Vector3(),
    };

    // Phase 6: the player's craft (SYSTEM pass, star-relative like everything in it).
    this.trafficFrame = {
      dtReal: 0, time: 0, crafts: [], kmPerUnit: SYSTEM_KM_PER_UNIT, cameraPosKm: this.trafficCam,
      bodyPositionKm: (id) => {
        // One shared vector: callers copy it before asking for another body.
        if (id === model.star.id) return this.trafficPos.set(0, 0, 0);
        const rec = this.byId.get(id);
        if (!rec) return null;
        const p = rec.node.posKm;
        return this.trafficPos.set(p[0], p[1], p[2]);
      },
    };
    if (factories.createSpaceTrafficView) {
      try {
        this.traffic = factories.createSpaceTrafficView(ctx, model.system);
        systemPass.root.add(this.traffic.object);
      } catch (err) {
        this.report('space traffic view', err);
      }
    }

    // Bodies: a low view in the SYSTEM pass and an orbit line each.
    for (const node of model.bodies) {
      const rec: BodyRecord = {
        id: node.desc.id, radiusKm: node.desc.radiusKm, rel: vec3(), dist: 1, vx: 0, vy: 0, vz: 1, sx: 0, sy: 0,
        pxRadius: 0, inView: false, occluded: false,
        node, tint: this.knowledgeOf(node.desc.id) >= 2 ? classTint(node.desc) : UNKNOWN_TINT,
        system: this.makeSlot(node, 'low', SYSTEM_KM_PER_UNIT, systemPass.root),
        local: null, localKind: null, next: null, orbit: null,
        sunDir: vec3(1, 0, 0), irradiance: 1, rotation: 0, litFraction: 0.5, markerAlpha: 0,
        parentSeparationPx: Infinity, sphereVisible: false, visualFrame: -1, visual: null,
      };
      try {
        const view = factories.createOrbitView(ctx, model.system, node.desc, { kmPerUnit: SYSTEM_KM_PER_UNIT, knowledge: this.knowledgeOf(node.desc.id) });
        const holder = new THREE.Group();
        holder.name = `${node.desc.id}:orbit`;
        holder.add(view.object);
        systemPass.root.add(holder);
        rec.orbit = { view, holder, failed: false, opacity: 0 };
      } catch (err) {
        this.report(`orbit view of ${node.desc.id}`, err);
      }
      this.bodies.push(rec);
      this.byId.set(rec.id, rec);
    }

    // Marker layers hold camera-relative float32 positions, so they sit outside the translated roots.
    this.systemMarkers = new MarkerLayer(this.bodies.length + 1);
    this.localMarkers = new MarkerLayer(this.bodies.length);
    systemPass.scene.add(this.systemMarkers.object);
    localPass.scene.add(this.localMarkers.object);
  }

  record(id: BodyId | null | undefined): BodyRecord | null {
    return id ? this.byId.get(id) ?? null : null;
  }

  /** True while a hero view is still baking. */
  get busy(): boolean {
    for (const r of this.bodies) {
      if (r.localKind === 'hero' && r.local && !r.local.failed && !r.local.view.ready) return true;
      if (r.next && r.next.kind === 'hero' && !r.next.slot.failed && !r.next.slot.view.ready) return true;
    }
    return false;
  }

  heroCount(): number {
    let n = 0;
    for (const r of this.bodies) {
      if (r.localKind === 'hero') n++;
      if (r.next && r.next.kind === 'hero') n++;
    }
    return n;
  }

  /* ------------------------------------------------------------------ view slots */

  private report(what: string, err: unknown): void {
    // A broken view must not take the frame loop down with it; say so, but not sixty times a second.
    if (this.errorsLogged++ < 12) console.error(`[genesis/render] ${what} failed`, err);
  }

  private makeSlot(node: BodyNode, detail: PlanetDetail, kmPerUnit: number, parent: THREE.Object3D): Slot {
    let view: PlanetView;
    let failed = false;
    try {
      view = this.factories.createPlanetView(this.ctx, node.desc, { detail, kmPerUnit, knowledge: this.knowledgeOf(node.desc.id) });
    } catch (err) {
      this.report(`${detail} planet view of ${node.desc.id}`, err);
      failed = true;
      view = { bodyId: node.desc.id, object: NULL_VIEW_OBJECT(), ready: true, update: () => {}, dispose: () => {} };
    }
    const holder = new THREE.Group();
    holder.name = `${node.desc.id}:${detail}`;
    holder.visible = false;
    holder.add(view.object);
    parent.add(holder);
    const frame: PlanetFrame = {
      dtReal: 0,
      sunDir: new THREE.Vector3(1, 0, 0),
      sunColor: this.lightColor.clone(),
      sunIntensity: 1,
      cameraPos: new THREE.Vector3(0, 0, 1),
      rotation: 0,
      time: 0,
      visual: { vegetation: 0, tempAnomalyC: 0, seaLevelM: 0, cloudiness: 1, cityLights: 0, haze: 0, molten: 0 },
    };
    return { view, holder, kmPerUnit, detail, frame, failed };
  }

  private disposeSlot(slot: Slot | null): void {
    if (!slot) return;
    slot.holder.removeFromParent();
    try {
      slot.view.dispose();
    } catch (err) {
      this.report(`dispose of planet view ${slot.view.bodyId}`, err);
    }
  }

  private updateSlot(slot: Slot, rec: BodyRecord, p: SceneFrameInput): void {
    if (slot.failed) return;
    if (rec.visualFrame !== this.frameNo) {
      rec.visualFrame = this.frameNo;
      try {
        rec.visual = p.visual(rec.id);
      } catch (err) {
        this.report(`visual state of ${rec.id}`, err);
      }
    }
    const f = slot.frame;
    const k = 1 / slot.kmPerUnit;
    f.dtReal = p.dtReal;
    f.sunDir.set(rec.sunDir[0], rec.sunDir[1], rec.sunDir[2]);
    f.sunColor.copy(this.lightColor);
    f.sunIntensity = displayIrradiance(rec.irradiance);
    f.cameraPos.set(-rec.rel[0] * k, -rec.rel[1] * k, -rec.rel[2] * k);
    f.rotation = rec.rotation;
    f.time = p.clock.seconds;
    if (rec.visual) f.visual = rec.visual;
    try {
      slot.view.update(f);
    } catch (err) {
      slot.failed = true;
      slot.holder.visible = false;
      this.report(`update of ${slot.detail} planet view ${rec.id}`, err);
    }
  }

  /* ------------------------------------------------------------------ LOCAL membership */

  /** Detail level the body should have in the LOCAL pass right now; null = it belongs in SYSTEM. */
  private wantedLocalKind(rec: BodyRecord): PlanetDetail | null {
    if (rec === this.heroFocus || rec === this.heroPrev) return 'hero';
    const a = this.anchor;
    if (!a) return null;
    // Companions of the anchor: its moons, and the planet it orbits.
    if (rec.node.parent === a.node || a.node.parent === rec.node) return 'low';
    return null;
  }

  /** "Never more than two hero views alive": retire one nobody asks for before creating another. */
  private makeRoomForHero(forRec: BodyRecord): void {
    let guard = 0;
    while (this.heroCount() >= 2 && guard++ < 4) {
      const victim = this.bodies.find(
        (r) => r !== forRec && r !== this.heroFocus && r !== this.heroPrev && (r.localKind === 'hero' || r.next?.kind === 'hero'),
      );
      if (!victim) return;
      if (victim.next?.kind === 'hero') {
        this.disposeSlot(victim.next.slot);
        victim.next = null;
        continue;
      }
      this.disposeSlot(victim.local);
      victim.local = null;
      victim.localKind = null;
      if (victim.next) {
        // Its low replacement was already warming up: use it now.
        victim.local = victim.next.slot;
        victim.localKind = victim.next.kind;
        victim.next = null;
      }
    }
  }

  private updateLocalSet(p: SceneFrameInput): void {
    const rig = p.rig;
    const focusRec = this.record(rig.focusId);

    if (rig.focusId !== this.lastFocusId) {
      const leaving = this.record(this.lastFocusId);
      this.lastFocusId = rig.focusId;
      // The body just left keeps its hero view until the transition has settled.
      if (leaving && leaving !== focusRec) this.heroPrev = leaving;
      if (this.heroPrev === focusRec) this.heroPrev = null;
      this.heroFocus = focusRec;
      this.lingerSeconds = 0;
    }

    const prev = this.heroPrev;
    if (prev && !rig.transitioning) {
      this.lingerSeconds += p.dtReal;
      const unobtrusive = prev.pxRadius < UNOBTRUSIVE_PX || !prev.inView || prev.occluded || prev.vz <= 0;
      if (unobtrusive || this.lingerSeconds > LINGER_MAX_SECONDS) this.heroPrev = null;
    }

    // LOCAL origin: whichever hero body the camera is nearest to (with hysteresis, so it flips once, mid-flight).
    const a = this.heroFocus;
    const b = this.heroPrev;
    let anchor = this.anchor;
    if (anchor !== a && anchor !== b) anchor = null;
    for (const cand of [a, b]) {
      if (!cand || cand === anchor) continue;
      if (!anchor || cand.dist < anchor.dist * 0.9) anchor = cand;
    }
    this.anchor = anchor;

    for (const rec of this.bodies) {
      const want = this.wantedLocalKind(rec);
      if (rec.localKind === want) {
        if (rec.next) {
          this.disposeSlot(rec.next.slot);
          rec.next = null;
        }
        continue;
      }
      if (want === null) {
        this.disposeSlot(rec.local);
        if (rec.next) this.disposeSlot(rec.next.slot);
        rec.local = null;
        rec.localKind = null;
        rec.next = null;
        continue;
      }
      if (!rec.local) {
        // Not in LOCAL yet (a far body, or the very first frame): nothing to hand over from.
        if (want === 'hero') this.makeRoomForHero(rec);
        rec.local = this.makeSlot(rec.node, want, LOCAL_KM_PER_UNIT, this.localPass.root);
        rec.localKind = want;
        continue;
      }
      // Changing detail level in place: let the replacement bake out of sight, then swap.
      if (!rec.next || rec.next.kind !== want) {
        if (rec.next) this.disposeSlot(rec.next.slot);
        if (want === 'hero') this.makeRoomForHero(rec);
        rec.next = { slot: this.makeSlot(rec.node, want, LOCAL_KM_PER_UNIT, this.localPass.root), kind: want, waited: 0 };
      }
      rec.next.waited += p.dtReal;
      if (rec.next.slot.view.ready || rec.next.slot.failed || rec.next.waited > SWAP_TIMEOUT_SECONDS) {
        this.disposeSlot(rec.local);
        rec.local = rec.next.slot;
        rec.localKind = rec.next.kind;
        rec.next = null;
      }
    }
  }

  /* ------------------------------------------------------------------ per-frame update */

  private project(t: Projected, pos: Vec3 | null, boundRadiusKm: number, rig: CameraRig): void {
    const rel = t.rel;
    rel[0] = (pos ? pos[0] : 0) - rig.posKm[0];
    rel[1] = (pos ? pos[1] : 0) - rig.posKm[1];
    rel[2] = (pos ? pos[2] : 0) - rig.posKm[2];
    const dist = Math.hypot(rel[0], rel[1], rel[2]);
    t.dist = dist;
    const r = rig.right, u = rig.up, f = rig.forward;
    t.vx = rel[0] * r[0] + rel[1] * r[1] + rel[2] * r[2];
    t.vy = rel[0] * u[0] + rel[1] * u[1] + rel[2] * u[2];
    t.vz = rel[0] * f[0] + rel[1] * f[1] + rel[2] * f[2];
    const focal = rig.focalPx;
    if (t.vz > 0) {
      t.sx = rig.width / 2 + (focal * t.vx) / t.vz;
      t.sy = rig.height / 2 - (focal * t.vy) / t.vz;
    }
    const R = t.radiusKm;
    t.pxRadius = dist > R ? (focal * R) / Math.sqrt(dist * dist - R * R) : 1e9;
    // Cone test against the frustum's bounding cone (half diagonal), padded by the body's angular size.
    if (dist <= boundRadiusKm) {
      t.inView = true;
    } else {
      const tanV = rig.tanHalfFovY;
      const halfDiag = Math.atan(tanV * Math.hypot(1, rig.aspect));
      const angle = Math.acos(Math.max(-1, Math.min(1, t.vz / dist)));
      t.inView = angle <= halfDiag + Math.asin(boundRadiusKm / dist);
    }
    t.occluded = false;
  }

  update(p: SceneFrameInput): void {
    const rig = p.rig;
    const m = this.model;
    const clock = p.clock;
    this.frameNo++;

    /* 1 — where everything is, relative to the camera (float64) */
    this.project(this.star, null, m.star.radiusKm * 1.2, rig);
    for (const rec of this.bodies) {
      const node = rec.node;
      this.project(rec, node.posKm, node.boundRadiusKm, rig);
      const d = Math.hypot(node.posKm[0], node.posKm[1], node.posKm[2]) || 1;
      rec.sunDir[0] = -node.posKm[0] / d; rec.sunDir[1] = -node.posKm[1] / d; rec.sunDir[2] = -node.posKm[2] / d;
      rec.irradiance = m.irradiance(d);
      // Tidally locked bodies turn with their orbit, so they keep facing their parent; the rest share the calm spin clock.
      rec.rotation = rotationAngle(
        node.desc.rotation.periodHours,
        node.tidallyLocked ? clock.orbitYears * HOURS_PER_YEAR : clock.spinHours,
      );
      // cos(phase) = sunDir · (direction from the body to the camera)
      const cosPhase = -(rec.sunDir[0] * rec.rel[0] + rec.sunDir[1] * rec.rel[1] + rec.sunDir[2] * rec.rel[2]) / (rec.dist || 1);
      rec.litFraction = 0.5 * (1 + cosPhase);
    }
    this.computeOcclusion();

    /* 2 — which bodies live in the LOCAL pass */
    this.updateLocalSet(p);
    const anchor = this.anchor;
    // With nothing in LOCAL the origin is irrelevant; park it on the camera.
    const origin = anchor ? anchor.node.posKm : rig.posKm;
    this.anchorPos[0] = origin[0]; this.anchorPos[1] = origin[1]; this.anchorPos[2] = origin[2];
    const ax = this.anchorPos[0], ay = this.anchorPos[1], az = this.anchorPos[2];

    /* 3 — cameras: one orientation for all passes */
    const cr = rig.right, cu = rig.up, cf = rig.forward;
    // Columns: right, up, back (a three.js camera looks down its −Z axis).
    this.basis.set(
      cr[0], cu[0], -cf[0], 0,
      cr[1], cu[1], -cf[1], 0,
      cr[2], cu[2], -cf[2], 0,
      0, 0, 0, 1,
    );
    this.quaternion.setFromRotationMatrix(this.basis);

    const sysK = 1 / SYSTEM_KM_PER_UNIT;
    const locK = 1 / LOCAL_KM_PER_UNIT;
    // SYSTEM is camera-relative: its root is placed so the camera sits at the origin.
    this.systemPass.root.position.set(-rig.posKm[0] * sysK, -rig.posKm[1] * sysK, -rig.posKm[2] * sysK);
    this.systemPass.camera.position.set(0, 0, 0);
    this.background.camera.position.set(0, 0, 0);
    // LOCAL has the anchor body at its origin.
    this.localPass.camera.position.set((rig.posKm[0] - ax) * locK, (rig.posKm[1] - ay) * locK, (rig.posKm[2] - az) * locK);

    /* 4 — place and update views */
    let localSpheres = false;
    let localNear = Infinity;
    let localFar = 0;
    let systemNear = Infinity;
    let nearestCentre = this.star.dist;

    for (const rec of this.bodies) {
      const node = rec.node;
      const big = rec.pxRadius >= SPHERE_MIN_PX && rec.inView;
      rec.sphereVisible = big;
      nearestCentre = Math.min(nearestCentre, rec.dist);
      const sys = rec.system;
      sys.holder.position.set(node.posKm[0] * sysK, node.posKm[1] * sysK, node.posKm[2] * sysK);

      if (rec.local) {
        sys.holder.visible = false;
        const loc = rec.local;
        loc.holder.position.set((node.posKm[0] - ax) * locK, (node.posKm[1] - ay) * locK, (node.posKm[2] - az) * locK);
        loc.holder.visible = big && !loc.failed;
        if (loc.holder.visible) {
          this.updateSlot(loc, rec, p);
          localSpheres = true;
          localNear = Math.min(localNear, Math.max(rec.dist - rec.radiusKm, 0));
          localFar = Math.max(localFar, rec.dist + node.boundRadiusKm);
        }
        if (rec.next) {
          // Out of sight, but updated so it can finish baking.
          rec.next.slot.holder.visible = false;
          this.updateSlot(rec.next.slot, rec, p);
        }
      } else {
        sys.holder.visible = big && !sys.failed;
        if (sys.holder.visible) {
          this.updateSlot(sys, rec, p);
          systemNear = Math.min(systemNear, 0.3 * Math.max(rec.dist - node.boundRadiusKm, rec.dist * 0.02));
        } else {
          systemNear = Math.min(systemNear, 0.5 * rec.dist);
        }
      }
    }

    // Views that have never been on screen may still need update() calls to finish preparing: one per frame.
    for (let i = 0; i < this.bodies.length; i++) {
      const rec = this.bodies[(this.warmCursor + i) % this.bodies.length];
      const sys = rec.system;
      if (!sys.holder.visible && !sys.failed && !sys.view.ready) {
        this.updateSlot(sys, rec, p);
        this.warmCursor = (this.warmCursor + i + 1) % this.bodies.length;
        break;
      }
    }

    /* 5 — star (and a megastructure around it) */
    const star = this.star;
    star.cameraPos.set(rig.posKm[0] * sysK, rig.posKm[1] * sysK, rig.posKm[2] * sysK);
    if ((this.frameNo - 1) % SWARM_SCAN === 0) this.scanMegastructure(p);
    if (this.swarm) this.swarm.update({ dtReal: p.dtReal, time: clock.seconds, cameraPos: star.cameraPos, pixelRatio: p.pixelRatio });
    if (!star.failed) {
      try {
        star.view.update({ dtReal: p.dtReal, time: clock.seconds, cameraPos: star.cameraPos, dimming: this.starDimming });
      } catch (err) {
        star.failed = true;
        star.holder.visible = false;
        this.report('update of star view', err);
      }
    }
    systemNear = Math.min(systemNear, 0.05 * Math.max(star.dist - star.radiusKm, star.radiusKm * 0.01));

    /* 6 — orbit lines */
    systemNear = Math.min(systemNear, this.updateOrbits(rig, clock));

    /* 6b — the player's craft */
    if (this.traffic) this.updateTraffic(p);

    /* 7 — marker dots */
    this.updateMarkers(p, ax, ay, az);

    /* 8 — depth ranges, each pass fitted to what it actually draws */
    const aspect = rig.aspect;
    const fovDeg = (rig.fovY * 180) / Math.PI;

    const systemFarKm = (star.dist + m.outerOrbitKm * 1.5) * 1.2;
    const systemNearKm = Math.min(Math.max(systemNear, nearestCentre * 0.01, systemFarKm * 1e-8), systemFarKm * 0.1);
    this.systemPass.setCamera(this.quaternion, fovDeg, aspect, systemNearKm * sysK, systemFarKm * sysK);

    const localMarkersVisible = this.localMarkers.object.visible;
    this.localPass.enabled = localSpheres || localMarkersVisible;
    if (localSpheres) {
      const farKm = localFar * 1.1;
      const nearKm = Math.min(Math.max(localNear * 0.05, farKm * 1e-7, 1e-3), farKm * 0.2);
      this.localPass.setCamera(this.quaternion, fovDeg, aspect, nearKm * locK, farKm * locK);
    } else {
      // Only markers (pinned inside the depth range by their shader): any sane range will do.
      this.localPass.setCamera(this.quaternion, fovDeg, aspect, 1, 1000);
    }

  }

  private updateTraffic(p: SceneFrameInput): void {
    const t = this.trafficFrame;
    let crafts: SpaceVisualState['crafts'] = NO_CRAFTS;
    if (p.space) {
      try {
        crafts = p.space().crafts;
      } catch (err) {
        this.report('space visual state', err);
      }
    }
    t.dtReal = p.dtReal;
    t.time = p.clock.seconds;
    t.crafts = crafts;
    const c = p.rig.posKm;
    this.trafficCam.set(c[0], c[1], c[2]);
    try {
      this.traffic!.update(t);
    } catch (err) {
      this.report('update of space traffic', err);
      this.traffic!.dispose();
      this.traffic = null;
    }
  }

  /** Find the strongest stellar megastructure any body reports; (re)build or drop the swarm. */
  private scanMegastructure(p: SceneFrameInput): void {
    let kind: StellarMegastructure | null = null;
    let carrier: BodyRecord | null = null;
    for (const rec of this.bodies) {
      let m: BodyVisualState['megastructure'];
      try {
        m = (rec.visualFrame === this.frameNo && rec.visual ? rec.visual : p.visual(rec.id)).megastructure;
      } catch {
        continue;
      }
      if (m === 'dyson-swarm' || (m === 'statite-swarm' && kind !== 'dyson-swarm')) {
        if (m !== kind) { kind = m; carrier = rec; }
      }
    }
    if (this.swarm && (this.swarm.kind !== kind || this.swarmCarrier !== carrier?.id)) {
      this.swarm.dispose();
      this.swarm = null;
      this.swarmCarrier = null;
    }
    this.starDimming = kind ? STAR_DIMMING[kind] : 0;
    if (kind && carrier && !this.swarm) {
      let node = carrier.node;
      while (node.parent) node = node.parent;
      const radius = Math.max(node.desc.orbit.semiMajorAxisKm * 0.45, this.model.star.radiusKm * 12) / SYSTEM_KM_PER_UNIT;
      try {
        this.swarm = new StarSwarm(kind, radius, starColor(this.model.star), hashString(carrier.id));
        this.swarmCarrier = carrier.id;
        this.star.holder.add(this.swarm.object);
      } catch (err) {
        this.report('megastructure', err);
      }
    }
  }

  /** A body's centre is hidden when another body's sphere crosses the line of sight in front of it. */
  private computeOcclusion(): void {
    const targets: Projected[] = [this.star, ...this.bodies];
    for (const t of targets) {
      if (t.vz <= 0) continue;
      for (const o of targets) {
        if (o === t || o.pxRadius < 1.5 || o.dist >= t.dist) continue;
        // Distance along the ray to the occluder's closest approach, and the miss distance there.
        const along = (o.rel[0] * t.rel[0] + o.rel[1] * t.rel[1] + o.rel[2] * t.rel[2]) / t.dist;
        if (along <= 0) continue;
        const miss2 = o.dist * o.dist - along * along;
        if (miss2 < o.radiusKm * o.radiusKm) {
          t.occluded = true;
          break;
        }
      }
    }
  }

  /** Fade and place the orbit lines. Returns the near-plane distance (km) they need. */
  private updateOrbits(rig: CameraRig, clock: VisualClock): number {
    const m = this.model;
    const sysK = 1 / SYSTEM_KM_PER_UNIT;
    let near = Infinity;

    // Planetary orbits clutter a close-up: fade them out near the star or any body the camera is visiting.
    let closeUp = smoothstep(8 * this.star.radiusKm, 30 * this.star.radiusKm, this.star.dist);
    for (const hero of [this.heroFocus, this.heroPrev]) {
      if (hero) closeUp *= smoothstep(60 * hero.radiusKm, 200 * hero.radiusKm, hero.dist);
    }

    for (const rec of this.bodies) {
      const o = rec.orbit;
      if (!o || o.failed) continue;
      const node = rec.node;
      const parentPos = node.parent ? node.parent.posKm : null;
      const px = parentPos ? parentPos[0] : 0, py = parentPos ? parentPos[1] : 0, pz = parentPos ? parentPos[2] : 0;
      const parentDist = node.parent ? this.byId.get(node.parent.desc.id)!.dist : this.star.dist;
      const a = node.desc.orbit.semiMajorAxisKm;

      // Too small on screen to read → gone. (Apparent radius of the orbit, CSS px.)
      let opacity = smoothstep(5, 14, (rig.focalPx * a) / Math.max(parentDist, a * 1e-3));
      // The line's vertices are float32 relative to the parent, so right next to its own body it
      // would visibly jitter; it is faded out before that scale is reached.
      opacity *= smoothstep(1e-3 * a, 4e-3 * a, rec.dist);
      // A line through a body seen in close-up is clutter.
      opacity *= smoothstep(25 * rec.radiusKm, 90 * rec.radiusKm, rec.dist);
      // Moon orbits appear once the view is wide enough to take them in; planetary ones leave close-ups.
      opacity *= node.parent ? smoothstep(0.35 * a, 1.0 * a, parentDist) : closeUp;

      o.opacity = opacity;
      const visible = opacity > 0.003;
      o.holder.visible = visible;
      if (!visible) continue;
      o.holder.position.set(px * sysK, py * sysK, pz * sysK);
      try {
        o.view.update({ opacity, highlight: rec.id === rig.focusId, progress: orbitProgress(node.desc.orbit, clock.orbitYears) });
      } catch (err) {
        o.failed = true;
        o.holder.visible = false;
        this.report(`update of orbit view ${rec.id}`, err);
        continue;
      }
      const t = this.tmp;
      t[0] = rig.posKm[0] - px; t[1] = rig.posKm[1] - py; t[2] = rig.posKm[2] - pz;
      near = Math.min(near, 0.3 * m.distanceToOrbit(node, t));
    }
    return near;
  }

  private updateMarkers(p: SceneFrameInput, ax: number, ay: number, az: number): void {
    const rig = p.rig;
    const sysK = 1 / SYSTEM_KM_PER_UNIT;
    const locK = 1 / LOCAL_KM_PER_UNIT;
    const star = this.star;

    const sizeFade = (px: number): number => 1 - smoothstep(MARKER_FULL_PX, MARKER_GONE_PX, px);

    // Star: when even its disc is tiny, a bright dot (HDR, so it blooms) keeps the system's centre visible.
    star.markerAlpha = star.vz > 0 ? sizeFade(star.pxRadius) : 0;
    const starSlot = this.bodies.length;
    if (star.markerAlpha > 0.003) {
      const c = this.sunColor;
      this.systemMarkers.set(starSlot, star.rel[0] * sysK, star.rel[1] * sysK, star.rel[2] * sysK, c.r * 5, c.g * 5, c.b * 5, 9, star.markerAlpha);
    } else {
      this.systemMarkers.hide(starSlot);
    }

    for (let i = 0; i < this.bodies.length; i++) {
      const rec = this.bodies[i];
      const node = rec.node;
      const parent: Projected = node.parent ? this.byId.get(node.parent.desc.id)! : star;
      rec.parentSeparationPx =
        rec.vz > 0 && parent.vz > 0 ? Math.hypot(rec.sx - parent.sx, rec.sy - parent.sy) : Infinity;

      let alpha = rec.vz > 0 ? sizeFade(rec.pxRadius) : 0;
      // A dot sitting on top of its parent's dot (or disc) only adds clutter.
      const clear = node.parent ? 9 : 6;
      alpha *= smoothstep(clear * 0.55, clear, rec.parentSeparationPx - Math.min(parent.pxRadius, 1e6));
      rec.markerAlpha = alpha;

      const focused = rec.id === rig.focusId;
      const size = (node.parent ? 5 : 6.5) + (focused ? 1.5 : 0);
      const gain = focused ? 1.9 : 1.5;
      // Lift the tint toward white a little so dark classes still read as points of light.
      const r = (rec.tint[0] * 0.75 + 0.25) * gain;
      const g = (rec.tint[1] * 0.75 + 0.25) * gain;
      const b = (rec.tint[2] * 0.75 + 0.25) * gain;

      if (alpha <= 0.003) {
        this.systemMarkers.hide(i);
        this.localMarkers.hide(i);
      } else if (rec.local) {
        // LOCAL members keep their dot in LOCAL so it depth-sorts against the hero body.
        this.systemMarkers.hide(i);
        this.localMarkers.set(i, (node.posKm[0] - ax) * locK, (node.posKm[1] - ay) * locK, (node.posKm[2] - az) * locK, r, g, b, size, alpha);
      } else {
        this.localMarkers.hide(i);
        this.systemMarkers.set(i, rec.rel[0] * sysK, rec.rel[1] * sysK, rec.rel[2] * sysK, r, g, b, size, alpha);
      }
    }
    this.systemMarkers.commit(p.pixelRatio);
    this.localMarkers.commit(p.pixelRatio);
  }

  /**
   * Update the sky with this frame's exposure (call after `update`, which sets the shared orientation).
   * Phase 7: `galactic` = camera orientation in the galactic frame (galaxy map); the sky is then turned from the
   * system's frame into the galactic one (SkyViewExtras.galFromSky) so its Milky Way lines up with the 3D disc.
   */
  updateSky(dtReal: number, time: number, exposure: number, rig: CameraRig, galactic?: THREE.Quaternion): void {
    const fovDeg = (rig.fovY * 180) / Math.PI;
    const aspect = rig.aspect;
    const sky = this.sky;
    const galFromSky = (sky as { galFromSky?: THREE.Matrix3 } | null)?.galFromSky;
    if (galactic && galFromSky) this.skyHolder.quaternion.setFromRotationMatrix(this.basis.setFromMatrix3(galFromSky));
    else this.skyHolder.quaternion.identity();
    if (sky) {
      try {
        sky.update({ dtReal, time, exposure });
      } catch (err) {
        this.report('update of sky view', err);
        this.skyHolder.visible = false;
        this.sky = null;
      }
      // Fit the depth range to whatever the sky is made of; re-measured now and then because a sky
      // may finish building itself after creation.
      this.skyBoundsAge += dtReal;
      if (this.skyBoundsAge > 1) {
        this.skyBoundsAge = 0;
        const box = new THREE.Box3().setFromObject(this.skyHolder);
        if (!box.isEmpty() && Number.isFinite(box.min.x) && Number.isFinite(box.max.x)) {
          const extent = Math.max(box.min.length(), box.max.length());
          if (extent > 0) {
            this.skyNear = extent * 0.02;
            this.skyFar = extent * 2.2;
          }
        }
      }
    }
    this.background.enabled = true;
    this.background.setCamera(galactic ?? this.quaternion, fovDeg, aspect, this.skyNear, this.skyFar);
  }

  /**
   * How much of the view is filled by bright surfaces (0 = deep space). Drives the sky exposure:
   * next to a sunlit planet or the star itself, the eye stops down and the faint sky fades.
   */
  glare(rig: CameraRig): number {
    const area = rig.width * rig.height;
    const coverage = (t: Projected): number => {
      if (t.vz <= 0 || !t.inView) return 0;
      // Disc area clipped to the screen rectangle (bounding-square approximation).
      const r = Math.min(t.pxRadius, 4 * Math.max(rig.width, rig.height));
      const w = Math.max(0, Math.min(t.sx + r, rig.width) - Math.max(t.sx - r, 0));
      const h = Math.max(0, Math.min(t.sy + r, rig.height) - Math.max(t.sy - r, 0));
      return ((Math.PI / 4) * w * h) / area;
    };
    let g = 0;
    for (const rec of this.bodies) {
      if (rec.pxRadius < 3) continue;
      // Outer planets are dim in absolute terms; views compress that range, and so does this estimate.
      const brightness = displayIrradiance(rec.irradiance);
      g += coverage(rec) * rec.litFraction * brightness;
    }
    const star = this.star;
    if (star.vz > 0 && star.inView && !star.occluded) {
      g += coverage(star) * 30 + 0.03;
    }
    return g;
  }

  /** Summary of what is drawn where — for tools and tests. */
  describe(): SceneDescription {
    return {
      anchorId: this.anchor ? this.anchor.id : null,
      heroes: this.bodies.filter((r) => r.localKind === 'hero' || r.next?.kind === 'hero').map((r) => r.id),
      local: this.bodies.filter((r) => r.local).map((r) => ({
        id: r.id, kind: r.localKind!, visible: r.local!.holder.visible, ready: r.local!.view.ready, pending: r.next ? r.next.kind : null,
      })),
      systemSpheres: this.bodies.filter((r) => r.system.holder.visible).map((r) => r.id),
      markers: this.bodies.filter((r) => r.markerAlpha > 0.003).map((r) => ({ id: r.id, alpha: r.markerAlpha, layer: r.local ? 'local' : 'system' })),
      starMarker: this.star.markerAlpha,
      orbits: this.bodies.filter((r) => r.orbit && r.orbit.opacity > 0.003).map((r) => ({ id: r.id, opacity: r.orbit!.opacity })),
      passes: [this.background, this.systemPass, this.localPass].map((pass) => ({
        name: pass.name, enabled: pass.enabled, near: pass.camera.near, far: pass.camera.far,
      })),
    };
  }

  dispose(): void {
    for (const rec of this.bodies) {
      this.disposeSlot(rec.system);
      this.disposeSlot(rec.local);
      if (rec.next) this.disposeSlot(rec.next.slot);
      rec.local = null;
      rec.next = null;
      if (rec.orbit) {
        rec.orbit.holder.removeFromParent();
        try { rec.orbit.view.dispose(); } catch (err) { this.report('dispose of orbit view', err); }
      }
    }
    this.swarm?.dispose();
    this.swarm = null;
    this.star.holder.removeFromParent();
    try { this.star.view.dispose(); } catch (err) { this.report('dispose of star view', err); }
    this.skyHolder.removeFromParent();
    if (this.sky) {
      try { this.sky.dispose(); } catch (err) { this.report('dispose of sky view', err); }
      this.sky = null;
    }
    this.systemMarkers.object.removeFromParent();
    this.localMarkers.object.removeFromParent();
    try { this.traffic?.dispose(); } catch (err) { this.report('dispose of space traffic', err); }
    this.traffic = null;
    this.systemMarkers.dispose();
    this.localMarkers.dispose();
    this.anchor = null;
    this.heroFocus = this.heroPrev = null;
  }
}

export interface SceneDescription {
  anchorId: BodyId | null;
  heroes: BodyId[];
  local: { id: BodyId; kind: PlanetDetail; visible: boolean; ready: boolean; pending: PlanetDetail | null }[];
  systemSpheres: BodyId[];
  markers: { id: BodyId; alpha: number; layer: 'local' | 'system' }[];
  starMarker: number;
  orbits: { id: BodyId; opacity: number }[];
  passes: { name: string; enabled: boolean; near: number; far: number }[];
}

/**
 * Contracts BETWEEN renderer sub-modules (engine ↔ planet ↔ space). Not used outside src/render.
 *
 * ── Scaled spaces ───────────────────────────────────────────────────────────────────────────────
 * The engine draws three passes back-to-front with one shared camera orientation and FOV,
 * clearing depth between passes:
 *
 *   1. BACKGROUND  sky (stars, Milky Way band, nebulae). Camera at the origin; only rotation matters.
 *   2. SYSTEM      1 unit = 1,000,000 km. Star, orbit lines, distant bodies. Camera-relative:
 *                  the engine places the pass root so the camera sits at the origin.
 *   3. LOCAL       1 unit = 1,000 km. The focused body at full detail plus its moons / parent.
 *                  Origin = centre of the focused body. Non-rotating (axes parallel to the ecliptic frame).
 *
 * Frame: ecliptic = XZ plane, +Y = ecliptic north (see core/orbits.ts, core/geo.ts).
 * All colours are linear; the engine tone-maps and converts to sRGB at the end of the frame.
 * Render targets are HDR (half float) — emissive values above 1 are expected for the star and bloom.
 */
import type * as THREE from 'three';
import type { BodyDescriptor, BodyId, BodyVisualState, CraftVisual, GalaxyMapView, KnowledgeLevel, StarDescriptor, SystemDescriptor, SystemId } from '@/sim/types';
import type { PostFxInfo, QualityLevel } from './api';
import type { MapLayer } from './planet/mapLayer';

export const LOCAL_KM_PER_UNIT = 1_000;
export const SYSTEM_KM_PER_UNIT = 1_000_000;

export interface RenderContext {
  renderer: THREE.WebGLRenderer;
  quality: QualityLevel;
  /** Base URL for static assets, ends with '/'. e.g. `${ctx.assetBase}assets/earth/albedo.jpg` */
  assetBase: string;
  /** World-map layer of the home world; the hero view of `map.bodyId` draws it. Absent in tools that have none. */
  map?: MapLayer;
  /** A real GPU (not software WebGL): planets bake sharper maps at every quality level. */
  hardwareGpu?: boolean;
}

/* ------------------------------------------------------------------ planets (src/render/planet) */

export type PlanetDetail = 'hero' | 'low';

export interface PlanetFrame {
  dtReal: number;
  /** Unit vector from the planet centre toward the star, in the parent (non-rotating) space. */
  sunDir: THREE.Vector3;
  /** Linear RGB star colour. */
  sunColor: THREE.Color;
  /** Relative irradiance at this body (Earth at 1 AU from the Sun = 1). */
  sunIntensity: number;
  /** Camera position relative to the planet centre, in the planet's parent space, in the SAME units as `object`. */
  cameraPos: THREE.Vector3;
  /** Spin angle about the body's axis, radians (already wrapped by the caller is NOT guaranteed). */
  rotation: number;
  /** Seconds of visual time — drives clouds, ocean shimmer, storms. Stops when the game is paused. */
  time: number;
  visual: BodyVisualState;
}

/**
 * A renderable planet or moon. `object` is centred on the body with its radius equal to
 * `radiusKm / kmPerUnit`. The implementation owns axial tilt + spin (from the descriptor and
 * `PlanetFrame.rotation`), surface, ocean, clouds, atmosphere, night lights and rings.
 */
export interface PlanetView {
  readonly bodyId: BodyId;
  readonly object: THREE.Object3D;
  /** False while textures are still baking; the view must still render something sensible. */
  readonly ready: boolean;
  update(frame: PlanetFrame): void;
  dispose(): void;
}

export interface PlanetViewOptions {
  detail: PlanetDetail;
  /** Kilometres represented by one scene unit (LOCAL_KM_PER_UNIT or SYSTEM_KM_PER_UNIT). */
  kmPerUnit: number;
  /**
   * Phase 4. How much of the body may be shown (see FrameInput.knowledge for the meaning of 1..3;
   * level-0 bodies get no view at all). Omitted ⇒ 3. Fixed for the life of the view.
   */
  knowledge?: KnowledgeLevel;
}

/*
 * Phase 4. Planet looks come from the descriptor: `derivePlanetLook(body)` in planet/look.ts maps
 * `body.recipe` (SurfaceRecipe), `body.geophysics`, `body.atmosphere`, `body.surface` and the star
 * (passed by the caller as `star`) to bake + shading parameters. Signature the render builder
 * implements (the existing one-argument form stays valid; `star` defaults to a Sun-like star):
 *   derivePlanetLook(body: BodyDescriptor, star?: StarDescriptor): PlanetLook
 * Earth (`surfaceSource 'earth'`) keeps its real textures. Sol bodies may keep small hand-tuned
 * presets on top so they stay recognisable; procedural bodies must be driven by the recipe only.
 */

/*
 * Phase 5. `PlanetFrame.visual` carries the observed life / civilization state (see BodyVisualState):
 * vegetation (native biosphere, pigment from recipe.pigment), cityLights + cityLightsTint on the night
 * side, haze (alien smog), orbitalActivity (satellite glints / stations / rings), ruins (dark city grids
 * without lights). The planet view reacts to them at runtime (no re-bake). `megastructure` is drawn by
 * the engine as a separate object around the body ('orbital-ring') or the star ('statite-swarm',
 * 'dyson-swarm': a sparse shell of panels); only `visual()` decides whether one is shown.
 * Implementation: the orbital ring and orbital traffic belong to the hero planet view
 * (planet/orbitals.ts, in the body-fixed frame); stellar swarms to the SceneManager (space/star/swarm.ts,
 * in the SYSTEM pass, radius ≈ 0.45 × the carrying body's orbit) which also dims the star
 * (StarView.update `dimming`). Procedural solid worlds bake a settlement mask into map B alpha
 * (glsl/bakeEarth.ts DERIVE_B, PROC_SETTLEMENTS) that alien lights and ruins grow on.
 */

export type PlanetViewFactory = (ctx: RenderContext, body: BodyDescriptor, opts: PlanetViewOptions) => PlanetView;

/* ------------------------------------------------------------------ space (src/render/space) */

/** Background sky. `object` is drawn in the BACKGROUND pass around a camera at the origin. */
export interface SkyView {
  readonly object: THREE.Object3D;
  /** `exposure` 0..1 lets the engine dim the sky near a bright star / planet day side. */
  update(p: { dtReal: number; time: number; exposure: number }): void;
  dispose(): void;
}
/**
 * Phase 7: `galaxy` (optional) = the neighbourhood from FrameInput.galaxy, so the sky can draw the real nearby stars
 * (positions relative to the viewed system) and orient the procedural Milky Way band / core from `info.coreDirection`.
 */
export type SkyViewFactory = (ctx: RenderContext, opts: { seed: number; galacticPositionLy: [number, number, number]; galaxy?: GalaxyMapView }) => SkyView;

/** The star: photosphere + corona/glow. `object` centred on the star, radius = radiusKm / kmPerUnit. */
export interface StarView {
  readonly object: THREE.Object3D;
  /**
   * `cameraPos` relative to the star centre in the same units as `object`. Phase 5: `dimming` 0..1 is the
   * share of the star's light intercepted by a megastructure around it (absent = 0).
   */
  update(p: { dtReal: number; time: number; cameraPos: THREE.Vector3; dimming?: number }): void;
  dispose(): void;
}
export type StarViewFactory = (ctx: RenderContext, star: StarDescriptor, opts: { kmPerUnit: number }) => StarView;

/** Orbit lines for the SYSTEM pass. Lines are parented at their parent body's position by the engine. */
export interface OrbitView {
  readonly bodyId: BodyId;
  readonly object: THREE.Object3D;
  /**
   * `opacity` 0..1 (engine fades lines in/out with distance); `highlight` marks the focused/selected body;
   * `progress` 0..1 is the body's current position along the path (core/orbits.ts orbitProgress) so the
   * line can brighten at the body and fade behind it.
   */
  update(p: { opacity: number; highlight: boolean; progress: number }): void;
  dispose(): void;
}
/** `knowledge` (default 3): below 2 the body's class is unknown, so the line gets no class tint. */
export type OrbitViewFactory = (ctx: RenderContext, system: SystemDescriptor, body: BodyDescriptor, opts: { kmPerUnit: number; knowledge?: KnowledgeLevel }) => OrbitView;

/* ------------------------------------------------------------------ Phase 6: the player's spaceflight */

/*
 * Bodies: `BodyVisualState.satellites` / `stations` (player infrastructure in orbit; hero view: extend
 * planet/orbitals.ts — a satellite swarm ~ log(units), station models; distant view: a faint sparkle) and
 * `colonyLights` / `colonyDomes` (player settlements: lights on the night side from the settlement mask
 * of procedural worlds / a hand-placed site on Sol bodies, domes as bright day-side specks when sealed).
 * Craft: one `SpaceTrafficView` per scene, owned by the SceneManager, drawn in the SYSTEM pass (plus the
 * LOCAL pass near the focus if the builder wants): transfer arcs as faint lines with a moving marker,
 * ascent plumes near the home body, interstellar probes as a streak toward `direction`.
 */

export interface SpaceTrafficFrame {
  dtReal: number;
  time: number;
  crafts: readonly CraftVisual[];
  /** Current VISUAL position of a body (or the star) relative to the star, km; null when not drawn (knowledge 0). */
  bodyPositionKm: (id: BodyId) => THREE.Vector3 | null;
  /** Camera position relative to the star, km (for size attenuation). */
  cameraPosKm: THREE.Vector3;
  /** Kilometres per unit of the pass `object` is drawn in. */
  kmPerUnit: number;
}

export interface SpaceTrafficView {
  readonly object: THREE.Object3D;
  update(frame: SpaceTrafficFrame): void;
  dispose(): void;
}
export type SpaceTrafficViewFactory = (ctx: RenderContext, system: SystemDescriptor) => SpaceTrafficView;

/* ------------------------------------------------------------------ Phase 7: galaxy map + post-processing */

/*
 * Galaxy map: one `GalaxyView` per engine (created lazily the first time FrameInput.mode is 'galaxy', kept while the
 * map revision is unchanged), drawn in its own pass in place of SYSTEM / LOCAL with a camera in light-years
 * (1 unit = 1 ly, origin = Sol). Stars: ONE Points draw over all `map.count` systems (size / brightness from absMag,
 * knowledge and flags; unknown systems dimmer), plus glare sprites for the few brightest / flagged; territory spheres
 * as additive fresnel shells; the accessibility radius as a faint shell per base; routes as lines with a moving
 * marker; event markers as expanding rings. Must stay ≤ ~10 draw calls and cheap on 'low'.
 */
export interface GalaxyViewFrame {
  dtReal: number;
  time: number;
  map: GalaxyMapView;
  selectedId: SystemId | null;
  hoveredId: SystemId | null;
  /** Camera position relative to Sol, ly. */
  cameraPosLy: THREE.Vector3;
  /** Distance from the camera to the point it orbits, ly (zoom fades); omitted ⇒ |cameraPosLy|. */
  focusDistLy?: number;
}

export interface GalaxyView {
  readonly object: THREE.Object3D;
  update(frame: GalaxyViewFrame): void;
  /** Index into map.ids of the system nearest a view ray within `maxPx` pixels, or -1. */
  pick(rayOrigin: THREE.Vector3, rayDir: THREE.Vector3, pxPerRadian: number, maxPx: number): number;
  dispose(): void;
}
/** `seed` varies the procedural Milky Way; `glare` = PostFxInfo.glare (diffraction sprites on bright systems). */
export type GalaxyViewFactory = (ctx: RenderContext, opts?: { seed?: number; glare?: boolean }) => GalaxyView;

/**
 * Post-processing per quality level (engine/quality.ts resolves it; engine/post.ts applies it). Linear HDR → bloom →
 * exposure → tone map (ACES or AgX) → sRGB, once per frame. Glare = star diffraction sprites (space/star, galaxy view).
 */
export interface PostFxSettings extends PostFxInfo {
  /** Bloom luminance threshold / strength / radius (UnrealBloomPass semantics). */
  bloomThreshold: number;
  bloomStrength: number;
  bloomRadius: number;
}

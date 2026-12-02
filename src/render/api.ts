/**
 * Public renderer contract. The app and UI use ONLY this file + `createRenderer` from `src/render/index.ts`.
 * The renderer reads simulation data and never mutates it.
 */
import type { BodyId, BodyVisualState, GalaxyMapView, KnowledgeLevel, SpaceVisualState, SystemDescriptor, SystemId, Years } from '@/sim/types';

export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';
/**
 * Phase 7: what the player chose. 'auto' lets the renderer pick a level from the device (GPU / pixel count / measured
 * frame time; software WebGL ⇒ 'low') and may step it down while frames are slow. Every level keeps the HDR pipeline
 * (tone mapping once at the end); 'low' must stay cheap enough for the e2e suites on software WebGL (bloom off or
 * quarter-size, no glare / extra passes).
 */
export type QualityPreference = QualityLevel | 'auto';

/** Phase 7: the post-processing chain actually in use (RenderHost.qualityInfo). */
export interface PostFxInfo {
  toneMapping: 'aces' | 'agx';
  /** Linear exposure multiplier before tone mapping. */
  exposure: number;
  bloom: boolean;
  /** Star glare / diffraction sprites. */
  glare: boolean;
}

export interface RenderQualityInfo {
  preference: QualityPreference;
  /** Level in use (the resolved one for 'auto'). */
  level: QualityLevel;
  postFx: PostFxInfo;
  /** One sentence: why 'auto' chose this level (null for a fixed preference). */
  reason: string | null;
}

/** Which scale the camera is currently showing. Later phases add galaxy / universe behaviour. */
export type ViewLevel = 'surface' | 'planet' | 'system' | 'galaxy' | 'universe';

export interface ViewInfo {
  level: ViewLevel;
  /** Body (or star) the camera orbits. */
  focusId: BodyId | null;
  /** Camera distance from the focus centre. */
  distanceKm: number;
  /** Height above the focus surface (≥ 0). */
  altitudeKm: number;
  /** True while a cinematic camera transition is running. */
  transitioning: boolean;
}

export interface CameraState {
  focusId: BodyId;
  distanceKm: number;
  /** Radians. */
  yaw: number;
  pitch: number;
}

/** Screen-space anchor for an HTML label, updated every frame. */
export interface LabelAnchor {
  id: BodyId;
  name: string;
  kind: 'star' | 'planet' | 'moon';
  /** CSS pixels relative to the canvas top-left. */
  x: number;
  y: number;
  /** False when behind the camera, occluded or too close to its parent to be readable. */
  visible: boolean;
  /** 0..1 suggested opacity. */
  emphasis: number;
  /** Apparent radius of the body on screen, CSS pixels. */
  screenRadius: number;
}

export interface FrameInput {
  /** Real seconds since the previous frame (already clamped). */
  dtReal: number;
  /** Simulated years per real second right now; 0 = paused. Drives *visual* motion only. */
  simRate: number;
  /**
   * True when the game runs at a human pace (Empire mode: days per second). Spin and orbits then follow
   * game time exactly (Earth turns once per game day) instead of the capped visual clock.
   */
  realTime?: boolean;
  /** Master clock (years since the Big Bang). */
  age: Years;
  /**
   * The star system currently being displayed. Any system from `sim.system()` may be passed; when its
   * id changes the engine rebuilds the scene (Phase 4: this IS how another system is shown — there is
   * no separate setSystem). A `focus()` request made for a body of the new system before or in the
   * same frame is applied on arrival; otherwise the camera opens on the whole system.
   */
  system: SystemDescriptor;
  /**
   * Dynamic appearance of a body, derived from the simulation (GameApp passes `sim.observedVisual`).
   * Cheap; may be called every frame. Phase 5: the optional fields (`cityLightsTint`, `orbitalActivity`,
   * `megastructure`, `ruins`) are already gated by what the player has observed — draw them as given,
   * on any body of any system, in addition to the `knowledge` limits below (a level < 3 body still gets
   * no surface detail, but night lights / megastructures it shows are real detections). Absent = none.
   */
  visual: (bodyId: BodyId) => BodyVisualState;
  /**
   * Phase 4. What the player knows about a body (`sim.knowledgeLevel`); omitted ⇒ 3 for every body.
   * The renderer must not show more than is known:
   *   0 — not drawn, no label, no orbit line, not pickable, not a focus target.
   *   1 — drawn as an unresolved body: correct size and orbit, neutral grey, no surface, clouds or rings.
   *   2 — atmosphere / cloud deck / overall colour and rings from the recipe; no surface features.
   *   3 — full look from the descriptor's SurfaceRecipe.
   * The value may rise during play; the engine re-creates the planet view when it changes (cheap
   * check per frame). GameApp passes 3 for the home system so Sol keeps its present look.
   */
  knowledge?: (bodyId: BodyId) => KnowledgeLevel;
  /**
   * Phase 6. The player's craft in the displayed system (`sim.spaceVisual(state, system.id)`); omitted ⇒ none.
   * Cheap; called every frame. Draw each craft as given: 'launched' = ascent from `fromBodyId`; 'in-transit'
   * along `arc` (core/orbits.ts `transferArcPosition`, `progress` 0..1) or, interstellar, leaving / arriving
   * along `direction`; 'arrived' = in orbit of / landed on `toBodyId`. The orbit clock is VISUAL (not
   * `age`), so orient the arc on the bodies' visual positions (e.g. its end on the target's current place).
   * Satellites, stations and colony lights / domes come through `visual()` (BodyVisualState Phase 6 fields).
   */
  space?: () => SpaceVisualState;
  /**
   * Phase 7. What the 3D view shows: the star system (default) or the galaxy map. In 'galaxy' mode the engine draws
   * the neighbourhood from `galaxy()` (stars as LOD points / glare sprites by absMag and knowledge, territory spheres,
   * the player's accessibility radius around each base, interstellar routes, event markers, the selection) inside the
   * Milky Way backdrop, with its own camera (orbit around the selected / home system, light-years); `system` is kept
   * but not drawn, and system picking / labels / map are inactive. Switching back restores the system camera.
   */
  mode?: 'system' | 'galaxy';
  /**
   * Phase 7. Galaxy input (GameApp caches `sim.galaxyMap` and refreshes it at UI rate; compare `map.revision` before
   * re-uploading buffers). Also available in 'system' mode so the sky can place the real neighbourhood stars and the
   * procedural Milky Way. Omitted / null ⇒ no galaxy map (sky stays procedural from the seed).
   */
  galaxy?: () => GalaxyFrameInput | null;
}

/** Phase 7: galaxy map frame input. */
export interface GalaxyFrameInput {
  map: GalaxyMapView;
  /** Highlighted (selected) system and the one under the pointer, or null. */
  selectedId: SystemId | null;
  hoveredId: SystemId | null;
}

/** Phase 7: screen anchor of a galaxy-map label (notable systems: home, known planets, civilizations, colonies, selection). */
export interface GalaxyLabelAnchor {
  id: SystemId;
  name: string;
  x: number;
  y: number;
  visible: boolean;
  emphasis: number;
}

export interface RenderStats {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
}

export interface RendererOptions {
  canvas: HTMLCanvasElement;
  quality: QualityPreference;
}

/** How a territory of the world map is found in the map data (structurally a sim TerritoryView). */
export interface MapTerritoryKey {
  featureId: string | null;
  featureName: string;
}

/**
 * What the world-map layer shows. All arrays are indexed by territory, in the order given to
 * `setMap`. Updating it costs one small texture upload — nothing is re-rasterised.
 */
export interface MapOverlay {
  /** Fill per territory: sRGB r, g, b and opacity, 0..255 (4 bytes each). Opacity 0 = the land shows through. */
  colors: Uint8Array;
  /** Owner per territory, 1..255 (0 = unclaimed). Borders are drawn only between different owners. */
  owners: Uint8Array;
  /** Non-zero = outlined and brightened as the selection / as the territory under the pointer. */
  selected: Uint8Array;
  hovered: Uint8Array;
  /** 0..1 strength of the border lines. */
  borders: number;
  /** 0..1 how far the clouds are thinned so the map can be read. */
  cloudFade: number;
  /** Report pointer movement and clicks on territories through `onMapPointer`. */
  interactive: boolean;
}

export interface MapPointerEvent {
  type: 'hover' | 'click';
  /** Territory index under the pointer, or -1 (ocean, another body, off the globe, pointer gone). */
  territory: number;
  /** CSS pixels relative to the canvas top-left. */
  x: number;
  y: number;
}

export interface RenderHost {
  readonly canvas: HTMLCanvasElement;
  setQuality(q: QualityPreference): void;
  /** Phase 7: the final tone-mapping operator (ACES filmic or AgX), independent of the quality level. */
  setToneMapping(op: 'aces' | 'agx'): void;
  /** Phase 7: the level and post-processing in use. */
  qualityInfo(): RenderQualityInfo;
  /** Re-read the canvas CSS size and devicePixelRatio. Safe to call every frame. */
  resize(): void;
  /** Update and draw one frame. */
  frame(input: FrameInput): void;
  /** Move the camera to a body with a cinematic transition (or instantly). */
  focus(bodyId: BodyId, opts?: { instant?: boolean; distanceRadii?: number }): void;
  /** Cinematic zoom to the canonical distance for a view level around the current focus. */
  zoomToLevel(level: ViewLevel): void;
  getView(): ViewInfo;
  getCameraState(): CameraState | null;
  setCameraState(s: CameraState): void;
  /** Label anchors for the bodies of the current system (stable array, mutated in place each frame). */
  getLabels(): readonly LabelAnchor[];
  /** Fired when the player clicks / taps a body. Returns an unsubscribe function. */
  onPick(cb: (bodyId: BodyId) => void): () => void;
  /**
   * Declare the body that carries the world map and its territories. The map is fetched and
   * rasterised once per distinct list; call it again freely with the same arguments.
   */
  setMap(bodyId: BodyId | null, territories: readonly MapTerritoryKey[]): void;
  /** Show map data on the globe (null = hide the layer). */
  setMapOverlay(overlay: MapOverlay | null): void;
  /** Territory index under a canvas position (CSS px), or -1. Works whenever the map body is on screen. */
  territoryAt(x: number, y: number): number;
  /** Pointer movement / clicks over the map while an interactive overlay is shown. Returns an unsubscribe function. */
  onMapPointer(cb: (e: MapPointerEvent) => void): () => void;
  /* ---- Phase 7: galaxy map (active while FrameInput.mode === 'galaxy') ---- */
  /** Labels of notable systems on the galaxy map (stable array, mutated in place each frame; empty in 'system' mode). */
  getGalaxyLabels(): readonly GalaxyLabelAnchor[];
  /** System under a canvas position (CSS px) on the galaxy map, or null. */
  galaxySystemAt(x: number, y: number): SystemId | null;
  /** Fired on click / tap on the galaxy map (null = empty space). Returns an unsubscribe function. */
  onGalaxyPick(cb: (systemId: SystemId | null) => void): () => void;
  /** Move the galaxy camera to a system (cinematic unless instant); `radiusLy` = how much of the neighbourhood to frame. */
  focusGalaxy(systemId: SystemId, opts?: { instant?: boolean; radiusLy?: number }): void;
  /** True while planet textures are baking or assets are loading. */
  isBusy(): boolean;
  stats(): RenderStats;
  dispose(): void;
}
